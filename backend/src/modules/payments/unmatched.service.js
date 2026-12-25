// "Tiền chưa khớp đơn": khoản chuyển khoản có dấu hiệu là của FreshMart (chữ FM kèm số) nhưng không tìm ra đơn.
// Chỉ lưu đoạn mã khách ghi, không lưu cả nội dung chuyển khoản vì có thể chứa thông tin riêng của người gửi.
// Khoản không có dấu hiệu nào thì không lưu: tài khoản nhận tiền có thể nhận cả tiền không liên quan tới cửa hàng.
const { randomUUID } = require('node:crypto');
const { getDatabase, getMongoClient } = require('../../config/database');
const { HttpError } = require('../../lib/http-error');
const v = require('../../lib/validation');
const { settleOrder } = require('./settle');

const col = () => getDatabase().collection('unmatchedTransfers');
const KEEP_DAYS = 90; // chỉ tính từ lúc đã xử lý; khoản chưa xử lý không bao giờ tự xóa
// "FM" rồi tới số; cụm theo sau chỉ lấy khi có chữ số, để không dính tên người gửi.
const HINT = /(?:^|[^A-Z0-9])(FM[\s.:-]*\d[\dA-Z-]{0,20}(?:[\s.-]+(?=[A-Z]{0,9}\d)[A-Z0-9]{1,10}){0,2})/i;
const hintOf = text => HINT.exec(text)?.[1].trim().slice(0, 40) ?? null;

const exists = async (txnRef, session) => !!(await col().findOne({ id: txnRef }, { session, projection: { _id: 1 } }));

/** Trả về 'SAVED', 'DUPLICATE' (đã ghi trước đó) hoặc 'SKIPPED' (không có dấu hiệu là tiền của đơn). */
async function remember({ txnRef, amount, transactionNo, text }) {
  if (await getDatabase().collection('payments').findOne({ txnRef }, { projection: { _id: 1 } })) return 'DUPLICATE';
  const hint = hintOf(text);
  if (!hint) return 'SKIPPED';
  try {
    await col().insertOne({ _id: txnRef, id: txnRef, amount, hint, transactionNo, status: 'open', createdAt: new Date().toISOString() });
    return 'SAVED';
  } catch (error) {
    if (error.code === 11000) return 'DUPLICATE';
    throw error;
  }
}

const list = async () => ({ items: await col().find({ status: 'open' }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(100).toArray() });

const closing = (actorId, now) => ({ handledBy: actorId, handledAt: now.toISOString(), expireAt: new Date(now.getTime() + KEEP_DAYS * 86400000) });
const handled = () => new HttpError(409, 'TRANSFER_HANDLED', 'Khoản này vừa được xử lý. Tải lại danh sách.');

/** Admin gán khoản tiền vào một đơn: đi tiếp đúng luồng của webhook, nên thiếu, đủ hay thừa đều xử lý như nhau. */
async function matchToOrder({ id, body, actorId }) {
  v.object(body, ['orderCode']);
  const orderCode = v.text(body.orderCode, 'Mã đơn', 5, 40).toUpperCase();
  const session = getMongoClient().startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const now = new Date();
      const order = await getDatabase().collection('orders').findOne({ orderCode }, { session, projection: { id: 1 } });
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn có mã này.');
      const transfer = await col().findOneAndUpdate({ id, status: 'open' }, { $set: { status: 'matched', orderId: order.id, orderCode, ...closing(actorId, now) } }, { session });
      if (!transfer) throw handled();
      const payId = `pay-${randomUUID()}`;
      const { code } = await settleOrder(order.id, session, { incoming: { _id: payId, id: payId, provider: 'sepay', txnRef: transfer.id, amount: transfer.amount, transactionNo: transfer.transactionNo, content: transfer.hint, confirmedBy: actorId } });
      result = { id, orderCode, result: code };
    });
  } finally { await session.endSession(); }
  return result;
}

async function ignore({ id, body, actorId }) {
  v.object(body, ['reason']);
  const reason = v.text(body.reason ?? '', 'Lý do', 3, 200);
  const done = await col().updateOne({ id, status: 'open' }, { $set: { status: 'ignored', reason, ...closing(actorId, new Date()) } });
  if (!done.modifiedCount) throw handled();
  return { id, status: 'ignored' };
}

module.exports = { remember, exists, list, matchToOrder, ignore, hintOf };
