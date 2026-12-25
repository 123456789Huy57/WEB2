// Đọc sổ kho: lịch sử của một sản phẩm, đối chiếu tồn kho với tổng sổ, và dòng mở sổ cho hàng có trước khi có sổ.
const { randomUUID } = require('node:crypto');
const { getDatabase, getMongoClient } = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const v = require('../../lib/validation');

const col = name => getDatabase().collection(name);
const round = n => Math.round(n * 1000) / 1000;
const openingId = productId => `opening:${productId}`;

/** Lịch sử nhập, bán, trả của một sản phẩm, mới nhất trước. Người làm hiện bằng tên, không trả mã tài khoản. */
async function movementsOf(productId, query) {
  const { page, pageSize } = v.page(query);
  const product = await col('products').findOne({ id: productId }, { projection: { _id: 0, id: 1, name: 1, unit: 1, stock: 1 } });
  if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
  const [rows, total, [sum]] = await Promise.all([
    col('inventoryMovements').find({ productId }).sort({ createdAt: -1, id: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    col('inventoryMovements').countDocuments({ productId }),
    col('inventoryMovements').aggregate([{ $match: { productId } }, { $group: { _id: null, n: { $sum: '$quantityDelta' } } }]).toArray(),
  ]);
  const ids = key => [...new Set(rows.map(r => r[key]).filter(Boolean))];
  const [users, orders] = await Promise.all([
    col('users').find({ id: { $in: ids('actorId') } }, { projection: { _id: 0, id: 1, fullName: 1, role: 1 } }).toArray(),
    col('orders').find({ id: { $in: ids('orderId') } }, { projection: { _id: 0, id: 1, orderCode: 1 } }).toArray(),
  ]);
  const user = new Map(users.map(u => [u.id, u])), code = new Map(orders.map(o => [o.id, o.orderCode]));
  // Khách chỉ ghi "Khách hàng": sổ kho không cần biết ai mua, đã có mã đơn để tra.
  const actor = id => { const u = user.get(id); return !u ? 'Hệ thống' : u.role === 'admin' ? u.fullName || 'Quản trị' : 'Khách hàng'; };
  return {
    product, ledger: round(sum?.n ?? 0), page, pageSize, total,
    items: rows.map(r => ({
      id: r.id, type: r.operationId === openingId(productId) ? 'opening' : r.type, reasonCode: r.reasonCode ?? null, reason: r.reason || '',
      quantityDelta: r.quantityDelta, stockAfter: r.stockAfter, orderCode: code.get(r.orderId) ?? null, actor: actor(r.actorId), createdAt: r.createdAt,
    })),
  };
}

/** So tồn kho với tổng sổ trên cùng một thời điểm (snapshot), để đơn đang đặt không bị báo nhầm là lệch. */
async function check() {
  const session = getMongoClient().startSession({ snapshot: true });
  try {
    const products = await col('products').find({}, { session, projection: { _id: 0, id: 1, name: 1, unit: 1, stock: 1 } }).sort({ id: 1 }).toArray();
    const sums = new Map((await col('inventoryMovements').aggregate([{ $group: {
      _id: '$productId', n: { $sum: '$quantityDelta' }, before: { $addToSet: { $subtract: ['$stockAfter', '$quantityDelta'] } },
      opened: { $max: { $eq: ['$operationId', { $concat: ['opening:', '$productId'] }] } },
    } }], { session }).toArray()).map(r => [r._id, r]));
    const notOpened = [], mismatched = [];
    for (const p of products) {
      const s = sums.get(p.id), stock = p.stock ?? 0, ledger = round(s?.n ?? 0), gap = round(stock - ledger);
      if (!gap) continue;
      // Chưa mở sổ: hàng có tồn trước khi có sổ. Phần chênh đúng bằng tồn ngay trước dòng sổ đầu tiên, hoặc chưa có dòng nào.
      const before = !s || (!s.opened && s.before.some(n => round(n) === gap));
      (before ? notOpened : mismatched).push({ ...p, stock, ledger, opened: !!s?.opened });
    }
    return { products: products.length, matched: products.length - notOpened.length - mismatched.length, notOpened, mismatched };
  } finally { await session.endSession(); }
}

/** Ghi dòng mở sổ cho một sản phẩm: tồn hiện tại trừ tổng sổ. Trả về số đã ghi, 0 nếu không cần hoặc đã mở. */
async function open(productId, now = new Date()) {
  const session = getMongoClient().startSession();
  try {
    let written = 0;
    await session.withTransaction(async () => {
      written = 0;
      if (await col('inventoryMovements').findOne({ operationId: openingId(productId) }, { session, projection: { _id: 1 } })) return;
      // Tồn và tổng sổ đọc trên cùng một snapshot. Ghi updatedAt MỚI (cùng giá trị thì MongoDB bỏ qua) để có xung đột với đơn đang trừ kho
      // cùng món: giao dịch này chạy lại sau khi đơn đó xong, nên cột "còn lại" của dòng mở sổ cũng là số mới.
      const product = await col('products').findOneAndUpdate({ id: productId }, { $set: { updatedAt: new Date().toISOString() } }, { session, returnDocument: 'after', projection: { stock: 1 } });
      if (!product) return;
      const [sum] = await col('inventoryMovements').aggregate([{ $match: { productId } }, { $group: { _id: null, n: { $sum: '$quantityDelta' } } }], { session }).toArray();
      const delta = round((product.stock ?? 0) - (sum?.n ?? 0));
      if (!delta) return;
      const id = `im-${randomUUID()}`, day = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }).format(now);
      await col('inventoryMovements').insertOne({ _id: id, id, operationId: openingId(productId), productId, type: 'adjustment', reasonCode: 'mo_so', quantityDelta: delta, stockAfter: product.stock, orderId: null, reason: `Mở sổ ngày ${day}`, actorId: 'system', createdAt: now.toISOString() }, { session });
      written = delta;
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    return written;
  } catch (error) {
    if (error.code === 11000) return 0; // một lượt chạy khác vừa mở sổ món này
    throw error;
  } finally { await session.endSession(); }
}

module.exports = { movementsOf, check, open };
