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
