// Sổ kho: lịch sử một sản phẩm, lý do chỉnh tay, đối chiếu tồn với sổ, mở sổ cho hàng có trước khi có sổ.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const app = require('./helpers/app.cjs');
const { col, step, advance, placeOrder } = app;
const { check, open } = require('../src/modules/inventory/ledger');
const { takeForOrder } = require('../src/modules/inventory/inventory.service');
const opening = require('../scripts/inventory-opening');
let admin, c;
const stock = async id => (await col('products').findOne({ id })).stock;
const sum = async id => (await col('inventoryMovements').find({ productId: id }).toArray()).reduce((s, m) => s + m.quantityDelta, 0);
const adjust = (id, body, key = randomUUID()) => admin.post(`/api/admin/inventory/${id}/adjustments`, body, { 'Idempotency-Key': key });
const history = async (id, query = '') => (await admin.get(`/api/admin/inventory/${id}/movements${query}`)).data;
const silent = { log: () => {} };

before(async () => { await app.start(); await app.addProduct('p-a', { stock: 50 }); await app.addProduct('p-moi', { stock: 0 }); admin = await app.admin(); c = await app.customer('Trần Khách'); });
after(app.stop);

test('Lý do chỉnh tay: đúng chiều, không bắt buộc, gửi lại không ghi hai lần', async () => {
  for (const [body, status] of [[{ quantityDelta: 5, reasonCode: 'nhap_hang' }, 200], [{ quantityDelta: -5, reasonCode: 'nhap_hang' }, 400], [{ quantityDelta: 2, reasonCode: 'hong' }, 400], [{ quantityDelta: -2, reasonCode: 'hong', reason: 'Dập' }, 200], [{ quantityDelta: -1, reasonCode: 'la' }, 400], [{ quantityDelta: 1, reasonCode: 'mo_so' }, 400], [{ quantityDelta: 1, reason: 'Kiểu cũ' }, 200]]) assert.equal((await adjust('p-moi', body)).status, status, JSON.stringify(body));
  const key = randomUUID(), body = { quantityDelta: 3, reasonCode: 'nhap_hang' };
  await adjust('p-moi', body, key); await adjust('p-moi', body, key);
  assert.equal((await adjust('p-moi', { ...body, reasonCode: 'kiem_ke' }, key)).status, 409);
  assert.equal(await stock('p-moi'), 7);
});

test('Lịch sử: có mã đơn, tên người làm, chia trang, không lộ mã tài khoản hay tên khách', async () => {
  const o = await placeOrder(c, { 'p-a': 4 });
  await advance(admin, o, 'confirmed'); assert.equal((await step(admin, o, 'cancelled', 'confirmed', { cancellation: { reason: 'khach_doi_y' } })).status, 200);
  await adjust('p-a', { quantityDelta: -1, reasonCode: 'mat', reason: 'Thiếu lúc kiểm' });
  const h = await history('p-a');
  assert.deepEqual(h.items.map(i => [i.type, i.reasonCode, i.quantityDelta, i.stockAfter, i.actor, i.orderCode]), [['adjustment', 'mat', -1, 49, 'Quản trị', null], ['cancel', null, 4, 50, 'Quản trị', o.orderCode], ['order', null, -4, 46, 'Khách hàng', o.orderCode]]);
  assert.doesNotMatch(JSON.stringify(h), /Trần Khách|u-admin|actorId|operationId|requestHash/);
  const p2 = await history('p-a', '?page=2&pageSize=2');
  assert.deepEqual([p2.total, p2.items.length, p2.items[0].type], [3, 1, 'order']);
  assert.equal((await admin.get('/api/admin/inventory/p-khong-co/movements')).status, 404);
  for (const path of ['p-a/movements', 'check']) assert.equal((await c.get(`/api/admin/inventory/${path}`)).status, 403, path);
});

test('Mở sổ: chỉ xem thì không ghi; ghi một lần, chạy lại không thêm, không đổi tồn', async () => {
  await app.addProduct('p-chua-ban', { stock: 12.5, unit: 'Kg' });
  let r = await check();
  assert.deepEqual([r.notOpened.map(p => p.id), r.mismatched, r.matched], [['p-a', 'p-chua-ban'], [], 1]);
  assert.deepEqual(await opening.run(silent), { found: 2, opened: 0 });
  assert.equal(await sum('p-chua-ban'), 0);
  assert.deepEqual(await opening.run({ apply: true, ...silent }), { found: 2, opened: 2 });
  assert.deepEqual(await opening.run({ apply: true, ...silent }), { found: 0, opened: 0 });
  assert.equal(await open('p-a'), 0);
  r = (await admin.get('/api/admin/inventory/check')).data;
  assert.deepEqual([r.matched, r.products, r.notOpened, r.mismatched], [3, 3, [], []]);
  const h = await history('p-a');
  const row = h.items.find(i => i.type === 'opening');
  assert.match(row.reason, /^Mở sổ ngày \d{2}\/\d{2}\/\d{4}$/);
  assert.deepEqual([row.quantityDelta, row.actor, h.ledger, h.product.stock], [50, 'Hệ thống', 49, 49]);
});

test('Đơn chen vào lúc đang mở sổ: sổ vẫn khớp tồn', async () => {
  const buyers = await Promise.all(Array.from({ length: 8 }, () => app.customer()));
  for (let i = 0; i < 6; i++) {
    const id = `p-chen-${i}`; await app.addProduct(id, { stock: 40 });
    await Promise.all([open(id), ...buyers.map(b => placeOrder(b, { [id]: 1 })), open(id)]);
    assert.deepEqual([await stock(id), await sum(id)], [32, 32]);
    assert.equal(await col('inventoryMovements').countDocuments({ operationId: `opening:${id}` }), 1);
    for (const b of buyers) for (const o of (await b.get('/api/users/me/orders')).data.items) if (o.status === 'pending') await step(admin, o, 'cancelled', 'pending', { cancellation: { reason: 'khac' } });
  }
  assert.deepEqual((await check()).mismatched, []);
});

test('Đơn đang trừ kho dở: mở sổ chờ đơn xong rồi mới chốt', async () => {
  await app.addProduct('p-do', { stock: 40 });
  const session = app.db.getMongoClient().startSession();
  session.startTransaction();
  await takeForOrder({ productId: 'p-do', quantity: 3, unit: 'Hộp', orderId: 'o-do', actorId: 'u-admin', session, now: new Date().toISOString() });
  const opened = open('p-do');
  await new Promise(resolve => setTimeout(resolve, 300));
  await session.commitTransaction(); await session.endSession();
  assert.equal(await opened, 40);
  assert.equal((await col('inventoryMovements').findOne({ operationId: 'opening:p-do' })).stockAfter, 37);
  assert.deepEqual([await stock('p-do'), await sum('p-do')], [37, 37]);
});

test('Số tồn bị sửa thẳng trong database: báo lệch, không gộp vào nhóm chưa mở sổ', async () => {
  await col('products').updateMany({ id: { $in: ['p-a', 'p-moi'] } }, { $inc: { stock: 9 } });
  const r = await check();
  assert.deepEqual([r.mismatched.map(p => [p.id, p.stock - p.ledger]), r.notOpened], [[['p-a', 9], ['p-moi', 9]], []]);
});

test('Lúc trừ kho mà tồn không đủ: báo hết hàng, tồn giữ nguyên, không ghi sổ', async () => {
  // Gọi thẳng bước trừ kho, bỏ qua bước kiểm giỏ đứng trước: đây là lớp cuối giữ cho hai đơn cùng lúc không lấy quá số còn lại.
  await app.addProduct('p-con-3', { stock: 3 });
  const take = (orderId, quantity) => {
    const session = app.db.getMongoClient().startSession();
    return session.withTransaction(() => takeForOrder({ productId: 'p-con-3', quantity, unit: 'Hộp', orderId, actorId: 'u-thu', session, now: new Date().toISOString() })).finally(() => session.endSession());
  };
  const stock = async () => (await col('products').findOne({ id: 'p-con-3' })).stock;
  await assert.rejects(take('ord-qua', 4), error => error.status === 409 && error.code === 'OUT_OF_STOCK' && error.details[0].available === 3);
  assert.equal(await stock(), 3);
  assert.equal(await col('inventoryMovements').countDocuments({ orderId: 'ord-qua' }), 0);
  const both = await Promise.allSettled([take('ord-a', 2), take('ord-b', 2)]);
  assert.deepEqual(both.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(both.find(r => r.status === 'rejected').reason.code, 'OUT_OF_STOCK');
  assert.equal(await stock(), 1);
});
