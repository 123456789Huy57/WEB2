/**
 * Lời hứa giao hàng, một nguồn cho mọi trang. Khung giờ thật do server quyết định (backend/src/modules/orders/delivery.js)
 * và trang thanh toán lấy từ API. Test tests/delivery.test.ts chạy khung giờ của server qua từng phút trong ngày,
 * nên đổi khung ở server mà quên sửa câu ở đây thì test đỏ. Câu trong src/index.html là chữ tĩnh, cũng được test này giữ.
 * Chưa có lịch nghỉ lễ: server nhận đơn đủ khung vào cả ngày Tết.
 */
/** Đặt tới giờ này thì vẫn còn khung giao trong hôm nay */
export const SAME_DAY_UNTIL = '17:00';
export const SAME_DAY = `Đặt trước ${SAME_DAY_UNTIL}, nhận trong ngày theo khung giờ bạn chọn`;
export const SLOT_TIMES = ['9:00–11:00', '12:00–14:00', '16:00–18:00', '18:00–20:00'];
/** Cách ngắn cho chỗ hẹp */
export const SHORT = `Đặt trước ${SAME_DAY_UNTIL}, nhận trong ngày`;
export const AREA = 'nội thành TP.HCM';
/** Server chưa kiểm địa chỉ, nên phải báo trước cho khách chuyện gì xảy ra khi địa chỉ ngoài vùng */
export const AREA_NOTE = `Chỉ giao ${AREA}. Địa chỉ ngoài vùng, cửa hàng sẽ hủy đơn và hoàn tiền.`;
