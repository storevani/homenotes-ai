# AI + Homelab — Hướng dẫn cấu hình (Phase E, v0.7.0)

> Branch `feature/phase-e-ai-homelab`, chưa push/merge/deploy. Tài liệu này
> hướng dẫn Robert tự cấu hình — agent KHÔNG tự cài đặt hay sửa gì trên
> server của Robert.

## 1. AI — cài Ollama để dùng AI thật

Hiện tại app chỉ chạy với **FakeProvider** (test) hoặc mock Ollama. Muốn AI
thật, cài Ollama trên một server trong homelab.

### Lựa chọn 1: codex222 (khuyến nghị thử trước)

codex222 có 6.1 GB RAM, 4 CPU — chỉ vừa model nhỏ. **Đừng pull model 8B**
(`llama3.1:8b` cần ~8 GB RAM, sẽ chậm hoặc OOM).

```bash
# SSH vào codex222 (tài khoản của Robert), rồi:
curl -fsSL https://ollama.com/install.sh | sh
ollama pull llama3.2:3b        # ~2 GB, vừa RAM 6 GB
# hoặc: ollama pull qwen2.5:3b
ollama list                    # kiểm tra model đã pull
curl 127.0.0.1:11434/api/tags  # kiểm tra API đang chạy
```

Sau đó trong HomeNotes (admin): AI Assistant → Cài đặt AI → Provider
**Ollama**, Base URL `http://127.0.0.1:11434` nếu Ollama chạy cùng máy với
HomeNotes, hoặc `http://192.168.99.222:11434` nếu khác máy (mở port 11434
cho LAN/Tailnet khi đó), Model `llama3.2:3b` → bấm **Kiểm tra kết nối**.

### Lựa chọn 2: docker220 (nếu muốn model lớn hơn)

docker220 có 8.1 GB RAM — vẫn chỉ vừa model ~3B thoải mái, 7B sẽ chật.
Chạy Ollama bằng Docker Compose (tham khảo, tự điều chỉnh theo setup của
Robert):

```yaml
services:
  ollama:
    image: ollama/ollama
    ports: ["11434:11434"]
    volumes: [ollama-data:/root/.ollama]
volumes: { ollama-data: {} }
```

Rồi `docker exec ollama ollama pull llama3.2:3b`. Base URL trong HomeNotes:
`http://192.168.99.220:11434`.

### Lựa chọn 3: OpenAI-compatible (remote, có phí/có key)

Provider **OpenAI-compatible**, nhập Base URL + Model + API key. Key được
mã hóa bằng khóa server (`HOMENOTES_SERVER_KEY`) và không bao giờ hiển thị
lại. ⚠️ UI sẽ cảnh báo rõ: nội dung note sẽ rời khỏi server khi dùng
provider remote — chỉ dùng khi Robert chấp nhận điều đó.

### 9router

**Chưa triển khai** trong Phase E (chưa được phép riêng). Cấu hình provider
`9router` hiện bị từ chối 400.

## 2. Homelab — cấu hình SSH transport cho collector

Collector chỉ chạy lệnh đọc (`uptime`, `free -m`, `df -h`, `docker ps`,
`systemctl is-active`), không sudo, không mount Docker socket, không đặt
private key vào container.

### Tài khoản SSH chuyên dụng (khuyến nghị)

- Dùng tài khoản `muse-agent` đã có trên codex222 (đã có quyền SSH, không
  cần root). Collector chạy bằng chính tài khoản chạy app HomeNotes — key
  private phải nằm trên máy chạy HomeNotes (docker220 khi deploy), đường
  dẫn khai trong từng server (trường **Identity file**).
- Muốn collector thấy `docker ps`: thêm tài khoản đó vào docker group trên
  server đích (`sudo usermod -aG docker <user>` rồi đăng nhập lại). Nếu
  không cấp quyền, collector báo "Docker: không có quyền" — không sudo,
  không fake số liệu.

### Biến môi trường

| Biến | Ý nghĩa |
|---|---|
| `HOMENOTES_SSH_KNOWN_HOSTS` | Đường dẫn file known_hosts dùng cho SSH (mặc định `~/.ssh/known_hosts` của user chạy app). Host key phải có sẵn trong file này — collector KHÔNG tự chấp nhận host key lạ (StrictHostKeyChecking=yes). Thêm host key bằng `ssh-keyscan <host> >> ~/.ssh/known_hosts` rồi kiểm tra fingerprint trước khi tin. |

### Thêm server trong UI (admin)

Homelab → **+ Thêm server**: Tên, Vai trò, Host (LAN/Tailnet, vd
`192.168.99.222` hoặc `100.66.10.33`), Port (22), SSH user
(`muse-agent`), Identity file (đường dẫn private key trên máy chạy app,
vd `/app/data/ssh/id_ed25519` — KHÔNG commit key vào repo), ProxyCommand
(nếu cần đi qua Tailscale proxy, vd
`python3 /path/to/tailscale-connect-proxy.py %h %p` — chỉ dùng khi app
chạy trên Muse VM; khi deploy lên docker220 trong cùng LAN thì không cần),
Services (tên service phân tách dấu phẩy, vd `traefik,crowdsec` trên
proxy210; collector fallback sang tên container Docker nếu service không
tồn tại), Ghi chú.

Sau đó bấm **Thu thập** để lấy số liệu thật. Server chưa thu thập hoặc lỗi
sẽ hiển thị "Chưa thu thập"/"Không lấy được số liệu" + lý do — app không
bao giờ bịa số liệu.

### Traefik / CrowdSec (proxy210)

Chưa có collector HTTP riêng trong Phase E. Cách theo dõi hiện tại: thêm
proxy210 làm server Homelab (SSH tới `192.168.99.210`, user có quyền đọc),
khai Services `traefik,crowdsec` — collector chạy `systemctl is-active`
cho từng service. (Lưu ý: CrowdSec là systemd service trên host, Traefik
chạy dạng container — collector fallback sang tên container khi service
không có.)

### Proxmox / K3s

Chưa có collector riêng trong Phase E — không giả vờ có. Nếu Robert muốn,
phase sau bổ sung collector qua API Proxmox (token) hoặc `kubectl` read-only.

## 3. Giới hạn đã biết (Phase E)

- AI thật cần Ollama + model đã pull (mục 1); chưa test OpenAI-compatible
  với key thật.
- Rate limit AI 20 lần/10 phút/user, lưu trong bộ nhớ (reset khi restart).
- Chat streaming chỉ lưu message sau khi stream hoàn tất.
- TOTP secret vẫn chưa mã hóa trong SQLite (hạng mục hardening phase sau).
- Docker build chưa test trên Muse VM (không có Docker); image tag 0.7.0.
