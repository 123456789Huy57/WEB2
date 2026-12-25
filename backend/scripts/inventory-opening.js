// Mở sổ kho cho hàng có trước khi có sổ: thêm một dòng bằng tồn hiện tại trừ tổng sổ, không đổi số tồn.
// Web chạy đúng cả khi chưa chạy script. Chạy lại không ghi thêm; hàng thêm sau bằng db:setup hoặc db:sync thì chạy lại là đủ.
//   npm run inventory:open              chỉ xem, không ghi
//   npm run inventory:open -- --apply   ghi vào database (mỗi sản phẩm một transaction)
//   Trả lại như cũ: db.inventoryMovements.deleteMany({ operationId: /^opening:/ })
const env = require('../src/config/env');
const { connectDatabase, disconnectDatabase, getDatabase } = require('../src/config/database');
const ledger = require('../src/modules/inventory/ledger');

async function run({ apply = false, log = console.log } = {}) {
  const { products, notOpened, mismatched } = await ledger.check();
  // Hàng lệch mà chưa từng mở sổ (số tồn bị sửa thẳng trong database) cũng được chốt một lần, nhưng in riêng để người chạy xem lại.
  const unclear = mismatched.filter(p => !p.opened), todo = [...notOpened, ...unclear];
  const line = p => log(`   ${p.name.slice(0, 40)}: tồn ${p.stock}, sổ ${p.ledger}, chênh ${Math.round((p.stock - p.ledger) * 1000) / 1000}`);
  log(`Database: ${getDatabase().databaseName}`);
  log(`Sản phẩm: ${products}. Chưa mở sổ: ${notOpened.length}`);
  if (!apply) notOpened.slice(0, 5).forEach(line);
  if (unclear.length) { log(`Chênh chưa rõ lý do, xem lại trước khi ghi: ${unclear.length}`); unclear.forEach(line); }
  if (!apply) { log('Chưa ghi gì. Thêm --apply để ghi vào database.'); return { found: todo.length, opened: 0 }; }
  let opened = 0;
  for (const p of todo) if (await ledger.open(p.id)) opened++;
  log(`Đã mở sổ ${opened} sản phẩm.`);
  return { found: todo.length, opened };
}

if (require.main === module) {
  (async () => {
    if (!env.mongodbUri) throw new Error('Chưa có MONGODB_URI trong backend/.env.');
    await connectDatabase(env.mongodbUri, env.mongodbDb);
    await run({ apply: process.argv.includes('--apply') });
  })().catch(error => { console.error('LỖI:', error.codeName || error.name); process.exitCode = 1; }).finally(disconnectDatabase);
}
module.exports = { run };
