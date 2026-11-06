# SECURITY.md — HomeNotes AI

## Trạng thái bảo mật hiện tại (Phase C — đọc kỹ giới hạn)
- ✅ Mật khẩu Argon2id (thư viện `argon2`, m=19456 MiB, t=2, p=1). Mật khẩu
  mới và đổi mật khẩu đều dùng Argon2id. Row scrypt từ Phase B (định dạng
  `scrypt:salt:hash`) vẫn được chấp nhận để đăng nhập đúng 1 lần rồi tự
  rehash sang Argon2id trong cùng request; scrypt không bao giờ được ghi
  mới. Khi không còn row scrypt, đường tương thích này nên được gỡ bỏ.
- ✅ TOTP 2FA (thư viện `otpauth`, RFC 6238, SHA1, 6 số, 30 giây), tương
  thích Google Authenticator, Microsoft Authenticator, 2FAS và các app
  TOTP chuẩn. Setup trả QR code (data URL) + secret nhập tay; secret chờ
  kích hoạt (`totp_pending_secret`) không dùng để đăng nhập; chỉ sau khi
  nhập đúng mã hiện tại, secret mới được promote và 2FA mới bật.
- ✅ Login 2 bước: mật khẩu đúng + đã bật 2FA chỉ trả challenge dùng 1 lần
  (token ngẫu nhiên 32 byte, chỉ lưu hash SHA-256, hết hạn 5 phút), không
  cấp session hay cookie trước bước 2. Bước 2 chấp nhận mã TOTP (cửa sổ
  ±1 step cho lệch giờ) hoặc recovery code chưa dùng.
- ✅ Chống replay TOTP: mỗi user lưu step đã dùng gần nhất; mã có step
  bằng hoặc nhỏ hơn step đó bị từ chối, kể cả mã vừa dùng để kích hoạt 2FA.
- ✅ Chống brute-force: rate limit login 5 sai / 5 phút / IP+username và
  rate limit riêng cho bước 2FA 5 sai / 5 phút / IP+user (trả 429); challenge
  bị khóa sau 5 lần sai. Cả hai đều lưu trong bộ nhớ và reset khi restart
  (giới hạn đã biết, xem bên dưới).
- ✅ Recovery codes: 10 mã dùng 1 lần khi kích hoạt, chỉ hiển thị 1 lần
  (UI copy/tải file txt, không lưu localStorage); server chỉ lưu hash
  SHA-256 với salt riêng từng mã (`sha256:salt:hash`); mã đã dùng không
  dùng lại được; tạo lại sau khi xác thực lại sẽ vô hiệu bộ cũ ngay.
- ✅ Tắt/tạo lại 2FA và đổi mật khẩu đều cần xác thực lại: mật khẩu + mã
  TOTP hoặc recovery code còn hiệu lực. Tắt 2FA xóa secret + recovery codes
  và thu hồi mọi session (kể cả session hiện tại). Đổi mật khẩu đăng xuất
  các phiên khác.
- ✅ Chính sách bắt buộc 2FA: admin (tài khoản đầu tiên) bật/tắt qua
  `/api/admin/require-2fa`; mặc định TẮT để không khóa user hiện tại. Khi
  bật, tài khoản chưa có 2FA sau khi nhập đúng mật khẩu sẽ bị buộc vào
  luồng setup 2FA bằng challenge trước khi có session đầy đủ.
- ✅ Session cookie HttpOnly, SameSite=Lax, Secure khi NODE_ENV=production
  (đằng sau HTTPS/Traefik). Hết hạn 7 ngày. "Đăng xuất mọi thiết bị" xóa hết
  session của user. Chỉ lưu hash session token.
- ✅ CSRF token theo session cho mọi mutation (POST/PUT/DELETE, trừ
  login/setup). Luồng setup 2FA khi đã đăng nhập cũng kiểm tra CSRF; luồng
  ép setup (chưa có session) dùng challenge token ngắn hạn làm bearer.
- ✅ Không đăng ký công khai. Setup admin chỉ khi bảng users trống.
- ✅ Upload allowlist (png/jpg/gif/webp/pdf/txt/md), tối đa 10MB, sanitize tên,
  chống path traversal khi download (basename + prefix check).
- ✅ Markdown render qua DOMPurify, cấm script/iframe/form và handler on*.
- ✅ Không log secret, token, password, TOTP secret, QR seed, mã TOTP hay
  recovery codes. Log chỉ ghi dạng JSON có timestamp + message, không ghi
  nội dung note nhạy cảm.

- ✅ Backup mã hóa (Phase D, v0.6.0): AES-256-GCM + scrypt KDF, file
  `.hnbak` có manifest + SHA-256 từng note/file đính kèm/payload; verify
  checksum trước restore; restore thu hồi toàn bộ session (user phải
  đăng nhập lại, 2FA còn nguyên); CLI restore độc lập có `--dry-run` và
  rollback (restore vào thư mục tạm rồi swap). Chi tiết:
  `docs/TEST-REPORT-phase-d.md`.
- ✅ Google Drive adapter viết xong (OAuth2, scope least-privilege
  `drive.file`); token lưu trong DB settings đã mã hóa bằng khóa server
  (`HOMENOTES_SERVER_KEY` hoặc `DATA_DIR/.server-key` tự sinh, 0600).
  CHƯA test với tài khoản Google thật — UI hiển thị "Chưa kết nối".

## AI + Homelab (Phase E, v0.7.0 — đọc kỹ giới hạn)
- ✅ Quy tắc không auto-send: AI chỉ chạy khi user bấm nút cho từng thao
  tác; không có tác vụ nền nào tự gửi nội dung note ra provider. Trước khi
  gửi, UI hiển thị hộp consent nêu rõ sẽ gửi nội dung nào tới provider nào
  (kèm số ký tự); provider mặc định là Ollama local; khi provider là remote
  (OpenAI-compatible) UI hiện cảnh báo nội dung sẽ rời khỏi server.
- ✅ Prompt/response KHÔNG ghi vào log server. Lịch sử chat AI lưu trong DB
  theo user (`ai_chats`/`ai_messages`, scope theo người gọi, foreign row
  trả 404) — user xem lại/xóa được; RAG chỉ tìm trong note của chính user
  đó (FTS5 + `user_id`).
- ✅ API key OpenAI-compatible lưu trong settings `ai_openai_key_enc`, mã
  hóa bằng khóa server at-rest (cùng cơ chế `sk1:` như token Drive, Phase
  D), KHÔNG bao giờ trả về qua API, KHÔNG log, KHÔNG commit. Cấu hình AI
  và Homelab chỉ admin (tài khoản đầu tiên) đổi được; user thường trả 403.
- ✅ 9router KHÔNG triển khai — cấu hình provider `9router` bị từ chối 400,
  không có code gọi 9router trong repo.
- ✅ Homelab collector SSH chỉ đọc: `execFile ssh` (không qua shell),
  BatchMode (không hỏi password tương tác), StrictHostKeyChecking=yes
  (không tự chấp nhận host key lạ), `UserKnownHostsFile` explicit từ env
  `HOMENOTES_SSH_KNOWN_HOSTS` hoặc `~/.ssh/known_hosts`, ConnectTimeout
  10s, timeout 20s. Chỉ chạy lệnh đọc (`uptime`, `free -m`, `df -h`,
  `docker ps`, `systemctl is-active`); không sudo, không mount Docker
  socket, không đặt private key vào container. Identity file và
  ProxyCommand lấy từ cấu hình từng server trong DB (admin nhập), không
  hardcode. Lỗi SSH được sanitize — UI không bao giờ hiển thị dòng lệnh
  ssh, đường dẫn identity file hay known_hosts.
- ✅ Không fake số liệu: chưa cấu hình hoặc collector lỗi → UI hiển thị
  "Chưa thu thập"/"Không lấy được số liệu" + lý do; `hl_status` chỉ cache
  kết quả thu thập thật kèm timestamp.
- ⚠️ FakeProvider chỉ dùng cho test — UI ghi rõ "Fake (test)" và "chỉ dùng
  cho test, không phải AI thật"; đừng nhầm kết quả fake với AI thật.
- ⚠️ AI thật CHƯA chạy với Ollama ở đâu cả (Muse VM không có Ollama;
  codex222 đã kiểm tra read-only: không có Ollama). Khi Robert cài Ollama,
  model chạy trên chính server đó — nội dung chỉ rời khỏi HomeNotes khi
  cấu hình provider remote (OpenAI-compatible) và user bấm nút.
- ⚠️ Rate limit AI 20 lần/10 phút/user lưu trong bộ nhớ, reset khi restart
  (cùng giới hạn như rate limit login Phase C).
- ⚠️ TOTP secret vẫn chưa mã hóa trong SQLite (xem giới hạn bên dưới);
  backup `.hnbak` mã hóa nay gồm cả bảng Phase E, nhưng TOTP secret trong
  DB đang chạy vẫn chưa mã hóa tại chỗ.

## Giới hạn còn tồn tại (đọc trước khi dùng production)
- ⚠️ TOTP secret lưu trong file SQLite (`totp_secret`, `totp_pending_secret`).
  Ai đọc được file DB sẽ lấy được secret và qua mặt 2FA. Vì vậy: bảo vệ
  file DB bằng quyền hệ thống (chỉ user chạy app đọc được), không đưa DB
  lên GitHub hay nơi công khai, và backup ngoài máy phải là backup mã hóa
  (Phase D — file `.hnbak` đã mã hóa; TOTP secret trong DB đang chạy vẫn
  chưa mã hóa tại chỗ, đây là hạng mục hardening cho phase sau, không
  phải lỗi che giấu).
- ⚠️ Rate limit lưu trong bộ nhớ: restart server sẽ xóa bộ đếm. Với app
  single-user sau reverse proxy, rủi ro chấp nhận được ở Phase C; nếu cần
  bền vững, chuyển sang store trong SQLite.
- ⚠️ Chưa có WebAuthn/passkeys (chỉ là hướng mở rộng tương lai, không phải
  tính năng Phase C). Chưa có cảnh báo đăng nhập lạ qua email.
- ⚠️ Export JSON/ZIP thủ công KHÔNG mã hóa — không thay thế disaster
  recovery; dùng backup `.hnbak` (Phase D) cho mục đích đó.

## Quy tắc repo
- Không commit `.env`, mật khẩu, private key, OAuth token, TOTP secret,
  recovery codes, SQLite/backup chứa dữ liệu cá nhân.
- Không log secret, token, password, TOTP seed. Log chỉ ghi dạng JSON có
  timestamp + message, không ghi nội dung note nhạy cảm.
- Khi chạy sau Traefik/HTTPS: bật Secure cookie (production) và HSTS ở proxy.
- Khi restore backup (Phase D): toàn bộ session bị thu hồi (đăng nhập
  lại, 2FA còn nguyên); OAuth token Drive và secrets môi trường phải cấu
  hình lại — backup không chứa chúng (xem docs/backup-restore.md).
  Passphrase/recovery key của backup KHÔNG nằm trong backup và không lưu
  trên server — mất thì không khôi phục được.

## Báo cáo lỗ hổng
- Chưa có quy trình công khai; báo cho chủ repo (storevani) qua kênh riêng,
  không công khai PoC trước khi có bản sửa.

## Hardening bổ sung (2026-11-05)

- Google Drive OAuth dùng `state` ngẫu nhiên, một lần, hết hạn sau 10 phút; callback không phản chiếu lỗi thô vào HTML.
- Homelab không nhận lệnh `ProxyCommand` tùy ý. Trường tương thích cũ chỉ nhận ProxyJump dạng `user@host[:port]` và được truyền bằng `ssh -J`.
- Attachment được kiểm tra chữ ký file và extension; import chỉ nhận `.md`/`.txt` không chứa NUL.
- Note update hỗ trợ `expected_revision`; revision cũ trả `409 NOTE_CONFLICT` thay vì ghi đè.
- Lỗi 5xx trả thông báo chung; chi tiết chỉ ghi server log.
