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

test('Danh sách đơn của trang quản trị', async t => {
  const list = async (query = '') => { const r = await admin.get(`/api/admin/orders?${query}`); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
  const template = await col('orders').findOne({ status: 'cancelled' }), k = await app.customer(); // k đặt đơn mới, c đã đủ 10 đơn chờ sau khi thêm đơn cũ
  /** Đơn tạo từ bản cũ: không có searchText, slotStart. */
  const old = (n, extra = {}) => {
    const { searchText, slotStart, cancellation, ...o } = template, id = `ord-cu-${String(n).padStart(3, '0')}`;
    return { ...o, _id: id, id, orderCode: `FM-20250101-CU${String(n).padStart(6, '0')}`, idempotencyKey: id, status: 'pending', paymentMethod: 'cod', paymentStatus: 'unpaid', customer: { name: `Khách Cũ ${n}`, phone: `08${String(n).padStart(8, '0')}`, address: '1 Đường B', slot: 'Thứ Năm 02/01 · 9:00–11:00' }, createdAt: new Date(Date.UTC(2025, 0, 1, 0, 0, n >> 1)).toISOString(), ...extra };
  };

  await t.test('150 đơn: đếm đúng, tìm được đơn cũ nhất, qua hết các trang không lặp không sót', async () => {
    await col('orders').insertMany(Array.from({ length: 150 }, (_, i) => old(i)));
    const first = await list('pageSize=20'), total = await col('orders').countDocuments();
    assert.deepEqual([first.items.length, first.total, first.counts.all], [20, total, total]);
    assert.equal(first.counts.pending, await col('orders').countDocuments({ status: 'pending' }));
    assert.equal((await list('q=FM-20250101-CU000000')).items.length, 1);
    for (const status of ['', '&status=todo']) {
      const all = (await col('orders').find(status ? { status: { $in: ['pending', 'confirmed', 'preparing'] }, $or: [{ paymentMethod: 'cod' }, { paymentStatus: 'paid' }] } : {}).toArray()).map(o => o.id);
      const seen = [], pages = Math.ceil((await list(`pageSize=20${status}`)).total / 20);
      for (let p = 1; p <= pages; p++) {
        seen.push(...(await list(`pageSize=20&page=${p}${status}`)).items.map(o => o.id));
        if (p === 2) await placeOrder(k, { 'p-hop': 1 }); // có đơn mới chen vào lúc đang xem
      }
      assert.deepEqual(all.filter(id => !seen.includes(id)), [], 'không sót đơn nào');
      if (status) assert.equal(new Set(seen).size, seen.length, 'xếp theo giờ giao: đơn mới nằm cuối nên không đẩy đơn sang trang sau');
    }
    assert.equal((await list('pageSize=100')).items.length, 100, 'giao diện bản cũ vẫn gọi 100 đơn một lần');
  });

  await t.test('tìm không dấu với đơn mới; đơn cũ tìm theo cách cũ; ký tự lạ không làm hỏng', async () => {
    const o = await app.placeOrder(k, { 'p-hop': 1 }, { customer: { ...app.info, name: 'Đặng Thị Ánh' } });
    for (const q of ['dang thi anh', 'ĐẶNG THỊ', o.orderCode.toLowerCase(), '0900000001']) assert.ok((await list(`q=${encodeURIComponent(q)}`)).items.some(x => x.id === o.id), q);
    assert.equal((await list(`q=${encodeURIComponent('Khách Cũ 77')}`)).items.length, 1);
    assert.equal((await list(`q=${encodeURIComponent('.*')}`)).items.length, 0);
    assert.ok(!JSON.stringify([await list(), (await admin.get(`/api/admin/orders/${o.id}`)).data, (await k.get('/api/users/me/orders')).data]).includes('searchText'));
  });

  await t.test('cần xử lý: bỏ đơn trả trước chưa có tiền, xếp theo giờ giao, đơn thiếu giờ giao không chen lên đầu', async () => {
    const wait = await placeOrder(c, { 'p-hop': 1 }, { paymentMethod: 'bank' });
    const soon = '2024-12-31T23:59:00.000Z';
    await col('orders').insertOne(old(900, { slotStart: soon, createdAt: '2026-12-25T00:00:00.000Z' }));
    const todo = await list('status=todo&pageSize=100');
    assert.equal(todo.items[0].id, 'ord-cu-900');
    assert.ok(!todo.items.some(o => o.id === wait.id));
    assert.ok(todo.items.every(o => ['pending', 'confirmed', 'preparing'].includes(o.status) && o.dueSort === undefined));
    assert.equal(todo.counts.todo, todo.total);
    assert.equal((await list('payment=bank')).items[0].id, wait.id);
    assert.equal((await admin.get('/api/admin/orders?status=lost')).status, 400);
    assert.equal((await admin.get('/api/admin/orders?from=hom-nay')).status, 400);
    assert.equal((await list('from=2025-01-01&to=2025-01-01')).total, 150);
  });

  await t.test('script thêm trường tìm kiếm: mặc định chỉ xem, có đơn mới chen vào vẫn đúng, chạy lại không đổi thêm', async () => {
    const { run } = require('../scripts/backfill-order-search'), quiet = { log: () => {} };
    const missing = await col('orders').countDocuments({ searchText: { $exists: false } });
    assert.deepEqual(await run(quiet), { found: missing, changed: 0 });
    const [done] = await Promise.all([run({ ...quiet, apply: true }), placeOrder(c, { 'p-hop': 1 }, { paymentMethod: 'bank' })]);
    assert.equal(done.changed, missing);
    assert.deepEqual(await run({ ...quiet, apply: true }), { found: 0, changed: 0 });
    assert.equal((await list('q=khach%20cu%2077')).items.length, 1);
    assert.equal((await col('orders').findOne({ id: 'ord-cu-001' })).slotStart, '2025-01-02T02:00:00.000Z');
  });

  await t.test('số đơn và tiền đã mua của khách tính trên mọi đơn', async () => {
    const { items } = (await admin.get('/api/admin/users?pageSize=100')).data;
    const me = items.find(u => u.id === template.userId), mine = await col('orders').find({ userId: template.userId, status: { $ne: 'cancelled' } }).toArray();
    assert.ok(mine.length > 100);
    assert.deepEqual([me.orderCount, me.spent], [mine.length, mine.reduce((s, o) => s + o.total, 0)]);
    assert.equal(me.codSeq, undefined);
  });
});

test('Đơn tiền mặt chờ xác nhận', async t => {
  await t.test('15 đơn đặt cùng lúc từ nhiều thiết bị: đúng 10 đơn qua, trả trước không bị tính', async () => {
    const k = await app.customer();
    const devices = await Promise.all(Array.from({ length: 15 }, () => app.login(k.email, 'password123')));
    await Promise.all(devices.map(d => d.post('/api/cart/items', { productId: 'p-kg', quantity: 0.5 })));
    const r = await Promise.all(devices.map(d => app.checkout(d)));
    const ok = r.filter(x => x.status === 201);
    assert.equal(ok.length, 10, JSON.stringify(r.map(x => x.data?.error?.code ?? 'ok')));
    assert.ok(r.filter(x => x.status !== 201).every(x => x.data.error.code === 'COD_LIMIT'));
    const [free] = devices;
    await free.post('/api/cart/items', { productId: 'p-kg', quantity: 0.5 });
    assert.equal((await app.checkout(free, { paymentMethod: 'bank' })).status, 201);
    await k.post(`/api/users/me/orders/${ok[0].data.id}/cancel`, {});
    await free.post('/api/cart/items', { productId: 'p-kg', quantity: 0.5 });
    assert.equal((await app.checkout(free)).status, 201, 'hủy một đơn thì đặt lại được');
  });
  await t.test('gửi lại đơn cũ bằng cùng khóa khi đã đủ 10 đơn vẫn nhận lại đơn đó', async () => {
    const k = await app.customer(), key = require('node:crypto').randomUUID();
    await k.post('/api/cart/items', { productId: 'p-hop', quantity: 1 });
    const first = await app.checkout(k, {}, key);
    for (let i = 0; i < 9; i++) await placeOrder(k, { 'p-hop': 1 });
    const again = await app.checkout(k, {}, key);
    assert.deepEqual([again.status, again.data.id], [200, first.data.id]);
  });
});

test('Đơn gửi lại qua lúc deploy: mã băm nội dung giống bản cũ, không tính slotStart', async () => {
  const k = await app.customer(), slot = (await k.get('/api/delivery-slots')).data.at(-1);
  const o = await placeOrder(k, { 'p-hop': 1 }, { customer: { ...app.info, slot: slot.value } });
  const saved = await col('orders').findOne({ id: o.id });
  const asOldVersion = { customer: { name: app.info.name, phone: app.info.phone, email: '', address: app.info.address, note: '', slot: slot.label }, paymentMethod: 'cod', voucherCode: null };
  assert.equal(saved.requestHash, require('node:crypto').createHash('sha256').update(JSON.stringify(asOldVersion)).digest('hex'));
  assert.equal(saved.slotStart, new Date(`${slot.date}T${slot.value.slice(11, 16)}:00+07:00`).toISOString());
});

test('Đơn trả qua cổng giả lập được đánh dấu ở trang quản trị', async () => {
  const o = await placeOrder(c, { 'p-hop': 1 }, { paymentMethod: 'vnpay' });
  await c.post(`/api/users/me/orders/${o.id}/payments`);
  assert.equal((await admin.get(`/api/admin/orders/${o.id}`)).data.mockPayment, true);
  assert.equal((await admin.get(`/api/admin/orders?q=${o.orderCode}`)).data.items[0].mockPayment, true);
});

test('Tổng quan tách giá trị đơn đặt và đã thu: đơn chưa trả, đã giao, đã hủy, cổng giả lập, trả hôm nay cho đơn đặt tuần trước', async () => {
  const who = await app.admin(), read = async () => (await who.get('/api/admin/dashboard')).data;
  await app.addProduct('p-tien', { price: 300000 }); // từ 300.000 đ thì miễn phí giao, tổng đơn bằng đúng giá món
  const a = await read(), c = await app.customer();
  const change = (from, to) => Object.fromEntries(['revenue', 'collected', 'collected7Days', 'collectedMock7Days'].map(k => [k, to[k] - from[k]]));
  await app.placeOrder(c, { 'p-tien': 1 });
  const b = await read();
  assert.deepEqual(change(a, b), { revenue: 300000, collected: 0, collected7Days: 0, collectedMock7Days: 0 }, 'COD chưa giao thì chưa thu');

  const old = await app.placeOrder(c, { 'p-tien': 1 });
  await app.col('orders').updateOne({ id: old.id }, { $set: { createdAt: new Date(Date.now() - 8 * 86400000).toISOString() } });
  await app.advance(who, old, 'delivered');
  const d = await read();
  assert.deepEqual(change(b, d), { revenue: 300000, collected: 300000, collected7Days: 300000, collectedMock7Days: 0 });
  assert.equal(d.last7Days.reduce((s, x) => s + x.revenue, 0), b.last7Days.reduce((s, x) => s + x.revenue, 0), 'đơn đặt 8 ngày trước không nằm trong giá trị đặt 7 ngày');

  const v = await app.placeOrder(c, { 'p-tien': 1 }, { paymentMethod: 'vnpay' });
  const { payUrl } = (await c.post(`/api/users/me/orders/${v.id}/payments`)).data;
  const page = await (await fetch(payUrl.replace(/^https?:\/\/[^/]+/, app.url('')))).text();
  const ok = page.match(/class="ok" href="([^"]+)"/)[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
  await fetch(ok.replace(/^https?:\/\/[^/]+/, app.url('')), { redirect: 'manual' });
  const e = await read();
  assert.deepEqual(change(d, e), { revenue: 300000, collected: 300000, collected7Days: 300000, collectedMock7Days: 300000 }, 'tiền qua cổng giả lập được tách ra');
  assert.equal((await app.step(who, v, 'cancelled', 'pending')).status, 200);
  assert.deepEqual(change(d, await read()), { revenue: 0, collected: 0, collected7Days: 0, collectedMock7Days: 0 }, 'đơn hủy không tính ở đâu cả');
});
