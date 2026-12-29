// Giới hạn voucher mẫu theo đúng quầy ghi trong tên mã. Thêm ngày 29/12/2026.
//   npm run vouchers:scope                            chỉ xem, không ghi
//   npm run vouchers:scope -- --apply                 ghi, và lưu một file để trả lại được
//   npm run vouchers:scope -- --undo <file>           xem trước việc trả lại (thêm --apply để ghi)
// Chạy sau khi backend mới đã deploy: backend cũ không đọc categoryIds nên vẫn giảm cho mọi món.
// Chỉ đổi mã còn đúng tên và mô tả của bộ mẫu và chưa chọn quầy. Mã admin đã sửa thì giữ nguyên.
const { runChanges, cli } = require('./lib/voucher-changes');

/** Tên, mô tả cũ → mới. Nấm khô nằm ở quầy Gạo - Ngũ cốc nên tên mã ghi đúng tên quầy, không ghi "rau củ, nấm". */
const CHANGES = [
  { code: 'VEGGIE10', title: ['Giảm 10% món chay', 'Giảm 10% quầy Rau - Củ'], description: ['Áp dụng cho đơn hàng từ 120.000đ.', 'Giảm trên tiền các món quầy Rau - Củ, đơn từ 120.000đ.'], categoryIds: ['vegetables'] },
  { code: 'FRESH20', title: ['Giảm 20K rau củ', 'Giảm 20K rau củ'], description: ['Áp dụng cho đơn hàng từ 150.000đ.', 'Giảm trên tiền các món quầy Rau - Củ, đơn từ 150.000đ.'], categoryIds: ['vegetables'] },
  { code: 'FRUIT5', title: ['Giảm 5% trái cây', 'Giảm 5% trái cây'], description: ['Áp dụng cho đơn từ 80.000đ.', 'Giảm trên tiền các món quầy Trái cây, đơn từ 80.000đ.'], categoryIds: ['fruits'] },
  { code: 'PROTEIN20', title: ['Giảm 20% high protein', 'Giảm 20% thịt, hải sản'], description: ['Áp dụng cho đơn từ 200.000đ.', 'Giảm trên tiền các món quầy Thịt và Hải sản, đơn từ 200.000đ.'], categoryIds: ['meat', 'seafood'] },
  // Giỏ không ghi món nào được thêm từ Meal Planner, nên mã này áp dụng cho mọi quầy và tên phải nói đúng như vậy.
  { code: 'HEALTHY12', title: ['Giảm 12% meal planner', 'Giảm 12% tiền hàng'], description: ['Áp dụng cho đơn hàng từ 200.000đ.', 'Áp dụng cho mọi quầy, đơn từ 200.000đ.'], categoryIds: null },
];

async function plan(vouchers) {
  const rows = [];
  for (const c of CHANGES) {
    const before = { title: c.title[0], description: c.description[0], categoryIds: null };
    const v = await vouchers.findOne({ code: c.code, ...before }); // null: chưa có trường này
    if (v) rows.push({ id: v.id, code: c.code, before, after: { title: c.title[1], description: c.description[1], categoryIds: c.categoryIds } });
  }
  return rows;
}
const run = options => runChanges({ name: 'theo-quay', plan, ...options });

if (require.main === module) cli(run);
module.exports = { run, CHANGES };
