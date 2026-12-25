// Hàm kiểm tổng tiền, chạy sau mỗi test của money.integration.cjs: mỗi đồng SePay báo về phải nằm ở đúng một chỗ.
const assert = require('node:assert/strict');
const { col } = require('./app.cjs');
const total = rows => rows.reduce((s, r) => s + r.amount, 0);

/** `sent`: Map txnRef → số tiền của mọi thông báo hợp lệ đã gửi cho các đơn hoặc có dấu hiệu là tiền của đơn. */
async function checkMoney(sent) {
  const payments = await col('payments').find({}).toArray(), transfers = await col('unmatchedTransfers').find({}).toArray();
  for (const [ref, amount] of sent) {
    const rows = payments.filter(p => p.txnRef === ref || p.txnRef === `${ref}-DU`);
    const waiting = transfers.filter(t => t.id === ref && t.status !== 'matched');
    assert.equal(total(rows) + total(waiting), amount, `${ref}: tiền nhận phải bằng tổng các dòng đã ghi`);
  }
  for (const o of await col('orders').find({}).toArray()) {
    const rows = payments.filter(p => p.orderId === o.id && p.status !== 'pending');
    if (!rows.length) continue;
    const pick = f => total(rows.filter(f));
    const paid = pick(r => r.status === 'paid'), partial = pick(r => r.status === 'failed' && r.responseCode === 'UNDERPAID');
    const back = pick(r => r.status === 'refund_required'), refunded = pick(r => r.status === 'refunded');
    const manual = pick(r => r.provider === 'manual'), twin = pick(r => r.responseCode === 'MANUAL_FIRST');
    const sepay = pick(r => r.provider === 'sepay');
    // Tiền thật = SePay báo + phần admin xác nhận tay mà SePay chưa báo.
    assert.equal(paid + partial + back + refunded, sepay + manual - twin, `${o.orderCode}: tổng các phần phải bằng tiền thật`);
    if (o.status === 'cancelled') assert.equal(paid + partial, 0, `${o.orderCode}: đơn đã hủy thì mọi khoản phải cần hoàn hoặc đã hoàn`);
    else if (o.paymentStatus === 'paid' && paid) assert.equal(paid, o.total, `${o.orderCode}: đơn đã thanh toán thì tiền tính vào đơn bằng tổng đơn`);
    else if (o.paymentStatus === 'unpaid') { assert.equal(paid, 0); assert.ok(partial < o.total, `${o.orderCode}: đã đủ tiền mà đơn vẫn chưa thanh toán`); }
    if (o.settleSeq) assert.deepEqual([o.amountReceived, o.refundDue], [paid + partial, back], `${o.orderCode}: số ghi lại trên đơn phải khớp các dòng`);
  }
}
module.exports = { checkMoney };
