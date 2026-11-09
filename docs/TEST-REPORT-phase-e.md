# TEST REPORT — Phase E: AI Provider Adapter + AI Sidebar + Homelab Module (v0.7.0)

> Historical report: Homelab runtime described here was removed in v0.8.6. AI remains supported.


> Branch: `feature/phase-e-ai-homelab` (tạo từ `feature/phase-d-backup`,
> commit LOCAL, CHƯA push, CHƯA merge, CHƯA deploy). Tất cả test chạy trên
> Muse VM ngày 2026-11-05, trên DB tạm trong `/tmp` — KHÔNG dùng server
> test cổng 3000 / DB thật của Robert. Server test Phase E: cổng 3007,
> `DATA_DIR=/tmp/hn-phase-e-test-data`. Không API key, mật khẩu hay nội
> dung note thật nào được ghi trong báo cáo này.

## 1. AI thật hay fake? — trả lời thẳng

| Provider | Kết quả |
|---|---|
| Ollama thật | **CHƯA chạy ở đâu cả.** Muse VM không có Ollama và không đủ RAM chạy LLM local. codex222 đã kiểm tra READ-ONLY qua SSH (muse-agent): `which ollama` → không có binary, `curl 127.0.0.1:11434/api/tags` → không có API, không port AI nào đang nghe. |
| Ollama qua mock HTTP server | **PASS.** Mock server local trên 127.0.0.1:18080 trả đúng format Ollama (`/api/tags` liệt kê `llama3.1:8b`, `qwen2.5:3b`; `/api/chat` trả NDJSON stream) — adapter non-streaming + streaming đều chạy. Đây là test tích hợp adapter, KHÔNG phải AI thật. |
| OpenAI-compatible thật | **CHƯA test** (không có API key, không có tài khoản). Code gọi `/chat/completions` + SSE theo chuẩn OpenAI; key lưu mã hóa bằng khóa server. |
| FakeProvider | **PASS** — dùng cho toàn bộ test UI/API của 6 action và RAG chat. Trả lời canned theo marker `[ACTION:...]`, UI ghi rõ "Fake (test)". |
| 9router | **KHÔNG triển khai** (Robert chưa cho phép riêng). Cấu hình provider `9router` bị từ chối 400 (đã test). |

## 2. Homelab collector — số thật lấy được, số nào unavailable

Kiểm tra read-only từ server test trên Muse VM, qua SSH muse-agent tới
codex222 (Tailnet 100.66.10.33, qua built-in Tailscale proxy port 3130):

| Collector | Kết quả thật |
|---|---|
| `uptime` | ✅ "3 days, 14:09", load (lấy thật) |
| `free -m` | ✅ RAM total 6196 MB, used/free thật |
| `df -h /` | ✅ disk 70% used |
| `docker ps` | ⚠️ **unavailable, báo trung thực** — muse-agent không thuộc docker group trên codex222 nên `docker ps` bị permission denied; collector vẫn trả các số liệu khác (script luôn exit 0), UI hiển thị "Docker: không có quyền". Không sudo, không tự cấp quyền. |
| `systemctl is-active` | ✅ chạy được cho service (đã test qua API với service thật) |
| docker220 / proxy210 / frigate-198 | ⚠️ **chưa thử** — không có đường SSH trực tiếp từ Muse VM bằng quyền hiện có; cần Robert cấp quyền/transport (xem docs/ai-homelab.md). UI hiển thị "Chưa thu thập" cho server chưa cấu hình. |
| Host không tồn tại (192.0.2.1:22) | ✅ `ok:false` + lỗi ngắn gọn, không fake số liệu. Lỗi SSH được sanitize: không lộ dòng lệnh ssh, đường dẫn identity file hay known_hosts (đã test bằng API + UI). |
| Proxmox / K3s | ❌ Chưa có collector riêng trong phase này — ghi rõ trong docs, không giả vờ có. |
| Traefik / CrowdSec | Chỉ qua `systemctl is-active` trên proxy210 khi có transport SSH tới đó (chưa cấu hình trong phase này). |

## 3. API tests — `scripts/test-phase-e.mjs` — **PHASE-E API PASS (58 checks)**

Server test cổng 3007, temp admin `eadmin`, user thứ hai `alice` (insert
trực tiếp vào DB tạm với scrypt hash — lưu ý: salt phải là hex *string* khi
hash, vì `verifyScrypt` truyền `parts[1]` dạng string; lần chạy đầu login
alice thất bại vì lỗi này, đã sửa trong test).

- Config: `9router` bị từ chối 400; user thường 403 trên `/api/ai/config`
  và Homelab; admin đọc/ghi config OK; API key không bao giờ trả về.
- FakeProvider: đủ 6 action (summarize, spellcheck, rewrite, translate,
  checklist, log) trả kết quả đúng định dạng; action không hợp lệ 400;
  rate limit 20 lần/10 phút (chưa chạm ngưỡng trong test).
- RAG: câu hỏi tự nhiên về homelab trích đúng note "Homelab của tôi" và
  KHÔNG trích note nấu ăn không liên quan; `sources` luôn kèm id + title.
  (Bug đã sửa: ngữ nghĩa AND ban đầu trả 0 nguồn cho câu hỏi tự nhiên →
  đổi sang OR.)
- Chat: history CRUD + cross-user 404; SSE streaming trả deltas + `done`;
  message chỉ lưu sau khi stream hoàn tất.
- Mock Ollama: adapter non-streaming + streaming qua mock HTTP server
  127.0.0.1:18080 (`/api/tags` liệt kê `llama3.1:8b`, `qwen2.5:3b`).
- Homelab: collect thật codex222 (số liệu ở mục 2); host chết 192.0.2.1
  trả `ok:false` + error, không fake metrics; incidents/checklists CRUD
  đầy đủ (tạo/tick/thêm việc/xóa).
- Backup: counts gồm bảng Phase E (`hlServers≥2`, `aiChats≥1`), verify OK;
  backup cũ (không có bảng Phase E) vẫn verify được (tương thích ngược).
- Hồi quy: `scripts/smoke.mjs` trên cổng 3008 — **SMOKE PASS**.

## 4. Phase C hồi quy trên v0.7.0 — **cả 4 phase PASS**

Server cổng 3101, `DATA_DIR=/tmp/hn-c-test` (xem `scripts/test-phase-c.mjs`):

| Phase | Kết quả |
|---|---|
| `a` (flow 2FA đầy đủ) | PASS — đổi mật khẩu, mật khẩu cũ bị từ chối, hash mới Argon2id |
| `rate` | PASS — lần sai 2FA thứ 6 trong 5 phút trả 429 |
| `enforce` | PASS — admin bật/tắt require-2FA, cleanup đúng |
| `mig` | PASS — DB Phase B (user_version=1) nâng lên **user_version=5**, note cũ còn nguyên, backfill user_id=1, login scrypt cũ thành công và rehash Argon2id, FTS search hoạt động. Test đã cập nhật kỳ vọng 3 → 5 + assert 8 bảng Phase D+E tồn tại. |

Lưu ý vận hành: lần chạy `mig` đầu tiên FAIL giả do server con của lần
chạy trước (cổng 3102) chưa bị kill (assert fail gọi `process.exit` nên
`finally { child.kill }` không chạy) — đã kill orphan theo đúng PID
(30051, 30101) rồi chạy lại thì PASS. Bài học: test fail giữa chừng có
thể để lại server mồ côi; kiểm tra `ss -ltn` trước khi chạy lại.

## 5. Playwright UI — `/tmp/hn-phase-e-test/ui.mjs` — **PHASE-E UI PASS (21 checks)**

Chạy headless Chromium (tái sử dụng Playwright trong `/tmp/hn-phase-e-test`),
server cổng 3007, DB tạm reset trước khi chạy.

- AI panel: mở từ sidebar + nút Sparkles; hộp consent hiển thị provider
  (Fake) + số ký tự trước khi gửi; Tóm tắt → kết quả → "Chèn vào note" →
  nội dung append vào cuối note và auto-save (đã kiểm tra sau reload);
  Chat RAG hiển thị trích dẫn "Nguồn: Homelab của tôi"; AI settings modal
  (admin) đổi provider/model, nút Test connection.
- Homelab: server dead-host hiển thị "Chưa thu thập số liệu" rồi sau khi
  Thu thập → "Không lấy được số liệu" + lỗi ngắn gọn (không lộ dòng lệnh
  ssh/đường dẫn); tạo incident + checklist từ UI, tick item.
- Responsive: không tràn ngang ở 1440/390/360 (AI panel + Homelab);
  header mobile 56px ở 360px; dark mode desktop OK.
- Không page error / console error (lỗi 401 `/api/me` trước login là
  expected, đã lọc trong test).
- Bug tìm được khi xem screenshot (đã sửa, test lại PASS 21/21):
  1. Lỗi SSH thô lộ toàn bộ dòng lệnh (identity file, ProxyCommand,
     known_hosts) lên UI → sanitize thành thông báo ngắn.
  2. `fmtRelative` cộng `'Z'` vào ISO đã có `'Z'` nên hiển thị timestamp
     thô "Thu thập 2026-11-05T06:58:47.989Z" → nhận cả datetime SQLite lẫn
     ISO (cùng lỗi `fmtDateTime` đã sửa ở Phase D).
  3. Screenshot mobile AI panel chụp giữa animation fade-in nên nhìn như
     nền trong suốt → test chờ 500ms sau khi panel mở rồi mới chụp.

## 6. Screenshots

Trong `/tmp/hn-phase-e-test/`:

- `desktop-ai-panel.png` — AI panel (light, 1440px), 6 action + consent box
- `desktop-ai-chat.png` — chat RAG với trích dẫn nguồn
- `desktop-homelab.png` — Homelab overview (light, 1440px), dead-host "Chưa thu thập"
- `desktop-dark-1440.png` — dark mode desktop
- `mobile-ai-390.png` — AI panel mobile 390px
- `mobile-homelab-390.png` — Homelab mobile 390px, lỗi collect đã sanitize + "Thu thập Vừa xong"

## 7. Typecheck / Build

- `npm run typecheck` PASS, `npm run build` PASS (~21s; chỉ warning
  Mermaid chunk size đã có từ trước).
- Secret scan trước commit: không có secret/API key/private key trong diff
  (xem git log).

## 8. Chưa làm / giới hạn (không tuyên bố xong)

- AI thật chưa chạy với Ollama ở đâu cả (mục 1); OpenAI-compatible chưa
  test với key thật; 9router chưa triển khai.
- Proxmox/K3s chưa có collector; Traefik/CrowdSec chỉ qua SSH service
  check trên proxy210 (chưa có transport); docker220/proxy210/frigate-198
  chưa thử collect (chưa có đường SSH).
- TOTP secret vẫn chưa mã hóa trong SQLite; rate limit AI + login
  in-memory reset khi restart; AI chat streaming chỉ lưu message sau khi
  stream hoàn tất; mobile keyboard/cursor chỉ kiểm chứng bằng Playwright
  emulation, không phải thiết bị thật; bundle ~2.6MB (Mermaid).
- Docker build chưa test (Muse VM không có Docker), image tag 0.7.0.
- Deploy docker220 / merge / push: chưa có phê duyệt.
