// Chuỗi kết nối cho test tích hợp. Trên CI bắt buộc đặt MONGODB_TEST_URI: không được tự rơi về MONGODB_URI
// trong .env (có thể là database thật). Trên máy từng người thì giữ cách cũ.
function testUri(fallback) {
  const uri = process.env.MONGODB_TEST_URI?.trim();
  if (uri) return uri;
  if (process.env.CI) throw new Error('Thiếu MONGODB_TEST_URI. Test tích hợp trên CI chỉ chạy với MongoDB tạm.');
  return fallback || 'mongodb://127.0.0.1:27017';
}
module.exports = { testUri };
