# Quy tắc đặt hàng và chuyển khoản

Viết ngày 29/12/2026, sau khi nộp đồ án, có AI hỗ trợ. Mười quy tắc dễ sai nhất về tiền, kho và voucher, viết lại từ code đang chạy. Mỗi quy tắc có tiêu chí chấp nhận (Cho, Khi, Thì), chỗ xử lý trong code và test giữ nó.

`backend/tests/docs.test.js` đọc file này mỗi lần chạy `npm test`: tên hàm hoặc tên test ghi ở đây mà không còn trong code thì test báo lỗi.

## Bảng tra

| Mã | Quy tắc | Code | Test |
|---|---|---|---|
| DH-01 | Bấm đặt nhiều lần chỉ ra một đơn | `backend/src/modules/orders/orders.service.js` › `createOrder` | `part-b.integration.cjs` › "#6 hai yêu cầu đặt đơn cùng khóa khi kho còn 1 trả cùng một đơn" |
| DH-02 | Không bán quá số còn trong kho | `backend/src/modules/inventory/inventory.service.js` › `takeForOrder` | `inventory.integration.cjs` › "Lúc trừ kho mà tồn không đủ: báo hết hàng, tồn giữ nguyên, không ghi sổ" |
| DH-03 | Khung giờ do server quyết định | `backend/src/modules/orders/delivery.js` › `resolveSlot` | `delivery.test.js` › "11:15 thì khung 12:00 đã quá gần; 23:00 giờ VN (16:00 UTC) chỉ còn ngày mai, sang đúng ngày" |
| DH-04 | Voucher theo quầy chỉ giảm món đúng quầy | `backend/src/modules/orders/pricing.js` › `eligibleSubtotal` | `vouchers.integration.cjs` › "giỏ trộn: chỉ giảm trên tiền món đúng quầy, đơn tối thiểu tính cả giỏ, mã tiền cố định không giảm quá tiền món được tính" |
| DH-05 | Hủy đơn trả lại lượt voucher và hàng, một lần | `backend/src/modules/vouchers/vouchers.service.js` › `release` | `part-b.integration.cjs` › "hủy đơn: hoàn kho đúng một lần, hủy lần hai vẫn trả đơn" |
| DH-06 | Giao không được phải ghi lý do và số trả kho | `backend/src/modules/orders/orders.service.js` › `restockedItems` | `orders.integration.cjs` › "bắt buộc có lý do và số trả kho cho đúng, đủ mọi món" |
| CK-01 | Chuyển thiếu thì cộng dồn | `backend/src/modules/payments/settle.js` › `allocate` | `money.integration.cjs` › "chuyển thiếu hai lần, cộng lại đủ thì đơn đã thanh toán; mã QR đổi theo số còn thiếu" |
| CK-02 | Chuyển thừa thì tách phần thừa để hoàn | `backend/src/modules/payments/settle.js` › `splitExcess` | `money.integration.cjs` › "chuyển thừa một lần: đơn đã thanh toán, chỉ phần thừa cần hoàn" |
| CK-03 | Quá hạn thì hủy đơn, tiền đã nhận vào danh sách hoàn | `backend/src/modules/orders/orders.service.js` › `expireUnpaid` | `money.integration.cjs` › "gia hạn đúng một lần, quá hạn thì hủy và hoàn phần đã nhận" |
| CK-04 | Một khoản tiền chỉ ghi một lần, khoản không khớp đơn không bị bỏ | `backend/src/modules/payments/unmatched.service.js` › `remember` | `money.integration.cjs` › "cùng một thông báo gửi 5 lần song song: khoản khớp và khoản chưa khớp đều chỉ ghi một lần" |

## Đặt hàng

**DH-01. Bấm đặt nhiều lần chỉ ra một đơn.**
- Cho giỏ có món cuối cùng trong kho, khi trình duyệt gửi hai yêu cầu cùng `Idempotency-Key`, thì có đúng một đơn và cả hai yêu cầu nhận về đơn đó.
- Cho khóa đã dùng cho một đơn, khi gửi lại khóa đó với nội dung khác, thì server trả `409 IDEMPOTENCY_CONFLICT`.

**DH-02. Không bán quá số còn trong kho.**
- Cho món còn 3, khi hai đơn cùng lúc lấy mỗi đơn 2, thì một đơn qua, đơn kia nhận `409 OUT_OF_STOCK`, kho còn 1.
- Ngoại lệ: hàng bán theo kg đi theo bước 0,5 kg, hàng khác theo bước 1.

**DH-03. Khung giờ do server quyết định.**
- Cho lúc 11:15, khi khách mở trang thanh toán, thì khung sớm nhất là 16:00–18:00, vì khung 12:00 bắt đầu sau chưa đầy 1 giờ.
- Cho sau 17:00, thì chỉ còn khung ngày mai.
- Chưa làm: lịch nghỉ lễ, kiểm địa chỉ có trong nội thành TP.HCM hay không. Trang thanh toán báo trước là địa chỉ ngoài vùng sẽ bị hủy đơn và hoàn tiền.

**DH-04. Voucher theo quầy chỉ giảm món đúng quầy.**
- Cho giỏ chỉ có bia, khi nhập VEGGIE10 (quầy Rau - Củ), thì báo giá và đặt đơn đều trả `409 VOUCHER_NOT_APPLICABLE`.
- Cho giỏ có 400.000 đ bia và 50.000 đ rau, khi nhập VEGGIE10, thì giảm 5.000 đ, bằng 10% tiền rau.
- Đơn tối thiểu tính trên cả giỏ. Mã tiền cố định không giảm quá tiền rau: 12.000 đ rau thì FRESH20 giảm 12.000 đ.

**DH-05. Hủy đơn trả lại lượt voucher và hàng, một lần.**
- Cho đơn đã dùng voucher, khi hủy, thì hàng về kho và lượt voucher được trả trong cùng một transaction. Hủy lần nữa không cộng thêm.
- Khách tự hủy được khi đơn chờ xác nhận hoặc đã xác nhận, và chưa trả tiền.

**DH-06. Giao không được phải ghi lý do và số trả kho.**
- Cho đơn đang giao, khi admin hủy mà thiếu lý do, thì trả `400 CANCEL_REASON_REQUIRED`. Thiếu số trả kho của một món thì trả `400 RESTOCK_INVALID`.
- Số trả kho được bằng 0, vì đồ tươi mang về có thể không bán lại được.

## Chuyển khoản

**CK-01. Chuyển thiếu thì cộng dồn.**
- Cho đơn 400.000 đ, khi khách chuyển 300.000 đ, thì đơn vẫn chờ, mã QR đổi thành 100.000 đ và lần đầu được giữ hàng thêm 15 phút.
- Khi khách chuyển nốt 100.000 đ, thì đơn đã thanh toán.
- Ngoại lệ: đơn COD hoặc VNPay nhận chuyển khoản thiếu thì khoản đó vào danh sách cần hoàn.

**CK-02. Chuyển thừa thì tách phần thừa để hoàn.**
- Cho đơn đã đủ tiền, thì phần vượt thành một dòng riêng cần hoàn. Tổng các dòng luôn bằng số tiền nhận được.

**CK-03. Quá hạn thì hủy đơn, tiền đã nhận vào danh sách hoàn.**
- Cho đơn chuyển khoản quá 30 phút (hoặc hết phần gia hạn) mà chưa đủ tiền, khi server quét mỗi phút một lần, thì đơn hủy, hàng về kho, phần tiền đã nhận vào danh sách cần hoàn.
- Trước khi hủy, server cộng lại tiền một lần nữa. Đủ rồi thì xác nhận chứ không hủy.

**CK-04. Một khoản tiền chỉ ghi một lần, khoản không khớp đơn không bị bỏ.**
- Cho SePay gửi cùng một thông báo 5 lần, thì chỉ ghi một dòng.
- Cho nội dung có chữ `FM` kèm số nhưng không đúng đơn nào, thì khoản tiền vào mục Tiền chưa khớp đơn để admin gán.
- Cách trả lời SePay từng ca: [api.md](api.md), mục Trả lời SePay.

## Chưa có quy tắc

- **Trả hàng sau khi đã giao.** Web ghi chính sách đổi trả và số điện thoại, nhưng hệ thống chưa có bước nào để ghi yêu cầu hay hoàn một phần. `delivered` là trạng thái cuối.
- **Đối soát chủ động.** Chưa đọc API giao dịch của SePay để tìm khoản bị sót.
