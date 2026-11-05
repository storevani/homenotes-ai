# Backup & Restore — HomeNotes AI (Phase D, CHƯA TRIỂN KHAI)

> Tài liệu này mô tả THIẾT KẾ sẽ làm ở Phase D. Hiện tại (Phase B) chỉ có
> export JSON/ZIP thủ công, không mã hóa, không tự động — KHÔNG thay thế
> disaster recovery và KHÔNG được tuyên bố đã hoàn thành.

## Mục tiêu Phase D
Nếu docker220 hoặc ổ đĩa hỏng hoàn toàn: cài lại app trên máy Linux khác,
tải backup từ Google Drive, khôi phục notes, notebooks, tags, version history,
attachments và cấu hình không nhạy cảm.

## Thiết kế sẽ triển khai
- **Snapshot nhất quán:** dùng SQLite backup API (không copy nóng file .db),
  đóng gói cùng attachments + manifest (phiên bản app, schema version, checksum
  SHA-256 từng file, số lượng notes/notebooks/tags/attachments).
- **Mã hóa trước upload:** age hoặc AES-256-GCM bằng thư viện đáng tin cậy.
  Key do người dùng giữ ngoài máy chủ; không hardcode, không ghi log, không
  đưa vào Git. Backup trên Drive luôn ở dạng đã mã hóa.
- **Secrets riêng:** OAuth token Google Drive, session secret, key mã hóa KHÔNG
  nằm trong backup. Sau restore phải cấu hình lại các secrets này.
- **Google Drive:** OAuth2 với quyền tối thiểu (chỉ thư mục backup của app),
  hoặc rclone nếu phù hợp hơn cho self-hosted. Không yêu cầu tài khoản Google
  của Robert cho tới khi tích hợp sẵn sàng test.
- **UI Settings → Backup & Restore:** Connect Drive, trạng thái, Backup Now,
  Auto Backup (6h/ngày/tuần/custom), Backup History, Restore, Download,
  Verify, Last Successful Backup, cảnh báo khi backup thất bại.
- **Retention:** giữ bản gần đây + theo ngày/tuần theo cấu hình; không âm thầm
  xóa tất cả bản cũ.
- **Restore:** CLI restore cho trường hợp web UI chết + UI restore trên server
  đang chạy (yêu cầu admin + 2FA + xác nhận rõ ràng, có rollback khi lỗi).
  Kiểm tra checksum, schema version, tương thích trước khi thay dữ liệu.
- **Kiểm thử bắt buộc:** tạo note mẫu + attachment → backup → verify →
  restore vào môi trường Docker riêng → đối chiếu số lượng/nội dung/checksum →
  kiểm tra đăng nhập + 2FA sau restore. Chưa test xong thì chưa tuyên bố xong.

## Tạm thời ở Phase B
- Export thủ công: `/api/export/all` (JSON), `/api/export/zip` (ZIP .md),
  export từng note (.md). File export chứa nội dung note — tự bảo quản an toàn,
  không upload lên nơi công khai.
- Snapshot volume Docker (`homenotes-data`) trước thay đổi lớn.
