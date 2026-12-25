// Chế độ chỉ xem của tài khoản quản trị demo. Đặt trước mọi route trong app.js nên route thêm sau này cũng được chặn và che.
const { HttpError } = require('../lib/http-error');
const { currentUser } = require('./auth');
const { isDemoAdmin } = require('../config/demo');

const MESSAGE = 'Tài khoản demo chỉ xem được, không thay đổi được dữ liệu.';
// Mặc định chặn mọi lệnh ghi. Chỉ mở đăng nhập, đăng xuất và giỏ hàng (nằm trong phiên của chính người đang xem).
const OPEN = [/^\/auth\/(login|register|logout)$/, /^\/cart(\/|$)/, /^\/checkout\/quote$/];
const readonlyError = () => new HttpError(403, 'DEMO_READONLY', MESSAGE);

const HIDDEN = 'Đã ẩn';
const MASKS = {
  phone: s => `${s.slice(0, 3)}***${s.slice(-3)}`,
  email: s => s.replace(/^(.)[^@]*/, '$1***'),
  transactionNo: s => `***${s.slice(-4)}`,
  address: () => HIDDEN, content: () => HIDDEN, hint: () => HIDDEN, note: () => HIDDEN, refundNote: () => HIDDEN,
};
/** Che theo tên trường, ở mọi độ sâu của câu trả lời. */
function mask(value) {
  if (Array.isArray(value)) return value.map(mask);
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, typeof v === 'string' && v && Object.hasOwn(MASKS, key) ? MASKS[key](v) : mask(v)]));
}

async function demoReadonly(req, res, next) {
  // currentUser() đánh dấu req.demoAdmin khi route cần đăng nhập; route công khai không đi qua đó nên giữ nguyên dữ liệu.
  const json = res.json.bind(res);
  res.json = body => json(req.demoAdmin && res.statusCode < 400 ? mask(body) : body);
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.session?.userId) return next();
  if (isDemoAdmin(await currentUser(req)) && !OPEN.some(path => path.test(req.path))) throw readonlyError();
  next();
}
module.exports = { demoReadonly, readonlyError, mask };
