const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const bcrypt = require('bcryptjs');
const users = require('../users/users.model');
const v = require('../../lib/validation');
const { HttpError } = require('../../lib/http-error');
const { currentUser } = require('../../middleware/auth');
const { csrfToken } = require('../../middleware/csrf');
const env = require('../../config/env');
const { isDemoAdmin } = require('../../config/demo');
/** Tài khoản trả cho giao diện; readOnly để khóa sẵn các nút ghi. Việc chặn thật nằm ở middleware demo-readonly. */
const sessionUser = user => ({ ...users.publicUser(user), ...(isDemoAdmin(user) ? { readOnly: true } : {}) });
const save = req => promisify(req.session.save).call(req.session);
const dummyHash = bcrypt.hash('freshmart-dummy-password', 12);

async function session(req, res) {
  const user = await currentUser(req);
  const token = csrfToken(req);
  await save(req);
  res.json({ user: user ? sessionUser(user) : null, csrfToken: token });
}
async function beginSession(req, user, rememberMe = false) {
  // Preserve a guest's cart, but never carry another account's cart into a login.
  const cart = (!req.session.userId || req.session.userId === user.id) && Array.isArray(req.session.cart) ? req.session.cart : [];
  await promisify(req.session.regenerate).call(req.session);
  req.session.userId = user.id;
  req.session.authVersion = user.authVersion || 0;
  req.session.cart = cart.map(item => ({ productId: item.productId, quantity: item.quantity }));
  req.session.cookie.maxAge = rememberMe ? 7 * 24 * 60 * 60 * 1000 : env.sessionMaxAge;
  const token = csrfToken(req);
  await save(req);
  req.demoAdmin = isDemoAdmin(user); // phiên vừa mở cho tài khoản này
  return { user: sessionUser(user), csrfToken: token };
}
async function register(req, res) {
  const body = v.object(req.body, ['fullName', 'email', 'phone', 'password']);
  const now = new Date().toISOString();
  const id = `u-${randomUUID()}`;
  const user = { _id: id, id, fullName: v.text(body.fullName, 'Họ tên', 2, 100), email: v.email(body.email), phone: v.phone(body.phone), address: '', role: 'customer', isActive: true, authVersion: 0, createdAt: now, updatedAt: now };
  user.passwordHash = await bcrypt.hash(v.password(body.password), 12);
  await users.insert(user);
  res.status(201).json(await beginSession(req, user));
}
async function login(req, res) {
  const body = v.object(req.body, ['email', 'identifier', 'password', 'rememberMe']);
  if (body.email !== undefined && body.identifier !== undefined) v.bad('Chỉ gửi email hoặc identifier.');
  const identifier = v.text(body.identifier ?? body.email, 'Email hoặc số điện thoại', 3, 254);
  if (typeof body.password !== 'string' || !body.password.length || Buffer.byteLength(body.password, 'utf8') > 72) v.bad('Mật khẩu không hợp lệ.');
  const password = body.password;
  if (body.rememberMe !== undefined) v.boolean(body.rememberMe, 'rememberMe');
  const user = identifier.includes('@')
    ? await users.findByEmail(v.email(identifier))
    : /^0\d{9}$/.test(identifier)
      ? await users.findByPhone(identifier)
      : env.nodeEnv === 'development'
        ? await users.users().findOne({ username: identifier, role: 'admin' })
        : null;
  const valid = await bcrypt.compare(password, user?.passwordHash || await dummyHash);
  if (!valid || !user || user.isActive === false) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Tài khoản hoặc mật khẩu chưa đúng.');
  res.json(await beginSession(req, user, body.rememberMe));
}
async function logout(req, res) {
  await promisify(req.session.destroy).call(req.session);
  res.clearCookie(env.sessionCookieName, { path: '/', httpOnly: true, sameSite: 'lax', secure: env.nodeEnv === 'production' });
  res.status(204).end();
}
module.exports = { session, register, login, logout };
