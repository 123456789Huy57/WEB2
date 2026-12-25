// So tồn kho với tổng sổ kho của từng sản phẩm. Chỉ đọc. Có sản phẩm lệch thì trả mã thoát 1.
//   npm run check:stock
const env = require('../src/config/env');
const { connectDatabase, disconnectDatabase, getDatabase } = require('../src/config/database');
const { check } = require('../src/modules/inventory/ledger');

(async () => {
  if (!env.mongodbUri) throw new Error('Chưa có MONGODB_URI trong backend/.env.');
  await connectDatabase(env.mongodbUri, env.mongodbDb);
  const r = await check(), line = p => console.log(`   ${p.name.slice(0, 50)} (${p.id}): tồn ${p.stock}, sổ ${p.ledger}`);
  console.log(`Database: ${getDatabase().databaseName}`);
  console.log(`Khớp: ${r.matched}/${r.products} sản phẩm`);
  console.log(`Lệch: ${r.mismatched.length}`);
  r.mismatched.forEach(line);
  console.log(`Chưa mở sổ: ${r.notOpened.length}${r.notOpened.length ? ' (chạy npm run inventory:open để xem, thêm -- --apply để ghi)' : ''}`);
  r.notOpened.slice(0, 5).forEach(line);
  if (r.mismatched.length) process.exitCode = 1;
})().catch(error => { console.error('LỖI:', error.codeName || error.name); process.exitCode = 1; }).finally(disconnectDatabase);
