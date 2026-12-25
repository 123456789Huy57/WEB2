// Tài khoản quản trị dùng chung, hiện công khai ở trang đăng nhập (frontend/src/app/pages/login/login.ts): ai cũng vào được
// nên chỉ được xem. Nhận biết theo email cố định, không cần biến môi trường hay sửa dữ liệu.
const DEMO_ADMIN_EMAIL = 'admin@freshmart.vn';
const isDemoAdmin = user => user?.email === DEMO_ADMIN_EMAIL;
module.exports = { DEMO_ADMIN_EMAIL, isDemoAdmin };
