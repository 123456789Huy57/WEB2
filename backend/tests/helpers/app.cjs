// Dựng API thật trên một database tạm cho test tích hợp, kèm client giữ cookie và CSRF. Database tự xóa khi chạy xong.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = require('./mongo-uri.cjs').testUri();
process.env.MONGODB_DB = `fm_test_${process.pid}_${Date.now().toString(36)}`; // Atlas giới hạn tên DB 38 ký tự
process.env.SESSION_SECRET = 'freshmart-integration-test-only-secret';
process.env.PAYMENT_PROVIDER = 'mock';
Object.assign(process.env, { BANK_CODE: 'MBBank', BANK_ACCOUNT: '0000123456789', BANK_HOLDER: 'FRESHMART TEST', SEPAY_API_KEY: 'test-sepay-key' });
const env = require('../../src/config/env');
const db = require('../../src/config/database');
const { ensureIndexes } = require('../../src/config/indexes');
const { applyValidators } = require('../../scripts/db-setup');
const { createApp } = require('../../src/app');

let server, base, phone = 0;
let application;
const col = name => db.getDatabase().collection(name);

class Client {
  cookie = ''; token = '';
  async request(method, path, body, extra = {}) {
    const headers = { ...(this.cookie ? { Cookie: this.cookie } : {}), ...(this.token ? { 'X-CSRF-Token': this.token } : {}), ...extra };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const cookie = response.headers.get('set-cookie');
    if (cookie) this.cookie = cookie.split(';')[0];
    const text = await response.text(), data = text ? JSON.parse(text) : null;
    if (data?.csrfToken) this.token = data.csrfToken;
    return { status: response.status, data };
  }
  get = path => this.request('GET', path);
  post = (path, body = {}, extra) => this.request('POST', path, body, extra);
  patch = (path, body) => this.request('PATCH', path, body);
}

async function start() {
  const log = console.log;
  console.log = () => {}; // applyValidators in tên từng collection
  const database = await db.connectDatabase(env.mongodbUri, env.mongodbDb);
  await applyValidators(database);
  await ensureIndexes();
  console.log = log;
  const now = new Date().toISOString();
  await col('categories').insertOne({ _id: 'c-test', id: 'c-test', name: 'Thử', slug: 'thu', subcategories: [], active: true });
  await col('users').insertOne({ _id: 'u-admin', id: 'u-admin', fullName: 'Quản trị', email: 'admin@example.com', phone: '0911111111', passwordHash: await bcrypt.hash('adminpass123', 4), address: '', role: 'admin', isActive: true, authVersion: 0, createdAt: now, updatedAt: now });
  application = createApp();
  server = application.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
}
async function stop() {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  if (db.databaseStatus() === 'connected') await db.getDatabase().dropDatabase();
  await db.disconnectDatabase();
}

async function addProduct(id, extra = {}) {
  const now = new Date().toISOString();
  await col('products').insertOne({ _id: id, id, name: `SP ${id}`, slug: `sp-${id}`, category: 'c-test', price: 100000, sale_price: 0, unit: 'Hộp', stock: 1000, sold_count: 0, image_url: '', active: true, createdAt: now, updatedAt: now, ...extra });
}
/** Tài khoản khách mới đã đăng nhập. Ghi thẳng vào database để không phải băm mật khẩu ở mức chậm cho từng khách. */
const quickHash = bcrypt.hash('password123', 4);
async function customer(fullName = 'Khách Thử') {
  const n = ++phone, id = `u-${randomUUID()}`, email = `k${n}@example.com`, now = new Date().toISOString();
  await col('users').insertOne({ _id: id, id, fullName, email, phone: `09${String(n).padStart(8, '0')}`, passwordHash: await quickHash, address: '', role: 'customer', isActive: true, authVersion: 0, createdAt: now, updatedAt: now });
  const c = await login(email, 'password123');
  c.userId = id; c.email = email;
  return c;
}
async function login(identifier, password) {
  const c = new Client();
  await c.get('/api/auth/session');
  assert.equal((await c.post('/api/auth/login', { identifier, password })).status, 200);
  return c;
}
const admin = () => login('admin@example.com', 'adminpass123');
const info = { name: 'Nguyễn Văn A', phone: '0900000001', address: '123 Đường A, Quận 1' };
const checkout = (c, body = {}, key = randomUUID()) => c.post('/api/orders', { customer: info, paymentMethod: 'cod', ...body }, { 'Idempotency-Key': key });
/** Bỏ món vào giỏ rồi đặt đơn. items: { productId: số lượng } */
async function placeOrder(c, items, body) {
  for (const [productId, quantity] of Object.entries(items)) assert.equal((await c.post('/api/cart/items', { productId, quantity })).status, 200);
  const r = await checkout(c, body);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const step = (who, o, status, expectedStatus, extra = {}) => who.patch(`/api/admin/orders/${o.id}/status`, { status, expectedStatus, ...extra });
/** Đưa đơn đi tới trạng thái `to` theo đúng thứ tự. */
async function advance(who, o, to) {
  const flow = ['pending', 'confirmed', 'preparing', 'shipping', 'delivered'];
  for (let i = 0; i < flow.indexOf(to); i++) assert.equal((await step(who, o, flow[i + 1], flow[i])).status, 200);
}
const url = path => base + path;

module.exports = { get application() { return application; }, start, stop, col, db, Client, addProduct, customer, login, admin, info, checkout, placeOrder, step, advance, url };
