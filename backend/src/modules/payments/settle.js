// Chốt tiền của một đơn. Mọi luồng tiền chuyển khoản đi qua settleOrder: webhook SePay, gán khoản chưa khớp,
// admin xác nhận tay, hủy đơn và lượt quét quá hạn.
//
// Nguồn đúng là các dòng trong `payments`. `orders.amountReceived` và `orders.refundDue` chỉ là số ghi lại để hiển thị,
// nên đơn cũ thiếu hai trường này, hoặc có khoản do bản cũ ghi, vẫn được cộng đủ.
//
// Ý nghĩa các dòng:
//   paid                          tiền đã tính vào đơn (FULL: trả một lần, PARTIAL: cộng từ nhiều khoản)
//   failed + UNDERPAID            tiền đã nhận nhưng đơn chưa đủ (giữ trạng thái "failed" để bản cũ đọc được)
//   failed + MANUAL_FIRST         SePay báo lại đúng khoản admin đã xác nhận tay, không phải tiền mới
//   refund_required / refunded    cần hoàn / đã hoàn
// Khoản chuyển thừa tách làm hai dòng: dòng gốc giữ phần tính vào đơn, dòng "<txnRef>-DU" giữ phần thừa.
// Tổng hai dòng luôn bằng số tiền nhận (transferAmount).
const { randomUUID } = require('node:crypto');
const { getDatabase } = require('../../config/database');
const { PARTIAL_EXTEND_MINUTES } = require('../../config/commerce');

const payments = () => getDatabase().collection('payments');
const orders = () => getDatabase().collection('orders');
const sum = rows => rows.reduce((total, r) => total + r.amount, 0);
const isPartial = r => r.status === 'failed' && r.responseCode === 'UNDERPAID';
const isCounted = r => (r.status === 'paid' && r.responseCode !== 'MANUAL_FIRST') || isPartial(r);

/** Tiền đã nhận và đang tính cho đơn, tính từ các dòng giao dịch. */
const receivedOf = rows => sum(rows.filter(isCounted));
const receivedFor = async orderId => receivedOf(await payments().find({ orderId }).toArray());

/** Giữ `keep` đồng ở dòng gốc, phần còn lại sang dòng "-DU" để hoàn. */
async function splitExcess(row, keep, keepFields, { session, now }) {
  await payments().updateOne({ _id: row._id }, { $set: { ...keepFields, amount: keep, transferAmount: row.transferAmount ?? row.amount, updatedAt: now } }, { session });
  const { _id, id, paidAt, responseCode, migratedAt, ...rest } = row;
  const excessId = `pay-${randomUUID()}`;
  await payments().insertOne({ ...rest, _id: excessId, id: excessId, txnRef: `${row.txnRef}-DU`, amount: row.amount - keep, transferAmount: undefined, status: 'refund_required', responseCode: 'OVERPAID', createdAt: now, updatedAt: now }, { session, ignoreUndefined: true });
}

/** Khoản SePay vừa về: xem trạng thái đơn trước, so số tiền sau. Trả về mã kết quả và trạng thái của dòng mới. */
function classify(order, rows, amount) {
  if (order.status === 'cancelled' || order.paymentStatus === 'refunded') return { code: 'REFUND_REQUIRED', status: 'refund_required' };
  if (order.paymentStatus === 'paid') {
    const manual = rows.find(r => r.provider === 'manual' && r.status === 'paid');
    const matched = rows.some(r => r.provider === 'sepay' && r.responseCode === 'MANUAL_FIRST');
    if (!manual || matched) return { code: 'REFUND_REQUIRED', status: 'refund_required' };
    if (amount >= manual.amount) return { code: 'ALREADY_PAID', status: 'failed', responseCode: 'MANUAL_FIRST', keep: manual.amount };
    // Ít hơn số admin đã xác nhận: không chắc là cùng khoản, đưa vào danh sách để admin kiểm tra trước khi hoàn.
    return { code: 'REFUND_REQUIRED', status: 'refund_required', responseCode: 'MANUAL_MISMATCH' };
  }
  // Đơn COD, VNPay chỉ nhận khi đủ một lần; đơn chuyển khoản thì được cộng dồn.
  if (order.paymentMethod !== 'bank' && amount < order.total) return { code: 'REFUND_REQUIRED', status: 'refund_required' };
  return { code: 'UNDERPAID', status: 'failed', responseCode: 'UNDERPAID' };
}

/** Các khoản lẻ đủ tiền thì chuyển thành "paid" theo thứ tự nhận; phần vượt tổng đơn đưa vào danh sách hoàn. */
async function allocate(order, rows, ctx) {
  const { session, now } = ctx;
  const open = rows.filter(isPartial).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  let need = order.total - sum(rows.filter(r => r.status === 'paid' && r.responseCode !== 'MANUAL_FIRST'));
  if (!open.length || sum(open) < need) return need <= 0;
  const responseCode = open.length > 1 ? 'PARTIAL' : 'FULL';
  for (const row of open) {
    const keep = Math.min(row.amount, Math.max(0, need));
    need -= keep;
    if (!keep) await payments().updateOne({ _id: row._id }, { $set: { status: 'refund_required', responseCode: 'OVERPAID', updatedAt: now } }, { session });
    else if (keep < row.amount) await splitExcess(row, keep, { status: 'paid', responseCode, paidAt: now }, ctx);
    else await payments().updateOne({ _id: row._id }, { $set: { status: 'paid', responseCode, paidAt: now, updatedAt: now } }, { session });
  }
  return true;
}

/** Đơn đã hủy: mọi đồng đang tính cho đơn chuyển sang cần hoàn. Dòng trùng với xác nhận tay không hoàn lần nữa. */
async function releaseAll(rows, ctx) {
  const { session, now } = ctx;
  const manual = rows.find(r => r.provider === 'manual' && r.status === 'paid');
  for (const row of rows) {
    if (row.status === 'paid' && row.responseCode === 'MANUAL_FIRST') { // bản cũ ghi khoản trùng này là "paid"
      const keep = Math.min(row.amount, manual?.amount ?? row.amount);
      if (keep < row.amount) await splitExcess(row, keep, { status: 'failed' }, ctx);
      else await payments().updateOne({ _id: row._id }, { $set: { status: 'failed', updatedAt: now } }, { session });
    } else if (isCounted(row)) {
      await payments().updateOne({ _id: row._id }, { $set: { status: 'refund_required', updatedAt: now } }, { session });
    }
  }
}

/** Ghi lại số đã nhận và số cần hoàn vào đơn (chỉ để hiển thị). */
async function recordMoney(orderId, session, extra = {}) {
  const rows = await payments().find({ orderId }, { session }).toArray();
  const amountReceived = receivedOf(rows), refundDue = sum(rows.filter(r => r.status === 'refund_required'));
  return orders().findOneAndUpdate({ id: orderId }, { $set: { amountReceived, refundDue, ...extra } }, { session, returnDocument: 'after' });
}

/**
 * Gọi trong transaction. `incoming`: khoản tiền mới (chưa có status), `manualBy`: admin xác nhận đã nhận phần còn thiếu.
 * Bước đầu tiên LUÔN ghi vào đơn: hai khoản về cùng lúc sẽ xung đột ghi, một bên chạy lại và thấy khoản của bên kia.
 */
async function settleOrder(orderId, session, { incoming, manualBy, now = new Date().toISOString() } = {}) {
  const ctx = { session, now };
  const order = await orders().findOneAndUpdate({ id: orderId }, { $inc: { settleSeq: 1 } }, { session, returnDocument: 'after' });
  if (!order) return { code: 'NOT_FOUND', order: null };
  const load = () => payments().find({ orderId }, { session }).toArray();
  let rows = await load(), code = 'NONE';
  const extra = {};

  if (incoming) {
    const { keep, ...result } = classify(order, rows, incoming.amount);
    code = result.code;
    const row = { ...incoming, orderId, orderCode: order.orderCode, userId: order.userId, transferAmount: incoming.amount, status: result.status, ...(result.responseCode ? { responseCode: result.responseCode } : {}), createdAt: now, updatedAt: now };
    await payments().insertOne(row, { session });
    if (keep < incoming.amount) await splitExcess(row, keep, {}, ctx);
    rows = await load();
  }
  if (order.status === 'cancelled') {
    await releaseAll(rows, ctx);
  } else if (order.paymentStatus === 'unpaid') {
    if (manualBy) {
      const missing = order.total - receivedOf(rows);
      if (missing > 0) {
        const id = `pay-${randomUUID()}`;
        await payments().insertOne({ _id: id, id, orderId, orderCode: order.orderCode, userId: order.userId, provider: 'manual', txnRef: `MANUAL${orderId}`, amount: missing, status: 'paid', paidAt: now, confirmedBy: manualBy, createdAt: now, updatedAt: now }, { session });
        rows = await load();
      }
    }
    if (rows.some(isCounted) && await allocate(order, rows, ctx)) {
      code = 'PAID';
      Object.assign(extra, { paymentStatus: 'paid', paidAt: now, updatedAt: now });
    } else if (code === 'UNDERPAID' && !order.paymentExtendedAt) {
      // Khách đang chuyển nốt: gia hạn một lần duy nhất để đơn không bị hủy giữa chừng.
      const until = new Date(Date.parse(now) + PARTIAL_EXTEND_MINUTES * 60000).toISOString();
      Object.assign(extra, { paymentExtendedAt: now, updatedAt: now, ...(until > (order.paymentDueAt || '') ? { paymentDueAt: until } : {}) });
    }
  }
  return { code, order: await recordMoney(orderId, session, extra) };
}

module.exports = { settleOrder, recordMoney, receivedFor, receivedOf, isPartial };
