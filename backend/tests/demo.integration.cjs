// Tài khoản quản trị demo hiện công khai ở trang đăng nhập: chỉ xem, dữ liệu cá nhân bị che.
// Hai test đầu quét mọi route đang có trong ứng dụng, nên route quản trị thêm sau này cũng được kiểm.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const fs = require('node:fs');
const path = require('node:path');
const app = require('./helpers/app.cjs');
const { col } = app;
const { DEMO_ADMIN_EMAIL } = require('../src/config/demo');
const OPEN = ['POST /auth/login', 'POST /auth/register', 'POST /auth/logout', 'POST /cart/items', 'POST /cart/items/bulk', 'PATCH /cart/items/:productId', 'DELETE /cart/items/:productId', 'DELETE /cart', 'POST /checkout/quote'];
const SECRET = { phone: '0987123654', email: 'nguyen.thi.bi.mat@example.com', address: '77 Ngõ Bí Mật, Quận 9', note: 'Nhà có chó dữ', transfer: 'FM20261225BIMAT234' };
let demo, admin, order;

const routes = () => app.application.router.stack.flatMap(l => l.handle?.stack ?? []).filter(l => l.route)
  .flatMap(l => Object.keys(l.route.methods).map(m => ({ method: m.toUpperCase(), path: l.route.path })));
const leaks = text => Object.entries(SECRET).filter(([, v]) => text.includes(v)).map(([k]) => k);

before(async () => {
  await app.start();
  await app.addProduct('p-a');
  await col('users').insertOne({ _id: 'u-demo', id: 'u-demo', fullName: 'Quản trị demo', email: DEMO_ADMIN_EMAIL, phone: '0911222333', passwordHash: await bcrypt.hash('demo-password-1', 4), address: '', role: 'admin', isActive: true, authVersion: 0, createdAt: 'x' });
  const c = await app.customer('Khách Bí Mật');
  await col('users').updateOne({ id: c.userId }, { $set: { phone: SECRET.phone, email: SECRET.email, address: SECRET.address } });
  order = await app.placeOrder(c, { 'p-a': 1 }, { paymentMethod: 'bank', customer: { name: 'Khách Bí Mật', phone: SECRET.phone, email: SECRET.email, address: SECRET.address, note: SECRET.note } });
  const hook = (id, content) => fetch(app.url('/api/payments/sepay/webhook'), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Apikey test-sepay-key' }, body: JSON.stringify({ id, transferType: 'in', transferAmount: 5000, content, referenceCode: `NGANHANG${id}` }) });
  await hook(1, `${SECRET.transfer} ${SECRET.address}`);
  await hook(2, `${order.orderCode.replace(/-/g, '')} ${SECRET.address}`);
  await c.post(`/api/users/me/orders/${order.id}/cancel`, {});
  await col('subscribers').insertOne({ id: 's-1', email: SECRET.email, status: 'active', createdAt: 'x' });
  demo = await app.login(DEMO_ADMIN_EMAIL, 'demo-password-1'); admin = await app.admin();
});
after(app.stop);

test('mọi lệnh ghi trên mọi route đều bị chặn, trừ đăng nhập và giỏ của chính phiên đang xem', async () => {
  const writes = routes().filter(r => r.method !== 'GET');
  assert.ok(writes.length > 35 && writes.some(r => r.path.startsWith('/admin/')), `quét được ${writes.length} route ghi`);
  const names = writes.map(r => `${r.method} ${r.path}`);
  assert.deepEqual(OPEN.filter(o => !names.includes(o)), [], 'danh sách mở phải là route có thật');
  for (const r of writes.filter(r => !OPEN.includes(`${r.method} ${r.path}`))) {
    const res = await demo.request(r.method, `/api${r.path.replace(/:\w+/g, 'x1')}`, {});
    assert.deepEqual([res.status, res.data?.error?.code], [403, 'DEMO_READONLY'], `${r.method} ${r.path}`);
  }
  assert.equal((await demo.request('DELETE', '/api/admin/route-chua-co', {})).data.error.code, 'DEMO_READONLY', 'route chưa có cũng chặn trước');
});

test('mọi route đọc: không lộ số điện thoại, email, địa chỉ, ghi chú, nội dung chuyển khoản', async () => {
  const user = await col('users').findOne({ email: SECRET.email });
  const real = { '/admin/orders/:id': order.id, '/admin/users/:id': user.id };
  const seen = [];
  for (const r of routes().filter(x => x.method === 'GET')) {
    const res = await fetch(app.url(`/api${r.path.replace(/:\w+/g, real[r.path] ?? 'x1')}`), { headers: { Cookie: demo.cookie }, redirect: 'manual' });
    const text = await res.text();
    assert.deepEqual(leaks(text), [], `GET ${r.path}`);
    const raw = await fetch(app.url(`/api${r.path.replace(/:\w+/g, real[r.path] ?? 'x1')}`), { headers: { Cookie: admin.cookie }, redirect: 'manual' });
    if (leaks(await raw.text()).length) seen.push(r.path);
  }
  // Tài khoản quản trị thật vẫn thấy đủ, và test thật sự đi qua các route có dữ liệu cá nhân.
  assert.deepEqual(seen.sort(), ['/admin/orders', '/admin/orders/:id', '/admin/payments/refunds', '/admin/payments/unmatched', '/admin/users', '/admin/users/:id', '/newsletter/subscribers']);
  const o = (await demo.get(`/api/admin/orders/${order.id}`)).data;
  assert.deepEqual([o.customer.phone, o.customer.email, o.customer.address, o.customer.name], ['098***654', 'n***@example.com', 'Đã ẩn', 'Khách Bí Mật']);
});

test('không dò lại được số đã che bằng ô tìm kiếm', async () => {
  for (const q of ['0987', '098712', SECRET.phone]) assert.equal((await demo.get(`/api/admin/orders?q=${q}`)).data.total, 0, q);
  for (const q of ['0987', 'nguyen.thi']) assert.equal((await demo.get(`/api/admin/users?q=${q}`)).data.total, 0, q);
  assert.equal((await demo.get(`/api/admin/orders?q=${order.orderCode}`)).data.total, 1);
  assert.equal((await admin.get('/api/admin/orders?q=0987')).data.total, 1);
});

test('mật khẩu và thông tin của tài khoản demo không đổi được, kể cả qua đường quên mật khẩu', async () => {
  const anyone = new app.Client();
  await anyone.get('/api/auth/session');
  const { createHash } = require('node:crypto'), token = 'ab'.repeat(32);
  process.env.MAIL_TRANSPORT = 'outbox';
  assert.equal((await anyone.post('/api/auth/forgot-password', { email: DEMO_ADMIN_EMAIL })).status, 202, 'trả lời như mọi email khác');
  assert.equal((await col('users').findOne({ id: 'u-demo' })).resetTokenHash, undefined);
  await col('users').updateOne({ id: 'u-demo' }, { $set: { resetTokenHash: createHash('sha256').update(token).digest('hex'), resetExpiresAt: new Date(Date.now() + 60000) } });
  assert.equal((await anyone.post('/api/auth/reset-password', { token, newPassword: 'mat-khau-khac-1' })).data.error.code, 'DEMO_READONLY');
  await app.login(DEMO_ADMIN_EMAIL, 'demo-password-1');
});

test('giao diện biết đây là tài khoản chỉ xem; đăng xuất và đăng nhập tài khoản khác vẫn được', async () => {
  const s = (await demo.get('/api/auth/session')).data.user;
  assert.deepEqual([s.readOnly, s.role, s.phone], [true, 'admin', '091***333']);
  const login = await new app.Client(); await login.get('/api/auth/session');
  const first = (await login.post('/api/auth/login', { identifier: DEMO_ADMIN_EMAIL, password: 'demo-password-1' })).data.user;
  assert.deepEqual([first.readOnly, first.phone], [true, '091***333'], 'câu trả lời ngay lúc đăng nhập cũng che');
  const next = (await login.post('/api/auth/login', { identifier: 'admin@example.com', password: 'adminpass123' })).data.user;
  assert.deepEqual([next.readOnly, next.phone], [undefined, '0911111111']);
});

test('email trong mã nguồn backend trùng với tài khoản demo đang hiện ở trang đăng nhập', () => {
  const login = fs.readFileSync(path.join(__dirname, '../../frontend/src/app/pages/login/login.ts'), 'utf8');
  assert.match(login, new RegExp(`admin: \\{ id: '${DEMO_ADMIN_EMAIL.replace('.', '\\.')}'`));
});

test('script tạo quản trị riêng: không nhận email demo, mật khẩu ngắn, tài khoản trùng; tạo xong có đủ quyền', async () => {
  const { createAdmin, listAdmins } = require('../scripts/create-admin');
  const good = { email: 'nhom@example.com', phone: '0933444555', fullName: 'Nhóm FreshMart', password: 'mot-mat-khau-dai' };
  await assert.rejects(createAdmin({ ...good, email: DEMO_ADMIN_EMAIL }), /demo/);
  await assert.rejects(createAdmin({ ...good, password: 'ngan-qua' }), /12 ký tự/);
  await assert.rejects(createAdmin({ ...good, phone: SECRET.phone }), /đã có tài khoản/);
  await createAdmin(good);
  const own = await app.login(good.email, good.password);
  assert.equal((await own.post('/api/admin/categories', { name: 'Quầy thử' })).status, 201);
  const list = await listAdmins();
  assert.equal(list.filter(a => a.demo).length, 1);
  assert.ok(!JSON.stringify(list).includes(good.email));
});
