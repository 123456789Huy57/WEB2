// Đặt đơn COD, xem đơn, hủy, chuyển trạng thái (contract mục 6-7).
// Đơn + trừ kho + tiêu voucher + ghi lịch sử kho chạy trong MỘT transaction: lỗi ở đâu cũng hoàn tác hết.
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { getDatabase, getMongoClient } = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const v = require('../../lib/validation');
const { TRANSITIONS, CANCEL_REASONS, EXPIRED_REASON, CUSTOMER_CANCEL_STATUSES, MAX_PENDING_COD, PAYMENT_METHODS, ONLINE_METHODS, PAYMENT_TIMEOUT_MINUTES, BANK_TIMEOUT_MINUTES, ORDER_FLOW, quantityStep } = require('../../config/commerce');
const { checkoutProducts } = require('../catalog/catalog.service');
const { priceCart, totals, isOnStep } = require('./pricing');
const cart = require('../cart/cart.service');
const vouchers = require('../vouchers/vouchers.service');
const inventory = require('../inventory/inventory.service');
const { settleOrder } = require('../payments/settle');
const delivery = require('./delivery');

const orders = () => getDatabase().collection('orders');
const products = () => getDatabase().collection('products');
const STATUSES = [...ORDER_FLOW, 'cancelled'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Trường nội bộ: không trả ra API ở bất kỳ đâu (cả một đơn lẫn danh sách).
const INTERNAL = ['_id', 'idempotencyKey', 'requestHash', 'stockRestored', 'settleSeq', 'paymentExtendedAt', 'searchText'];
const HIDE = Object.fromEntries(INTERNAL.map(k => [k, 0]));
const publicOrder = order => Object.fromEntries(Object.entries(order).filter(([k]) => !INTERNAL.includes(k)));
/** Bản cho khách: không có ghi chú nội bộ, số hàng trả kho và mã người xử lý. */
function customerOrder(order) {
  const o = publicOrder(order);
  if (o.history) o.history = o.history.map(({ actorId, ...h }) => h);
  if (o.cancellation) o.cancellation = { reason: o.cancellation.reason, by: o.cancellation.by, at: o.cancellation.at };
  return o;
}
const SYSTEM_ACTOR = 'system';
const COD_STALE_HOURS = 48;

function idempotencyKey(req) {
  const key = req.get('idempotency-key');
  if (!key || !UUID.test(key)) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Thiếu header Idempotency-Key dạng UUID.');
  return key.toLowerCase();
}

/** Trường để tìm đơn: mã đơn, tên không dấu, số điện thoại. */
const searchTextOf = o => v.fold(`${o.orderCode} ${o.customer?.name ?? ''} ${o.customer?.phone ?? ''}`);

function parseOrderBody(body) {
  v.object(body, ['customer', 'paymentMethod', 'voucherCode']);
  const c = v.object(body.customer, ['name', 'phone', 'email', 'address', 'note', 'slot']);
  // Khung giờ do server kiểm tra theo giờ Việt Nam; lưu kèm ngày giao để admin biết giao hôm nào.
  const slot = delivery.resolveSlot(c.slot === undefined ? undefined : v.text(c.slot, 'Giờ nhận', 0, 60));
  const customer = {
    name: v.text(c.name, 'Họ tên', 2, 100),
    phone: v.phone(c.phone),
    email: c.email ? v.email(c.email) : '',
    address: v.text(c.address, 'Địa chỉ', 5, 300),
    note: c.note === undefined ? '' : v.text(c.note, 'Ghi chú', 0, 500),
    slot: slot.label,
  };
  if (!PAYMENT_METHODS.includes(body.paymentMethod)) throw new HttpError(400, 'PAYMENT_METHOD_UNSUPPORTED', 'Chỉ hỗ trợ thanh toán khi nhận hàng (COD), VNPay hoặc chuyển khoản QR.');
  if (body.paymentMethod === 'bank' && !require('../../config/env').bank.enabled) throw new HttpError(400, 'PAYMENT_METHOD_UNSUPPORTED', 'Cửa hàng chưa bật chuyển khoản QR.');
  return { customer, paymentMethod: body.paymentMethod, voucherCode: vouchers.normalizeCode(body.voucherCode), slotStart: delivery.slotStart(slot) };
}

// slotStart suy ra từ khung giờ nên không đưa vào: khách gửi lại đúng đơn cũ qua lúc deploy vẫn phải ra cùng một mã băm.
const hashBody = ({ slotStart, ...input }) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function orderCode(now = Date.now()) {
  const day = new Date(now + 7 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
  return `FM-${day}-${[...randomBytes(8)].map(b => ALPHABET[b % ALPHABET.length]).join('')}`;
}

async function replay(userId, key, hash) {
  const existing = await orders().findOne({ userId, idempotencyKey: key });
  if (!existing) return null;
  if (existing.requestHash !== hash) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Khóa đặt đơn này đã dùng cho một yêu cầu khác.');
  return customerOrder(existing);
}

// Sau khi đơn đã lưu: bỏ khỏi giỏ đúng phần vừa mua. Nếu khách vừa thêm món khác trong lúc đặt, món đó được giữ lại.
async function removePurchased(req, purchased, revision) {
  await cart.withCart(req, () => {
    if ((req.session.cartRevision || 0) === revision) return cart.writeCart(req, []);
    const bought = new Map(purchased.map(i => [i.productId, i.quantity]));
    cart.writeCart(req, cart.readCart(req).flatMap(i => {
      const left = Math.round((i.quantity - (bought.get(i.productId) || 0)) * 1000) / 1000;
      return left > 0 ? [{ productId: i.productId, quantity: left }] : [];
    }));
  });
}

async function createOrder(req) {
  const userId = req.user.id;
  const key = idempotencyKey(req);
  const input = parseOrderBody(req.body);
  const hash = hashBody(input);
  const previous = await replay(userId, key, hash);
  if (previous) return { status: 200, order: previous };

  const items = cart.readCart(req);
  if (!items.length) throw new HttpError(400, 'CART_EMPTY', 'Giỏ hàng đang trống.');
  const revision = req.session.cartRevision || 0;
  const session = getMongoClient().startSession();
  let order, replayed = null;
  try {
    await session.withTransaction(async () => {
      replayed = null;
      // Transaction có thể chạy lại sau xung đột ghi: lúc đó yêu cầu song song cùng khóa có thể đã lưu đơn.
      const saved = await orders().findOne({ userId, idempotencyKey: key }, { session });
      if (saved) { replayed = saved; return; }
      if (input.paymentMethod === 'cod') {
        // Ghi vào tài khoản trước khi đếm: nhiều đơn đặt cùng lúc phải xếp hàng, nếu không thì bên nào cũng thấy còn chỗ.
        await getDatabase().collection('users').updateOne({ id: userId }, { $inc: { codSeq: 1 } }, { session });
        if (await orders().countDocuments({ userId, status: 'pending', paymentMethod: 'cod' }, { session, limit: MAX_PENDING_COD }) >= MAX_PENDING_COD) {
          throw new HttpError(409, 'COD_LIMIT', `Tài khoản đang có ${MAX_PENDING_COD} đơn tiền mặt chờ xác nhận. Hủy bớt đơn, chờ cửa hàng xác nhận, hoặc chọn cách thanh toán khác.`);
        }
      }
      const now = new Date().toISOString();
      const priced = priceCart(items, await checkoutProducts(items.map(i => i.productId), session));
      if (priced.issues.length) throw new HttpError(409, 'CART_INVALID', 'Giỏ có sản phẩm cần sửa trước khi đặt.', priced.issues);
      const discount = await vouchers.evaluate({ code: input.voucherCode, userId, lines: priced.lines, subtotal: priced.subtotal, shippingFee: priced.shippingFee, session });
      const id = `ord-${randomUUID()}`;
      for (const line of priced.lines) {
        await inventory.takeForOrder({ productId: line.productId, quantity: line.quantity, unit: line.product.unit, orderId: id, actorId: userId, session, now });
      }
      const money = totals(priced.subtotal, priced.shippingFee, discount);
      if (discount.voucher) await vouchers.consume({ voucher: discount.voucher, userId, orderId: id, discount: money.discount, session, now });
      order = {
        _id: id, id, orderCode: orderCode(), userId, customer: input.customer,
        items: priced.lines.map(l => ({ productId: l.productId, productNameSnapshot: l.product.name, unitSnapshot: l.product.unit, unitPriceSnapshot: l.unitPrice, quantity: l.quantity, lineTotal: l.lineTotal, image_url: l.product.image_url || '' })),
        ...money, voucherCode: discount.voucher?.code || null,
        paymentMethod: input.paymentMethod, paymentStatus: 'unpaid', paidAt: null, status: 'pending',
        ...(ONLINE_METHODS.includes(input.paymentMethod) ? { paymentDueAt: new Date(Date.parse(now) + (input.paymentMethod === 'bank' ? BANK_TIMEOUT_MINUTES : PAYMENT_TIMEOUT_MINUTES) * 60000).toISOString() } : {}),
        history: [{ from: null, to: 'pending', actorId: userId, at: now }],
        slotStart: input.slotStart, idempotencyKey: key, requestHash: hash, stockRestored: false, createdAt: now, updatedAt: now,
      };
      order.searchText = searchTextOf(order);
      await orders().insertOne(order, { session });
    });
  } catch (error) {
    // Hai yêu cầu cùng khóa chạy song song: một cái thắng, cái còn lại (dù lỗi trùng khóa, hết hàng hay voucher)
    // phải trả về đúng đơn đã tạo. Đọc lại theo khóa trước khi báo lỗi.
    const existing = await replay(userId, key, hash);
    if (existing) return { status: 200, order: existing };
    throw error;
  } finally {
    await session.endSession();
  }
  if (replayed) {
    if (replayed.requestHash !== hash) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Khóa đặt đơn này đã dùng cho một yêu cầu khác.');
    return { status: 200, order: customerOrder(replayed) };
  }
  try { await removePurchased(req, items, revision); } catch { /* đơn đã lưu; gửi lại cùng khóa vẫn trả đơn cũ */ }
  return { status: 201, order: customerOrder(order) };
}

/** Kiểm tra lý do hủy khách hoặc admin gửi lên. Giao diện bản cũ không gửi gì thì trả về null. */
function parseCancellation(raw, { withStock = false } = {}) {
  if (raw === undefined || raw === null) return null;
  v.object(raw, withStock ? ['reason', 'note', 'restock'] : ['reason']);
  if (raw.reason === undefined && raw.restock === undefined) return null;
  if (!CANCEL_REASONS.includes(raw.reason)) v.bad('Lý do hủy không hợp lệ.');
  const out = { reason: raw.reason, note: raw.note === undefined ? '' : v.text(raw.note, 'Ghi chú', 0, 300) };
  if (raw.restock !== undefined) {
    if (!Array.isArray(raw.restock) || raw.restock.length > 100) v.bad('Danh sách hàng trả kho không hợp lệ.');
    out.restock = raw.restock.map(r => { v.object(r, ['productId', 'quantity']); return { productId: v.id(r.productId), quantity: v.number(r.quantity, 'Số trả kho', 0, 100000) }; });
  }
  return out;
}

/** Đơn đang giao: phải khai số trả kho cho đúng và đủ mọi món trong đơn, không ngầm hiểu món thiếu là 0. */
function restockedItems(order, restock) {
  const bad = message => { throw new HttpError(400, 'RESTOCK_INVALID', message); };
  if (!restock) bad('Giao không được thì cần nhập số hàng trả lại kho cho từng món.');
  const byId = new Map(restock.map(r => [r.productId, r.quantity]));
  if (byId.size !== restock.length) bad('Có món bị khai hai lần.');
  if (restock.some(r => !order.items.some(i => i.productId === r.productId))) bad('Có món không nằm trong đơn.');
  return order.items.map(item => {
    const quantity = byId.get(item.productId);
    if (quantity === undefined) bad(`Chưa nhập số trả kho của ${item.productNameSnapshot}.`);
    if (quantity > item.quantity) bad(`${item.productNameSnapshot}: chỉ bán ${item.quantity}, không thể trả kho ${quantity}.`);
    const step = quantityStep({ unit: item.unitSnapshot });
    if (!isOnStep(quantity, step)) bad(`${item.productNameSnapshot}: số lượng phải theo bước ${step}.`);
    return { ...item, quantity };
  });
}

// Chuyển trạng thái dùng chung cho khách hủy và admin xử lý đơn.
async function changeStatus({ orderId, to, expectedStatus, actor, ownerId, expireUnpaid: onlyUnpaid = false, dueBefore, cancellation = null }) {
  if (!STATUSES.includes(to)) v.bad('Trạng thái không hợp lệ.');
  const session = getMongoClient().startSession();
  let result, notRestocked;
  try {
    await session.withTransaction(async () => {
      notRestocked = [];
      const now = new Date().toISOString();
      const order = await orders().findOne({ id: orderId, ...(ownerId ? { userId: ownerId } : {}) }, { session });
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
      if (ownerId && order.status === 'cancelled' && to === 'cancelled') { result = order; return; } // hủy lần hai: trả lại đơn
      // Lượt quét chọn đơn từ trước: khách có thể vừa chuyển thêm và được gia hạn, nên phải xem lại hạn ngay trong transaction.
      if (dueBefore && !(order.paymentDueAt <= dueBefore)) throw new HttpError(409, 'ORDER_CHANGED', 'Đơn vừa được gia hạn thanh toán.');
      if (onlyUnpaid && order.paymentStatus !== 'unpaid') throw new HttpError(409, 'ORDER_ALREADY_PAID', 'Đơn vừa được thanh toán.');
      if (expectedStatus && order.status !== expectedStatus) throw new HttpError(409, 'ORDER_CHANGED', 'Đơn vừa được cập nhật bởi người khác. Tải lại để xem trạng thái mới.', [{ status: order.status }]);
      if (ownerId && order.paymentStatus === 'paid') throw new HttpError(409, 'ORDER_PAID_CONTACT_SUPPORT', 'Đơn đã thanh toán online. Liên hệ cửa hàng để hủy và hoàn tiền.');
      const allowed = ownerId ? (to === 'cancelled' && CUSTOMER_CANCEL_STATUSES.includes(order.status)) : TRANSITIONS[order.status].includes(to);
      if (!allowed) throw new HttpError(409, 'ORDER_STATUS_INVALID', `Không thể chuyển đơn từ "${order.status}" sang "${to}".`);
      // Đơn trả trước (VNPay, chuyển khoản) chỉ được xử lý tiếp khi đã có xác nhận thanh toán; chưa trả thì chỉ có thể hủy.
      if (ONLINE_METHODS.includes(order.paymentMethod) && order.paymentStatus !== 'paid' && to !== 'cancelled') {
        throw new HttpError(409, 'ORDER_NOT_PAID', 'Đơn trả trước chưa được thanh toán, chưa thể xác nhận hoặc giao.');
      }
      let returned = order.items;
      if (to === 'cancelled' && order.status === 'shipping') {
        if (!cancellation) throw new HttpError(400, 'CANCEL_REASON_REQUIRED', 'Đơn đang giao: cần ghi lý do giao không được và số hàng trả lại kho.');
        returned = restockedItems(order, cancellation.restock);
      } else if (cancellation?.restock) v.bad('Chỉ nhập số hàng trả kho khi đơn đang giao. Hủy trước khi giao thì trả đủ về kho.');
      const set = { status: to, updatedAt: now };
      if (to === 'cancelled' && cancellation) {
        set.cancellation = { reason: cancellation.reason, ...(cancellation.note ? { note: cancellation.note } : {}), by: ownerId ? 'customer' : actor === SYSTEM_ACTOR ? 'system' : 'admin', at: now, ...(cancellation.restock ? { restock: cancellation.restock } : {}) };
      }
      // Chỉ COD mới thu tiền lúc giao. VNPay đã có paidAt từ lúc cổng thanh toán xác nhận.
      if (to === 'delivered' && order.paymentMethod === 'cod') Object.assign(set, { paymentStatus: 'paid', paidAt: now });
      if (to === 'cancelled') set.stockRestored = true;
      let updated = await orders().findOneAndUpdate(
        { id: orderId, status: order.status, paymentStatus: order.paymentStatus, ...(to === 'cancelled' ? { stockRestored: { $ne: true } } : {}) },
        { $set: set, $push: { history: { from: order.status, to, actorId: actor, at: now } } },
        { session, returnDocument: 'after' },
      );
      if (!updated) throw new HttpError(409, 'ORDER_CHANGED', 'Đơn vừa được cập nhật. Tải lại rồi thử lại.');
      if (to === 'cancelled') {
        notRestocked = await inventory.restoreForOrder({ items: returned, orderId, actorId: actor, session, now });
        await vouchers.release({ orderId, session, now });
        // Mọi khoản đã nhận cho đơn (đủ hay mới một phần) chuyển sang cần hoàn tiền để admin xử lý.
        updated = await settleOrder(orderId, session, { now }).then(r => r.order);
      }
      if (to === 'delivered') {
        for (const item of order.items) await products().updateOne({ id: item.productId }, { $inc: { sold_count: item.quantity } }, { session });
      }
      result = updated;
    });
  } finally {
    await session.endSession();
  }
  if (ownerId) return customerOrder(result);
  return { ...publicOrder(result), ...(notRestocked.length ? { notRestocked } : {}) };
}

async function inTransaction(fn) {
  const session = getMongoClient().startSession();
  try { return await session.withTransaction(() => fn(session)); } finally { await session.endSession(); }
}

// Hủy các đơn trả trước quá hạn mà khách chưa trả tiền, và đơn COD bị bỏ quên: hoàn kho và lượt voucher. Chạy định kỳ.
async function expireUnpaid(now = new Date()) {
  const due = await orders().find(
    { paymentMethod: { $in: ONLINE_METHODS }, paymentStatus: 'unpaid', status: 'pending', paymentDueAt: { $lte: now.toISOString() } },
    { projection: { id: 1, paymentMethod: 1 } },
  ).limit(100).toArray();
  let expired = 0;
  // Một đơn gặp lỗi lạ thì ghi log rồi xử lý tiếp đơn sau, không để một đơn chặn cả lượt quét.
  const expire = async (id, options) => {
    try {
      await changeStatus({ orderId: id, to: 'cancelled', expectedStatus: 'pending', actor: SYSTEM_ACTOR, expireUnpaid: true, cancellation: { reason: EXPIRED_REASON }, ...options });
      expired += 1;
    } catch (error) {
      if (error instanceof HttpError) return; // đơn vừa được trả tiền, gia hạn hoặc đổi trạng thái: bỏ qua
      console.error(`Không hủy được đơn quá hạn ${id}:`, error.codeName || error.name);
    }
  };
  for (const { id, paymentMethod } of due) {
    // Cộng lại tiền trước khi hủy: đơn cũ có thể đã nhận đủ qua nhiều khoản lẻ mà bản cũ không cộng.
    if (paymentMethod === 'bank') {
      try { await inTransaction(session => settleOrder(id, session)); }
      catch (error) { console.error(`Không chốt được tiền của đơn ${id}:`, error.codeName || error.name); continue; }
    }
    await expire(id, { dueBefore: now.toISOString() });
  }
  // Đơn COD chờ xác nhận quá 48 giờ (khách đặt thử rồi bỏ, cửa hàng không liên lạc được): hủy để trả hàng về kho.
  const stale = await orders().find(
    { paymentMethod: 'cod', status: 'pending', createdAt: { $lte: new Date(now.getTime() - COD_STALE_HOURS * 3600000).toISOString() } },
    { projection: { id: 1 } },
  ).limit(100).toArray();
  for (const { id } of stale) await expire(id);
  return expired;
}

// "Cần xử lý": đơn cửa hàng phải làm tiếp ngay. Đơn trả trước mà chưa có tiền thì chưa phải làm gì.
const TODO = { status: { $in: ['pending', 'confirmed', 'preparing'] }, $or: [{ paymentMethod: 'cod' }, { paymentStatus: 'paid' }] };

function listFilter(query, base, { hidePhone = false } = {}) {
  const and = [base];
  if (query.q !== undefined && query.q.trim?.() !== '') {
    const old = { $regex: v.searchRegex(query.q), $options: 'i' };
    // Đơn tạo từ bản cũ chưa có searchText: tìm theo cách cũ (phân biệt dấu) cho tới khi chạy npm run backfill:orders.
    // Tài khoản demo thấy số điện thoại đã che: không cho tìm theo số, nếu không gõ dần từng số là dò ra.
    if (hidePhone) and.push({ $or: [{ orderCode: old }, { 'customer.name': old }] });
    else and.push({ $or: [
      { searchText: { $regex: v.searchRegex(v.fold(query.q)) } },
      { searchText: { $exists: false }, $or: [{ orderCode: old }, { 'customer.phone': old }, { 'customer.name': old }] },
    ] });
  }
  if (query.payment !== undefined) {
    if (!PAYMENT_METHODS.includes(query.payment)) v.bad('Cách thanh toán lọc không hợp lệ.');
    and.push({ paymentMethod: query.payment });
  }
  if (query.from !== undefined) and.push({ createdAt: { $gte: v.dayStart(query.from, 'Từ ngày').toISOString() } });
  if (query.to !== undefined) and.push({ createdAt: { $lt: new Date(v.dayStart(query.to, 'Đến ngày').getTime() + 86400000).toISOString() } });
  return { $and: and };
}

/** Lọc theo một trạng thái, hoặc status=todo cho nhóm cần xử lý. */
function statusFilter(status) {
  if (status === undefined) return null;
  if (status === 'todo') return TODO;
  if (!STATUSES.includes(status)) v.bad('Trạng thái lọc không hợp lệ.');
  return { status };
}

async function list(query, base = {}, options) {
  const { page, pageSize } = v.page(query);
  const scope = listFilter(query, base, options), byStatus = statusFilter(query.status);
  const filter = byStatus ? { $and: [...scope.$and, byStatus] } : scope;
  // "Cần xử lý" xếp theo giờ phải giao, đơn cũ không có slotStart thì theo giờ đặt. Danh sách khác: mới nhất trước.
  // Thêm id làm khóa phụ để hai đơn cùng thời điểm không bị lặp hay mất khi sang trang.
  const sorting = query.status === 'todo'
    ? [{ $addFields: { dueSort: { $ifNull: ['$slotStart', '$createdAt'] } } }, { $sort: { dueSort: 1, id: 1 } }]
    : [{ $sort: { createdAt: -1, id: -1 } }];
  const items = await orders().aggregate([
    { $match: filter }, ...sorting, { $skip: (page - 1) * pageSize }, { $limit: pageSize },
    { $project: { ...HIDE, ...(query.status === 'todo' ? { dueSort: 0 } : {}) } },
  ]).toArray();
  if (base.userId) return { items: items.map(customerOrder), page, pageSize, total: await orders().countDocuments(filter) };
  // Đếm riêng từng trạng thái để dùng được index {status, createdAt}: 20.000 đơn hết khoảng 12 ms, gộp bằng $group hết hơn 150 ms.
  const [todo, ...numbers] = await Promise.all([TODO, ...STATUSES.map(status => ({ status }))].map(f => orders().countDocuments({ $and: [...scope.$and, f] })));
  const counts = Object.fromEntries(STATUSES.map((s, i) => [s, numbers[i]]));
  counts.all = Object.values(counts).reduce((a, b) => a + b, 0);
  counts.todo = todo;
  return { items: await markMockPayments(items), page, pageSize, total: counts[query.status ?? 'all'], counts };
}

/** Đơn trả qua cổng giả lập: đánh dấu để admin không nhầm với tiền thật. Đọc từ payments nên đúng cả với đơn cũ. */
async function markMockPayments(items) {
  const ids = items.filter(o => o.paymentMethod === 'vnpay').map(o => o.id);
  if (!ids.length) return items;
  const mock = new Set(await getDatabase().collection('payments').distinct('orderId', { orderId: { $in: ids }, provider: 'mock' }));
  return items.map(o => mock.has(o.id) ? { ...o, mockPayment: true } : o);
}

async function find(id, ownerId) {
  const order = await orders().findOne({ id: v.id(id), ...(ownerId ? { userId: ownerId } : {}) });
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
  return ownerId ? customerOrder(order) : (await markMockPayments([publicOrder(order)]))[0];
}

// Mua lại: thêm các món của đơn cũ vào giỏ theo giá và tồn kho hiện tại; món nào không mua được thì báo lại.
async function reorder(req, id) {
  const order = await find(id, req.user.id);
  const skipped = [];
  for (const item of order.items) {
    try { await cart.add(req, { productId: item.productId, quantity: item.quantity }); }
    catch (error) {
      if (!(error instanceof HttpError)) throw error;
      skipped.push({ productId: item.productId, name: item.productNameSnapshot, code: error.code, ...(error.details?.[0] || {}) });
    }
  }
  return { cart: await cart.view(req), skipped };
}

module.exports = { createOrder, changeStatus, expireUnpaid, list, find, reorder, orderCode, parseOrderBody, parseCancellation, searchTextOf, publicOrder, customerOrder, STATUSES };
