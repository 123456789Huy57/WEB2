// Dùng chung cho các script sửa voucher trên database thật (vouchers:extend, vouchers:scope).
// Mặc định chỉ xem. Lúc ghi thì lưu lại một file trên máy: mã nào, giá trị cũ, giá trị mới. Chỉ những mã nằm trong file đó
// và còn đúng giá trị mới thì lệnh --undo mới trả lại, nên chỗ admin tự sửa tay không bị kéo về.
const fs = require('node:fs');
const path = require('node:path');
const env = require('../../src/config/env');
const { connectDatabase, disconnectDatabase, getDatabase } = require('../../src/config/database');

/** Tên máy chủ trong chuỗi kết nối. Bỏ tài khoản, mật khẩu và tham số. */
const hostOf = uri => String(uri).replace(/^[a-z+]+:\/\//i, '').split('@').at(-1).split(/[/?]/)[0];
const vouchers = () => getDatabase().collection('vouchers');
const show = values => Object.entries(values).map(([k, x]) => `${k}: ${x === null ? '(không có)' : Array.isArray(x) ? x.join(', ') : x}`).join(' · ');

/** null nghĩa là voucher không có trường đó: ghi null thì bỏ trường đi. */
function patch(values, now) {
  const set = { updatedAt: now }, unset = {};
  for (const [k, x] of Object.entries(values)) if (x === null) unset[k] = ''; else set[k] = x;
  return { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) };
}

const defaultFile = name => path.join(process.cwd(), `voucher-${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);

/**
 * `plan`: hàm trả về [{ id, code, before, after }]. Mỗi mã chỉ được ghi khi vẫn đúng như `before` (và `guard`) tại lúc ghi.
 * `undo`: đường dẫn file đã lưu ở lần --apply.
 */
async function runChanges({ name, plan, guard = {}, apply = false, undo, uri = env.mongodbUri, file = defaultFile(name), log = console.log }) {
  const target = { host: hostOf(uri), database: getDatabase().databaseName };
  log(`Máy chủ: ${target.host}`);
  log(`Database: ${target.database}`);
  let rows;
  if (undo) {
    const saved = JSON.parse(fs.readFileSync(undo, 'utf8'));
    if (saved.name !== name) throw new Error(`File này của lệnh khác (${saved.name}).`);
    if (saved.host !== target.host || saved.database !== target.database) throw new Error(`File này ghi cho ${saved.host}/${saved.database}, không phải database đang nối. Không sửa gì.`);
    rows = saved.changes.filter(c => c.done).map(c => ({ id: c.id, code: c.code, before: c.after, after: c.before }));
    const unsure = saved.changes.filter(c => !c.done);
    if (unsure.length) log(`Lần trước dừng giữa chừng, tự xem lại các mã: ${unsure.map(c => c.code).join(', ')}`);
  } else rows = await plan(vouchers());
  log(`${undo ? 'Trả lại' : 'Sẽ đổi'} ${rows.length} mã:`);
  for (const r of rows) log(`   ${r.code}  [${show(r.before)}] -> [${show(r.after)}]`);
  if (!apply) { log('Chưa ghi gì. Thêm --apply để ghi vào database.'); return { found: rows.length, changed: 0 }; }
  if (!rows.length) return { found: 0, changed: 0 };

  const record = { name, ...target, at: new Date().toISOString(), changes: rows.map(r => ({ ...r, done: false })) };
  const save = () => { if (!undo) fs.writeFileSync(file, JSON.stringify(record, null, 2)); };
  save(); // ghi được file rồi mới đụng tới database
  let changed = 0;
  for (const [i, r] of rows.entries()) {
    const done = await vouchers().updateOne({ id: r.id, ...(undo ? {} : guard), ...r.before }, patch(r.after, new Date().toISOString()));
    if (done.modifiedCount) { changed += 1; record.changes[i].done = true; save(); }
    else log(`   ${r.code}: vừa được sửa ở chỗ khác, giữ nguyên.`);
  }
  log(`Đã ghi ${changed} mã.`);
  if (!undo) log(`Muốn trả lại: thêm --undo "${file}" (xem trước, rồi thêm --apply).`);
  return { found: rows.length, changed, file: undo ? undefined : file };
}

/** Phần chạy từ dòng lệnh, giống nhau cho mọi script. */
function cli(run) {
  const args = process.argv.slice(2), at = args.indexOf('--undo');
  (async () => {
    if (!env.mongodbUri) throw new Error('Chưa có MONGODB_URI trong backend/.env.');
    if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith('--'))) throw new Error('--undo cần đường dẫn file đã lưu lúc --apply.');
    await connectDatabase(env.mongodbUri, env.mongodbDb);
    await run({ apply: args.includes('--apply'), undo: at >= 0 ? args[at + 1] : undefined });
  })().catch(error => {
    // Lỗi của MongoDB có thể kèm chuỗi kết nối nên chỉ in tên lỗi.
    console.error('LỖI:', error.name.startsWith('Mongo') ? error.codeName || error.name : error.message);
    process.exitCode = 1;
  }).finally(disconnectDatabase);
}
module.exports = { runChanges, cli, hostOf };
