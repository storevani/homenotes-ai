# Kiểm thử backend Rust (nhánh thử nghiệm)

Mốc đối chiếu: `main` tại `ba19e5b`. Dùng Node 24, Rust stable,
máy chủ loopback tách biệt, dữ liệu sinh mới và khóa thử sinh ngẫu nhiên.
Cách chạy: [server-rust/README.md](../server-rust/README.md).

## Kết quả cục bộ

- Đạt: `npm run typecheck`, `npm run build`, `cargo build --locked`,
  `cargo test --locked` (16), `cargo fmt --check`.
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

## Kiểm tra lại sau khi đo bản release

- Image Docker ở `270c367` build và khởi động thành công trên GitHub
  Actions (non-root, không có Node trong runtime). Lần đo đầu với 1.000
  ghi chú cho thấy truy vấn prefix chậm hơn Node: p50 18,30 so với 7,71 ms.
  EXPLAIN cho thấy SQLite 3.50.2 tra MATCH từng rowid, trong khi SQLite
  3.54.1 của Node quét FTS trước. Dùng CROSS JOIN có điều kiện rowid để
  giữ thứ tự quét này. Test mới so sánh cả 100 hàng, thứ tự và đoạn trích
  với câu truy vấn gốc. Kiểm tra độc lập thêm 20 trường hợp tìm kiếm.
- Task Center bỏ qua việc dựng đối tượng JSON nếu nội dung không có
  dấu `[`. Kiểm tra xen kẽ trên 1.000 ghi chú vẫn trả đủ 125 tác vụ.
- CI lần đầu quá thời gian tìm nút đóng menu iPad. Chạy lại luồng bàn
  phím riêng 15 lần cho mỗi backend đều đạt. Bổ sung kiểm tra chuyển
  focus sang editor trước khi chuyển sang nút mở menu, không tăng
  timeout hoặc bỏ bất kỳ kiểm tra bàn phím nào.
- Dùng kết quả workflow **Rust backend parity** tại đúng commit PR để
  kiểm tra image, hiệu năng release và luồng trình duyệt sau thay đổi.

## Chưa xác minh cục bộ

Không có Docker CLI/daemon trong máy build. Cần có kết quả build image,
đo release, kiểm tra volume và diễn tập khôi phục ở môi trường đích.
Chưa đăng nhập Google thật, gọi AI có phí, chạy trên dữ liệu thật,
thực hiện triển khai hay chuyển backend mặc định.
