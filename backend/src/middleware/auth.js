const { HttpError } = require('../lib/http-error');
const users = require('../modules/users/users.model');
const { isDemoAdmin } = require('../config/demo');
/** Tài khoản của phiên hiện tại. Nhớ trong request để chỗ gọi sau không phải đọc lại database. */
async function currentUser(req) {
  if (!req.session.userId) return null;
  if (req.cachedUser?.id === req.session.userId) return req.cachedUser;
  const user = await users.findById(req.session.userId);
  if (!user || user.isActive === false || (user.authVersion || 0) !== (req.session.authVersion || 0)) {
    delete req.session.userId;
    delete req.session.authVersion;
    delete req.session.cart;
    return null;
  }
  req.cachedUser = user;
  req.demoAdmin = isDemoAdmin(user);
  return user;
}
async function requireAuth(req, res, next) {
  const user = await currentUser(req);
  if (!user) throw new HttpError(401, 'AUTH_REQUIRED', 'Bạn cần đăng nhập.');
  req.user = users.publicUser(user);
  next();
}
function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') throw new HttpError(403, 'ADMIN_REQUIRED', 'Bạn không có quyền quản trị.');
  next();
}
module.exports = { currentUser, requireAuth, requireAdmin };
