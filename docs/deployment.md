# Triển khai FreshMart

```
Trình duyệt ──► Vercel (Angular, tên miền của nhóm)
                  │  /api/*, /images/*  (chuyển tiếp, người dùng chỉ thấy một tên miền)
                  ▼
                Render (Express, Singapore) ──► MongoDB Atlas (Singapore)
Ảnh sản phẩm: Cloudinary (trình duyệt tải thẳng)     Thanh toán: VNPay sandbox hoặc cổng giả lập
```

Vì sao chuyển tiếp `/api` qua Vercel: đăng nhập dùng cookie session `HttpOnly` + CSRF. Frontend và backend chung một tên miền thì cookie là cookie của chính trang, không bị trình duyệt chặn như cookie bên thứ ba.

Các bước dưới chỉ cần làm một lần. Không đưa chuỗi kết nối, mật khẩu, khóa API vào Git hay ảnh chụp.

## 0. Chuẩn bị (một lần)

1. Code đã ở nhánh `main` và GitHub Actions xanh hết.
2. Cập nhật luật kiểm tra trên Atlas: `cd backend` rồi `npm run db:setup` (không xóa dữ liệu).
3. Atlas → **Network Access** có `0.0.0.0/0` (Render không có IP cố định).
4. Atlas → **Database Access**: tạo user riêng cho server, ví dụ `render`, quyền `readWrite` trên `freshmart`. Lấy chuỗi `mongodb+srv://render:<mật khẩu>@...`.

## 1. Backend lên Render

1. Đăng nhập https://render.com bằng GitHub → **New → Blueprint** → chọn repo `WEB2`. Render đọc `render.yaml` ở gốc repo và tạo service `freshmart-api` (vùng Singapore, gói Free).
2. Render hỏi các biến bí mật, điền:

| Biến | Giá trị |
|---|---|
| `MONGODB_URI` | chuỗi Atlas của user `render` |
| `FRONTEND_ORIGIN` | tên miền frontend, ví dụ `https://freshmart-web2.vercel.app` (chưa có thì điền tạm, sửa ở bước 3) |
| `BACKEND_URL` | **giống `FRONTEND_ORIGIN`** (cổng thanh toán trả khách về `/api/...` qua Vercel) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_FOLDER` | như trong `backend/.env` trên máy |
| `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | Gmail + **mật khẩu ứng dụng** (Google Account → Bảo mật → Mật khẩu ứng dụng). Bỏ trống thì "Quên mật khẩu" báo chưa cấu hình, phần còn lại vẫn chạy |

`SESSION_SECRET` Render tự sinh. Khi chưa điền `PAYMENT_PROVIDER` hoặc chưa có TMN code, backend vẫn dùng cổng mock để demo. Muốn VNPay sandbox thật, đặt `PAYMENT_PROVIDER=vnpay`, thêm `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` và dùng đúng `BACKEND_URL` public để VNPay gọi IPN/return.

Chuyển khoản QR (tự xác nhận): tạo webhook SePay "Có tiền vào", URL `https://<backend>/api/payments/sepay/webhook`, xác thực API Key. Trên Render điền `BANK_CODE`, `BANK_ACCOUNT`, `BANK_HOLDER`, `SEPAY_API_KEY` (trùng API Key ở SePay). Trong webhook, phần **bỏ qua nếu nội dung không có mã thanh toán** phải tắt; bật thì khoản khách ghi sai mã không tới server và mục Tiền chưa khớp đơn luôn trống. Phần **tự động gửi lại khi server trả lỗi** phải bật; tắt thì một lần server lỗi là mất hẳn thông báo đó. Đổi `paymentMethod` trong schema nên chạy `npm run db:setup` một lần với chuỗi Atlas của tài khoản quản trị.

3. Chờ deploy xong, mở `https://freshmart-api-j7f6.onrender.com/api/health` → thấy `"status":"ok"` và `"database":"connected"`.
   Nếu Render đặt tên khác (tên đã có người dùng), sửa hai dòng `destination` trong `frontend/vercel.json` cho đúng rồi commit.

## 2. Frontend lên Vercel

1. Đăng nhập https://vercel.com bằng GitHub → **Add New → Project** → chọn repo `WEB2`.
2. **Root Directory**: `frontend`. Framework: Angular (Vercel tự nhận). Build và thư mục đầu ra đã khai báo trong `frontend/vercel.json`, không cần sửa.
3. **Deploy**. Xong sẽ có địa chỉ dạng `https://<tên-project>.vercel.app`.
4. Quay lại Render → Environment: đặt `FRONTEND_ORIGIN` và `BACKEND_URL` đúng bằng địa chỉ này (không có `/` ở cuối) → **Save, rebuild and deploy**.

## 3. Tên miền riêng (tùy chọn)

1. Đăng ký `.id.vn` tại tenten.vn (miễn phí cho công dân 18–23 tuổi, xác minh eKYC).
2. Vercel → Project → **Settings → Domains** → thêm tên miền. Vercel hiện bản ghi DNS cần tạo (A hoặc CNAME).
3. Tenten → Quản lý tên miền → **DNS** → tạo đúng các bản ghi đó. Chờ vài phút đến vài giờ, Vercel tự cấp HTTPS.
4. Render: đổi `FRONTEND_ORIGIN` và `BACKEND_URL` sang tên miền mới.

## 4. Kiểm tra sau khi deploy

- Trang chủ, danh mục, trang sản phẩm mở được; ảnh hiện.
- Đăng ký, đăng nhập, tải lại trang vẫn còn đăng nhập (cookie hoạt động).
- Thêm giỏ, đặt đơn COD; đặt đơn VNPay → cổng (giả lập) → quay về trang kết quả "đã thanh toán".
- Admin: đổi trạng thái đơn, xem bảng luật "Thường được mua cùng" ở Tổng quan.
- Chạy Lighthouse (Chrome DevTools → Lighthouse, chế độ Mobile) trên trang chủ.

## 5. Tài khoản quản trị riêng

Tài khoản `admin@freshmart.vn` ở trang đăng nhập là tài khoản demo, chỉ xem được. Muốn xử lý đơn trên bản thật thì tạo tài khoản riêng **trước khi** deploy bản 25/12/2026, trên máy của người quản trị:

1. Trong `backend/.env` trên máy, đặt `MONGODB_URI` và `MONGODB_DB` là database của bản thật.
2. `cd backend`, chạy `npm run create:admin` để xem đang có những tài khoản quản trị nào. Lệnh này không ghi gì.
3. Chạy `npm run create:admin -- --apply`, nhập email (khác email demo), số điện thoại, họ tên và mật khẩu từ 12 ký tự. Mật khẩu không hiện trên màn hình.
4. Đăng nhập thử ở `/dang-nhap`, rồi trả `backend/.env` về database dùng để phát triển.

## 6. Nâng cấp lên bản 25/12/2026

Bản cũ và bản mới chạy cùng nhau được trong lúc deploy, và web chạy đúng cả khi chưa chạy script dữ liệu nào. Không có biến môi trường mới.

1. Sao lưu: `mongodump --uri="<chuỗi kết nối>" --db=freshmart --out=backup-<ngày>`. Khôi phục thử sang một tên khác để chắc bản sao dùng được: `mongorestore --uri="<chuỗi kết nối>" --nsFrom="freshmart.*" --nsTo="freshmart_thu.*" backup-<ngày>`, xem xong thì xóa `freshmart_thu`.
2. Tạo tài khoản quản trị riêng (mục 5).
3. **Backend trước, frontend sau.** Giao diện mới gọi các API chỉ có ở backend mới. Push lên `main` thì cả hai cùng deploy và Vercel thường xong trước, nên tạm thời trang quản trị có thể báo lỗi. Muốn tránh thì deploy Render trước rồi mới cho Vercel deploy.
4. Khi `/api/health` của bản mới đã chạy và bản cũ đã tắt, chạy từng lệnh ở chế độ chỉ xem, đọc kết quả rồi mới thêm `-- --apply`:

| Lệnh | Việc | Quay lui |
|---|---|---|
| `npm run migrate:payments` | Khoản chuyển thiếu của đơn đã hủy chuyển sang "cần hoàn tiền". Chạy lại một lần sau 35 phút, vì SePay có thể gửi lại trong khoảng 33 phút | `npm run migrate:payments -- --undo --apply` |
| `npm run backfill:orders` | Thêm trường tìm kiếm và giờ phải giao cho đơn cũ | Lệnh ghi ở đầu file script |
| `npm run inventory:open` | Mở sổ kho cho hàng có từ trước | Lệnh ghi ở đầu file script |

5. Chạy `npm run check:stock`, kết quả mong đợi là `Lệch: 0`.

Quay lui code: chọn bản deploy trước trên Render và Vercel. Dữ liệu bản mới ghi thì bản cũ vẫn đọc được, nhưng bản cũ không hiện khoản tiền chưa khớp và không cộng dồn khoản chuyển thiếu. Nếu quay lui sau khi đã có đơn trả thành nhiều lần, đối chiếu các đơn đó với sao kê.

## 7. Nâng cấp lên bản 29/12/2026

Không có biến môi trường mới, không cần chạy lại `db:setup`. Sao lưu như bước 1 của mục 6 trước khi chạy lệnh nào có `--apply`.

**Gia hạn voucher, cần trước 01/01/2027.** Không phải chờ deploy bản mới: sửa tay ở `/admin/voucher` bằng tài khoản quản trị riêng cũng được. Dùng lệnh thì đặt `MONGODB_URI`, `MONGODB_DB` trong `backend/.env` trên máy là của bản thật, rồi trong thư mục `backend`:

1. `npm run vouchers:extend` chỉ xem. Đọc hai dòng `Máy chủ` và `Database` để chắc là đúng bản thật.
2. `npm run vouchers:extend -- --apply` ghi, và lưu một file `voucher-gia-han-<giờ>.json` trong thư mục đang đứng.
3. Trả lại: `npm run vouchers:extend -- --undo <file>` để xem, thêm `--apply` để ghi. Mã đã được sửa tay ở chỗ khác thì giữ nguyên.

Lệnh chỉ đổi ngày kết thúc của mã mẫu đang bật và còn đúng ngày 31/12/2026, thành 31/03/2027.

**Voucher theo quầy.** Trước đây giỏ chỉ có bia vẫn dùng được mã rau củ. Thứ tự:

1. Backend mới phải chạy trước giao diện mới, vì backend cũ từ chối trường `categoryIds` khi admin lưu mã. Đẩy một lần lên `main` thì Render và Vercel cùng deploy và Vercel thường xong trước, nên cần tắt tự deploy của Vercel, chờ Render xong rồi mới deploy giao diện.
2. Backend mới chạy rồi mà chưa chạy lệnh thì mã cũ vẫn giảm cho mọi món như trước. Chạy `npm run vouchers:scope` để xem, thêm `-- --apply` để ghi. Lệnh chọn quầy và sửa tên cho 5 mã mẫu còn đúng tên cũ: VEGGIE10, FRESH20, FRUIT5, PROTEIN20, HEALTHY12.
3. Trả lại: `npm run vouchers:scope -- --undo <file>`, thêm `--apply` để ghi. Quay lui code mà không trả lại dữ liệu vẫn chạy được, vì bản cũ bỏ qua `categoryIds`.

## Lưu ý gói miễn phí

- Render Free tắt máy chủ sau 15 phút không có truy cập; lượt đầu sau đó chờ khoảng nửa phút đến một phút. Trước buổi demo mở `/api/health` để đánh thức. Muốn luôn thức: tạo lịch gọi `https://<tên miền>/api/health` mỗi 10 phút trên cron-job.org hoặc UptimeRobot.
- Ảnh upload qua admin lưu trên Cloudinary (ổ đĩa Render bị xóa mỗi lần deploy, không dùng để lưu ảnh).
- Push lên `main` là Render và Vercel tự deploy lại.
