// Voucher: script gia hạn trên database thật.
const { before, after, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const h = require('./helpers/app.cjs');
const { toVoucher } = require('../scripts/seed-vouchers');
const extend = require('../scripts/extend-vouchers');
const { hostOf } = require('../scripts/lib/voucher-changes');
const samples = require('../../frontend/public/data/vouchers.json');
const { col } = h;
const quiet = () => {};
let dir;

before(async () => { await h.start(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-voucher-')); });
after(async () => { await h.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const all = async () => new Map((await col('vouchers').find({}).toArray()).map(v => [v.code, v]));

test('Gia hạn voucher mẫu', async t => {
  beforeEach(async () => {
    await col('vouchers').deleteMany({});
    // Như bản thật trước ngày 29/12/2026: mọi mã mẫu hết hạn 31/12/2026.
    await col('vouchers').insertMany(samples.map(v => ({ ...toVoucher(v, '2026-11-01T00:00:00.000Z'), endDate: extend.OLD_END })));
    await col('vouchers').updateOne({ code: 'SAVE30K' }, { $set: { usedCount: 7 } });
    await col('vouchers').updateOne({ code: 'FRUIT5' }, { $set: { isActive: false } });
    await col('vouchers').updateOne({ code: 'MIX50K' }, { $set: { endDate: extend.NEW_END } }); // admin đã tự sửa tay
    const { _id, ...own } = (await all()).get('FREESHIP');
    await col('vouchers').insertOne({ ...own, _id: 'v-tet', id: 'v-tet', code: 'TET2027' });
  });
  const file = name => path.join(dir, `${name}.json`);

  await t.test('mặc định chỉ xem, in máy chủ nhưng không in tài khoản và mật khẩu', async () => {
    const lines = [];
    const r = await extend.run({ uri: 'mongodb+srv://huy:mat@khau@cum0.abc.mongodb.net/?retryWrites=true', file: file('xem'), log: x => lines.push(x) });
    assert.deepEqual(r, { found: 8, changed: 0 });
    assert.equal((await all()).get('WELCOME10').endDate, extend.OLD_END);
    assert.ok(!fs.existsSync(file('xem')));
    assert.match(lines.join('\n'), /cum0\.abc\.mongodb\.net/);
    assert.doesNotMatch(lines.join('\n'), /huy|mat|khau/);
  });
  await t.test('--apply chỉ đổi mã mẫu đang bật còn đúng ngày cũ, giữ số lượt đã dùng, chạy lại không đổi thêm', async () => {
    const r = await extend.run({ apply: true, file: file('ghi'), log: quiet });
    assert.equal(r.changed, 8);
    const now = await all();
    assert.equal(now.get('SAVE30K').endDate, extend.NEW_END);
    assert.equal(now.get('SAVE30K').usedCount, 7);
    assert.equal(now.get('FRUIT5').endDate, extend.OLD_END, 'mã đã tắt giữ nguyên');
    assert.equal(now.get('TET2027').endDate, extend.OLD_END, 'mã admin tạo giữ nguyên');
    assert.equal((await extend.run({ apply: true, file: file('ghi-lai'), log: quiet })).changed, 0);
  });
  await t.test('--undo chỉ trả lại mã do lệnh đổi và còn đúng ngày mới; mã admin sửa tay không bị kéo về', async () => {
    const { file: saved } = await extend.run({ apply: true, file: file('tra-lai'), log: quiet });
    await col('vouchers').updateOne({ code: 'VEGGIE10' }, { $set: { endDate: '2027-02-28' } });
    assert.equal((await extend.run({ undo: saved, log: quiet })).changed, 0, 'chưa có --apply thì chỉ xem');
    assert.equal((await extend.run({ undo: saved, apply: true, log: quiet })).changed, 7);
    const now = await all();
    assert.equal(now.get('WELCOME10').endDate, extend.OLD_END);
    assert.equal(now.get('MIX50K').endDate, extend.NEW_END, 'admin sửa trước khi chạy lệnh');
    assert.equal(now.get('VEGGIE10').endDate, '2027-02-28', 'admin sửa sau khi chạy lệnh');
  });
  await t.test('file trả lại của database khác thì từ chối', async () => {
    const { file: saved } = await extend.run({ apply: true, file: file('khac'), log: quiet });
    await assert.rejects(extend.run({ undo: saved, apply: true, uri: 'mongodb://may-khac:27017', log: quiet }), /không phải database đang nối/);
    assert.equal((await all()).get('WELCOME10').endDate, extend.NEW_END);
  });
});

test('Tên máy chủ trong chuỗi kết nối', () => {
  assert.equal(hostOf('mongodb://127.0.0.1:27017/?replicaSet=rs0'), '127.0.0.1:27017');
  assert.equal(hostOf('mongodb://u:p%40x@a.net:1,b.net:2/db'), 'a.net:1,b.net:2');
});

const scope = require('../scripts/scope-vouchers');
const scopeOnly = { VEGGIE10: ['vegetables'], FRESH20: ['vegetables'], FRUIT5: ['fruits'], PROTEIN20: ['meat', 'seafood'] };

test('Voucher theo quầy', async t => {
  await col('categories').insertMany(['vegetables', 'fruits', 'meat', 'seafood', 'beverages'].map(id => ({ _id: id, id, name: { vegetables: 'Rau - Củ', fruits: 'Trái cây' }[id] ?? id, slug: id, subcategories: [], active: true })));
  await h.addProduct('bia', { category: 'beverages', price: 400000 });
  await h.addProduct('rau', { category: 'vegetables', price: 50000 });
  await h.addProduct('cam', { category: 'fruits', price: 90000 });
  const reset = async () => { await col('vouchers').deleteMany({}); await col('vouchers').insertMany(samples.map(v => toVoucher(v, '2026-11-01T00:00:00.000Z'))); };
  const quote = (c, voucherCode) => c.post('/api/checkout/quote', { voucherCode });
  const put = async (c, items) => { for (const [productId, quantity] of Object.entries(items)) assert.equal((await c.post('/api/cart/items', { productId, quantity })).status, 200); };

  await t.test('giỏ chỉ có bia: mã rau, trái cây, thịt cá đều bị từ chối khi báo giá và khi đặt đơn; kho và lượt mã không đổi', async () => {
    await reset();
    const c = await h.customer();
    await put(c, { bia: 1 });
    for (const code of Object.keys(scopeOnly)) {
      const q = await quote(c, code);
      assert.deepEqual([q.status, q.data.error?.code], [409, 'VOUCHER_NOT_APPLICABLE'], code);
      const o = await h.checkout(c, { voucherCode: code });
      assert.deepEqual([o.status, o.data.error?.code], [409, 'VOUCHER_NOT_APPLICABLE'], code);
    }
    assert.match((await quote(c, 'VEGGIE10')).data.error.message, /quầy Rau - Củ/);
    assert.equal((await col('products').findOne({ id: 'bia' })).stock, 1000);
    assert.equal(await col('voucherUsages').countDocuments({ userId: c.userId }), 0);
    assert.ok([...(await all()).values()].every(v => v.usedCount === 0));
    assert.equal((await quote(c, 'HEALTHY12')).data.discount, 40000, 'mã mọi quầy vẫn dùng được');
  });
  await t.test('giỏ trộn: chỉ giảm trên tiền món đúng quầy, đơn tối thiểu tính cả giỏ, mã tiền cố định không giảm quá tiền món được tính', async () => {
    await reset();
    const c = await h.customer();
    await put(c, { bia: 1, rau: 1 });
    assert.equal((await quote(c, 'VEGGIE10')).data.discount, 5000, '10% của 50.000, không phải của 450.000');
    const { data: o } = await h.checkout(c, { voucherCode: 'VEGGIE10' });
    assert.deepEqual([o.subtotal, o.productDiscount, o.total], [450000, 5000, 445000]);
    await col('products').updateOne({ id: 'rau' }, { $set: { price: 12000 } });
    await put(c, { bia: 1, rau: 1 });
    assert.equal((await quote(c, 'FRESH20')).data.discount, 12000);
    await put(c, { rau: 99 });
    assert.equal((await quote(c, 'FRESH20')).data.discount, 20000);
    await c.post('/api/users/me/orders/' + o.id + '/cancel');
    assert.equal((await quote(c, 'VEGGIE10')).data.discount, 30000, 'trần giảm 30.000; hủy đơn thì hoàn lượt mã');
    await col('products').updateOne({ id: 'rau' }, { $set: { price: 50000 } });
  });
  await t.test('mã cũ không có categoryIds vẫn áp dụng cho mọi món', async () => {
    await reset();
    await col('vouchers').updateOne({ code: 'VEGGIE10' }, { $unset: { categoryIds: '' } });
    const c = await h.customer();
    await put(c, { bia: 1 });
    assert.equal((await quote(c, 'VEGGIE10')).data.discount, 30000);
  });
  await t.test('admin: chọn quầy, gỡ hết quầy bằng danh sách rỗng; quầy lạ và mã phí giao kèm quầy bị từ chối', async () => {
    await reset();
    const a = await h.admin(), url = '/api/admin/vouchers/v-005';
    assert.deepEqual((await a.patch(url, { title: 'Đổi tên' })).data.categoryIds, ['vegetables'], 'không gửi thì giữ nguyên');
    assert.deepEqual((await a.patch(url, { categoryIds: [] })).data.categoryIds, []);
    const c = await h.customer();
    await put(c, { bia: 1 });
    assert.equal((await quote(c, 'VEGGIE10')).data.discount, 30000, 'đã gỡ quầy thì giảm cho mọi món');
    assert.equal((await a.patch(url, { categoryIds: ['khong-co'] })).status, 400);
    assert.equal((await a.patch('/api/admin/vouchers/v-006', { categoryIds: ['fruits'] })).status, 400);
    await a.patch(url, { categoryIds: ['fruits'] });
    assert.equal((await a.patch(url, { category: 'shipping' })).status, 400);
    const made = await a.post('/api/admin/vouchers', { code: 'CAM5', title: 'Giảm cam', category: 'product', discountType: 'percent', discountValue: 5, startDate: '2026-01-01', endDate: '2099-12-31', categoryIds: ['fruits'] });
    assert.deepEqual([made.status, made.data.categoryIds], [201, ['fruits']]);
  });
  await t.test('script: chỉ xem thì không ghi; ghi đúng 5 mã; mã admin đã đổi tên giữ nguyên; trả lại được', async () => {
    const { CHANGES } = scope, file = path.join(dir, 'theo-quay.json');
    const old = async () => {
      await reset();
      for (const c of CHANGES) await col('vouchers').updateOne({ code: c.code }, { $set: { title: c.title[0], description: c.description[0] }, $unset: { categoryIds: '' } });
    };
    await old();
    assert.deepEqual(await scope.run({ log: quiet }), { found: 5, changed: 0 });
    const before = await all();
    assert.equal((await scope.run({ apply: true, file, log: quiet })).changed, 5);
    const now = await all();
    for (const v of samples) { const { updatedAt, createdAt, _id, ...x } = now.get(v.code); for (const k of ['title', 'description', 'categoryIds']) assert.deepEqual(x[k], v[k], `${v.code} ${k} phải giống dữ liệu mẫu mới`); }
    assert.equal((await scope.run({ undo: file, apply: true, log: quiet })).changed, 5);
    for (const [code, v] of await all()) { const { updatedAt: _a, ...x } = v, { updatedAt: _b, ...y } = before.get(code); assert.deepEqual(x, y, code); }
    await old();
    await col('vouchers').updateOne({ code: 'FRUIT5' }, { $set: { title: 'Trái cây cuối tuần' } });
    assert.equal((await scope.run({ apply: true, file: path.join(dir, 'theo-quay-2.json'), log: quiet })).changed, 4);
  });
});
