const session = require('express-session');
const env = require('./env');
const { getMongoClient } = require('./database');

// Hai chỗ thư viện xử lý chưa đúng khi một phiên bị xóa (đăng xuất, đổi mật khẩu) trong lúc yêu cầu khác của phiên đó đang chạy:
// 1. Yêu cầu kia lưu phiên: connect-mongo ghi kiểu upsert nên phiên đã xóa sống lại, cookie cũ lại đăng nhập được.
//    Nhớ các phiên vừa xóa và bỏ qua lần lưu tới sau. Đủ cho một tiến trình Node, giống khóa giỏ trong cart.service.js.
// 2. Yêu cầu kia chỉ gia hạn phiên: thư viện báo lỗi sau khi đã trả lời xong, Express đóng luôn kết nối và yêu cầu kế tiếp hỏng.
//    Không còn phiên thì không có gì để gia hạn, nên bỏ qua đúng lỗi đó; lỗi khác vẫn báo.
const KEEP_REMOVED = 5 * 60 * 1000;
const removed = new Map(); // mã phiên -> lúc xóa
function rememberRemoved(sid, now = Date.now()) {
  for (const [id, at] of removed) { if (now - at < KEEP_REMOVED) break; removed.delete(id); }
  removed.set(sid, now);
}
const GONE = 'Unable to find the session to touch'; // connect-mongo không có mã lỗi riêng
function guardStore(store) {
  const { set, touch, destroy } = store;
  store.set = (sid, data, done = () => {}) => removed.has(sid) ? done(null) : set.call(store, sid, data, error => {
    // Lệnh lưu gửi đi trước nhưng tới MongoDB sau lệnh xóa: dọn lại lần nữa.
    if (removed.has(sid)) destroy.call(store, sid, () => done(error)); else done(error);
  });
  store.touch = (sid, data, done = () => {}) => touch.call(store, sid, data, error => done(error?.message === GONE ? null : error));
  store.destroy = (sid, done) => { rememberRemoved(sid); return destroy.call(store, sid, done); };
  return store;
}

function createSessionMiddleware() {
  const options = {
    name: env.sessionCookieName,
    secret: env.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: env.nodeEnv === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: env.sessionMaxAge,
    },
  };
  if (env.mongodbUri) {
    const { MongoStore } = require('connect-mongo');
    options.store = guardStore(MongoStore.create({
      client: getMongoClient(),
      dbName: env.mongodbDb,
      collectionName: 'sessions',
      ttl: env.sessionMaxAge / 1000,
    }));
    options.store.on('error', error => {
      console.error('Session store error:', error.name);
    });
  }
  // Without MongoDB, MemoryStore is used only for local starter checks.
  // Auth endpoints use this same middleware; B adds cart routes.
  return session(options);
}

module.exports = { createSessionMiddleware };
