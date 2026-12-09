# Kiểm thử giao diện HomeNotes

Ngày 2026-12-08 (Asia/Ho_Chi_Minh). Chỉ chạy trên máy phát triển, với server localhost và SQLite tạm. Không ghi dữ liệu production.

| Kiểm tra | Kết quả |
| --- | --- |
| `npm run typecheck`, `npm run build` | Pass; Vite vẫn cảnh báo về kích thước các chunk Markdown/Mermaid. |
| `npm run test:smoke` | Pass: đăng nhập, notebook, ghi chú, tìm kiếm, xuất Markdown, thùng rác. |
| `npm run test:ux7`, `npm run test:ux8`, `npm run test:draft-durability` | Pass: toàn vẹn ghi chú, điều hướng khi viết và bảo toàn bản nháp. |
| `HOMENOTES_TEST_WEBKIT=1 npm run test:browser` | Pass: Chromium desktop, iPhone SE (320 × 568), iPad Mini (768 × 1024); WebKit 26.0 iPhone 13 (390 × 664), iPad Pro 11 (834 × 1194). Các thiết bị mô phỏng được thử cả dọc và ngang. |
| Orca browser | Xem trực tiếp vùng soạn thảo ở 390 × 844 và bố cục desktop 1440 × 900 trên dữ liệu mẫu. |

Browser suite kiểm tra quay về danh sách không mất nội dung đang soạn, tiêu điểm trong drawer và phím Escape, bộ lọc khi đang mở ghi chú, tạo ghi chú từ drawer, nút chạm chính, thao tác cỡ chữ, thanh Markdown cuộn ngang, tệp/lịch sử, xem trước, thu gọn danh sách qua điểm gãy, chia đôi theo chiều rộng pane và không tràn ngang. Luồng desktop kiểm tra thêm chủ đề, tìm trong ghi chú, mục lục và đồng bộ cuộn, cùng các hồi quy lưu nội dung và đính kèm.

Playwright mô phỏng bàn phím bằng cách thu `visualViewport`; chưa kiểm thử bàn phím hệ thống, vùng khuyết màn hình vật lý hoặc chế độ PWA trên iPhone/iPad thật. WebKit tùy chọn cần cài Playwright WebKit và các thư viện hệ điều hành tương ứng.

## Kiểm thử lại sau khi vá dependency

- `cross-spawn` 7.1.1, `minimatch` 11.0.10, DOMPurify 3.5.1 và `ws` 8.23.0. Giữ Archiver 8 và không dùng `npm audit fix --force`.
- `npm ci`, audit toàn bộ, audit production, typecheck và build: pass. Hai lượt audit báo 0 lỗ hổng.
- Chromium và WebKit: toàn bộ kịch bản desktop, iPhone và iPad trong báo cáo này đều pass sau khi vá.
- PWA/offline, lưu nháp, UX, roundtrip Markdown (24/24 fixture), kiểm tra cách ly, smoke, hardening, API tính năng (73 kiểm tra), quyền sở hữu, mã hóa TOTP và khả năng khôi phục backup: pass.
- Phase C: pass, gồm 2FA, mã khôi phục, giới hạn đăng nhập và nâng cấp SQLite từ schema cũ.
- Chuyển kiểm tra drawer và breakpoint từ khớp chuỗi JSX sang dựa trên kịch bản Playwright đã có; giữ các kiểm tra PWA còn lại.

## Hồi quy chuyển ghi chú

- Playwright giữ phản hồi mở ghi chú và tải lịch sử để xác nhận vùng viết không đổi vị trí hay chiều cao; ghi chú cũ vẫn hiển thị đến khi ghi chú mới sẵn sàng.
- Typecheck, build, smoke, UX-7, UX-8 và browser suite Chromium/WebKit đều pass.
