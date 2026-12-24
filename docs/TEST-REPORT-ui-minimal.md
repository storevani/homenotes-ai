# Báo cáo kiểm thử: giao diện tối giản (2026-12-24)

Máy phát triển, Chromium headless, backend Rust, SQLite tạm với dữ liệu giả.

- Typecheck, build: đạt.
- `live-preview` (mới), browser (1440 px, iPhone SE, iPad Mini, xoay ngang), speed, joplin, device-sync, pwa-offline, draft-durability, ux1, ux2, ux3, ux4a, ux7, ux8, v090, smoke, features: đạt.
- Các test giao diện được sửa theo vị trí nút mới. Test menu trên điện thoại nay quay về danh sách trước, vì màn ghi chú không còn nút menu.

Độ trễ gõ, ghi chú 32 KB, CPU giả lập chậm 4 lần (p50 / p95): Viết 30 / 35 ms; Viết kèm khung Chi tiết 35 / 75 ms; Chia đôi 33 / 55 ms.

## Chưa kiểm tra
Điện thoại thật, WebKit/Safari, bộ gõ tiếng Việt thật (Unikey, bàn phím iOS/Android). Mã Rust không đổi nên không chạy lại `cargo test`.
