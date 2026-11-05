# Triển khai — HomeNotes AI (Phase F, CHƯA THỰC HIỆN)

> Chưa deploy lên docker220. Mọi bước dưới đây cần Robert phê duyệt riêng
> trước khi chạy trên production. Không chạy `docker system prune`, không xóa
> volumes hiện có.

## Yêu cầu máy chủ mới / docker220
- Docker + Docker Compose v2, cổng chưa bị chiếm (mặc định app: 3000 nội bộ,
  chỉ bind 127.0.0.1 trong compose mẫu — Traefik route từ đó).
- Volume `homenotes-data` cho `/app/data` (SQLite + attachments).
- File `.env` từ `.env.example` (không commit `.env`).

## Quy tắc cookie Secure (v0.8.2 — bắt buộc đọc)
- Server chỉ gắn cờ `Secure` cho cookie phiên khi `COOKIE_SECURE=1`
  (`server/src/index.ts`, hàm `cookies()`). Mặc định TẮT.
- Deploy HTTP thuần qua IP LAN (vd. `http://192.168.99.220:3020`): để
  `COOKIE_SECURE` trống hoặc `=0`. Cookie `Secure` bị trình duyệt từ chối qua
  HTTP trên origin không phải localhost → đăng nhập xong vẫn 401 ở mọi API
  (đã xảy ra ở v0.8.1: "Không tạo được ghi chú: unauthorized"). Lưu ý:
  test trên `127.0.0.1` KHÔNG tái hiện được lỗi này vì localhost được trình
  duyệt coi là secure context — phải test qua IP/hostname không phải localhost.
- Chỉ đặt `COOKIE_SECURE=1` khi app chạy sau HTTPS (Traefik + domain).

## Quy trình deploy (khi được phê duyệt)
1. SSH kiểm tra: Docker, Compose, tài nguyên, cổng, network, đường dẫn dữ liệu.
2. `docker compose config` để kiểm tra file compose trước khi up.
3. Clone repo (sau khi đã push lên GitHub), `docker compose up -d --build`.
4. Kiểm tra `docker compose ps`, healthcheck `/api/health`, đăng nhập,
   tạo note thử, kiểm tra volume.
5. Cấu hình Traefik: router HTTPS cho domain của app, middleware bảo mật,
   CrowdSec bouncer (theo cấu hình sẵn của proxy210 — không tự sửa proxy210
   nếu chưa được phê duyệt).

## Backup trước deploy / vận hành
- Backup volume `homenotes-data` trước mọi thay đổi lớn.
- Backup/restore đầy đủ mã hóa lên Google Drive là Phase D — hiện chưa có;
  tạm thời dùng export JSON/ZIP thủ công + snapshot volume, và ghi rõ giới hạn
  này cho người vận hành. Không tuyên bố disaster recovery hoàn thành.
