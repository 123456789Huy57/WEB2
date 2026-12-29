/** Ngày theo giờ Việt Nam, dạng YYYY-MM-DD, cộng thêm `days` ngày. toISOString() trần cho ra ngày hôm qua từ 0 đến 7 giờ sáng. */
export const vnDay = (days = 0, now = Date.now()): string => new Date(now + 7 * 3600000 + days * 86400000).toISOString().slice(0, 10);
