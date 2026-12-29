// Gia hạn các voucher mẫu hết hạn ngày 31/12/2026. Thêm ngày 29/12/2026.
//   npm run vouchers:extend                            chỉ xem, không ghi
//   npm run vouchers:extend -- --apply                 ghi, và lưu một file để trả lại được
//   npm run vouchers:extend -- --undo <file>           xem trước việc trả lại (thêm --apply để ghi)
// Chỉ đổi mã trong bộ mẫu, đang bật và còn đúng ngày cũ. Mã admin tạo, đã tắt hoặc đã sửa ngày thì giữ nguyên.
// Không đụng tới số lượt đã dùng. Sửa vouchers.json rồi chạy db:setup không gia hạn được: lệnh đó chỉ thêm mã còn thiếu.
const { runChanges, cli } = require('./lib/voucher-changes');
const samples = require('../../frontend/public/data/vouchers.json');

const OLD_END = '2026-12-31', NEW_END = '2027-03-31';
const GUARD = { isActive: true };

async function plan(vouchers) {
  const found = await vouchers.find({ id: { $in: samples.map(v => v.id) }, ...GUARD, endDate: OLD_END }).sort({ code: 1 }).toArray();
  return found.map(v => ({ id: v.id, code: v.code, before: { endDate: OLD_END }, after: { endDate: NEW_END } }));
}
const run = options => runChanges({ name: 'gia-han', plan, guard: GUARD, ...options });

if (require.main === module) cli(run);
module.exports = { run, OLD_END, NEW_END };
