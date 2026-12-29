# Sơ đồ xử lý đơn và đối soát chuyển khoản

Vẽ lại ngày 29/12/2026 theo code đang chạy, có AI hỗ trợ. Hình 3.20 và 3.21 trong báo cáo cuối kỳ là quy trình lúc nộp bài: khi đó hủy đơn là trả hết hàng về kho và tiền ghi sai mã phải xác nhận tay.

## Trạng thái đơn

Các mũi tên khớp với `TRANSITIONS` trong `backend/src/config/commerce.js`, `backend/tests/docs.test.js` kiểm điều đó.

```mermaid
stateDiagram-v2
  [*] --> pending: khách đặt, trừ kho ngay
  pending --> confirmed: cửa hàng xác nhận (đơn trả trước phải đủ tiền)
  confirmed --> preparing: soạn hàng
  preparing --> shipping: giao cho shipper
  shipping --> delivered: giao xong, COD tính là đã thu
  pending --> cancelled: khách hủy, cửa hàng hủy, quá hạn
  confirmed --> cancelled: khách hủy khi chưa trả tiền, cửa hàng hủy
  preparing --> cancelled: cửa hàng hủy, trả đủ hàng về kho
  shipping --> cancelled: giao không được, ghi lý do và số trả kho từng món
  delivered --> [*]
  cancelled --> [*]: trả lượt voucher, tiền đã nhận vào danh sách hoàn
```

Quá hạn: chuyển khoản 30 phút, VNPay 15 phút, COD chờ xác nhận 48 giờ. Server quét mỗi phút.

## Khi SePay báo có tiền vào

```mermaid
flowchart TD
  A[SePay gửi thông báo] --> B{Đúng khóa?}
  B -- Không --> B1[401, không xử lý]
  B -- Đúng --> C{Tiền vào và đọc được mã đơn có thật?}
  C -- Không, nhưng có chữ FM kèm số --> C1[Tiền chưa khớp đơn]
  C1 --> C2{Admin xem sao kê}
  C2 -- Gán vào đơn --> E
  C2 -- Không phải của cửa hàng --> C3[Bỏ qua, ghi lý do]
  C -- Không liên quan --> C4[Không lưu]
  C -- Có --> D{Đã ghi khoản này chưa?}
  D -- Rồi --> D1[Không ghi thêm]
  D -- Chưa --> E{Trạng thái đơn}
  E -- Đã hủy --> R[Danh sách cần hoàn]
  E -- Đã đủ tiền, do admin xác nhận tay --> F{Bằng hoặc hơn số đã xác nhận?}
  F -- Có, lần đầu --> F1[Cùng một khoản, không hoàn. Phần hơn thì hoàn]
  F1 -. phần hơn .-> R
  F -- Ít hơn, hoặc đã khớp một khoản trước đó --> R
  E -- Đã đủ tiền, do SePay báo --> R
  E -- Chưa đủ tiền --> G{Cộng các khoản đã nhận}
  G -- Đơn COD hoặc VNPay mà khoản này thiếu --> R
  G -- Còn thiếu --> G1[Mã QR đổi thành số còn thiếu. Lần đầu giữ hàng thêm 15 phút]
  G1 --> G2{Hết hạn mà vẫn thiếu?}
  G2 -- Có --> G3[Hủy đơn, hàng về kho]
  G3 --> R
  G2 -- Khách chuyển thêm --> A
  G -- Đủ --> P[Đơn đã thanh toán]
  G -- Thừa --> P2[Đơn đã thanh toán, tách phần thừa]
  P2 --> R
  R --> R1[Admin chuyển trả khách rồi bấm Đã hoàn tiền]
```

Mọi nhánh tiền đi qua một hàm `settleOrder` trong `backend/src/modules/payments/settle.js`, chạy trong transaction. Đổi luật tiền thì sửa hàm đó, sửa sơ đồ này và [quy-tac-dat-hang.md](quy-tac-dat-hang.md).
