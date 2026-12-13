# Kiểm thử backend Rust (nhánh thử nghiệm)

Mốc đối chiếu: `main` tại `ba19e5b`. Dùng Node 24, Rust stable,
máy chủ loopback tách biệt, dữ liệu sinh mới và khóa thử sinh ngẫu nhiên.
Cách chạy: [server-rust/README.md](../server-rust/README.md).

## Kết quả cục bộ

- Đạt: `npm run typecheck`, `npm run build`, `cargo build --locked`,
  `cargo test --locked` (14), `cargo fmt --check`.
- Đạt trên Rust qua `HOMENOTES_TEST_BACKEND=rust`: smoke, hardening,
  features (84), ownership (30), TOTP encryption, backup portability,
  phase-C (mật khẩu cũ, 2FA, giới hạn, migration schema thật từ Phase B).
- Đạt: PWA/offline và Chromium cho editor, iPhone SE, iPad Mini
  ở cả hai hướng. Kiểm tra thêm: mở Task Center, lưu ngoại tuyến,
  xung đột khi đồng bộ và giữ hai bản sau khi tải lại.
- Đạt: chuyển Node → Rust → Node và Rust → Node → Rust với cùng dữ liệu
  cho từng lượt thử, bao gồm tạo/xác minh/khôi phục archive từ runtime
  còn lại và so sánh nội dung byte của tệp đã phục hồi.
- Đạt: AI giả lập, phản hồi SSE và NDJSON qua loopback, cấu hình mã hóa,
  lịch sử chat, callback OAuth trả lỗi có state một lần, Drive giả lập,
  lịch backup quá hạn và retention. Không gửi dữ liệu ra dịch vụ thật.
- Đo thử `node scripts/bench-rust.mjs debug`: đủ 1.000 ghi chú, 30
  mẫu/API. Với máy đang chạy nhiều test đồng thời, bản Rust **debug**
  có p50 danh sách/tìm kiếm/tác vụ cao hơn Node. Chưa thể kết luận bản
  release nhanh hơn. Không dùng kết quả debug làm tiêu chí chuyển đổi.

## Chưa xác minh cục bộ

Không có Docker CLI/daemon trong máy build. Cần có kết quả build image,
đo release, kiểm tra volume và diễn tập khôi phục ở môi trường đích.
Chưa đăng nhập Google thật, gọi AI có phí, chạy trên dữ liệu thật,
thực hiện triển khai hay chuyển backend mặc định.
