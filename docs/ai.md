# AI — Hướng dẫn cấu hình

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
