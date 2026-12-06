# Kiểm tra bộ chủ đề giao diện — 2026-12-06

- `npm run typecheck`: đạt.
- `npm run build`: đạt; Vite tiếp tục cảnh báo các chunk Markdown/Mermaid lớn hơn 500 kB.
- `npm run test:browser`: đạt trên server riêng, SQLite tạm. Kiểm tra đổi
  chủ đề ở màn đăng nhập và menu ứng dụng, lưu lựa chọn qua reload,
  bốn bảng màu, dark mode, SVG và các thao tác editor hiện có.
- `npm run test:smoke`: đạt, dùng database riêng và tài khoản thử.
- Orca browser: xem trực tiếp hộp chọn desktop, mobile 390 px và trang
  đăng nhập mobile với chủ đề Cô gái anime. Không có cuộn ngang toàn trang
  (`innerWidth` = `scrollWidth` = 390 px).
- Chưa kiểm tra máy di động vật lý, trình đọc màn hình hoặc mọi tổ hợp
  trình duyệt và chế độ màu hệ thống.
- Không thay đổi server, schema, dữ liệu hay production trong lần này.
