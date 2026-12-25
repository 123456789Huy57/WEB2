// Thanh toán online cho đơn đã tạo (đơn giữ hàng ngay khi đặt; thanh toán chỉ đổi paymentStatus).
// Nhà cung cấp chọn bằng PAYMENT_PROVIDER: "vnpay" (sandbox/thật) hoặc "mock" (cổng giả lập trong hệ thống).
const { randomUUID, timingSafeEqual, createHash } = require('node:crypto');
const { getDatabase, getMongoClient } = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const env = require('../../config/env');
const v = require('../../lib/validation');
const vnpay = require('./vnpay');
const { settleOrder, recordMoney, receivedFor } = require('./settle');
const unmatched = require('./unmatched.service');

const payments = () => getDatabase().collection('payments');
const orders = () => getDatabase().collection('orders');

function provider() {
  if (env.payment.provider === 'vnpay') {
    if (!env.payment.vnpTmnCode || !env.payment.vnpHashSecret) throw new HttpError(503, 'PAYMENT_NOT_CONFIGURED', 'Chưa cấu hình VNPay (VNPAY_TMN_CODE, VNPAY_HASH_SECRET).');
    return { name: 'vnpay', tmnCode: env.payment.vnpTmnCode, secret: env.payment.vnpHashSecret, baseUrl: env.payment.vnpUrl };
  }
  return { name: 'mock', tmnCode: 'FRESHMOCK', secret: `mock:${env.sessionSecret}`, baseUrl: `${env.backendUrl}/api/payments/mock/pay` };
}

async function createPayment({ orderId, userId, ip }) {
  const order = await orders().findOne({ id: orderId, userId });
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
  if (!['vnpay', 'bank'].includes(order.paymentMethod)) throw new HttpError(409, 'PAYMENT_NOT_ONLINE', 'Đơn này thanh toán khi nhận hàng.');
  if (order.paymentStatus === 'paid') throw new HttpError(409, 'ORDER_ALREADY_PAID', 'Đơn đã được thanh toán.');
  if (order.status === 'cancelled') throw new HttpError(409, 'ORDER_CANCELLED', 'Đơn đã hủy, không thể thanh toán.');
  if (order.paymentDueAt && order.paymentDueAt <= new Date().toISOString()) {
    await require('../orders/orders.service').expireUnpaid(); // hủy ngay để hoàn kho, không chờ lượt quét định kỳ
    // Lượt quét cộng lại tiền trước khi hủy: các khoản lẻ đã đủ thì đơn thành đã thanh toán.
    if ((await orders().findOne({ id: orderId }))?.paymentStatus === 'paid') throw new HttpError(409, 'ORDER_ALREADY_PAID', 'Đơn đã được thanh toán.');
    throw new HttpError(409, 'ORDER_PAYMENT_EXPIRED', 'Đơn đã quá hạn thanh toán và đã được hủy. Vui lòng đặt lại.');
  }
  if (order.paymentMethod === 'bank') return bankInstructions(order);
  const p = provider();
  const txnRef = `${order.orderCode.replace(/-/g, '')}${Date.now().toString(36).toUpperCase().slice(-5)}`;
  const id = `pay-${randomUUID()}`, now = new Date().toISOString();
  await payments().insertOne({ _id: id, id, orderId: order.id, orderCode: order.orderCode, userId, provider: p.name, txnRef, amount: order.total, status: 'pending', createdAt: now, updatedAt: now });
  const payUrl = vnpay.buildPaymentUrl({ baseUrl: p.baseUrl, tmnCode: p.tmnCode, secret: p.secret, amount: order.total, txnRef, orderInfo: `Thanh toan don ${order.orderCode}`, returnUrl: `${env.backendUrl}/api/payments/return`, ipAddr: ip });
  return { paymentId: id, txnRef, payUrl, provider: p.name };
}

// Xử lý kết quả (return URL và IPN dùng chung). Gọi lại nhiều lần vẫn chỉ ghi nhận một lần.
async function complete(query) {
  const p = provider();
  const r = vnpay.verify(query, p.secret);
  if (!r.valid) return { code: 'INVALID_SIGNATURE' };
  const payment = await payments().findOne({ txnRef: r.txnRef });
  if (!payment) return { code: 'NOT_FOUND' };
  if (payment.amount !== r.amount) return { code: 'INVALID_AMOUNT', payment };
  if (payment.status !== 'pending') return { code: 'ALREADY_DONE', payment };
  const now = new Date().toISOString();
  const session = getMongoClient().startSession();
  try {
    await session.withTransaction(async () => {
      const marked = await payments().updateOne({ id: payment.id, status: 'pending' }, { $set: { status: r.success ? 'paid' : 'failed', responseCode: r.responseCode, transactionNo: r.transactionNo, updatedAt: now, ...(r.success ? { paidAt: now } : {}) } }, { session });
      if (!marked.modifiedCount || !r.success) return;
      const paid = await orders().updateOne({ id: payment.orderId, paymentStatus: 'unpaid', status: { $ne: 'cancelled' } }, { $set: { paymentStatus: 'paid', paidAt: now, updatedAt: now } }, { session });
      // Đơn vừa bị hủy trong lúc khách đang thanh toán: ghi lại để admin hoàn tiền.
      if (!paid.modifiedCount) await payments().updateOne({ id: payment.id }, { $set: { status: 'refund_required' } }, { session });
      await recordMoney(payment.orderId, session);
    });
  } finally { await session.endSession(); }
  return { code: r.success ? 'PAID' : 'FAILED', payment: await payments().findOne({ id: payment.id }) };
}

// Admin: các giao dịch cần hoàn tiền (đơn đã hủy, khách chuyển thừa, chuyển hai lần). responseCode cho biết lý do.
async function listRefunds(query = {}) {
  const status = query.status === 'refunded' ? 'refunded' : 'refund_required';
  const items = await payments().aggregate([
    { $match: { status } }, { $sort: { updatedAt: -1 } }, { $limit: 200 },
    { $lookup: { from: 'orders', localField: 'orderId', foreignField: 'id', as: 'order', pipeline: [{ $project: { _id: 0, status: 1 } }] } },
    { $set: { orderStatus: { $first: '$order.status' } } },
    { $project: { _id: 0, order: 0 } },
  ]).toArray();
  return { items, status };
}

// Admin xác nhận đã hoàn tiền cho khách (thực hiện ngoài hệ thống, ví dụ trên cổng VNPay). Gọi lại không ghi hai lần.
async function markRefunded({ paymentId, actorId, body = {} }) {
  v.object(body, ['note']);
  const note = v.text(body.note ?? '', 'Ghi chú', 0, 300);
  const session = getMongoClient().startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const now = new Date().toISOString();
      const payment = await payments().findOne({ id: paymentId }, { session });
      if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy giao dịch.');
      if (payment.status === 'refunded') { result = payment; return; }
      if (payment.status !== 'refund_required') throw new HttpError(409, 'PAYMENT_NOT_REFUNDABLE', 'Giao dịch này không ở trạng thái cần hoàn tiền.');
      result = await payments().findOneAndUpdate(
        { id: paymentId, status: 'refund_required' },
        { $set: { status: 'refunded', refundedAt: now, refundedBy: actorId, refundNote: note, updatedAt: now } },
        { session, returnDocument: 'after' },
      );
      // Đơn có thể có nhiều khoản cần hoàn: chỉ ghi "đã hoàn tiền" khi không còn khoản nào.
      const order = await recordMoney(payment.orderId, session);
      if (order?.status === 'cancelled' && !order.refundDue) await orders().updateOne({ id: order.id }, { $set: { paymentStatus: 'refunded', updatedAt: now } }, { session });
    });
  } finally { await session.endSession(); }
  const { _id, ...publicPayment } = result;
  return publicPayment;
}

// ---- Chuyển khoản QR + SePay ----
// Nội dung chuyển khoản là mã đơn bỏ gạch (ngân hàng hay bỏ ký tự đặc biệt): FM-20261113-ABCD2345 -> FM20261113ABCD2345.
const transferContent = orderCode => orderCode.replace(/-/g, '');
const CODE_IN_TEXT = /FM-?(\d{8})-?([A-HJ-NP-Z2-9]{8})/i;

// `amount` là số cần chuyển ngay lúc này (đã trừ phần đã nhận), mã QR điền sẵn đúng số đó.
async function bankInstructions(order) {
  const b = env.bank;
  if (!b.enabled) throw new HttpError(503, 'PAYMENT_NOT_CONFIGURED', 'Cửa hàng chưa bật chuyển khoản QR.');
  const received = await receivedFor(order.id), amount = Math.max(0, order.total - received);
  const content = transferContent(order.orderCode);
  const qrUrl = `https://qr.sepay.vn/img?${new URLSearchParams({ acc: b.account, bank: b.code, amount: String(amount), des: content, template: 'compact' })}`;
  return { provider: 'bank', qrUrl, bankCode: b.code, account: b.account, holder: b.holder, amount, total: order.total, received, content, dueAt: order.paymentDueAt };
}

// SePay gửi header "Authorization: Apikey <khóa>". So sánh theo thời gian cố định để không lộ khóa qua độ trễ.
function sepayAuthorized(header = '') {
  const key = env.bank.sepayApiKey;
  if (!key) return false;
  const digest = s => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(String(header).replace(/^apikey\s+/i, '').trim()), digest(key));
}

// Mỗi giao dịch SePay chỉ ghi một lần (txnRef = SEPAY<id>, unique). Cộng dồn, thừa, thiếu, hoàn: xem settle.js.
// Có dấu hiệu là tiền của đơn nhưng không đọc được mã hoặc không có đơn đó: lưu vào unmatchedTransfers để admin gán.
async function sepayWebhook(body = {}) {
  if (body.transferType !== 'in') return { code: 'IGNORED' };
  const amount = Number(body.transferAmount);
  if (!Number.isInteger(amount) || amount <= 0 || body.id === undefined) return { code: 'IGNORED' };
  const text = `${body.code ?? ''} ${body.content ?? ''} ${body.description ?? ''}`;
  const txnRef = `SEPAY${body.id}`, transactionNo = String(body.referenceCode ?? body.id);
  const match = CODE_IN_TEXT.exec(text);
  const orderCode = match ? `FM-${match[1]}-${match[2].toUpperCase()}` : null;
  const order = orderCode ? await orders().findOne({ orderCode }, { projection: { id: 1 } }) : null;
  if (!order) {
    const saved = await unmatched.remember({ txnRef, amount, transactionNo, text });
    return { code: saved === 'DUPLICATE' ? 'ALREADY_DONE' : match ? 'NOT_FOUND' : 'IGNORED' };
  }
  const id = `pay-${randomUUID()}`;
  const incoming = { _id: id, id, provider: 'sepay', txnRef, amount, transactionNo, content: String(body.content ?? '').slice(0, 300) };
  const session = getMongoClient().startSession();
  let code;
  try {
    await session.withTransaction(async () => {
      if (await payments().findOne({ txnRef }, { session }) || await unmatched.exists(txnRef, session)) { code = 'ALREADY_DONE'; return; }
      ({ code } = await settleOrder(order.id, session, { incoming }));
    });
  } catch (error) {
    if (error?.code === 11000) return { code: 'ALREADY_DONE' }; // SePay gửi lại cùng lúc
    throw error;
  } finally { await session.endSession(); }
  return { code, orderCode };
}

// Admin xác nhận tay khi đã thấy đủ tiền trong app ngân hàng (SePay báo trễ hoặc khách ghi sai nội dung).
// Đã nhận một phần thì dòng xác nhận tay chỉ ghi phần còn thiếu.
async function confirmBankManually({ orderId, actorId }) {
  const session = getMongoClient().startSession();
  try {
    await session.withTransaction(async () => {
      const order = await orders().findOne({ id: orderId }, { session });
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
      if (order.paymentMethod !== 'bank') throw new HttpError(409, 'PAYMENT_NOT_BANK', 'Chỉ xác nhận tay cho đơn chuyển khoản.');
      if (order.paymentStatus === 'paid') return;
      if (order.status === 'cancelled') throw new HttpError(409, 'ORDER_CANCELLED', 'Đơn đã hủy.');
      await settleOrder(orderId, session, { manualBy: actorId });
    });
  } finally { await session.endSession(); }
  return { orderId, paymentStatus: 'paid' };
}

module.exports = { createPayment, complete, provider, listRefunds, markRefunded, sepayWebhook, sepayAuthorized, confirmBankManually, transferContent };
