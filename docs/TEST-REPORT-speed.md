# Tăng tốc giao diện — 2026-12-24

## Thay đổi
- Mermaid, KaTeX và bộ ngôn ngữ highlight.js đầy đủ chỉ tải khi ghi chú cần. Trước đây chunk Mermaid 3 MB bị `modulepreload` ngay ở trang đăng nhập.
- Build tạo sẵn `.br`/`.gz`; server Rust gửi thẳng các tệp này. `/assets/*` có `immutable` một năm, `index.html` và `sw.js` vẫn kiểm tra lại mỗi lần. API ghi chú nén gzip; `/api/me` và các API khác không nén.
- Bản xem trước chờ ngừng gõ rồi mới dựng lại; sidebar và danh sách không vẽ lại theo từng phím.
- Lưu xong chỉ cập nhật dòng của ghi chú đó. Danh sách tải lại khi quay lại tab sau hơn 60 giây, khi Joplin kéo dữ liệu mới, hoặc sau thao tác tạo/chuyển/xóa.
- Phân trang bằng con trỏ `X-Next-Cursor` (hợp đồng của PR #10, thêm bản Rust): cuộn tới hết mọi ghi chú, lọc thẻ trước khi giới hạn trang. Trước đây chỉ thấy 200 ghi chú.
- Index `idx_notes_active_page` thay `idx_notes_active_pin_recent`. Không đổi `user_version`; bản cũ mở lại được cùng DB.

## Đo so sánh
Chromium, CPU chậm 4 lần, mạng 20 Mbps/40 ms, 1.201 ghi chú giả, hai lượt xen kẽ trên cùng máy, không Service Worker.

| | `9b27d95` | Bản này |
|---|---|---|
| Mở lần đầu tới màn đăng nhập | 4,3–5,3 s · 5.579 KB | 0,86 s · 600 KB |
| Mở lại tới khi soạn được | 2,8–2,9 s | 1,6–1,7 s |
| Gõ, ghi chú ngắn, chia đôi (p50) | 88 ms | 32 ms |
| Gõ, ghi chú 30 KB, chia đôi (p50) | 248–256 ms | 40 ms |
| Dữ liệu tải khi gõ và tự lưu | 535–754 KB | 4–7 KB |

## Kiểm thử
Backend Rust, SQLite tạm: 20 test Rust, typecheck, smoke, hardening, features, ownership (gồm phân trang), totp-encryption, backup-portability, phase-c, pwa-offline, draft-durability, ux1, ux2, ux3, ux4a, ux7, ux8, v090, browser, speed (mới), joplin, device-sync, interop Rust ↔ Node: đạt. Backend Node: smoke, ownership, features, speed: đạt.

`test:ux3` được sửa vì KaTeX nay tải sau: kiểm tra công thức hiện dạng nguồn trước, rồi được dựng khi thư viện tải xong.

## Chưa kiểm tra
Điện thoại thật, WebKit, và mạng thật qua reverse proxy.
