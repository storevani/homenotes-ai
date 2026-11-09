// AI Sidebar (Phase E).
//
// Rules enforced in the UI (the server enforces the same rules):
// - Nothing is sent to any provider until the user confirms a consent box
//   that names the provider, the model and how many characters will be sent.
// - Remote providers show an explicit warning that content leaves the server.
// - AI results NEVER overwrite a note by themselves: the user chooses
//   "Chèn vào note" (append), "Thay nội dung" (rewrite/spellcheck only) or
//   "Sao chép" / "Bỏ qua".
// - When no provider is configured the panel says so and links to settings
//   instead of silently using the Fake provider.
import { useEffect, useRef, useState } from 'react';
import {
  Sparkles, X, Send, Check, Plus, Trash2, Settings2, AlertTriangle,
  FileText, Languages, ListChecks, Bug, Wand2, MessageSquare,
} from 'lucide-react';
import { api, apiGet, apiPost, apiDel, getCsrf } from '../lib/api';
import type { Note } from '../lib/types';
import { Modal, PrimaryButton, GhostButton, Field, inputCls } from './ui';

type AIAction = 'summarize' | 'spellcheck' | 'rewrite' | 'translate' | 'checklist' | 'log' | 'compose';
type ChatMode = 'current' | 'selected' | 'search';

interface AIConfig {
  provider: string; ollamaBase: string; ollamaModel: string;
  openaiBase: string; openaiModel: string; openaiKeySet: boolean;
  isAdmin: boolean; note: string;
}
interface ChatMsg { id?: number; role: 'user' | 'assistant'; content: string; sources?: { id: number; title: string }[] }
interface AIChat { id: number; title: string; updated_at: string }

const ACTIONS: { id: AIAction; label: string; desc: string; icon: React.ReactNode }[] = [
  { id: 'summarize', label: 'Tóm tắt', desc: 'Tóm tắt ghi chú đang mở', icon: <FileText size={15} /> },
  { id: 'spellcheck', label: 'Kiểm tra chính tả', desc: 'Liệt kê lỗi và bản sửa', icon: <Check size={15} /> },
  { id: 'rewrite', label: 'Viết lại', desc: 'Mạch lạc hơn, giữ nguyên ý', icon: <Wand2 size={15} /> },
  { id: 'translate', label: 'Dịch Việt ↔ Anh', desc: 'Dịch toàn bộ ghi chú', icon: <Languages size={15} /> },
  { id: 'checklist', label: 'Tạo checklist', desc: 'Trích việc cần làm từ ghi chú', icon: <ListChecks size={15} /> },
  { id: 'log', label: 'Phân tích log', desc: 'Dán log vào, AI tóm tắt lỗi', icon: <Bug size={15} /> },
  { id: 'compose', label: 'Tạo theo mô tả', desc: 'Tạo biểu mẫu hoặc nội dung Markdown', icon: <MessageSquare size={15} /> },
];

export default function AIPanel({ open, onClose, note, notes, onInsertResult, toast }: {
  open: boolean; onClose: () => void; note: Note | null; notes: Note[];
  onInsertResult: (text: string, mode: 'append' | 'replace') => void;
  toast: (m: string, kind?: 'ok' | 'err') => void;
}) {
  const [tab, setTab] = useState<'actions' | 'chat' | 'history'>('actions');
  const [cfg, setCfg] = useState<AIConfig | null>(null);
  const [cfgErr, setCfgErr] = useState('');
  const [pending, setPending] = useState<{ action: AIAction; targetLang?: string; chars: number; label: string } | null>(null);
  const [logText, setLogText] = useState('');
  const [composePrompt, setComposePrompt] = useState('');
  const [translateDir, setTranslateDir] = useState<'en' | 'vi'>('en');
  const [result, setResult] = useState<{ action: AIAction; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Chat state
  const [chatMode, setChatMode] = useState<ChatMode>('current');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [chatId, setChatId] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [chats, setChats] = useState<AIChat[]>([]);
  const [chatSources, setChatSources] = useState<{ id: number; title: string }[]>([]);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    (async () => {
      try { setCfg(await apiGet('/api/ai/config')); setCfgErr(''); }
      catch (e: any) { setCfgErr(e.message); }
      try { setChats(await apiGet('/api/ai/chats')); } catch {}
    })();
  }, [open ]);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs, streaming]);

  if (!open) return null;
  const providerLabel = cfg ? (cfg.provider === 'ollama' ? `Ollama (local)${cfg.ollamaModel ? ' · ' + cfg.ollamaModel : ' · chưa chọn model'}` : cfg.provider === 'openai' ? `OpenAI-compatible${cfg.openaiModel ? ' · ' + cfg.openaiModel : ''}` : cfg.provider === 'fake' ? 'Fake (test)' : cfg.provider) : '…';
  const isRemote = cfg?.provider === 'openai';
  const isFake = cfg?.provider === 'fake';
  const notConfigured = cfg?.provider === 'ollama' && !cfg.ollamaModel;

  function requestAction(action: AIAction) {
    setErr(''); setResult(null);
    if (action === 'compose') {
      if (!note) { setErr('Hãy mở ghi chú muốn chèn nội dung trước.'); return; }
      if (!composePrompt.trim()) { setErr('Hãy nhập mô tả nội dung hoặc biểu mẫu cần tạo.'); return; }
      setPending({ action, chars: composePrompt.trim().length, label: 'Tạo nội dung theo mô tả' });
      return;
    }
    if (action === 'log') {
      if (!logText.trim()) { setErr('Hãy dán log cần phân tích vào ô bên trên.'); return; }
      setPending({ action, chars: logText.length, label: 'Phân tích log' });
      return;
    }
    if (!note) { setErr('Hãy mở một ghi chú trước khi dùng thao tác này.'); return; }
    if (!note.content.trim() && action !== 'translate') { setErr('Ghi chú đang trống.'); return; }
    setPending({ action, targetLang: action === 'translate' ? translateDir : undefined, chars: note.content.length, label: ACTIONS.find(a => a.id === action)?.label || action });
  }
  async function confirmSend() {
    if (!pending) return;
    setPending(null); setBusy(true); setErr('');
    try {
      const body: any = { action: pending.action };
      if (pending.action === 'log') body.text = logText;
      else if (pending.action === 'compose') { body.text = composePrompt.trim(); body.noteId = note?.id; }
      else { body.noteId = note?.id; body.text = note?.content; }
      if (pending.targetLang) body.targetLang = pending.targetLang;
      const r = await apiPost('/api/ai/run', body);
      setResult({ action: pending.action, text: r.result });
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function sendChat() {
    const q = input.trim();
    if (!q || streaming) return;
    setInput(''); setErr('');
    const userMsg: ChatMsg = { role: 'user', content: q };
    setMsgs(prev => [...prev, userMsg]);
    setStreaming(true);
    const noteIds = chatMode === 'selected' ? [...picked] : undefined;
    const noteId = chatMode === 'current' ? note?.id : undefined;
    try {
      const r = await fetch('/api/ai/chat', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrf() },
        body: JSON.stringify({ message: q, mode: chatMode, noteId, noteIds, chatId, stream: true }),
      });
      const text = await r.text();
      if (!r.ok) {
        let msg = `HTTP ${r.status}`;
        try { msg = JSON.parse(text)?.error || msg; } catch {}
        throw new Error(msg);
      }
      let full = '';
      let doneSources: { id: number; title: string }[] = [];
      let doneChatId: number | null = null;
      const assistantIdx = msgs.length + 1;
      setMsgs(prev => [...prev, { role: 'assistant', content: '' }]);
      for (const line of text.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        try {
          const j = JSON.parse(data);
          if (j.delta) { full += j.delta; setMsgs(prev => prev.map((m, i) => (i === assistantIdx ? { ...m, content: full } : m))); }
          if (j.error) throw new Error(j.error);
          if (j.done) { doneSources = j.sources || []; doneChatId = j.chatId ?? null; }
        } catch (e) { if (e instanceof Error && e.message.startsWith('AI lỗi')) throw e; }
      }
      setChatSources(doneSources);
      if (doneChatId) { setChatId(doneChatId); setChats(await apiGet('/api/ai/chats')); }
      setMsgs(prev => prev.map((m, i) => (i === assistantIdx ? { ...m, sources: doneSources } : m)));
    } catch (e: any) {
      setErr(e.message);
      setMsgs(prev => prev.filter(m => m.content !== ''));
    } finally { setStreaming(false); }
  }
  async function openChat(id: number) {
    try {
      const c = await apiGet(`/api/ai/chats/${id}`);
      setChatId(c.id);
      setMsgs((c.messages || []).map((m: any) => ({ role: m.role, content: m.content, sources: m.sources || [] })));
      setTab('chat');
    } catch (e: any) { setErr(e.message); }
  }
  async function deleteChat(id: number) {
    try { await apiDel(`/api/ai/chats/${id}`); setChats(await apiGet('/api/ai/chats')); if (chatId === id) { setChatId(null); setMsgs([]); } }
    catch (e: any) { toast(e.message, 'err'); }
  }
  function newChat() { setChatId(null); setMsgs([]); setChatSources([]); setTab('chat'); }

  const panelCls = 'fixed inset-y-0 right-0 z-40 w-full sm:w-[420px] max-w-[100vw] bg-surface border-l border-line shadow-[var(--hn-shadow)] flex flex-col anim-fade-in';
  return (
    <div className={panelCls} role="dialog" aria-label="AI Assistant">
      <div className="flex items-center gap-2 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] border-b border-line shrink-0">
        <Sparkles size={18} className="text-accent shrink-0" />
        <span className="font-semibold">AI Assistant</span>
        <span className="text-xs text-muted truncate hidden sm:inline">{providerLabel}</span>
        <span className="ml-auto flex gap-1 shrink-0">
          {cfg?.isAdmin && (
            <button type="button" title="Cài đặt AI" aria-label="Cài đặt AI" onClick={() => setSettingsOpen(true)}
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[10px] text-muted hover:bg-hover"><Settings2 size={17} /></button>
          )}
          <button type="button" aria-label="Đóng AI Assistant" onClick={onClose}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[10px] text-muted hover:bg-hover"><X size={18} /></button>
        </span>
      </div>
      <div className="flex gap-1 px-3 pt-3 shrink-0">
        {([['actions', 'Thao tác'], ['chat', 'Chat'], ['history', 'Lịch sử']] as const).map(([v, l]) => (
          <button key={v} type="button" onClick={() => setTab(v)}
            className={`min-h-[36px] px-3 rounded-[10px] text-sm font-medium ${tab === v ? 'bg-selected text-accentink' : 'text-muted hover:bg-hover'}`}>{l}</button>
        ))}
        <button type="button" onClick={newChat} title="Chat mới" className="ml-auto min-h-[36px] px-3 rounded-[10px] text-sm text-muted hover:bg-hover inline-flex items-center gap-1"><Plus size={15} /> Mới</button>
      </div>
      <div className="px-3 py-1 shrink-0">
        {isRemote && <p className="flex items-start gap-2 text-xs text-warning bg-warnsoft rounded-[10px] px-3 py-2"><AlertTriangle size={14} className="shrink-0 mt-0.5" /> Provider remote: nội dung bạn gửi sẽ rời khỏi server này.</p>}
        {isFake && <p className="text-xs text-muted bg-hover rounded-[10px] px-3 py-2">Đang dùng Fake provider — chỉ dùng cho test, không phải AI thật.</p>}
        {notConfigured && <p className="text-xs text-muted bg-hover rounded-[10px] px-3 py-2">Chưa chọn Ollama model. Mở Cài đặt AI (admin) để chọn model đã pull sẵn trên server Ollama.</p>}
        {cfgErr && <p className="text-xs text-danger px-1 py-1">Không tải được cấu hình AI: {cfgErr}</p>}
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-4">
        {tab === 'actions' && (
          <div className="space-y-3 pt-2">
            <div className="rounded-[12px] border border-accent/30 bg-accentsoft/30 p-3 space-y-2">
              <div>
                <p className="text-sm font-semibold">Tạo nội dung theo mô tả</p>
                <p className="text-xs text-muted mt-0.5">Ví dụ: “Tạo biểu mẫu bàn giao server có checklist, người phụ trách và ngày hoàn thành”.</p>
              </div>
              <textarea value={composePrompt} onChange={event => setComposePrompt(event.target.value)} rows={4} maxLength={8000}
                placeholder="Mô tả nội dung, biểu mẫu, bảng hoặc checklist bạn muốn AI tạo…"
                className={`${inputCls} min-h-[104px] resize-y`} />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-faint">{composePrompt.length.toLocaleString('vi-VN')}/8.000 ký tự</span>
                <PrimaryButton onClick={() => requestAction('compose')} disabled={busy || !composePrompt.trim()}>Tạo nội dung</PrimaryButton>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {ACTIONS.filter(action => action.id !== 'compose').map(a => (
                <button key={a.id} type="button" disabled={busy} onClick={() => requestAction(a.id)}
                  className="flex flex-col items-start gap-1 rounded-[12px] border border-line bg-bg px-3 py-3 text-left hover:border-accent/50 disabled:opacity-50">
                  <span className="text-accent">{a.icon}</span>
                  <span className="text-sm font-medium">{a.label}</span>
                  <span className="text-xs text-muted leading-snug">{a.desc}</span>
                </button>
              ))}
            </div>
            {pending?.action === 'translate' && (
              <div className="flex gap-2">
                <button type="button" onClick={() => setTranslateDir('en')} className={`min-h-[36px] px-3 rounded-[10px] text-sm ${translateDir === 'en' ? 'bg-selected text-accentink font-medium' : 'bg-hover'}`}>Việt → Anh</button>
                <button type="button" onClick={() => setTranslateDir('vi')} className={`min-h-[36px] px-3 rounded-[10px] text-sm ${translateDir === 'vi' ? 'bg-selected text-accentink font-medium' : 'bg-hover'}`}>Anh → Việt</button>
              </div>
            )}
            <Field label="Log cần phân tích (chỉ dùng cho thao tác Phân tích log)">
              <textarea value={logText} onChange={e => setLogText(e.target.value)} rows={5} placeholder="Dán log vào đây… (vd: dòng lỗi từ journalctl, docker logs)"
                className={`${inputCls} font-mono text-xs resize-y`} />
            </Field>
            {pending && (
              <div className="rounded-[12px] border border-accent/40 bg-accentsoft/40 p-3 space-y-2">
                <p className="text-sm font-medium">Gửi tới AI?</p>
                <p className="text-sm text-muted leading-relaxed">
                  Thao tác <b>{pending.label}</b> sẽ gửi <b>{pending.chars.toLocaleString('vi-VN')} ký tự</b>
                  {pending.action === 'compose' ? ' từ mô tả bạn vừa nhập' : note && pending.action !== 'log' ? <> từ ghi chú “{note.title}”</> : ' log đã dán'}
                  {' '}tới <b>{providerLabel}</b>.
                  {isRemote && ' Đây là provider remote — nội dung sẽ rời khỏi server.'}
                </p>
                <div className="flex gap-2">
                  <PrimaryButton onClick={confirmSend} disabled={busy}>{busy ? 'Đang xử lý…' : 'Gửi tới AI'}</PrimaryButton>
                  <GhostButton onClick={() => setPending(null)}>Hủy</GhostButton>
                </div>
              </div>
            )}
            {busy && <p className="text-sm text-muted">Đang chờ AI trả lời…</p>}
            {err && <p className="text-sm text-danger">{err}</p>}
            {result && (
              <div className="rounded-[12px] border border-line bg-bg p-3 space-y-2">
                <p className="text-sm font-medium">Kết quả — {ACTIONS.find(a => a.id === result.action)?.label}</p>
                <pre className="whitespace-pre-wrap text-sm leading-relaxed max-h-[40vh] overflow-y-auto">{result.text}</pre>
                <div className="flex flex-wrap gap-2">
                  <PrimaryButton onClick={() => { onInsertResult(result.text, 'append'); setResult(null); toast('Đã chèn kết quả vào cuối ghi chú'); }}>Chèn vào note</PrimaryButton>
                  {(result.action === 'rewrite' || result.action === 'spellcheck' || result.action === 'compose') && (
                    <GhostButton onClick={() => { onInsertResult(result.text, 'replace'); setResult(null); toast('Đã thay nội dung ghi chú bằng kết quả AI'); }}>Thay nội dung note</GhostButton>
                  )}
                  <GhostButton onClick={async () => { try { await navigator.clipboard.writeText(result.text); toast('Đã sao chép'); } catch { toast('Không sao chép được', 'err'); } }}>Sao chép</GhostButton>
                  <GhostButton onClick={() => setResult(null)}>Bỏ qua</GhostButton>
                </div>
              </div>
            )}
            <p className="text-xs text-muted leading-relaxed">AI chỉ chạy khi bạn bấm nút cho từng thao tác. Nội dung nhạy cảm không được gửi tự động.</p>
          </div>
        )}

        {tab === 'chat' && (
          <div className="flex flex-col h-full pt-2">
            <div className="flex flex-wrap items-center gap-2 pb-2">
              <span className="text-xs text-muted">Chat với:</span>
              {([['current', 'Note hiện tại'], ['selected', 'Nhiều note'], ['search', 'Tìm trong kho']] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => setChatMode(v)}
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium ${chatMode === v ? 'bg-selected text-accentink' : 'bg-hover text-muted'}`}>{l}</button>
              ))}
            </div>
            {chatMode === 'current' && <p className="text-xs text-muted pb-2">{note ? <>Ngữ cảnh: “{note.title}”</> : 'Chưa mở ghi chú nào — hãy mở một note hoặc đổi chế độ chat.'}</p>}
            {chatMode === 'selected' && (
              <div className="max-h-[140px] overflow-y-auto border border-line rounded-[10px] p-1 mb-2">
                {notes.length === 0 && <p className="text-xs text-muted p-2">Chưa có ghi chú nào.</p>}
                {notes.slice(0, 50).map(n => (
                  <label key={n.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm hover:bg-hover cursor-pointer">
                    <input type="checkbox" checked={picked.has(n.id)} onChange={() => setPicked(prev => { const next = new Set(prev); if (next.has(n.id)) next.delete(n.id); else next.add(n.id); return next; })} />
                    <span className="truncate">{n.title}</span>
                  </label>
                ))}
              </div>
            )}
            {chatMode === 'search' && <p className="text-xs text-muted pb-2">AI sẽ tìm tối đa 5 ghi chú liên quan nhất bằng tìm kiếm FTS5 rồi trả lời kèm nguồn.</p>}
            <div className="flex-1 overflow-y-auto space-y-3 py-1 min-h-[200px]">
              {msgs.length === 0 && <p className="text-sm text-muted text-center py-8">Hỏi AI về ghi chú của bạn.<br />Ví dụ: “Tóm tắt các ghi chú dự án tuần này”.</p>}
              {msgs.map((m, i) => (
                <div key={i} className={`rounded-[12px] px-3 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${m.role === 'user' ? 'bg-accentsoft/60 ml-8' : 'bg-bg border border-line mr-4'}`}>
                  {m.content}
                  {m.role === 'assistant' && m.sources && m.sources.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-line text-xs text-muted">
                      Nguồn: {m.sources.map(s => s.title).join(', ')}
                    </div>
                  )}
                </div>
              ))}
              {streaming && <p className="text-xs text-muted">AI đang trả lời…</p>}
              <div ref={chatEndRef} />
            </div>
            {err && <p className="text-sm text-danger py-1">{err}</p>}
            {chatSources.length > 0 && <p className="text-xs text-muted py-1">Nguồn cho câu trả lời cuối: {chatSources.map(s => s.title).join(', ')}</p>}
            <div className="flex gap-2 pt-2 shrink-0 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]">
              <input value={input} onChange={e => setInput(e.target.value)} placeholder="Hỏi AI về ghi chú…"
                className={`${inputCls} flex-1 min-w-0`}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendChat(); } }} disabled={streaming} />
              <button type="button" onClick={() => void sendChat()} disabled={streaming || !input.trim()} aria-label="Gửi câu hỏi"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-[10px] bg-accent text-white disabled:opacity-50"><Send size={17} /></button>
            </div>
          </div>
        )}

        {tab === 'history' && (
          <div className="space-y-2 pt-2">
            {chats.length === 0 && <p className="text-sm text-muted text-center py-8">Chưa có lịch sử chat AI nào.</p>}
            {chats.map(c => (
              <div key={c.id} className="flex items-center gap-2 rounded-[10px] border border-line px-3 py-2.5">
                <MessageSquare size={15} className="text-muted shrink-0" />
                <button type="button" className="flex-1 min-w-0 text-left text-sm truncate" onClick={() => void openChat(c.id)}>{c.title}</button>
                <button type="button" aria-label="Xóa chat" onClick={() => void deleteChat(c.id)}
                  className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-dangersoft hover:text-danger"><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
      <AISettingsModal open={settingsOpen} onClose={() => { setSettingsOpen(false); apiGet('/api/ai/config').then(setCfg).catch(() => {}); }} toast={toast} />
    </div>
  );
}

function AISettingsModal({ open, onClose, toast }: { open: boolean; onClose: () => void; toast: (m: string, kind?: 'ok' | 'err') => void }) {
  const [cfg, setCfg] = useState<AIConfig | null>(null);
  const [form, setForm] = useState({ provider: 'ollama', ollamaBase: 'http://127.0.0.1:11434', ollamaModel: '', openaiBase: 'https://api.openai.com/v1', openaiModel: '', openaiKey: '' });
  const [testRes, setTestRes] = useState<{ ok: boolean; models?: string[]; error?: string; note?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const c = await apiGet('/api/ai/config');
        setCfg(c);
        setForm({ provider: c.provider, ollamaBase: c.ollamaBase, ollamaModel: c.ollamaModel, openaiBase: c.openaiBase, openaiModel: c.openaiModel, openaiKey: '' });
      } catch (e: any) { setErr(e.message); }
    })();
  }, [open ]);
  if (!open) return null;
  async function save() {
    setBusy(true); setErr(''); setTestRes(null);
    try {
      const r = await apiPost('/api/ai/config', { ...form, openaiKey: form.openaiKey || undefined });
      setCfg(r); toast('Đã lưu cấu hình AI');
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function test() {
    setBusy(true); setErr('');
    try { await save(); setTestRes(await apiPost('/api/ai/test', {})); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal open={open} onClose={onClose} title="Cài đặt AI" wide>
      <div className="space-y-3">
        {err && <p className="text-sm text-danger">{err}</p>}
        <Field label="Provider">
          <select value={form.provider} onChange={e => setForm({ ...form, provider: e.target.value })} className={inputCls}>
            <option value="ollama">Ollama — local (mặc định, nội dung không rời server)</option>
            <option value="openai">OpenAI-compatible — remote (cần API key)</option>
            <option value="fake">Fake — chỉ dùng cho test</option>
          </select>
        </Field>
        {form.provider === '9router' && <p className="text-sm text-danger">9router chưa được phê duyệt — chưa triển khai.</p>}
        {form.provider === 'ollama' && (
          <>
            <Field label="Ollama base URL"><input value={form.ollamaBase} onChange={e => setForm({ ...form, ollamaBase: e.target.value })} className={inputCls} placeholder="http://127.0.0.1:11434" /></Field>
            <Field label="Model (chọn model đã pull sẵn trên server Ollama)"><input value={form.ollamaModel} onChange={e => setForm({ ...form, ollamaModel: e.target.value })} className={inputCls} placeholder="vd llama3.1:8b" /></Field>
            <p className="text-xs text-muted leading-relaxed">Chưa có Ollama? Xem hướng dẫn trong docs/ai.md: cài Ollama trên codex222 (6GB RAM — chỉ chạy được model nhỏ như llama3.2:3b / qwen2.5:3b) hoặc trên docker220 rồi trỏ base URL tới đó.</p>
          </>
        )}
        {form.provider === 'openai' && (
          <>
            <p className="flex items-start gap-2 text-xs text-warning bg-warnsoft rounded-[10px] px-3 py-2"><AlertTriangle size={14} className="shrink-0 mt-0.5" /> Provider remote: mọi nội dung gửi tới AI sẽ rời khỏi server này. Không gửi nội dung nhạy cảm.</p>
            <Field label="Base URL"><input value={form.openaiBase} onChange={e => setForm({ ...form, openaiBase: e.target.value })} className={inputCls} placeholder="https://api.openai.com/v1" /></Field>
            <Field label="Model"><input value={form.openaiModel} onChange={e => setForm({ ...form, openaiModel: e.target.value })} className={inputCls} placeholder="vd gpt-4o-mini" /></Field>
            <Field label={`API key ${cfg?.openaiKeySet ? '(đã lưu — để trống để giữ nguyên)' : ''}`}>
              <input type="password" value={form.openaiKey} onChange={e => setForm({ ...form, openaiKey: e.target.value })} className={inputCls} placeholder="sk-…" autoComplete="off" />
            </Field>
            <p className="text-xs text-muted">Key được mã hóa bằng khóa server trước khi lưu vào DB, không hiển thị lại và không ghi log.</p>
          </>
        )}
        {form.provider === 'fake' && <p className="text-xs text-muted">Fake provider trả lời cố định theo mẫu — chỉ dùng để test giao diện và luồng RAG, không phải AI thật.</p>}
        {testRes && (
          <div className={`text-sm rounded-[10px] px-3 py-2 ${testRes.ok ? 'bg-accentsoft/50' : 'bg-dangersoft text-danger'}`}>
            {testRes.ok ? <>Kết nối OK{testRes.models && testRes.models.length > 0 ? <> — models: {testRes.models.slice(0, 8).join(', ')}</> : ''}{testRes.note ? <> — {testRes.note}</> : ''}</> : <>Kết nối thất bại: {testRes.error}</>}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <GhostButton onClick={test} >Kiểm tra kết nối</GhostButton>
          <PrimaryButton onClick={save} disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu cấu hình'}</PrimaryButton>
        </div>
      </div>
    </Modal>
  );
}
