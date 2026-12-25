// Thêm trường tìm kiếm không dấu (searchText) và giờ phải giao (slotStart) cho đơn tạo từ bản cũ.
// Web chạy đúng cả khi chưa chạy: đơn thiếu trường thì tìm theo cách cũ và xếp theo giờ đặt.
//   npm run backfill:orders              chỉ xem, không ghi
//   npm run backfill:orders -- --apply   ghi vào database (theo lô 500, bỏ qua đơn đã có)
//   Trả lại như cũ: db.orders.updateMany({}, { $unset: { searchText: "", slotStart: "" } })
const env = require('../src/config/env');
const { connectDatabase, disconnectDatabase, getDatabase } = require('../src/config/database');
const { searchTextOf } = require('../src/modules/orders/orders.service');

const BATCH = 500;
/** "Thứ Bảy 14/11 · 9:00–11:00" → giờ bắt đầu. Đơn cũ chỉ lưu ngày/tháng nên năm lấy theo ngày đặt (khung giao cách ngày đặt tối đa một ngày). */
function slotStartOf(order) {
  const m = /(\d{2})\/(\d{2}) · (\d{1,2}):00–/.exec(order.customer?.slot || '');
  if (!m) return null;
  const placed = Date.parse(order.createdAt);
  for (const year of [0, 1].map(n => new Date(placed + 7 * 3600000).getUTCFullYear() + n)) {
    const at = Date.parse(`${year}-${m[2]}-${m[1]}T${m[3].padStart(2, '0')}:00:00+07:00`);
    if (at > placed - 86400000 && at < placed + 3 * 86400000) return new Date(at).toISOString();
  }
  return null;
}

async function run({ apply = false, log = console.log } = {}) {
  const orders = getDatabase().collection('orders'), missing = { searchText: { $exists: false } };
  const found = await orders.countDocuments(missing);
  log(`Database: ${getDatabase().databaseName}`);
  log(`Đơn chưa có trường tìm kiếm: ${found}`);
  const projection = { id: 1, orderCode: 1, customer: 1, createdAt: 1, slotStart: 1 };
  const patch = o => { const slotStart = o.slotStart ?? slotStartOf(o); return { searchText: searchTextOf(o), ...(slotStart ? { slotStart } : {}) }; };
  if (!apply) {
    for (const o of await orders.find(missing, { projection }).limit(5).toArray()) log(`   ${o.orderCode.slice(0, 11)}…  giờ giao ${patch(o).slotStart ?? 'không rõ, xếp theo giờ đặt'}`);
    log('Chưa ghi gì. Thêm --apply để ghi vào database.');
    return { found, changed: 0 };
  }
  let changed = 0;
  for (;;) {
    const batch = await orders.find(missing, { projection }).limit(BATCH).toArray();
    if (!batch.length) break;
    const r = await orders.bulkWrite(batch.map(o => ({ updateOne: { filter: { _id: o._id, ...missing }, update: { $set: patch(o) } } })), { ordered: false });
    changed += r.modifiedCount;
    log(`   đã ghi ${changed}/${found}`);
  }
  return { found, changed };
}

if (require.main === module) {
  (async () => {
    if (!env.mongodbUri) throw new Error('Chưa có MONGODB_URI trong backend/.env.');
    await connectDatabase(env.mongodbUri, env.mongodbDb);
    await run({ apply: process.argv.includes('--apply') });
  })().catch(error => { console.error('LỖI:', error.codeName || error.name); process.exitCode = 1; }).finally(disconnectDatabase);
}
module.exports = { run, slotStartOf };
