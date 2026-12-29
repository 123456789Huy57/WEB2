# FreshMart

Website đi chợ online kèm **Meal Planner**: chọn những nguyên liệu đang có trong bếp, FreshMart gợi ý món nấu được và thêm phần còn thiếu vào giỏ theo đúng quy cách đóng gói ngoài cửa hàng.

Đồ án môn Web2, Nhóm 1, Trường Đại học Kinh tế - Luật (ĐHQG-HCM).

- Website: https://web-2-two-lyart.vercel.app
- Trang quản trị: https://web-2-two-lyart.vercel.app/admin
- Kiểm tra API: https://web-2-two-lyart.vercel.app/api/health

## Tính năng

**Khách hàng**
- Xem 227 sản phẩm trong 13 quầy, tìm kiếm không cần gõ dấu, hiểu tên gọi khác (thịt lợn, thịt heo) và lỗi gõ, lọc theo giá và loại, so sánh sản phẩm.
- Giỏ hàng cập nhật ngay, voucher, miễn phí giao cho đơn từ 300.000 đ.
- Đặt đơn với khung giờ giao hàng, thanh toán bằng tiền mặt (COD), VNPay hoặc chuyển khoản VietQR tự xác nhận. Chuyển thiếu thì chuyển nốt phần còn lại.
- Theo dõi, hủy và mua lại đơn hàng; danh sách món đã mua xếp theo số lần mua; tra cứu đơn bằng mã.
- Meal Planner: 66 công thức, chấm điểm theo nguyên liệu đang có, quy đổi gram sang gói hàng thật, chỉnh theo số người ăn.
- Cộng đồng: đăng bài, bình luận, thả cảm xúc, bình chọn, xem món được nấu nhiều nhất trong ngày.
- Đánh giá sản phẩm (chỉ khi đã nhận hàng), gợi ý "thường được mua cùng".

**Quản trị**
- Đơn cần xử lý xếp theo giờ phải giao; tìm, lọc trên toàn bộ đơn; giao không được thì ghi lý do và số hàng trả lại kho.
- Bảng tổng quan giá trị đơn đặt, tiền đã thu, đơn hàng, sản phẩm bán chạy, sắp hết hàng và luật mua kèm.
- Quản lý sản phẩm, danh mục, tồn kho, đơn hàng, voucher, khách hàng, đánh giá và bài viết cộng đồng.
- Xác nhận chuyển khoản bằng tay, gán khoản tiền ghi sai mã vào đúng đơn, theo dõi các khoản cần hoàn.
- Sổ kho từng sản phẩm: bán, trả lại, nhập, hỏng, mất; đối chiếu tồn với sổ.
- Rà soát ảnh lỗi. Tài khoản quản trị demo xem được mọi trang nhưng không sửa được gì.

## Công nghệ

| Phần | Công nghệ |
|---|---|
| Frontend | Angular 20, TypeScript, standalone component, signals |
| Backend | Node.js 22, Express 5 |
| Database | MongoDB Atlas, MongoDB Node.js driver (không dùng Mongoose), `$jsonSchema` |
| Đăng nhập | Session phía server, cookie `HttpOnly`, CSRF token, bcrypt |
| Thanh toán | VNPay (sandbox), VietQR + SePay webhook |
| Hạ tầng | Vercel (frontend), Render (backend), Cloudinary (ảnh) |
| Kiểm thử | Node.js test runner: unit test và integration test, GitHub Actions chạy ở mỗi lần push |

## Kiến trúc

```
Trình duyệt
    │
    ▼
Vercel ── Angular (giao diện)
    │   /api/*  được chuyển tiếp nên frontend và backend dùng chung một tên miền
    ▼
Render ── Express API ──► MongoDB Atlas
              │
              ├──► VNPay, SePay (thanh toán)
              ├──► Cloudinary (ảnh)
              └──► SMTP (email quên mật khẩu, nhận ưu đãi)
```

## Cấu trúc thư mục

```
WEB2/
├── frontend/              Ứng dụng Angular
│   ├── src/app/pages/     Trang cho khách (trang chủ, sản phẩm, giỏ, thanh toán, Meal Planner...)
│   ├── src/app/admin/     Trang quản trị
│   ├── src/app/core/      Service, guard, interceptor, kiểu dữ liệu dùng chung
│   ├── src/app/shared/    Component dùng lại (thẻ sản phẩm, hộp thoại, pipe...)
│   └── public/data/       Dữ liệu mẫu để khởi tạo database
├── backend/               API Express
│   ├── src/modules/       Mỗi nghiệp vụ một thư mục: routes, controller, service
│   ├── src/middleware/    Đăng nhập, phân quyền, CSRF, ghi log, xử lý lỗi
│   ├── scripts/           Khởi tạo và đồng bộ dữ liệu
│   └── tests/             Unit test và integration test
├── docs/                  Tài liệu API, database, triển khai, thiết kế
└── render.yaml            Cấu hình triển khai backend trên Render
```

## Chạy trên máy

**Cần có:** Node.js 22 trở lên và một chuỗi kết nối MongoDB (Atlas hoặc MongoDB chạy ở máy, phải là replica set vì đặt đơn dùng transaction).

**1. Lấy code**

```bash
git clone https://github.com/123456789Huy57/WEB2.git
cd WEB2
```

**2. Cấu hình backend**

Sao chép `backend/.env.example` thành `backend/.env` rồi điền tối thiểu hai biến:

```
MONGODB_URI=<chuỗi kết nối MongoDB>
SESSION_SECRET=<chuỗi ngẫu nhiên>
```

Tạo `SESSION_SECRET` bằng lệnh:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Các biến còn lại (VNPay, SePay, Cloudinary, SMTP) có thể để trống. Khi đó web dùng cổng thanh toán giả lập, lưu ảnh ở máy và ghi email vào hộp thư thử thay vì gửi thật.

**3. Chạy backend** (cửa sổ terminal thứ nhất)

```bash
cd backend
npm ci
npm run check:db     # kiểm tra kết nối database
npm run db:setup     # chỉ cần khi database còn trống
npm run dev          # http://localhost:3000
```

**4. Chạy frontend** (cửa sổ terminal thứ hai)

```bash
cd frontend
npm install
npm start            # http://localhost:4200
```

**5. Tạo tài khoản quản trị** (tùy chọn)

Điền `DEV_ADMIN_EMAIL`, `DEV_ADMIN_PHONE`, `DEV_ADMIN_PASSWORD` trong `backend/.env` rồi chạy `npm run seed:admin` trong thư mục `backend`. Tài khoản khách thì tự đăng ký trên giao diện. Bản thật dùng `npm run create:admin`, xem [docs/deployment.md](docs/deployment.md) mục 5.

## Lệnh thường dùng

Chạy trong thư mục `backend`:

| Lệnh | Việc |
|---|---|
| `npm run dev` | Chạy API, tự khởi động lại khi sửa code |
| `npm start` | Chạy API ở chế độ production |
| `npm test` | Unit test, không cần database |
| `npm run test:integration` | Integration test phần tài khoản, phiên đăng nhập và sản phẩm |
| `npm run test:b` | Integration test giỏ, đơn, thanh toán, kho, voucher |
| `npm run test:c` | Integration test đối soát tiền, quản trị đơn, tài khoản demo, sổ kho, voucher |
| `npm run check:db` | Kiểm tra kết nối database và in lý do nếu lỗi |
| `npm run db:setup` | Tạo collection, luật kiểm tra, index và dữ liệu mẫu còn thiếu. Chạy lại không mất dữ liệu |
| `npm run db:sync` | Cập nhật nội dung sản phẩm và công thức, không đụng tới giá, tồn kho, đơn hàng |
| `npm run audit:data` | Rà dữ liệu trước khi demo: ảnh, tồn kho, voucher, nguyên liệu Meal Planner |
| `npm run seed:admin` | Tạo tài khoản quản trị từ thông tin trong `.env` |
| `npm run create:admin` | Xem hoặc tạo tài khoản quản trị, mật khẩu gõ từ bàn phím |
| `npm run check:stock` | So tồn kho với tổng sổ kho, chỉ đọc |
| `npm run inventory:open` | Mở sổ kho cho hàng có từ trước khi có sổ |
| `npm run migrate:payments` | Chuyển khoản thiếu của đơn đã hủy sang cần hoàn tiền |
| `npm run backfill:orders` | Thêm trường tìm kiếm cho đơn cũ |
| `npm run vouchers:extend` | Gia hạn voucher mẫu hết hạn 31/12/2026 |
| `npm run vouchers:scope` | Giới hạn 5 voucher mẫu theo đúng quầy ghi trong tên |
| `npm run mail:inbox` | Xem email thử khi chưa cấu hình SMTP |

Các lệnh `create:admin`, `inventory:open`, `migrate:payments`, `backfill:orders`, `vouchers:extend`, `vouchers:scope` mặc định chỉ xem. Muốn ghi thì thêm `-- --apply`.

Integration test tự tạo một database tạm và xóa sau khi chạy, không ảnh hưởng dữ liệu đang dùng.

Chạy trong thư mục `frontend`: `npm start` để chạy giao diện, `npm run build` để đóng gói bản production, `npm run test:layout` (sau khi build, cần Chrome) để tìm chữ bị cắt ở màn hình hẹp, `npm test` để kiểm tra quy tắc giỏ hàng, mua lại, đơn hàng và tìm kiếm (cần Node.js 22.18 trở lên). `node tools/search.ts "thịt lợn"` thử ô tìm kiếm ngay trên terminal.

## Cập nhật sau khi nộp đồ án

**29/12/2026, vòng 3.** Sửa sau khi nộp bài, có AI hỗ trợ viết code, test và tài liệu. Không thêm biến môi trường. Thứ tự deploy xem [docs/deployment.md](docs/deployment.md) mục 7.

- **Voucher hết hạn.** Mọi mã mẫu hết hạn ngày 31/12/2026. Có lệnh gia hạn, chỉ xem trước khi ghi và trả lại được. Khi không còn mã nào đang chạy, trang Ưu đãi nói rõ thay vì để trống. Form tạo mã không còn điền sẵn một ngày đã qua.
- **Voucher theo quầy.** Trước đây giỏ chỉ có bia vẫn được giảm bằng mã rau củ, trái cây, thịt cá. Giờ server kiểm từng món trong giỏ khi báo giá và khi đặt đơn, chỉ giảm trên tiền món đúng quầy. Admin chọn quầy khi tạo mã.
- **Giờ giao.** Web từng hứa giao trong 1–2 giờ, trong khi server chỉ có bốn khung: đặt lúc 11:15 thì sớm nhất là 16:00. Giờ mọi trang ghi "Đặt trước 17:00, nhận trong ngày theo khung giờ bạn chọn", lấy từ một file và có test đối chiếu với khung giờ của server. Cũng sửa các câu sai khác: ví MoMo, đặt hàng không cần tài khoản, giao tỉnh lân cận, phí theo khoảng cách. Chưa có lịch nghỉ lễ và server chưa kiểm địa chỉ có nằm trong nội thành hay không.
- **Phiên đăng nhập.** Bấm đăng xuất đúng lúc một tab khác đang sửa giỏ thì phiên vừa xóa bị ghi lại, cookie cũ vẫn đăng nhập được. Đã sửa. Lỗi này lộ ra khi tìm nguyên nhân test tích hợp lúc xanh lúc đỏ; test đó giờ chạy 45 lượt liền đều xanh.
- **Tìm theo tên món ăn.** "lạc rang", "thịt nạc xay", "thịt bò xào" trước đây ra 0 món. Giờ web tìm phần nguyên liệu và ghi rõ đang hiện kết quả cho từ nào. "thịt kho tàu" ra thịt heo. Chỉ hiểu một danh sách từ ngắn (rang, xào, kho, nạc), nên "đồ nấu lẩu" vẫn chưa ra.
- **Trang Tổng quan** tách "Giá trị đơn đặt" và "Đã thu". Trước đây ô "Doanh thu" cộng cả đơn chưa trả tiền.
- **Tài liệu:** quy tắc nối tới test, sơ đồ xử lý đơn vẽ lại theo code, sửa số sai trong docs/database.md.

Chưa có: trả hàng sau khi giao, đối soát chủ động với SePay, lịch nghỉ lễ, số đo trên khách thật.

**25/12/2026, vòng 2.** Sửa cả backend và frontend, có AI hỗ trợ viết code và test. Không thêm biến môi trường. Thứ tự deploy và các script dữ liệu xem [docs/deployment.md](docs/deployment.md) mục 6.

- **Đối soát chuyển khoản.** Trước đây khách chuyển thiếu thì đơn không được xác nhận, chuyển thừa thì không ai được nhắc hoàn, và nếu admin xác nhận tay rồi SePay mới báo thì cùng một khoản bị đưa vào danh sách hoàn tiền. Giờ các khoản lẻ được cộng dồn, phần thừa tách riêng để hoàn, khoản ghi sai mã vào mục Tiền chưa khớp đơn.
- **Giao không được.** Đơn đang giao hủy được, bắt buộc ghi lý do và số hàng thật sự trả lại kho.
- **Trang Đơn hàng.** Trước đây giao diện chỉ tải 100 đơn mới nhất rồi tự lọc. Giờ server tìm, lọc, đếm và chia trang trên toàn bộ đơn.
- **Tìm kiếm.** Xếp theo độ khớp, hiểu tên gọi vùng miền, sửa lỗi gõ và luôn ghi rõ khi đang hiện kết quả cho từ khác. Trên 40 câu do nhóm phát triển tự soạn, số câu không ra kết quả giảm từ 17 xuống 0. Bộ này cũng dùng để chỉnh thuật toán nên chưa phải số đo trên khách thật; cách kiểm tra lại: `npm test` trong `frontend`.
- **Sổ kho.** Xem được từng lần thay đổi của một sản phẩm và đối chiếu tồn với sổ.
- **Tài khoản quản trị demo** chỉ xem được, dữ liệu cá nhân được che ở server.
- Mỗi tài khoản có tối đa 10 đơn COD chờ xác nhận.

Chưa thử với người dùng thật.

**25/12/2026, vòng 1.** Chỉ sửa frontend, không đổi API, database hay biến môi trường.

- **Món đã mua** (`/san-pham?mua=1`): khách quen thêm lại món cũ mà không phải tìm. Giỏ trống cũng gợi ý bốn món hay mua. Cách đo có ích hay không: tỷ lệ dòng hàng trong đơn mới là món khách đã từng mua, tính được từ collection `orders` sẵn có.
- **Sửa món lỗi ngay trong giỏ**: trước đây món vừa hết hàng biến mất khỏi giỏ, khách bấm đặt hàng thì bị trả về giỏ mà không biết phải sửa gì. Giờ giỏ và trang thanh toán ghi rõ món nào, kho còn bao nhiêu, kèm nút sửa. Cách đo: số lần `POST /api/orders` trả về `CART_INVALID` mà sau đó khách vẫn đặt được đơn.
- Điện thoại: tổng tiền và nút đặt hàng dính đáy ở giỏ và thanh toán; bỏ nhầm món thì có nút Hoàn tác; lỗi trong form đưa con trỏ tới đúng ô.
- Server Render đang ngủ: hiện khung chờ thay cho trang trống; khách đã đăng nhập không còn bị đẩy sang trang Đăng nhập; giỏ và đơn hàng đang tải thì không báo nhầm là "trống".
- Hiệu ứng ngắn cho giỏ hàng, xem [docs/design-system.md](docs/design-system.md) mục 7.

## Lỗi thường gặp

| Thông báo | Cách sửa |
|---|---|
| `MONGODB_URI đang trống` | Kiểm tra file tên đúng là `.env`, nằm trong thư mục `backend` và đã lưu |
| `querySrv ECONNREFUSED` | Mạng chặn bản ghi DNS SRV. Dùng chuỗi kết nối dạng `mongodb://...` (mục Legacy trên Atlas) |
| `bad auth` | Sai tên đăng nhập hoặc mật khẩu trong chuỗi kết nối |
| `Cổng 3000 đang được dùng` | Tắt terminal backend cũ (Ctrl + C) rồi chạy lại |

## Tài liệu

| Tài liệu | Nội dung |
|---|---|
| [docs/api.md](docs/api.md) | Danh sách API, quy ước và quy tắc nghiệp vụ |
| [docs/database.md](docs/database.md) | 21 collection, thuộc tính, quan hệ, [ERD](docs/erd.png) |
| [docs/quy-tac-dat-hang.md](docs/quy-tac-dat-hang.md) | 10 quy tắc đặt hàng và chuyển khoản, mỗi quy tắc nối tới code và test |
| [docs/so-do-xu-ly-don.md](docs/so-do-xu-ly-don.md) | Sơ đồ trạng thái đơn và đối soát chuyển khoản |
| [docs/quyet-dinh.md](docs/quyet-dinh.md) | Quyết định thiết kế, phương án khác, cái giá |
| [docs/deployment.md](docs/deployment.md) | Triển khai lên Vercel, Render, MongoDB Atlas |
| [docs/design-system.md](docs/design-system.md) | Màu, chữ, khoảng cách và quy tắc giao diện |
| [backend/README.md](backend/README.md) | Cấu trúc và quy ước code backend |
| [frontend/README.md](frontend/README.md) | Cấu trúc và quy ước code frontend |

## Nhóm thực hiện

| Thành viên | Phụ trách chính |
|---|---|
| Nguyễn Quang Huy (nhóm trưởng) | Kế hoạch, backend giỏ hàng, đơn hàng, thanh toán, BPMN, triển khai |
| Vũ Đại Đồng | ERD, dữ liệu, backend phần dữ liệu |
| Hoàng Phương Anh | Thiết kế UI/UX, frontend, use case, test case |
| Bùi Lê Hạnh Nguyên | Thiết kế UI/UX, frontend, slide |
| Nguyễn Lê Quỳnh Thơ | Sitemap, frontend Meal Planner, backend tài khoản, sản phẩm, cộng đồng |
