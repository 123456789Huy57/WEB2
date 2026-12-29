# Quyết định thiết kế

Gom ngày 29/12/2026, có AI hỗ trợ. File này chỉ ghi lý do đã có sẵn trong code, tài liệu của repo hoặc thử lại được. Quyết định nào chưa thấy lý do viết ra thì không có ở đây. Cột "Phương án khác" là cách làm mà lý do đó loại trừ, không phải biên bản thảo luận của nhóm.

| Quyết định | Phương án khác | Vì sao không chọn | Cái giá | Nguồn |
|---|---|---|---|---|
| Giao không được là một kiểu hủy, bắt buộc có lý do và số trả kho | Thêm trạng thái riêng "giao thất bại" | Doanh thu, voucher và gợi ý đều đã loại đơn `cancelled`; bản cũ không đọc được trạng thái lạ trong lúc deploy | Muốn đếm đơn giao thất bại phải lọc theo lý do | `config/commerce.js` |
| Khoản chuyển thiếu giữ `status: failed`, thêm `responseCode: UNDERPAID` | Thêm một `status` mới | Bản cũ vẫn đọc được dữ liệu khi hai bản chạy cùng lúc | Tên `failed` dễ hiểu nhầm, phải đọc `responseCode` | `payments/settle.js` |
| Tiền chưa khớp đơn chỉ lưu đoạn mã khách ghi | Lưu cả nội dung chuyển khoản | Nội dung có thể chứa thông tin riêng của người gửi | Admin phải mở sao kê để đối chiếu | `payments/unmatched.service.js` |
| Đơn chuyển khoản giữ hàng 30 phút, VNPay 15 phút | Dùng chung một hạn | Chuyển khoản cần thêm thời gian mở app ngân hàng | Hàng bị giữ lâu hơn khi khách bỏ ngang | `config/commerce.js` |
| Tối đa 10 đơn COD chờ xác nhận mỗi tài khoản | Mức thấp hơn | Tài khoản khách dùng thử được nhiều người dùng chung | Một người vẫn giữ được hàng của 10 đơn trong 48 giờ | `config/commerce.js` |
| Món và lịch sử trạng thái nhúng trong đơn; sổ kho tách riêng | Tách hết, hoặc nhúng hết | Món luôn đọc cùng đơn và có giới hạn; sổ kho tăng mãi và cần tra riêng | Đổi tên sản phẩm không đổi trên đơn cũ, đây là chủ ý | `docs/database.md` |
| Đếm đơn từng trạng thái bằng các câu đếm riêng | Gộp một lần bằng `$group` | Với 20.000 đơn, đếm riêng khoảng 12 ms, gộp hơn 150 ms | Bảy câu truy vấn thay vì một | `orders/orders.service.js` |
| Lời hứa giờ giao là câu cố định, test đối chiếu với server (29/12/2026) | Gọi API để hiện khung sớm nhất ở đầu mọi trang | Thêm một lượt gọi ở mọi trang, và chỗ đó trống khi server Render đang ngủ | Đầu trang không nói khung cụ thể, khách thấy ở trang thanh toán | `frontend/src/app/core/delivery.ts` |
| Tìm kiếm chỉ bỏ bớt vài từ trong danh sách (29/12/2026) | Hiện món khớp nhiều từ nhất | "khoai lan", "cá thu", "nước rửa bát" sẽ ra món cửa hàng không có | "đồ nấu lẩu" vẫn không ra gì | `frontend/src/app/core/search.ts` |
