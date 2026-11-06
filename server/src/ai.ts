// AI provider adapter (Phase E).
//
// Design:
// - One interface `AIProvider`: `chat()` (full reply) + `chatStream()`
//   (async generator of text deltas, when the provider supports streaming).
// - Providers:
//   (a) Ollama local — DEFAULT. Base URL + model configurable, no
//       hardcoded model: the user picks a model they already pulled.
//       Nothing leaves the machine when this provider is used.
//   (b) OpenAI-compatible — base URL + model + API key. The key is stored
//       server-key-encrypted (same envelope as Drive tokens, Phase D) and
//       is NEVER logged or returned by any endpoint. The UI must warn the
//       user that content leaves the server with a remote provider.
//   (c) 9router — NOT implemented. Robert has not approved it separately.
//       Any request for it is rejected with a clear error.
//   (d) FakeProvider — deterministic canned replies, ONLY for automated
//       tests (and for the UI when no provider is configured, it is never
//       silently used: the UI shows "chưa cấu hình AI" instead).
// - Safety rules enforced here, not only in the UI:
//   - The server never calls a provider on its own. Every call originates
//     from an explicit user action via /api/ai/*.
//   - Prompts and responses are NEVER written to the server log.
//   - Every provider call has a timeout (default 60s) and a per-user rate
//     limit is applied by the endpoint layer (see index.ts).
// - `fetch` is the Node 24 global; no extra dependency.
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
export interface AIProvider {
  readonly id: string;
  readonly label: string;
  readonly remote: boolean; // true = content leaves this server
  chat(messages: ChatMessage[], opts?: { timeoutMs?: number }): Promise<string>;
  chatStream(messages: ChatMessage[], opts?: { timeoutMs?: number }): AsyncGenerator<string>;
}

function withTimeout(ms: number): { signal: AbortSignal; clear: () => void } {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  return { signal: c.signal, clear: () => clearTimeout(t) };
}
function cleanBase(u: string): string {
  return String(u || '').trim().replace(/\/+$/, '');
}
function assertHttpUrl(u: string, what: string): string {
  const b = cleanBase(u);
  if (!/^https?:\/\//i.test(b)) throw new Error(`${what} phải là URL http(s)`);
  return b;
}

// ---- Ollama (local, default) ----
export class OllamaProvider implements AIProvider {
  readonly id = 'ollama';
  readonly label = 'Ollama (local)';
  readonly remote = false;
  constructor(
    public baseUrl: string,
    public model: string,
  ) {}
  private async call(messages: ChatMessage[], stream: boolean, timeoutMs: number): Promise<Response> {
    const base = assertHttpUrl(this.baseUrl, 'Ollama base URL');
    if (!this.model.trim()) throw new Error('Chưa chọn Ollama model — hãy chọn model đã pull sẵn (vd llama3.1:8b)');
    const { signal, clear } = withTimeout(timeoutMs);
    try {
      const r = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.model, messages, stream }),
        signal,
      });
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        throw new Error(`Ollama trả lỗi HTTP ${r.status}${t ? ': ' + t.slice(0, 200) : ''}`);
      }
      return r;
    } finally {
      clear();
    }
  }
  async chat(messages: ChatMessage[], opts?: { timeoutMs?: number }): Promise<string> {
    const r = await this.call(messages, false, opts?.timeoutMs ?? 60000);
    const j: any = await r.json();
    if (typeof j?.message?.content === 'string') return j.message.content;
    throw new Error('Ollama trả về response không đúng định dạng');
  }
  async *chatStream(messages: ChatMessage[], opts?: { timeoutMs?: number }): AsyncGenerator<string> {
    const r = await this.call(messages, true, opts?.timeoutMs ?? 120000);
    if (!r.body) return;
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            const j = JSON.parse(line);
            if (typeof j?.message?.content === 'string' && j.message.content) yield j.message.content;
            if (j?.done) return;
          } catch {}
        }
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
  }
}

export async function checkOllama(baseUrl: string, timeoutMs = 8000): Promise<{ ok: boolean; models: string[]; error?: string }> {
  try {
    const base = assertHttpUrl(baseUrl, 'Ollama base URL');
    const { signal, clear } = withTimeout(timeoutMs);
    try {
      const r = await fetch(`${base}/api/tags`, { signal });
      if (!r.ok) return { ok: false, models: [], error: `HTTP ${r.status}` };
      const j: any = await r.json();
      const models = Array.isArray(j?.models) ? j.models.map((m: any) => String(m?.name || '')).filter(Boolean) : [];
      return { ok: true, models };
    } finally {
      clear();
    }
  } catch (e: any) {
    return { ok: false, models: [], error: String(e?.message || e) };
  }
}

// ---- OpenAI-compatible (remote) ----
export class OpenAICompatibleProvider implements AIProvider {
  readonly id = 'openai';
  readonly label = 'OpenAI-compatible (remote)';
  readonly remote = true;
  constructor(
    public baseUrl: string,
    public model: string,
    private apiKey: string,
  ) {}
  private async call(messages: ChatMessage[], stream: boolean, timeoutMs: number): Promise<Response> {
    const base = assertHttpUrl(this.baseUrl, 'OpenAI base URL');
    if (!this.model.trim()) throw new Error('Chưa chọn model cho provider OpenAI-compatible');
    if (!this.apiKey) throw new Error('Chưa cấu hình API key cho provider OpenAI-compatible');
    const { signal, clear } = withTimeout(timeoutMs);
    try {
      const r = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ model: this.model, messages, stream }),
        signal,
      });
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        throw new Error(`Provider trả lỗi HTTP ${r.status}${t ? ': ' + t.slice(0, 200) : ''}`);
      }
      return r;
    } finally {
      clear();
    }
  }
  async chat(messages: ChatMessage[], opts?: { timeoutMs?: number }): Promise<string> {
    const r = await this.call(messages, false, opts?.timeoutMs ?? 60000);
    const j: any = await r.json();
    const c = j?.choices?.[0]?.message?.content;
    if (typeof c === 'string') return c;
    throw new Error('Provider trả về response không đúng định dạng');
  }
  async *chatStream(messages: ChatMessage[], opts?: { timeoutMs?: number }): AsyncGenerator<string> {
    const r = await this.call(messages, true, opts?.timeoutMs ?? 120000);
    if (!r.body) return;
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') return;
          try {
            const j = JSON.parse(data);
            const delta = j?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) yield delta;
          } catch {}
        }
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
  }
}

export async function checkOpenAI(baseUrl: string, apiKey: string, timeoutMs = 8000): Promise<{ ok: boolean; models: string[]; error?: string }> {
  try {
    const base = assertHttpUrl(baseUrl, 'OpenAI base URL');
    const { signal, clear } = withTimeout(timeoutMs);
    try {
      const r = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal });
      if (!r.ok) return { ok: false, models: [], error: `HTTP ${r.status}` };
      const j: any = await r.json();
      const models = Array.isArray(j?.data) ? j.data.map((m: any) => String(m?.id || '')).filter(Boolean) : [];
      return { ok: true, models };
    } finally {
      clear();
    }
  } catch (e: any) {
    return { ok: false, models: [], error: String(e?.message || e) };
  }
}

// ---- Fake provider (tests only) ----
// Deterministic, offline, no network. Replies are derived from the prompt
// so tests can assert real behaviour (summarize shortens, translate swaps
// a marker, RAG cites sources) without any LLM.
export class FakeProvider implements AIProvider {
  readonly id = 'fake';
  readonly label = 'Fake (chỉ dùng cho test)';
  readonly remote = false;
  async chat(messages: ChatMessage[]): Promise<string> {
    const last = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    return fakeReply(last);
  }
  async *chatStream(messages: ChatMessage[]): AsyncGenerator<string> {
    const full = await this.chat(messages);
    // Yield in two chunks so streaming paths are exercised by tests.
    const mid = Math.ceil(full.length / 2);
    yield full.slice(0, mid);
    yield full.slice(mid);
  }
}

export function fakeReply(userText: string): string {
  const t = String(userText || '');
  if (t.includes('[ACTION:summarize]')) {
    const body = t.split('[ACTION:summarize]')[1] || '';
    const first = body.replace(/\[NOTE:[^\]]*\]/g, '').trim().split(/\n+/).filter(Boolean)[0] || 'ghi chú trống';
    return `Tóm tắt: ${first.slice(0, 200)}`;
  }
  if (t.includes('[ACTION:spellcheck]')) return 'Chính tả: không phát hiện lỗi chính tả trong đoạn văn bản đã gửi.';
  if (t.includes('[ACTION:rewrite]')) return t.split('[ACTION:rewrite]')[1]?.trim().slice(0, 500) || '';
  if (t.includes('[ACTION:translate:en]')) return `[EN] ${(t.split('[ACTION:translate:en]')[1] || '').trim().slice(0, 500)}`;
  if (t.includes('[ACTION:translate:vi]')) return `[VI] ${(t.split('[ACTION:translate:vi]')[1] || '').trim().slice(0, 500)}`;
  if (t.includes('[ACTION:checklist]')) {
    const body = (t.split('[ACTION:checklist]')[1] || '').trim().split(/\n+/).filter(Boolean).slice(0, 5);
    return body.length ? body.map((l) => `- [ ] ${l.replace(/^[-*]\s*/, '')}`).join('\n') : '- [ ] Việc cần làm';
  }
  if (t.includes('[ACTION:log]')) {
    const body = t.split('[ACTION:log]')[1] || '';
    const errLine = body.split('\n').find((l) => /error|fail|exception|timeout/i.test(l)) || 'không thấy dòng lỗi rõ ràng';
    return `Phân tích log: phát hiện vấn đề ở dòng: "${errLine.trim().slice(0, 200)}". Gợi ý: kiểm tra lại dòng này và các dòng xung quanh.`;
  }
  if (t.includes('[ACTION:compose]')) {
    const description = (t.split('[ACTION:compose]')[1] || '').trim();
    return `# Nội dung được tạo\n\n${description}\n\n- [ ] Hoàn thiện thông tin\n- [ ] Kiểm tra và xác nhận`;
  }
  // Chat / RAG: echo the cited sources block back so tests can assert
  // citations are present in the reply.
  const src = t.match(/\[SOURCES\]([\s\S]*?)\[\/SOURCES\]/);
  if (src) {
    const names = [...src[1].matchAll(/Nguồn: ([^\n]+)/g)].map((m) => m[1].trim());
    return names.length
      ? `Dựa trên các ghi chú của bạn (${names.join(', ')}): nội dung liên quan đã được tổng hợp từ ${names.length} nguồn.`
      : 'Không tìm thấy ghi chú liên quan trong kho ghi chú của bạn.';
  }
  return `Đã nhận: ${t.slice(0, 120)}`;
}

// ---- Provider factory from stored settings ----
// Settings keys (settings table, Phase E): ai_provider ('ollama' |
// 'openai' | 'fake'), ai_ollama_base, ai_ollama_model, ai_openai_base,
// ai_openai_model, ai_openai_key_enc (server-key encrypted).
// The factory never returns the API key to callers.
export type AIProviderId = 'ollama' | 'openai' | 'fake';
export interface AISettings {
  provider: AIProviderId;
  ollamaBase: string;
  ollamaModel: string;
  openaiBase: string;
  openaiModel: string;
  openaiKeySet: boolean;
}
export function buildProvider(s: AISettings, openaiKey: string): AIProvider {
  if (s.provider === 'openai') {
    return new OpenAICompatibleProvider(s.openaiBase, s.openaiModel, openaiKey);
  }
  if (s.provider === 'fake') return new FakeProvider();
  return new OllamaProvider(s.ollamaBase, s.ollamaModel);
}
