// Vòng đời đơn: giao không được, lý do hủy, thông tin khách được thấy; danh sách đơn của trang quản trị.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const app = require('./helpers/app.cjs');
const { col, step, advance, placeOrder } = app;
let admin, c;
const stock = async id => (await col('products').findOne({ id })).stock;
const fail = (o, cancellation, from = 'shipping') => step(admin, o, 'cancelled', from, { cancellation });
const ledger = async id => (await col('inventoryMovements').find({ productId: id }).toArray()).reduce((s, m) => s + m.quantityDelta, 0);

before(async () => {
  await app.start();
  await app.addProduct('p-hop', { stock: 100 });
  await app.addProduct('p-kg', { unit: 'Kg', stock: 50 });
  await col('vouchers').insertOne({ _id: 'v-one', id: 'v-one', code: 'ONE', title: 'Một lần', description: '', category: 'product', discountType: 'fixed', discountValue: 10000, minOrderValue: 0, maxDiscountValue: null, audience: 'all', perUserLimit: 1, usageLimit: null, usedCount: 0, startDate: '2020-01-01', endDate: '2099-12-31', isActive: true });
  admin = await app.admin(); c = await app.customer();
});
after(app.stop);

test('Giao không được', async t => {
  await t.test('bắt buộc có lý do và số trả kho cho đúng, đủ mọi món', async () => {
    const o = await placeOrder(c, { 'p-hop': 3, 'p-kg': 1.5 });
    await advance(admin, o, 'shipping');
    const before = [await stock('p-hop'), await stock('p-kg')];
    const reason = 'khach_tu_choi', hop = quantity => ({ productId: 'p-hop', quantity }), kg = quantity => ({ productId: 'p-kg', quantity });
    assert.equal((await step(admin, o, 'cancelled', 'shipping')).data.error.code, 'CANCEL_REASON_REQUIRED');
    for (const [restock, why] of [[undefined, 'thiếu danh sách'], [[hop(1)], 'thiếu một món'], [[hop(1), kg(1), hop(1)], 'trùng món'], [[hop(1), kg(1), { productId: 'p-la', quantity: 0 }], 'món lạ'], [[hop(4), kg(1)], 'nhiều hơn số bán'], [[hop(1), kg(0.3)], 'sai bước 0,5 kg'], [[hop(1.5), kg(1)], 'hộp lẻ']]) {
      const r = await fail(o, { reason, restock });
      assert.deepEqual([r.status, r.data.error?.code], [400, 'RESTOCK_INVALID'], why);
    }
    assert.equal((await fail(o, { reason: 'vi_thich', restock: [hop(1), kg(1)] })).status, 400, 'lý do lạ');
    assert.equal((await c.get(`/api/users/me/orders/${o.id}`)).data.status, 'shipping');
    assert.deepEqual([await stock('p-hop'), await stock('p-kg')], before, 'bị từ chối thì kho không đổi');
  });

  await t.test('trả kho một phần: tồn khớp sổ, món trả 0 không ghi sổ, không tính doanh thu và số đã bán', async () => {
    const start = [await stock('p-hop'), await stock('p-kg')], sum = [await ledger('p-hop'), await ledger('p-kg')];
    const revenue = (await admin.get('/api/admin/dashboard')).data.revenue;
    const o = await placeOrder(c, { 'p-hop': 3, 'p-kg': 1.5 });
    await advance(admin, o, 'shipping');
    const r = await fail(o, { reason: 'khong_lien_lac', note: 'Gọi 3 lần không nghe máy', restock: [{ productId: 'p-hop', quantity: 2 }, { productId: 'p-kg', quantity: 0 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.status, r.data.paymentStatus, r.data.cancellation.by], ['cancelled', 'unpaid', 'admin']);
    assert.deepEqual([await stock('p-hop'), await stock('p-kg')], [start[0] - 1, start[1] - 1.5]);
    assert.deepEqual([await ledger('p-hop') - sum[0], await ledger('p-kg') - sum[1]], [-1, -1.5], 'chênh lệch tồn bằng chênh lệch sổ');
    assert.equal(await col('inventoryMovements').countDocuments({ orderId: o.id, type: 'cancel' }), 1);
    assert.equal((await admin.get('/api/admin/dashboard')).data.revenue, revenue);
    assert.equal((await col('products').findOne({ id: 'p-hop' })).sold_count, 0);
    assert.equal((await c.post('/api/products/p-hop/reviews', { rating: 5 })).status, 403, 'không nhận hàng thì không đánh giá');
    assert.equal((await fail(o, { reason: 'khac', restock: [] }, 'cancelled')).status, 409, 'bấm lần hai');
    assert.equal(await stock('p-hop'), start[0] - 1);
  });

  await t.test('khách thấy lý do nhưng không thấy ghi chú nội bộ, số trả kho, mã người xử lý', async () => {
    const { items } = (await c.get('/api/users/me/orders')).data;
    const o = items.find(x => x.cancellation);
    assert.deepEqual(Object.keys(o.cancellation).sort(), ['at', 'by', 'reason']);
    const one = (await c.get(`/api/users/me/orders/${o.id}`)).data;
    for (const x of [o, one]) assert.ok(!/Gọi 3 lần|restock|u-admin|settleSeq|requestHash/.test(JSON.stringify(x)));
    const seen = (await admin.get(`/api/admin/orders/${o.id}`)).data.cancellation;
    assert.deepEqual([seen.note, seen.restock.length], ['Gọi 3 lần không nghe máy', 2]);
  });

  await t.test('"Đã giao" và "Giao không được" bấm cùng lúc, 15 lần: đúng một bên thắng, kho và số đã bán khớp', async () => {
    let delivered = 0;
    for (let i = 0; i < 15; i++) {
      const o = await placeOrder(c, { 'p-hop': 1 });
      await advance(admin, o, 'shipping');
      const before = await stock('p-hop'), sold = (await col('products').findOne({ id: 'p-hop' })).sold_count;
      const give = () => step(admin, o, 'delivered', 'shipping'), back = () => fail(o, { reason: 'khach_tu_choi', restock: [{ productId: 'p-hop', quantity: 1 }] });
      const r = await Promise.all(i % 2 ? [give(), back()] : [back(), give()]);
      assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
      const won = (await col('orders').findOne({ id: o.id })).status === 'delivered';
      delivered += won;
      assert.deepEqual([await stock('p-hop') - before, (await col('products').findOne({ id: 'p-hop' })).sold_count - sold], won ? [0, 1] : [1, 0]);
    }
    t.diagnostic(`đã giao thắng ${delivered}/15`);
  });

  await t.test('trả đúng một lượt voucher; sản phẩm đã đổi đơn vị thì báo món không cộng lại được', async () => {
    await app.addProduct('p-doi', { stock: 5 });
    const o = await placeOrder(c, { 'p-doi': 1 }, { voucherCode: 'ONE' });
    assert.equal((await col('vouchers').findOne({ code: 'ONE' })).usedCount, 1);
    await advance(admin, o, 'shipping');
    await col('products').updateOne({ id: 'p-doi' }, { $set: { unit: 'Gói' } });
    const r = await fail(o, { reason: 'sai_dia_chi', restock: [{ productId: 'p-doi', quantity: 1 }] });
    assert.deepEqual(r.data.notRestocked, [{ productId: 'p-doi', name: 'SP p-doi', quantity: 1 }]);
    assert.equal((await col('vouchers').findOne({ code: 'ONE' })).usedCount, 0);
    assert.equal(await col('voucherUsages').countDocuments({ orderId: o.id }), 0);
  });
});

test('Lý do hủy trước khi giao', async t => {
  await t.test('giao diện bản cũ gửi {} vẫn hủy được; gửi lý do thì được ghi; lý do lạ bị từ chối', async () => {
    const old = await placeOrder(c, { 'p-hop': 1 });
    assert.equal((await c.post(`/api/users/me/orders/${old.id}/cancel`, {})).data.cancellation, undefined);
    const o = await placeOrder(c, { 'p-hop': 1 });
    assert.equal((await c.post(`/api/users/me/orders/${o.id}/cancel`, { reason: 'qua_han' })).status, 400, 'lý do chỉ hệ thống dùng');
    assert.equal((await c.post(`/api/users/me/orders/${o.id}/cancel`, { reason: 'khach_doi_y', note: 'x' })).status, 400, 'khách không gửi ghi chú nội bộ');
    const r = (await c.post(`/api/users/me/orders/${o.id}/cancel`, { reason: 'khach_doi_y' })).data;
    assert.deepEqual([r.cancellation.reason, r.cancellation.by], ['khach_doi_y', 'customer']);
    const p = await placeOrder(c, { 'p-hop': 1 });
    assert.equal((await fail(p, { reason: 'het_hang', restock: [{ productId: 'p-hop', quantity: 0 }] }, 'pending')).status, 400, 'chưa giao thì luôn trả đủ kho');
    assert.equal((await fail(p, { reason: 'het_hang' }, 'pending')).data.cancellation.reason, 'het_hang');
  });
  await t.test('đơn tự hủy ghi quá hạn; dashboard đếm theo lý do, đơn không ghi lý do nằm riêng', async () => {
    await placeOrder(c, { 'p-hop': 1 });
    await require('../src/modules/orders/orders.service').expireUnpaid(new Date(Date.now() + 49 * 3600000));
    const reasons = Object.fromEntries((await admin.get('/api/admin/dashboard')).data.cancelReasons.map(r => [r.reason, r.n]));
    assert.ok(reasons.qua_han >= 1 && reasons.null === 1 && reasons.het_hang === 1, JSON.stringify(reasons));
  });
});

test('Lượt quét quá hạn đi tiếp khi một đơn gặp lỗi lạ', async () => {
  const broken = await placeOrder(c, { 'p-hop': 1 }), fine = await placeOrder(c, { 'p-hop': 1 });
  await col('orders').updateOne({ id: broken.id }, { $set: { createdAt: '2020-01-01T00:00:00.000Z', items: null } }, { bypassDocumentValidation: true });
  await col('orders').updateOne({ id: fine.id }, { $set: { createdAt: '2020-01-02T00:00:00.000Z' } });
  const error = console.error; const logged = []; console.error = (...a) => logged.push(a.join(' '));
  try { assert.equal(await require('../src/modules/orders/orders.service').expireUnpaid(), 1); } finally { console.error = error; }
  assert.ok(logged.some(l => l.includes(broken.id)));
  assert.equal((await col('orders').findOne({ id: fine.id })).status, 'cancelled');
  await col('orders').deleteOne({ id: broken.id });
});
