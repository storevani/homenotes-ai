# Backend Rust (chạy thử độc lập)

Nhánh này chuyển API của bản 1.0.0 ở `ba19e5b` sang Axum, Tokio và
SQLite có FTS5. Giữ API cũ; bổ sung [bản sao ghi chú trên thiết bị](../docs/DEVICE-SYNC.md)
qua React/PWA và hai API đồng bộ của Rust.
`npm start`, `Dockerfile` và Compose mặc định vẫn dùng Node. Không có
proxy sang Node trong tiến trình Rust. Node 24 dùng để build frontend,
chạy test đối chiếu và chạy công cụ khôi phục ngoại tuyến hiện có.

## Thử trên máy riêng

Từ thư mục gốc, dùng Rust stable (edition 2024), trình biên dịch C và Node 24:

```sh
npm ci
npm run build
cargo build --locked --manifest-path server-rust/Cargo.toml
unset DB_PATH HOMENOTES_SERVER_KEY HOMENOTES_PUBLIC_URL TRUST_PROXY
DATA_DIR="$(mktemp -d)" HOST=127.0.0.1 PORT=3300 NODE_ENV=development \
  server-rust/target/debug/homenotes-server
```

Truy cập http://127.0.0.1:3300 và tạo tài khoản thử. Dùng bản
`--release` để đo hiệu năng: mã Argon2id, scrypt và SQLite trong cấu
hình debug không đại diện cho bản phát hành.

Hoặc dùng `docker compose -f docker-compose.rust.yml up --build`.
Cấu hình thử nghiệm tạo volume riêng và chỉ mở cổng loopback. Lệnh
`docker compose -f docker-compose.rust.yml down` dừng ứng dụng, giữ nguyên
volume. Image chạy người dùng thường, không cần Node khi phục vụ API.

## Kiểm thử

```sh
cargo test --locked --manifest-path server-rust/Cargo.toml
npx --no-install playwright install chromium
export HOMENOTES_TEST_BACKEND=rust
node scripts/test-isolation-guards.mjs
npm run test:smoke
npm run test:features
npm run test:ownership
npm run test:hardening
npm run test:totp-encryption
npm run test:backup-portability
npm run test:phase-c
npm run test:pwa-offline
npm run test:browser
node scripts/test-rust-interop.mjs
node scripts/test-device-sync-browser.mjs
```

Các lệnh trên tự khởi tạo dữ liệu giả và máy chủ cục bộ riêng. Không đặt
`BASE` trỏ vào máy chủ có dữ liệu thật. Kiểm thử phase-C cần lịch sử
Git đầy đủ. Bỏ `HOMENOTES_TEST_BACKEND` để chạy lại các test cũ với Node.

`test-rust-interop.mjs` dừng từng backend trước khi backend kia mở **cùng**
bộ dữ liệu thử. Hai chiều đều kiểm tra phiên đăng nhập, FTS, revision 409,
nhánh con được khôi phục, byte tệp đính kèm, tạo/kiểm tra/khôi phục backup
mã hóa, `quick_check` và khóa ngoại.

Đo p50/p95 với cùng 1.000 ghi chú, mỗi API 5 lần làm nóng rồi 30 lần
đọc (HTTP loopback đến khi giải mã JSON xong):

```sh
cargo build --release --locked --manifest-path server-rust/Cargo.toml
node scripts/bench-rust.mjs
```

## Vận hành và quay lại Node

1. Chưa chuyển production. Diễn tập trên bản sao riêng, không bật lịch
   sao lưu hoặc kết nối tài khoản thật trong môi trường thử nghiệm.
2. Trước chuyển đổi đã được duyệt, dừng ghi và dừng backend cũ. Sao lưu
   **toàn bộ** DATA_DIR, kể cả attachments, backups, SQLite và WAL,
   cùng khóa máy chủ `.server-key` hoặc cấu hình `HOMENOTES_SERVER_KEY`
   hiện có. Nếu dùng DB_PATH ngoài DATA_DIR, sao lưu riêng cả tệp liên quan.
   Kiểm tra có thể khôi phục bản sao trước khi thay backend.
3. Chỉ chạy một backend trên một bộ dữ liệu tại một thời điểm. Giữ đúng
   cấu hình HOST, PORT, DATA_DIR, DB_PATH, COOKIE_SECURE, TRUST_PROXY,
   HOMENOTES_PUBLIC_URL và cùng khóa máy chủ. Kiểm tra đăng nhập, sửa và
   tải lại, đồng bộ xung đột, tải tệp, backup/restore trên bản sao.
4. Nếu cần quay lại, dừng Rust, giữ bản sao sau thử nghiệm, mở lại bằng
   bản Node ban đầu khi schema vẫn là 7 và dữ liệu kiểm tra hợp lệ.
   Nếu kiểm tra không đạt, giữ cả hai bản để đối soát và khôi phục nguyên
   bộ bản sao trước chuyển đổi. Không ghi đè các chỉnh sửa mới.

## Phạm vi và khác biệt

- So với `main` ở trên; không nhập thay đổi chưa hợp nhất từ PR #10,
  #11. Thứ tự/giới hạn và lọc thẻ dùng hợp đồng cũ.
- DB dùng một kết nối SQLite WAL có khóa tuần tự ngoài luồng xử lý HTTP.
  Các tác vụ nặng như nén ZIP, KDF và sao lưu có thể tăng thời gian chờ của
  yêu cầu khác. Cần đo tải thực tế trước khi chấp nhận chuyển đổi.
- Khởi động từ chối schema mới hơn v7 hoặc DB chưa đánh phiên bản có bảng.
  Xuất ZIP đặt Content-Type rõ ràng là `application/zip`. Thứ tự import
  thư mục dựa vào đường dẫn Unicode, không phải collation ICU tiếng Việt.
- Các kiểm thử không dùng tài khoản Google thật hay API AI trả phí. Phải
  xác minh riêng tích hợp thật, hoạt động sau reverse proxy và phục hồi khi
  mất điện trước khi dùng bản này làm backend mặc định.
