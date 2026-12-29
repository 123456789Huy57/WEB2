// Phiên đăng nhập khi nhiều yêu cầu chạy cùng lúc: đăng xuất là hết hẳn, và không làm đứt kết nối của yêu cầu khác.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const express = require('express');
const h = require('./helpers/app.cjs');
const cart = require('../src/modules/cart/cart.service');
const { col } = h;
before(h.start);
after(h.stop);

const sidOf = c => decodeURIComponent(c.cookie.split('=')[1]).slice(2).split('.')[0];
const alive = sid => col('sessions').countDocuments({ _id: sid });
/** Cùng cookie nhưng là một máy khách khác, để giữ cookie cũ sau khi đăng xuất */
const twin = c => Object.assign(new h.Client(), { cookie: c.cookie, token: c.token });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Server nhỏ dùng đúng phần phiên của app, để điều khiển được lúc nào phiên bị xóa. */
async function mini(t, routes) {
  const app = express();
  app.use(require('../src/config/session').createSessionMiddleware());
  routes(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  let closed = 0;
  server.on('connection', socket => socket.on('close', () => closed++));
  t.after(() => { agent.destroy(); server.close(); });
  const get = (path, cookie, own = agent) => new Promise((resolve, reject) => http.get({ port: server.address().port, path, agent: own, headers: { Cookie: cookie } }, r => {
    let body = ''; r.on('data', x => { body += x; }); r.on('end', () => resolve({ status: r.statusCode, body }));
  }).on('error', reject));
  return { get, closed: () => closed };
}

test('phiên bị xóa lúc yêu cầu khác của cùng phiên đang chạy: trả lời bình thường, kết nối không bị đóng', async t => {
  const c = await h.customer();
  const { get, closed } = await mini(t, app => app.get('/', async (req, res) => { await col('sessions').deleteOne({ _id: req.sessionID }); res.json({}); }));
  assert.equal((await get('/', c.cookie)).status, 200);
  await wait(80);
  // Đỏ ở đây sau khi nâng cấp connect-mongo thì xem lại câu lỗi trong config/session.js.
  assert.equal(closed(), 0, 'server đóng kết nối làm yêu cầu kế tiếp hỏng');
});

test('đăng xuất trong lúc đang chờ sửa giỏ: yêu cầu sửa giỏ nhận 401 và phiên không sống lại', async () => {
  await h.addProduct('p-phien');
  const c = await h.customer(), old = twin(c), sid = sidOf(c);
  let open; const gate = new Promise(resolve => { open = resolve; });
  // Giữ khóa giỏ của phiên này để yêu cầu thêm món phải chờ, đúng lúc đó thì đăng xuất.
  const holding = cart.withCart({ sessionID: sid, session: { reload: cb => cb(), save: cb => cb() } }, () => gate);
  const adding = twin(c).post('/api/cart/items', { productId: 'p-phien', quantity: 1 });
  await wait(150);
  assert.equal((await c.post('/api/auth/logout')).status, 204);
  open(); await holding;
  const added = await adding;
  assert.deepEqual([added.status, added.data.error?.code], [401, 'AUTH_REQUIRED']);
  assert.equal(await alive(sid), 0, 'phiên đã đăng xuất không được ghi lại');
  assert.equal((await old.get('/api/users/me')).status, 401, 'cookie cũ không còn dùng được');
});

test('đăng xuất chen vào giữa lúc đọc và lúc lưu phiên: lần lưu đó bị bỏ, phiên không sống lại', async t => {
  const c = await h.customer(), old = twin(c), sid = sidOf(c);
  let open, entered; const gate = new Promise(resolve => { open = resolve; }), inside = new Promise(resolve => { entered = resolve; });
  const { get } = await mini(t, app => {
    app.get('/luu', async (req, res) => { entered(); await gate; req.session.ghi = 1; req.session.save(error => res.status(error ? 500 : 200).json({})); });
    app.get('/xoa', (req, res) => req.session.destroy(() => res.json({})));
  });
  const saving = get('/luu', c.cookie);
  await inside;
  await get('/xoa', c.cookie, new http.Agent());
  open();
  assert.equal((await saving).status, 200);
  assert.equal(await alive(sid), 0);
  assert.equal((await old.get('/api/users/me')).status, 401);
});

test('đăng xuất và thêm giỏ cùng lúc, 40 lượt: lượt nào cũng hết đăng nhập', async () => {
  const c0 = await h.customer();
  for (let i = 0; i < 40; i++) {
    const c = await h.login(c0.email, 'password123'), old = twin(c), sid = sidOf(c);
    const [out] = await Promise.all([c.post('/api/auth/logout'), ...[1, 2, 3].map(() => twin(old).post('/api/cart/items', { productId: 'p-phien', quantity: 1 })), twin(old).get('/api/auth/session')]);
    assert.equal(out.status, 204);
    assert.equal(await alive(sid), 0, `lượt ${i}`);
  }
});

test('khách chưa đăng nhập, phiên mới chưa lưu: thêm giỏ vẫn được', async () => {
  const c = new h.Client();
  await c.get('/api/auth/session');
  assert.equal((await c.post('/api/cart/items', { productId: 'p-phien', quantity: 2 })).status, 200);
  assert.equal((await c.get('/api/cart')).data.items[0].quantity, 2);
  await col('sessions').deleteMany({ _id: sidOf(c) }); // phiên khách hết hạn giữa chừng: không có gì để bảo vệ, tạo giỏ mới
  assert.ok([200, 403].includes((await c.post('/api/cart/items', { productId: 'p-phien', quantity: 1 })).status));
});
