# Kiểm tra làm mới giao diện - 2026-12-06

## Phạm vi

- Màu sáng/tối, font đóng gói cục bộ, trang đăng nhập, header, sidebar,
  danh sách ghi chú, trạng thái chưa chọn trang và header trình soạn thảo.
- Không đổi API, schema, luồng đăng nhập hoặc logic lưu ghi chú.

## Kết quả

- Khi gộp vào nhánh `release/ui-refresh-v1` trên nền 1.0.0: `npm run typecheck` đạt.
- `npm run build` đạt. Vite cảnh báo chunk Mermaid và Markdown lớn hơn 500 kB;
  chưa tối ưu bundle trong thay đổi này.
- `npm run test:smoke` đạt trên server riêng với SQLite tạm trong `/tmp`;
  health, setup, login, CRUD, FTS, export, trash.
- `npm run test:browser` đạt sau khi gộp vào 1.0.0: luồng mở trang,
  trình soạn thảo, upload, chuyển trang và điều chỉnh chia đôi trên Chromium.
- Xem trực tiếp bằng Orca browser: đăng nhập, tạo và mở ghi chú với dữ liệu
  thử riêng; kiểm tra Light và Dark ở desktop, viewport mobile 390 px.
  Ở mobile, `window.innerWidth` và `document.documentElement.scrollWidth`
  đều bằng 390 px; không có cuộn ngang toàn trang. Console không có lỗi.

## Chưa kiểm tra

- Chưa kiểm thử thiết bị di động vật lý, trình đọc màn hình, hoặc luồng
  chỉnh sửa/lưu ghi chú tự động bằng end-to-end test.
- Các rủi ro tranh đua auto-save được phát hiện trong lần rà soát trước
  chưa được xử lý vì thay đổi này chỉ tập trung giao diện.
- Sau khi gộp vào 1.0.0 chưa kiểm tra lại giao diện bằng trình duyệt thực;
  kết quả xem trực tiếp ở trên thuộc commit giao diện ban đầu (0.8.4).
