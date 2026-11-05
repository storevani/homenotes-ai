# TEST REPORT — Phase C (Argon2id + TOTP 2FA) — 2026-11-05

Môi trường: Muse VM, Node v24.22.1, npm 10.9.4. Mọi test chạy local, dữ liệu
test chỉ nằm trong thư mục tạm `/tmp/hn-c-test`, `/tmp/hn-c-enforce`,
`/tmp/hn-c-mig`, `/tmp/hn-smoke` (wrapper `scripts/run-phase-c-tests.sh` xóa
sau khi chạy). Không có secret, TOTP secret, mã TOTP hay recovery code thật
nào được ghi trong báo cáo này hay commit vào repo.

## 1. Typecheck — PASS
Lệnh: `npm run typecheck`
- Lỗi gặp và đã sửa: kiểu của `ARGON2_OPTIONS` (dùng
  `Parameters<typeof argon2.hash>[1]` để giữ đúng kiểu enum của argon2).
- Lần cuối: server strict + client strict đều pass.

## 2. Build — PASS
Lệnh: `npm run build`
- Server TypeScript build pass, client Vite build pass (~22s).
- Cảnh báo chunk Mermaid >500kB vẫn còn từ Phase B, chưa xử lý ở Phase C.

## 3. Test Phase C — ALL PASS (`scripts/test-phase-c.mjs`, chạy qua wrapper)
TOTP trong test được cài độc lập theo RFC 6238 (HMAC-SHA1 + base32 decode
tự viết), không dùng chung thư viện otpauth của server, nên test xác minh
thật thư viện server thay vì tự xác minh chính mình.
- Phase A (fresh DB): setup user -> mật khẩu lưu dạng `$argon2id$` (chỉ kiểm
  tra prefix); login khi chưa có 2FA thành công trực tiếp; setup start trả
  secret + QR data URL; secret chờ kích hoạt KHÔNG làm login đòi 2FA; verify
  sai mã -> 401, 2FA vẫn tắt; verify đúng mã -> bật + 10 recovery codes đúng
  định dạng; login mật khẩu -> trả challenge, KHÔNG set session cookie,
  `/api/me` và `/api/notes` đều 401 trước bước 2; bước 2 sai mã -> 401, đúng
  mã -> có session; dùng lại mã cùng step -> 401 (replay); recovery code
  dùng được 1 lần, dùng lại -> 401; tạo lại recovery codes -> bộ cũ vô hiệu;
  tắt 2FA sai mật khẩu -> 401, sai mã -> 401, đúng mật khẩu + mã -> 200 và
  mọi session bị thu hồi; đổi mật khẩu -> mật khẩu cũ bị từ chối, mới đăng
  nhập được, vẫn lưu Argon2id.
- Phase rate (cùng DB, server khởi động lại để xóa rate-limit bộ nhớ):
  5 lần sai mã 2FA -> 401, lần thứ 6 trong 5 phút -> 429.
- Phase enforce (DB mới): khi policy tắt, login không bị ép setup; admin
  (tài khoản đầu tiên) bật policy -> login của tài khoản chưa có 2FA trả
  `needsSetup2fa` + challenge, không set session cookie; setup start/verify
  bằng challenge -> có session đầy đủ + 10 recovery codes, trạng thái 2FA
  bật; sau đó tắt policy để dọn dẹp.
- Phase mig (DB Phase B thật): trích migration 001 từ commit Phase B
  `84bfb1d`, tạo DB `user_version=1` với user scrypt + 1 note, chạy server
  mới lên DB đó -> `user_version=2`, có cột totp, note còn nguyên, login
  bằng mật khẩu scrypt cũ thành công và hash được rehash thành Argon2id,
  API notes và search FTS5 vẫn hoạt động trên DB đã migrate.
- Hồi quy Phase B: `scripts/smoke.mjs` trên DB mới — SMOKE PASS.

## 4. Lỗi gặp trong lúc test và cách sửa (không giấu)
- Test regex recovery code sai: alphabet mã gồm cả 8, 9 nhưng regex test
  chỉ cho 2–7. Sửa regex test, không sửa code sinh mã.
- Replay protection làm test fail lần đầu: mã dùng để kích hoạt 2FA không
  dùng lại được ngay trong cùng step 30 giây — đây là hành vi đúng theo
  thiết kế, test được sửa để lấy mã từ step mới (helper `freshCode`).
- Luồng enforce fail lần đầu do TEST thiếu header
  `Content-Type: application/json` khi gửi JSON (Express không parse body).
  Server không sai; đã sửa test. Bài học: các client (kể cả UI) phải luôn
  gửi đúng Content-Type — UI hiện tại đã làm vậy qua helper `api()`.

## 5. Chưa kiểm thử / giới hạn (không tuyên bố xong)
- Docker build: Muse VM không có Docker nên chưa chạy `docker build` /
  `docker compose config` với argon2 native. Dockerfile đã bổ sung build
  tools Alpine (python3/make/g++) cho cả 2 stage; phải test build thật trên
  máy có Docker trước khi coi Phase F xong.
- UI trình duyệt thật: QR hiển thị, modal Security, copy/tải recovery codes
  chưa được click thử trên trình duyệt trong phiên này; API và build
  frontend đã pass, cần kiểm thử thủ công trước khi dùng hàng ngày.
- Rate limit vẫn lưu trong bộ nhớ (reset khi restart), giống Phase B.
- Admin = tài khoản đầu tiên: chưa có hệ vai trò riêng; endpoint toggle
  policy chỉ được test với tài khoản admin, chưa test tài khoản non-admin
  (app hiện không có cách tạo user thứ hai qua UI/API công khai).
- TOTP secret lưu trong file SQLite (xem SECURITY.md): file DB phải được
  bảo vệ bằng quyền hệ thống và backup mã hóa Phase D; chưa có mã hóa
  secret tại chỗ (at-rest encryption) trong Phase C.
- Phase D (Google Drive backup mã hóa + CLI restore) và Phase E (AI,
  Homelab): chưa triển khai.
- Chưa push, chưa deploy: branch `feature/phase-c-2fa` chỉ commit local.
