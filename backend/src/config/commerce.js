// Commerce rules (shipping, sale price, quantity steps, order statuses). See docs/api.md.
// Inputs must be validated before calling these helpers.
// Controllers import these rules instead of duplicating them.
const SHIPPING_FEE = 20000;
const FREE_SHIPPING_FROM = 300000;
const ORDER_FLOW = ['pending', 'confirmed', 'preparing', 'shipping', 'delivered'];
const TRANSITIONS = Object.freeze({ pending: ['confirmed', 'cancelled'], confirmed: ['preparing', 'cancelled'], preparing: ['shipping', 'cancelled'], shipping: ['delivered', 'cancelled'], delivered: [], cancelled: [] });
// Lý do hủy. Đơn đang giao mà không giao được cũng là hủy, nhưng bắt buộc có lý do và số hàng trả lại kho cho từng món.
// Không thêm trạng thái riêng: doanh thu, voucher, gợi ý đều đã loại đơn 'cancelled', và bản cũ đọc được trong lúc deploy.
const CANCEL_REASONS = ['khach_doi_y', 'khong_lien_lac', 'khach_tu_choi', 'sai_dia_chi', 'het_hang', 'khac'];
const EXPIRED_REASON = 'qua_han'; // chỉ hệ thống ghi
// Lý do chỉnh kho bằng tay, kèm chiều được phép: 1 chỉ tăng, -1 chỉ giảm, 0 cả hai.
const ADJUST_REASONS = { nhap_hang: 1, kiem_ke: 0, hong: -1, mat: -1, khac: 0 };
const CUSTOMER_CANCEL_STATUSES = ['pending', 'confirmed'];
// Đơn tiền mặt giữ hàng tới 48 giờ mà chưa thu đồng nào. Mức 10 vì tài khoản khách dùng thử được nhiều người dùng chung.
const MAX_PENDING_COD = 10;
const PAYMENT_METHODS = ['cod', 'vnpay', 'bank'];
const ONLINE_METHODS = ['vnpay', 'bank']; // trả trước: giữ hàng có hạn, chưa trả thì chưa xử lý đơn
const BANK_TIMEOUT_MINUTES = 30; // chuyển khoản cần thêm thời gian mở app ngân hàng
const PARTIAL_EXTEND_MINUTES = 15; // khách chuyển thiếu thì được thêm chừng này phút, một lần cho mỗi đơn
const PAYMENT_TIMEOUT_MINUTES = 15; // đơn VNPay giữ hàng tối đa chừng này phút nếu khách chưa trả tiền
const shippingFee = subtotal => subtotal === 0 || subtotal >= FREE_SHIPPING_FROM ? 0 : SHIPPING_FEE;
const salePrice = p => p.sale_price > 0 && p.sale_price < p.price ? p.sale_price : p.price;
const quantityStep = p => p.unit.toLowerCase() === 'kg' ? 0.5 : 1;
module.exports = { SHIPPING_FEE, FREE_SHIPPING_FROM, ORDER_FLOW, TRANSITIONS, ADJUST_REASONS, CANCEL_REASONS, EXPIRED_REASON, CUSTOMER_CANCEL_STATUSES, MAX_PENDING_COD, PAYMENT_METHODS, ONLINE_METHODS, PAYMENT_TIMEOUT_MINUTES, BANK_TIMEOUT_MINUTES, PARTIAL_EXTEND_MINUTES, shippingFee, salePrice, quantityStep };
