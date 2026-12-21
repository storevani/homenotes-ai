# Joplin trong HomeNotes Rust — 19/12/2026

## Kiểm tra trùng ngày 21/12/2026

- Docker 220: đã sao lưu SQLite, tệp và PostgreSQL trước khi đối chiếu. Đưa 143 bản xuất khớp vào thùng rác, lưu thêm bản xuất trong lịch sử ghi chú đích. Giữ nguyên 11 bản cần đối chiếu trong cây sổ cũ. Không xóa vĩnh viễn sổ hay ghi chú. Sau khi đồng bộ, hai kho đều có 176 ghi chú hoạt động và 153 trong thùng rác. Lượt sau nhận 0, gửi 0, không xung đột.
- Bản vá local: `npm run test:joplin` đạt với tiêu đề YAML có dấu nháy, CRLF, sổ lồng nhau dưới thư mục xuất, nội dung khác cùng tiêu đề và xem trước không ghi. `cargo fmt --check`, build Rust, 20 test Rust, `npm run typecheck`, `npm run build`, `npm run test:smoke` đạt. Chưa triển khai bản vá nhận diện khi ghép lần đầu.

## Cấu hình và phạm vi

Đặt `JOPLIN_SERVER_URL` là URL HTTPS gốc của Joplin Server trong `.env` của HomeNotes. Khởi động lại HomeNotes. Quản trị viên mở **Menu ứng dụng → Đồng bộ Joplin**, kết nối tài khoản, chọn **Xem trước**. Mật khẩu chỉ dùng khi tạo phiên; phiên được mã hóa bằng khóa HomeNotes. Ngắt kết nối xóa phiên lưu cục bộ nhưng giữ ánh xạ và không thu hồi phiên bên Joplin.

Trước khi hợp nhất, sao lưu riêng hai kho và thử trên tài khoản tạm. Kiểm tra số mục và xung đột. **Hợp nhất và bật đồng bộ** ghi cả hai bên, không phải giao dịch nguyên tử xuyên máy chủ. Tạm dừng không hoàn tác. Không xóa vĩnh viễn ghi chú. `Giữ cả hai` tách ghi chú HomeNotes và nhận lại ghi chú Joplin. Sau khi khôi phục `.hnbak`, liên kết và ánh xạ không được khôi phục; cần đối chiếu lại trước khi bật.

Phạm vi: một tài khoản quản trị, Joplin Sync v3 không E2EE, Markdown, sổ, quan hệ thẻ và tệp tham chiếu trực tiếp bằng cú pháp Markdown chuẩn. Không đồng bộ lịch sử, quyền chia sẻ, định dạng HTML, liên kết nội bộ giữa ghi chú, thuộc tính riêng hoặc tệp không được HomeNotes hỗ trợ. Tối đa 10 MiB/tệp. Mục không hỗ trợ có thể chỉ còn liên kết gốc. Khi hai máy ghi cùng thời điểm giữa bước kiểm tra và PUT vẫn có rủi ro xung đột. Không thay thế backup.

Kiểm thử local: `npm run typecheck`, `npm run build`, `npm run test:smoke`, `cargo fmt --check`, build và 20 test Rust đạt. `npm run test:joplin` sau khi build Rust debug và UI: ba lượt đạt trên Chromium 375×720, SQLite tạm và máy chủ giả lập; gồm phân trang, CSRF, xem trước, xác nhận cũ, đồng bộ nền khi đóng trình duyệt, tệp, thẻ, thùng rác, giữ hai bản và dừng khi bật E2EE.

Joplin Server 3.7.6 trên Docker 220: hai lượt đạt qua HTTPS với tài khoản thường riêng, khởi tạo `info.json` Sync v3 không E2EE bằng API và SQLite HomeNotes tạm. Đã kiểm tra đẩy ghi chú tiếng Việt, nhận chỉnh sửa qua API, thùng rác, khôi phục và nhập lại ghi chú kèm thẻ vào HomeNotes trống. Lượt cuối không phát sinh ghi, nhập hay xung đột. Chưa thử ứng dụng Joplin trên thiết bị hoặc tài khoản cá nhân.
