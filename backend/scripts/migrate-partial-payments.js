// Khoản chuyển thiếu của đơn đã hủy: bản cũ để ở trạng thái "failed" nên không màn hình nào nhắc hoàn tiền.
// Script chuyển các khoản đó sang "cần hoàn tiền". Chạy lại không đổi thêm. Web chạy đúng cả khi chưa chạy script.
//   npm run migrate:payments                    chỉ xem, không ghi
//   npm run migrate:payments -- --apply         ghi vào database
//   npm run migrate:payments -- --undo          xem trước việc trả lại như cũ (thêm --apply để ghi)
// Khi deploy: chạy sau khi server bản cũ đã tắt, rồi chạy lại một lần sau 35 phút vì SePay có thể gửi lại trong khoảng 33 phút.
const env = require('../src/config/env');
const { connectDatabase, disconnectDatabase, getDatabase, getMongoClient } = require('../src/config/database');
const { recordMoney } = require('../src/modules/payments/settle');

const col = name => getDatabase().collection(name);
const mask = p => ({ orderCode: `${p.orderCode?.slice(0, 11)}…`, amount: p.amount, createdAt: p.createdAt });
const PARTIAL = { status: 'failed', responseCode: 'UNDERPAID' };
const withOrder = (match, orderMatch) => col('payments').aggregate([
  { $match: match },
  { $lookup: { from: 'orders', localField: 'orderId', foreignField: 'id', as: 'o', pipeline: [{ $project: { status: 1, paymentStatus: 1, total: 1 } }] } },
  { $match: orderMatch },
]).toArray();

/** Các ca chỉ báo để người xem lại, script không tự sửa vì cần đối chiếu với sao kê ngân hàng. */
async function suspicious() {
  const paidOrder = await withOrder(PARTIAL, { 'o.paymentStatus': 'paid', 'o.status': { $ne: 'cancelled' } });
  const twins = await col('payments').find({ status: { $in: ['paid', 'refund_required'] }, responseCode: 'MANUAL_FIRST' }).toArray();
  const over = (await withOrder({ provider: 'sepay', status: 'paid', responseCode: { $ne: 'MANUAL_FIRST' }, transferAmount: { $exists: false } }, { o: { $ne: [] } })).filter(p => p.amount > p.o[0].total);
  return [['khoản thiếu nằm ở đơn đã trả đủ', paidOrder], ['SePay báo lại khoản đã xác nhận tay', twins], ['khoản chuyển thừa chưa tách', over]];
}

async function run({ apply = false, undo = false, log = console.log } = {}) {
  const now = new Date().toISOString();
  const rows = undo
    ? await col('payments').find({ migratedAt: { $exists: true }, status: 'refund_required' }).toArray()
    : await withOrder(PARTIAL, { 'o.status': 'cancelled' });
  log(`Database: ${getDatabase().databaseName}`);
  log(`${undo ? 'Trả lại trạng thái cũ' : 'Chuyển sang cần hoàn tiền'}: ${rows.length} khoản, tổng ${rows.reduce((s, p) => s + p.amount, 0).toLocaleString('vi-VN')} đ`);
  rows.slice(0, 5).forEach(p => log('  ', JSON.stringify(mask(p))));
  let changed = 0;
  if (apply) {
    for (const p of rows) {
      const session = getMongoClient().startSession();
      try {
        await session.withTransaction(async () => {
          const order = await col('orders').findOne({ id: p.orderId, status: 'cancelled' }, { session });
          if (!order) return;
          const r = undo
            ? await col('payments').updateOne({ _id: p._id, migratedAt: { $exists: true }, status: 'refund_required' }, { $set: { status: 'failed', updatedAt: now }, $unset: { migratedAt: '' } }, { session })
            : await col('payments').updateOne({ _id: p._id, ...PARTIAL }, { $set: { status: 'refund_required', migratedAt: now, updatedAt: now } }, { session });
          if (r.modifiedCount) { await recordMoney(p.orderId, session); changed += 1; }
        });
      } finally { await session.endSession(); }
    }
    log(`Đã ghi ${changed} khoản.`);
  } else log('Chưa ghi gì. Thêm --apply để ghi vào database.');
  if (!undo) for (const [label, list] of await suspicious()) {
    log(`Cần xem lại bằng tay, ${label}: ${list.length}`);
    list.slice(0, 5).forEach(p => log('  ', JSON.stringify(mask(p))));
  }
  return { found: rows.length, changed };
}

if (require.main === module) {
  (async () => {
    if (!env.mongodbUri) throw new Error('Chưa có MONGODB_URI trong backend/.env.');
    await connectDatabase(env.mongodbUri, env.mongodbDb);
    await run({ apply: process.argv.includes('--apply'), undo: process.argv.includes('--undo') });
  })().catch(error => { console.error('LỖI:', error.codeName || error.name); process.exitCode = 1; }).finally(disconnectDatabase);
}
module.exports = { run };
