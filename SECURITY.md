# SECURITY.md — HomeNotes AI

## Trạng thái bảo mật hiện tại (Phase B — đọc kỹ giới hạn)
- ✅ Session cookie HttpOnly, SameSite=Lax, Secure khi NODE_ENV=production
  (đằng sau HTTPS/Traefik). Hết hạn 7 ngày. "Đăng xuất mọi thiết bị" xóa hết
  session của user. Chỉ lưu hash session token.
- ✅ CSRF token theo session cho mọi mutation (POST/PUT/DELETE, trừ login/setup).
- ✅ Rate limit login: 5 lần sai / 5 phút cho mỗi IP+username (bộ nhớ trong,
  reset khi restart — Phase C sẽ dùng store bền vững hơn nếu cần).
- ✅ Không đăng ký công khai. Setup admin chỉ khi bảng users trống.
- ✅ Upload allowlist (png/jpg/gif/webp/pdf/txt/md), tối đa 10MB, sanitize tên,
  chống path traversal khi download (basename + prefix check).
- ✅ Markdown render qua DOMPurify, cấm script/iframe/form và handler on*.
- ⚠️ MẬT KHẨU PHASE B DÙNG SCRYPT — đây là giải pháp tạm, được ghi rõ trong
  code và docs. Phase C BẮT BUỘC chuyển sang Argon2id và bổ sung TOTP 2FA,
  recovery codes chỉ lưu hash, chống replay/brute-force OTP.
- ❌ CHƯA CÓ 2FA ở Phase B. Đừng bật "bắt buộc 2FA" hay tuyên bố 2FA hoạt động
  cho tới khi Phase C được test xong.
- ❌ CHƯA CÓ backup mã hóa lên Google Drive (Phase D). Export JSON/ZIP hiện tại
  KHÔNG mã hóa, KHÔNG thay thế disaster recovery.

## Quy tắc repo
- Không commit `.env`, mật khẩu, private key, OAuth token, TOTP secret,
  recovery codes, SQLite/backup chứa dữ liệu cá nhân.
- Không log secret, token, password, TOTP seed. Log chỉ ghi dạng JSON có
  timestamp + message, không ghi nội dung note nhạy cảm.
- Khi chạy sau Traefik/HTTPS: bật Secure cookie (production) và HSTS ở proxy.
- Khi restore backup (Phase D): OAuth token và secrets môi trường phải cấu hình
  lại — backup không chứa chúng (xem docs/backup-restore.md).

## Báo cáo lỗ hổng
- Chưa có quy trình công khai; báo cho chủ repo (storevani) qua kênh riêng,
  không công khai PoC trước khi có bản sửa.
