# Sơ đồ database FreshMart (MongoDB)

Database `freshmart`. Quy ước chung: ID là chuỗi, tiền là số nguyên VND, thời gian ISO 8601 UTC. Cột **Quản lý** cho biết phần nào được ghi vào collection.

## Tổng quan

| Collection | Quản lý | Trạng thái | Nội dung |
|---|---|---|---|
| `users` | A | Đã có | Tài khoản khách/admin, mật khẩu băm, token khôi phục |
| `products` | A (thuộc tính, giá) + B (`stock`) | Đã có | Sản phẩm; `stock` chỉ B được đổi |
| `categories` | A | Đã có | Danh mục, danh mục con |
| `sessions` | A | Đã có | Session, CSRF, **giỏ hàng** (`cart`) |
| `auditLogs` | A | Đã có | Nhật ký API ghi, tự xóa sau 90 ngày |
| `communityPosts` | Cộng đồng | Đã có | Bài viết, kèm bình luận, cảm xúc, bình chọn |
| `communitySaves` | Cộng đồng | Đã có | Bài viết và món khách đã lưu |
| `subscribers` | Chung | Đã có | Email đăng ký nhận ưu đãi |
| `orders` | B | Mới | Đơn hàng kèm bản chụp giá/tên/địa chỉ |
| `vouchers` | B | Mới | Mã giảm giá |
| `voucherUsages` | B | Mới | Mỗi lần dùng voucher cho một đơn |
| `inventoryMovements` | B | Mới | Lịch sử tăng/giảm tồn kho |
| `savedVouchers` | B | Mới (đã chốt làm) | Voucher khách đã lưu |
| `recipes` | Meal Planner | Mới | Công thức món ăn (66 món) |
| `ingredients` | Meal Planner | Mới | Nguyên liệu (83 loại) |
| `ingredientProducts` | Meal Planner | Mới | Nguyên liệu nào mua bằng sản phẩm nào |
| `stores` | Chung | Mới | Danh sách cửa hàng |
| `recipeCooks` | Meal Planner | Mới | Lượt "nấu" món, dùng cho tab Cộng đồng |
| `reviews` | Đánh giá | Mới | Đánh giá sản phẩm của khách đã nhận hàng |
| `payments` | Thanh toán | Mới | Giao dịch VNPay, cổng giả lập, chuyển khoản SePay và xác nhận tay |
| `unmatchedTransfers` | Thanh toán | 25/12/2026 | Khoản chuyển khoản không tìm ra đơn, chờ admin xử lý |

Tổng cộng 21 collection, 19 trong số đó có luật kiểm tra (`sessions` và `auditLogs` không có).

Giỏ hàng **không** có collection riêng: nằm trong `sessions` ở trường `cart` (contract mục 2).

## Quan hệ (ERD)

```mermaid
erDiagram
  users ||--o{ orders : "đặt"
  users ||--o{ savedVouchers : "lưu"
  users ||--o{ voucherUsages : "dùng"
  orders ||--|{ ORDER_ITEM : "items (nhúng)"
  orders ||--o{ inventoryMovements : "trừ/hoàn kho"
  orders ||--o| voucherUsages : "áp dụng"
  vouchers ||--o{ voucherUsages : "được dùng"
  vouchers ||--o{ savedVouchers : "được lưu"
  categories ||--o{ products : "chứa"
  products ||--o{ inventoryMovements : "biến động"
  products ||--o{ ORDER_ITEM : "bản chụp"
  recipes ||--|{ RECIPE_LINE : "ingredients (nhúng)"
  ingredients ||--o{ RECIPE_LINE : "dùng trong"
  ingredients ||--|| ingredientProducts : "mua bằng"
  ingredientProducts }o--o{ products : "productIds"
  recipes ||--o{ recipeCooks : "được nấu"
  users ||--o{ recipeCooks : "nấu"
  products ||--o{ reviews : "được đánh giá"
  users ||--o{ reviews : "viết"
  orders ||--o{ reviews : "chứng minh đã mua"
  orders ||--o{ payments : "thanh toán"
  orders |o--o{ unmatchedTransfers : "được gán vào"
```

Bản đầy đủ có các trường chính: [erd.png](erd.png) (nguồn: [erd.mmd](erd.mmd), sửa rồi vẽ lại bằng `npx @mermaid-js/mermaid-cli -i erd.mmd -o erd.png`). GitHub tự vẽ sơ đồ quan hệ bên trên. Muốn đưa vào báo cáo: mở file trên GitHub và chụp màn hình, hoặc dán khối mermaid vào https://mermaid.live để xuất ảnh.

Quy tắc nhúng/tách: `items` và `history` nhúng trong đơn vì luôn đi cùng đơn và có giới hạn; `inventoryMovements` và `voucherUsages` tách riêng vì tăng mãi và cần tra cứu độc lập.

## orders

```json
{
  "id": "ord-UUID", "orderCode": "FM-20261105-A1B2C3D4", "userId": "u-UUID",
  "customer": { "name": "", "phone": "", "email": "", "address": "", "note": "" },
  "items": [{ "productId": "p-0053", "productNameSnapshot": "", "unitSnapshot": "Kg",
              "unitPriceSnapshot": 50000, "quantity": 0.5, "lineTotal": 25000 }],
  "subtotal": 25000, "shippingFee": 20000, "productDiscount": 0, "shippingDiscount": 0,
  "discount": 0, "total": 45000, "voucherCode": null,
  "paymentMethod": "cod", "paymentStatus": "unpaid", "paidAt": null,
  "status": "pending",
  "history": [{ "from": null, "to": "pending", "actorId": "u-UUID", "at": "ISO" }],
  "idempotencyKey": "uuid", "requestHash": "sha256",
  "stockRestored": false,
  "createdAt": "ISO", "updatedAt": "ISO"
}
```

Trường thêm ngày 25/12/2026, đều không bắt buộc nên đơn cũ vẫn hợp lệ:

| Trường | Nội dung |
|---|---|
| `amountReceived` | Tiền chuyển khoản đang tính cho đơn. Nguồn đúng vẫn là `payments`, số này để hiển thị |
| `refundDue` | Phần cần hoàn cho khách |
| `cancellation` | `{ reason, note, by, at, restock }`. `restock` có khi giao không được |
| `slotStart` | Giờ bắt đầu khung giao, dùng xếp đơn cần xử lý |
| `searchText` | Mã đơn, tên, số điện thoại viết không dấu để tìm. Không trả ra API |

- `stockRestored` đảm bảo hoàn kho đúng một lần khi hủy.
- `idempotencyKey`, `requestHash` phục vụ chống đặt trùng; không trả ra API.
- Đọc đơn cũ luôn dùng snapshot, không tính lại từ `products`.

Index: `{id:1}` unique; `{orderCode:1}` unique; `{userId:1, idempotencyKey:1}` unique; `{userId:1, createdAt:-1}` (lịch sử của khách); `{status:1, createdAt:-1}` (admin lọc trạng thái); `{createdAt:-1}` (dashboard); `{createdAt:-1, id:-1}` (danh sách đơn, sang trang không lặp); `{paymentMethod:1, paymentStatus:1, status:1, paymentDueAt:1}` (quét đơn quá hạn); `{'items.productId':1, status:1}` (chặn đổi đơn vị khi còn đơn mở).

## vouchers

Cấu trúc theo `public/data/vouchers.json` của frontend, thêm `audience`, `perUserLimit`, `createdAt`, `updatedAt`.

```json
{ "id": "v-001", "code": "WELCOME10", "title": "", "description": "",
  "category": "product", "discountType": "percent", "discountValue": 10,
  "minOrderValue": 100000, "maxDiscountValue": 50000,
  "audience": "new_customer", "perUserLimit": 1,
  "usageLimit": 1000, "usedCount": 0,
  "startDate": "2026-01-01", "endDate": "2027-03-31", "isActive": true, "categoryIds": ["vegetables"] }
```

`code` lưu chữ hoa, unique. `categoryIds` (thêm 29/12/2026, không bắt buộc): các quầy được giảm; thiếu hoặc rỗng là mọi quầy.

Ba loại giới hạn, kết hợp được với nhau:

| Trường | Ý nghĩa | Ví dụ |
|---|---|---|
| `audience` | Ai được dùng: `all` (mọi khách đã đăng nhập) hoặc `new_customer` (khách chưa có đơn nào không bị hủy) | `WELCOME10`: chỉ khách mới |
| `usageLimit` | Tổng số lượt của toàn hệ thống; `null` là không giới hạn | "Chỉ 500 suất" |
| `perUserLimit` | Số lần mỗi khách được dùng; mặc định 1 | Mỗi người dùng 1 lần |

Khi khách đăng ký tài khoản mới, voucher `new_customer` tự hiện trong "Ưu đãi của tôi" nhưng vẫn được kiểm tra lại lúc đặt đơn. Tăng `usedCount` bằng cập nhật có điều kiện `usedCount < usageLimit` trong cùng transaction với đơn.

Index: `{id:1}` unique; `{code:1}` unique.

## voucherUsages

```json
{ "id": "vu-UUID", "voucherId": "v-001", "code": "WELCOME10", "userId": "u-UUID",
  "orderId": "ord-UUID", "discount": 12500, "usedAt": "ISO" }
```

Index: `{orderId:1}` unique (mỗi đơn một voucher); `{voucherId:1, userId:1}` (kiểm tra giới hạn mỗi người).

## inventoryMovements

```json
{ "id": "im-UUID", "operationId": "ord-UUID:p-0053:order", "productId": "p-0053",
  "type": "order | cancel | adjustment", "quantityDelta": -0.5, "stockAfter": 9.5,
  "orderId": "ord-UUID", "reason": "", "reasonCode": "nhap_hang | kiem_ke | hong | mat | khac | mo_so",
  "actorId": "u-UUID", "createdAt": "ISO" }
```

`operationId` unique để ghi lại cùng một thao tác không tạo hai bản ghi. `reasonCode` chỉ có ở dòng chỉnh tay từ ngày 25/12/2026.

Hàng có trước khi có sổ kho chưa có dòng nào nói số đầu. `npm run inventory:open -- --apply` thêm một dòng `opening:<productId>` bằng tồn hiện tại trừ tổng sổ, ghi rõ ngày mở sổ. Sau đó `npm run check:stock` so tồn với tổng sổ bất cứ lúc nào.

Index: `{operationId:1}` unique; `{productId:1, createdAt:-1}`; `{orderId:1}`.

## savedVouchers (tùy chọn)

```json
{ "userId": "u-UUID", "code": "WELCOME10", "savedAt": "ISO" }
```

Index: `{userId:1, code:1}` unique.

## recipeCooks (tab Cộng đồng)

```json
{ "id": "2026-11-05:rec-003:u-UUID", "recipeId": "rec-003", "actorKey": "u-UUID | s-<hash session>", "day": "2026-11-05", "servings": 2, "at": "ISO" }
```

`_id` gồm ngày + món + người nên mỗi người chỉ tính một lượt cho một món mỗi ngày. Index: `{day:1, recipeId:1}`.

## reviews

```json
{ "id": "rv-UUID", "productId": "p-0053", "userId": "u-UUID", "userName": "Lan", "orderId": "ord-UUID",
  "rating": 5, "comment": "", "hidden": false, "createdAt": "ISO", "updatedAt": "ISO" }
```

Chỉ tạo được khi khách có đơn `delivered` chứa sản phẩm. `products.rating` và `products.review_count` được tính lại từ bảng này sau mỗi thay đổi (`rating = -1` khi chưa có đánh giá). Index: `{productId:1, userId:1}` unique; `{productId:1, createdAt:-1}`.

## payments

```json
{ "id": "pay-UUID", "orderId": "ord-UUID", "orderCode": "FM-...", "userId": "u-UUID", "provider": "vnpay | mock | sepay | manual",
  "txnRef": "FM20261105...", "amount": 125000, "status": "pending | paid | failed | refund_required | refunded",
  "responseCode": "00", "transactionNo": "", "paidAt": "ISO", "createdAt": "ISO" }
```

Mỗi lần bấm thanh toán là một giao dịch mới (`txnRef` unique). Kết quả chỉ được ghi một lần (cập nhật có điều kiện `status: pending`). Đơn bị hủy trong lúc khách đang trả tiền thì giao dịch chuyển `refund_required` để admin hoàn tiền. Index: `{txnRef:1}` unique; `{orderId:1, createdAt:-1}`; `{status:1, updatedAt:-1}` (danh sách cần hoàn).

Ý nghĩa `responseCode` với chuyển khoản:

| `status` | `responseCode` | Nghĩa |
|---|---|---|
| `paid` | `FULL`, `PARTIAL` | Trả một lần, hoặc cộng từ nhiều khoản |
| `failed` | `UNDERPAID` | Đã nhận nhưng đơn chưa đủ tiền. Giữ `failed` để bản cũ đọc được |
| `failed` | `MANUAL_FIRST` | SePay báo lại khoản admin đã xác nhận tay |
| `refund_required` | `OVERPAID` | Phần thừa, tách thành dòng riêng có `txnRef` kết thúc bằng `-DU` |
| `refund_required` | `MANUAL_MISMATCH` | Số tiền ít hơn khoản đã xác nhận tay, admin kiểm tra trước khi hoàn |

`transferAmount` là số tiền khách thật sự chuyển khi khoản đó bị tách.

## unmatchedTransfers

```json
{ "id": "mã giao dịch SePay", "amount": 125000, "hint": "FM20261225 ABC", "transactionNo": "",
  "status": "open | matched | ignored", "orderId": "ord-UUID", "orderCode": "FM-...", "reason": "",
  "handledBy": "u-UUID", "handledAt": "ISO", "expireAt": "Date", "createdAt": "ISO" }
```

Chỉ lưu khoản có chữ `FM` kèm số, và chỉ lưu đoạn mã đó, không lưu cả nội dung chuyển khoản. `expireAt` đặt 90 ngày sau khi xử lý; khoản chưa xử lý không tự xóa. Index: `{id:1}` unique; `{status:1, createdAt:-1}`; `{expireAt:1}` TTL.

## products — phần liên quan tới B

- `stock` là số (có thể 0.5 với hàng Kg); chỉ `inventory service` được đổi, luôn qua cập nhật có điều kiện `stock >= quantity`.
- `sold_count` tăng khi đơn `delivered`.
- Index: `{id:1}` unique; `{slug:1}` unique; `{stock:1}` để tìm hàng tồn thấp.

## Luật kiểm tra trong MongoDB

Định nghĩa ở `src/config/schema.js`, được gắn vào từng collection khi chạy `npm run db:setup`. Dù code có lỗi, MongoDB vẫn từ chối ghi dữ liệu sai. Ví dụ:

| Collection | Luật |
|---|---|
| `products` | Có đủ id, tên, slug, danh mục, giá, đơn vị, tồn kho; **tồn kho không âm**; giá dương; giá giảm thấp hơn giá gốc |
| `orders` | Ít nhất 1 sản phẩm; số điện thoại 10 số; trạng thái và phương thức thanh toán đúng danh sách; **total = subtotal + phí ship − giảm giá**; giảm không vượt phần được giảm; đã giao thì đã thanh toán |
| `vouchers` | Mã chữ hoa; **usedCount không vượt usageLimit**; giảm % không quá 100; ngày kết thúc sau ngày bắt đầu |
| `inventoryMovements` | Loại biến động và lý do đúng danh sách; số lượng thay đổi khác 0 |
| `users` | Có id, vai trò (customer/admin), mật khẩu băm, trạng thái |

Mức kiểm tra `moderate`: áp dụng cho dữ liệu thêm mới và sửa đổi, không chặn dữ liệu cũ. `npm test` kiểm tra toàn bộ dữ liệu mẫu đều qua luật.

## Dựng database: `npm run db:setup`

Một lệnh làm 3 việc: tạo collection và gắn luật kiểm tra, tạo index, nhập dữ liệu mẫu còn thiếu (sản phẩm, danh mục, voucher, công thức, nguyên liệu, ánh xạ, cửa hàng). Chạy lại bao nhiêu lần cũng được, không xóa và không ghi đè dữ liệu đã có. Cần tài khoản có quyền quản trị database, nên chỉ leader chạy. Tài khoản quản trị tạo riêng bằng `npm run create:admin`.

## Dữ liệu khởi tạo (seed)

`npm run db:setup` nhập các file trong `frontend/public/data` vào MongoDB, chỉ thêm dòng còn thiếu. Giao diện đọc mọi thứ qua API, không đọc các file này.

| Dữ liệu | Số dòng trong file | Lệnh riêng |
|---|---|---|
| Sản phẩm | 232, trong đó 227 đang bán. Tồn kho là số thử | `npm run seed:catalog` |
| Danh mục | 13 | `npm run seed:catalog` |
| Voucher | 10 | `npm run seed:vouchers` |
| Công thức | 66 | |
| Nguyên liệu, ánh xạ sang sản phẩm | 83 và 83 | |
| Cửa hàng | 12 | |
| Bài mẫu Cộng đồng | 8 | |
| Tài khoản quản trị | không có trong file | `npm run create:admin` (bản thật), `npm run seed:admin` (máy dev) |

Sản phẩm admin tạo mới có `stock=0`, nhập hàng ở trang Tồn kho.

## Đã chốt

1. Làm `savedVouchers` trong MVP.
2. Voucher có 3 lớp giới hạn: `audience`, `usageLimit` (tổng suất), `perUserLimit` (mỗi khách).
3. `sold_count` tăng khi đơn chuyển sang `delivered`; hủy đơn đã giao không xảy ra vì `delivered` là trạng thái cuối.
4. Hủy đơn có dùng voucher thì hoàn lượt: giảm `usedCount` và xóa bản ghi `voucherUsages` trong cùng transaction với hoàn kho (`release` trong `vouchers.service.js`).
