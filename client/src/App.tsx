import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, apiGet, apiPost, apiPut, apiDel, setCsrf } from './lib/api';
import { renderMarkdown } from './lib/markdown';
import Editor from './components/Editor';
import mermaid from 'mermaid';
import { Search, Plus, Star, Pin, Trash2, RotateCcw, Upload, Download, Menu, X, BookOpen, Tag as TagIcon, Clock, Settings, Sparkles, Server, Moon, Sun, Monitor, Paperclip, History, Link2, Check } from 'lucide-react';

type Note = { id: number; notebook_id: number | null; title: string; content: string; is_pinned: boolean; is_favorite: boolean; deleted_at: string | null; created_at: string; updated_at: string; tags: string[] };
type Notebook = { id: number; title: string; parent_id: number | null };

mermaid.initialize({ startOnLoad: false, theme: 'neutral' });

function useTheme() {
  const [theme, setTheme] = useState<string>(() => localStorage.getItem('hn-theme') || 'system');
  useEffect(() => {
    localStorage.setItem('hn-theme', theme);
    const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  }, [theme]);
  return { theme, setTheme };
}

export default function App() {
  const { theme, setTheme } = useTheme();
  const [user, setUser] = useState<any>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authErr, setAuthErr] = useState('');
  const [setupForm, setSetupForm] = useState({ username: '', password: '' });
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tags, setTags] = useState<{ name: string; count: number }[]>([]);
  const [selected, setSelected] = useState<Note | null>(null);
  const [draft, setDraft] = useState({ title: '', content: '', tags: '' });
  const [dirty, setDirty] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [view, setView] = useState<'edit' | 'preview' | 'split'>('split');
  const [filter, setFilter] = useState(''); // '', favorites, pinned, trash, recent
  const [notebookFilter, setNotebookFilter] = useState<number | null>(null);
  const [tagFilter, setTagFilter] = useState('');
  const [search, setSearch] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [versions, setVersions] = useState<any[]>([]);
  const [backlinks, setBacklinks] = useState<any[]>([]);
  const [attachments, setAttachments] = useState<any[]>([]);
  const [showVersions, setShowVersions] = useState(false);
  const [newNotebook, setNewNotebook] = useState('');
  const previewRef = useRef<HTMLDivElement>(null);
  const saveTimer = useRef<any>(null);

  const toastMsg = (m: string) => { setToast(m); setTimeout(() => setToast(''), 3000); };

  const loadAll = useCallback(async () => {
    const [nb, tg] = await Promise.all([apiGet('/api/notebooks'), apiGet('/api/tags')]);
    setNotebooks(nb); setTags(tg);
  }, []);
  const loadNotes = useCallback(async () => {
    const params = new URLSearchParams();
    if (search) params.set('q', search);
    if (tagFilter) params.set('tag', tagFilter);
    if (notebookFilter !== null) params.set('notebook_id', String(notebookFilter));
    if (filter) params.set('filter', filter);
    const data = await apiGet('/api/notes?' + params.toString());
    setNotes(data);
  }, [search, tagFilter, notebookFilter, filter]);

  useEffect(() => {
    (async () => {
      try {
        const me = await apiGet('/api/me'); setUser(me.user); setCsrf(me.csrfToken);
      } catch {
        try { const s = await apiGet('/api/setup-status'); setNeedsSetup(s.needsSetup); } catch {}
      }
    })();
  }, []);
  useEffect(() => { if (user) { loadAll(); } }, [user, loadAll]);
  useEffect(() => { if (user) { const t = setTimeout(loadNotes, 250); return () => clearTimeout(t); } }, [user, loadNotes]);
  useEffect(() => { if (selected) { setDraft({ title: selected.title, content: selected.content, tags: selected.tags.join(', ') }); setDirty(false); loadMeta(selected.id); } }, [selected?.id]); // eslint-disable-line

  async function loadMeta(id: number) {
    try {
      const [v, b, a] = await Promise.all([apiGet(`/api/notes/${id}/versions`), apiGet(`/api/notes/${id}/backlinks`), apiGet(`/api/notes/${id}/attachments`)]);
      setVersions(v); setBacklinks(b); setAttachments(a);
    } catch {}
  }
  // Mermaid render after preview html changes
  useEffect(() => {
    if (view === 'edit') return;
    const t = setTimeout(async () => {
      try { await mermaid.run({ nodes: previewRef.current?.querySelectorAll('.mermaid') as any }); } catch {}
    }, 50);
    return () => clearTimeout(t);
  }, [draft.content, view]);

  // Warn before leaving with unsaved changes
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const saveNote = useCallback(async (d = draft) => {
    if (!selected) return;
    try {
      const tagsArr = d.tags.split(',').map(s => s.trim()).filter(Boolean);
      const updated = await apiPut(`/api/notes/${selected.id}`, { title: d.title, content: d.content, tags: tagsArr });
      setSelected(updated); setDirty(false); setSaveMsg('Đã lưu ✓ ' + new Date().toLocaleTimeString());
      loadNotes(); loadAll();
    } catch (e: any) { setSaveMsg('Lỗi lưu: ' + e.message); }
  }, [selected, draft, loadNotes, loadAll]);

  // Debounced autosave
  useEffect(() => {
    if (!dirty || !selected) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveNote(), 1200);
    return () => clearTimeout(saveTimer.current);
  }, [draft, dirty]); // eslint-disable-line

  async function doSetup(e: React.FormEvent) { e.preventDefault(); setAuthErr(''); try { await apiPost('/api/setup', setupForm); setNeedsSetup(false); toastMsg('Đã tạo tài khoản admin. Hãy đăng nhập.'); } catch (err: any) { setAuthErr(err.message); } }
  async function doLogin(e: React.FormEvent) {
    e.preventDefault(); setAuthErr('');
    try { const r = await apiPost('/api/login', loginForm); setUser(r.user); setCsrf(r.csrfToken); } catch (err: any) { setAuthErr(err.message); }
  }
  async function doLogout() { try { await apiPost('/api/logout', {}); } catch {} setUser(null); setSelected(null); }
  async function createNote() {
    const n = await apiPost('/api/notes', { title: 'Ghi chú mới', content: '', notebook_id: notebookFilter });
    await loadNotes(); setSelected(n); toastMsg('Đã tạo ghi chú');
  }
  async function createNotebook() {
    if (!newNotebook.trim()) return;
    await apiPost('/api/notebooks', { title: newNotebook.trim() }); setNewNotebook(''); loadAll();
  }
  async function uploadAttachment(file: File) {
    if (!selected) return;
    const fd = new FormData(); fd.append('file', file);
    try { await api('/api/notes/' + selected.id + '/attachments', { method: 'POST', body: fd }); loadMeta(selected.id); toastMsg('Đã tải lên file đính kèm'); } catch (e: any) { toastMsg('Upload lỗi: ' + e.message); }
  }
  async function importMd(file: File) {
    const fd = new FormData(); fd.append('file', file);
    try { const n = await api('/api/import', { method: 'POST', body: fd }); await loadNotes(); setSelected(n); toastMsg('Đã import Markdown'); } catch (e: any) { toastMsg('Import lỗi: ' + e.message); }
  }

  const html = useMemo(() => renderMarkdown(draft.content || ''), [draft.content]);

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 p-4">
        <div className="w-full max-w-sm bg-white dark:bg-zinc-900 rounded-2xl shadow p-6">
          <h1 className="text-2xl font-bold">📝 HomeNotes AI</h1>
          <p className="text-sm text-zinc-500 mt-1">{needsSetup ? 'Thiết lập tài khoản admin lần đầu (chỉ khi chưa có user nào).' : 'Đăng nhập để sử dụng ghi chú của bạn.'}</p>
          {authErr && <div className="mt-3 text-sm bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 rounded-lg px-3 py-2">{authErr}</div>}
          <form onSubmit={needsSetup ? doSetup : doLogin} className="mt-4 space-y-3">
            <input className="w-full border rounded-lg px-3 py-2 dark:bg-zinc-800 dark:border-zinc-700" placeholder="Username" value={needsSetup ? setupForm.username : loginForm.username} onChange={e => needsSetup ? setSetupForm({ ...setupForm, username: e.target.value }) : setLoginForm({ ...loginForm, username: e.target.value })} autoFocus />
            <input type="password" className="w-full border rounded-lg px-3 py-2 dark:bg-zinc-800 dark:border-zinc-700" placeholder="Mật khẩu (tối thiểu 8 ký tự khi setup)" value={needsSetup ? setupForm.password : loginForm.password} onChange={e => needsSetup ? setSetupForm({ ...setupForm, password: e.target.value }) : setLoginForm({ ...loginForm, password: e.target.value })} />
            <button className="w-full bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg py-2 font-medium">{needsSetup ? 'Tạo tài khoản admin' : 'Đăng nhập'}</button>
          </form>
          <p className="text-xs text-zinc-500 mt-4">Phase B: mật khẩu dùng scrypt. 2FA (TOTP) là Phase C — chưa triển khai, không có nút 2FA giả.</p>
        </div>
      </div>
    );
  }

  const notebookTree = (parent: number | null, depth = 0): React.ReactNode[] => notebooks.filter(n => n.parent_id === parent).map(n => (
    <div key={n.id}>
      <button onClick={() => { setNotebookFilter(n.id); setFilter(''); setSidebarOpen(false); }} className={`w-full text-left px-3 py-1.5 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 ${notebookFilter === n.id ? 'bg-indigo-100 dark:bg-indigo-900/40 font-medium' : ''}`} style={{ paddingLeft: 12 + depth * 16 }}>
        📁 {n.title}
      </button>
      {notebookTree(n.id, depth + 1)}
    </div>
  ));

  return (
    <div className="h-screen flex flex-col bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      <header className="flex items-center gap-2 px-3 py-2 border-b dark:border-zinc-800 bg-white dark:bg-zinc-900 shrink-0">
        <button className="lg:hidden p-2" onClick={() => setSidebarOpen(!sidebarOpen)} aria-label="Menu">{sidebarOpen ? <X size={20} /> : <Menu size={20} />}</button>
        <span className="font-bold text-lg">📝 HomeNotes AI</span>
        <div className="flex-1" />
        <div className="hidden sm:flex items-center gap-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg px-2 py-1">
          <Search size={16} className="text-zinc-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Tìm kiếm FTS5… (Ctrl+K)" className="bg-transparent outline-none text-sm w-48 md:w-64" onKeyDown={e => { if (e.ctrlKey && e.key === 'k') e.preventDefault(); }} />
        </div>
        <button title="Theme" className="p-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800" onClick={() => setTheme(theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light')}>
          {theme === 'dark' ? <Moon size={18} /> : theme === 'light' ? <Sun size={18} /> : <Monitor size={18} />}
        </button>
        <span className="text-sm hidden md:inline">👤 {user.username}</span>
        <button onClick={doLogout} className="text-sm px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200">Đăng xuất</button>
      </header>

      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar */}
        <aside className={`${sidebarOpen ? 'fixed inset-y-0 left-0 z-40 w-72 shadow-xl' : 'hidden'} lg:flex lg:relative w-72 shrink-0 flex-col border-r dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-y-auto p-3`}>
          <div className="flex items-center justify-between lg:hidden"><span className="font-semibold">Menu</span><button onClick={() => setSidebarOpen(false)}><X size={18} /></button></div>
          <button onClick={createNote} className="w-full mt-1 flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg py-2 text-sm font-medium"><Plus size={16} /> Ghi chú mới</button>
          <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-zinc-500 flex items-center gap-1"><BookOpen size={13} /> Notebooks</div>
          <button onClick={() => { setNotebookFilter(null); setFilter(''); }} className="w-full text-left px-3 py-1.5 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">Tất cả ghi chú</button>
          {notebookTree(null)}
          <div className="flex gap-1 mt-2">
            <input value={newNotebook} onChange={e => setNewNotebook(e.target.value)} placeholder="Notebook mới…" className="flex-1 min-w-0 border rounded-lg px-2 py-1.5 text-sm dark:bg-zinc-800 dark:border-zinc-700" onKeyDown={e => { if (e.key === 'Enter') createNotebook(); }} />
            <button onClick={createNotebook} className="px-3 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-sm">Thêm</button>
          </div>
          <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-zinc-500">Bộ lọc</div>
          <button onClick={() => setFilter('favorites')} className="w-full text-left px-3 py-1.5 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 flex gap-2 items-center"><Star size={14} /> Yêu thích</button>
          <button onClick={() => setFilter('pinned')} className="w-full text-left px-3 py-1.5 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 flex gap-2 items-center"><Pin size={14} /> Đã ghim</button>
          <button onClick={() => setFilter('trash')} className="w-full text-left px-3 py-1.5 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 flex gap-2 items-center"><Trash2 size={14} /> Thùng rác</button>
          <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-zinc-500 flex items-center gap-1"><TagIcon size={13} /> Tags</div>
          {tags.length === 0 && <p className="text-sm text-zinc-400 px-3 py-1">Chưa có tag nào.</p>}
          {tags.map(t => <button key={t.name} onClick={() => setTagFilter(tagFilter === t.name ? '' : t.name)} className={`w-full text-left px-3 py-1 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 ${tagFilter === t.name ? 'bg-indigo-100 dark:bg-indigo-900/40' : ''}`}>#{t.name} <span className="text-zinc-400">({t.count})</span></button>)}
          <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-zinc-500">Công cụ</div>
          <label className="w-full text-left px-3 py-1.5 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 flex gap-2 items-center cursor-pointer"><Upload size={14} /> Import Markdown (.md)<input type="file" accept=".md,.txt" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) importMd(f); e.target.value = ''; }} /></label>
          <a href="/api/export/all" className="block px-3 py-1.5 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 flex gap-2 items-center"><Download size={14} /> Export tất cả (JSON)</a>
          <a href="/api/export/zip" className="block px-3 py-1.5 rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 flex gap-2 items-center"><Download size={14} /> Export tất cả (ZIP .md)</a>
          <div className="mt-4 space-y-1">
            <button disabled title="Chưa triển khai (Phase E)" className="w-full text-left px-3 py-1.5 rounded-lg text-sm opacity-50 cursor-not-allowed flex gap-2 items-center"><Sparkles size={14} /> AI Assistant — Chưa triển khai (Phase E)</button>
            <button disabled title="Chưa triển khai (Phase E)" className="w-full text-left px-3 py-1.5 rounded-lg text-sm opacity-50 cursor-not-allowed flex gap-2 items-center"><Server size={14} /> Homelab — Chưa triển khai (Phase E)</button>
            <button disabled title="Chưa triển khai (Phase C/D)" className="w-full text-left px-3 py-1.5 rounded-lg text-sm opacity-50 cursor-not-allowed flex gap-2 items-center"><Settings size={14} /> Backup Google Drive & 2FA — Chưa triển khai (Phase C/D)</button>
          </div>
          <p className="text-xs text-zinc-400 mt-6 px-1">Phase B MVP · SQLite + FTS5 · Auto-save bật.<br />Nhấn Ctrl+S để lưu ngay.</p>
        </aside>

        {/* Note list */}
        <section className={`${selected ? 'hidden md:flex' : 'flex'} w-full md:w-80 shrink-0 flex-col border-r dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-y-auto`}>
          <div className="p-3 text-sm text-zinc-500 sticky top-0 bg-white dark:bg-zinc-900">{notes.length} ghi chú {filter === 'trash' ? '(thùng rác)' : ''} {tagFilter ? `#${tagFilter}` : ''}</div>
          {notes.length === 0 && <div className="p-6 text-center text-zinc-400"><p className="text-4xl mb-2">📄</p><p>Chưa có ghi chú nào.<br />Nhấn “Ghi chú mới” để bắt đầu.</p></div>}
          {notes.map(n => (
            <button key={n.id} onClick={() => { setSelected(n); setSidebarOpen(false); }} className={`text-left px-4 py-3 border-b dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 ${selected?.id === n.id ? 'bg-indigo-50 dark:bg-indigo-900/30' : ''}`}>
              <div className="font-medium truncate flex items-center gap-1">{n.is_pinned && <Pin size={13} />} {n.is_favorite && <Star size={13} className="text-amber-500" />} {n.title}</div>
              <div className="text-xs text-zinc-500 truncate mt-0.5">{n.content.replace(/[#*`>\[\]]/g, '').slice(0, 90) || '— trống —'}</div>
              <div className="text-xs text-zinc-400 mt-1">{new Date(n.updated_at + 'Z').toLocaleString('vi-VN')} {n.tags.map(t => `#${t} `)}</div>
            </button>
          ))}
        </section>

        {/* Editor */}
        <main className={`${selected ? 'flex' : 'hidden md:flex'} flex-1 flex-col overflow-hidden`}>
          {!selected ? (
            <div className="flex-1 flex items-center justify-center text-zinc-400 text-center p-6"><div><p className="text-5xl mb-3">✍️</p><p>Chọn một ghi chú để xem / sửa,<br />hoặc tạo ghi chú mới.</p></div></div>
          ) : (
            <>
              <div className="p-3 border-b dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-2 shrink-0">
                <div className="flex gap-2 items-center flex-wrap">
                  <button className="md:hidden p-1" onClick={() => setSelected(null)}>← Danh sách</button>
                  <input value={draft.title} onChange={e => { setDraft({ ...draft, title: e.target.value }); setDirty(true); }} className="flex-1 min-w-40 font-bold text-lg bg-transparent outline-none" placeholder="Tiêu đề…" />
                  <span className="text-xs text-zinc-500">{dirty ? '● Chưa lưu…' : saveMsg || 'Đã lưu'}</span>
                  <button onClick={() => saveNote()} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-sm flex gap-1 items-center"><Check size={14} /> Lưu (Ctrl+S)</button>
                </div>
                <div className="flex gap-2 items-center flex-wrap text-sm">
                  <select value={selected.notebook_id ?? ''} onChange={async e => { const v = e.target.value ? Number(e.target.value) : null; const u = await apiPut(`/api/notes/${selected.id}`, { notebook_id: v }); setSelected(u); loadNotes(); }} className="border rounded-lg px-2 py-1 dark:bg-zinc-800 dark:border-zinc-700">
                    <option value="">Không notebook</option>{notebooks.map(nb => <option key={nb.id} value={nb.id}>{nb.title}</option>)}
                  </select>
                  <input value={draft.tags} onChange={e => { setDraft({ ...draft, tags: e.target.value }); setDirty(true); }} placeholder="Tags, cách nhau bằng dấu phẩy" className="flex-1 min-w-32 border rounded-lg px-2 py-1 dark:bg-zinc-800 dark:border-zinc-700" />
                  <button onClick={async () => { const u = await apiPut(`/api/notes/${selected.id}`, { is_favorite: !selected.is_favorite }); setSelected(u); }} title="Yêu thích" className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"><Star size={17} className={selected.is_favorite ? 'text-amber-500 fill-amber-500' : ''} /></button>
                  <button onClick={async () => { const u = await apiPut(`/api/notes/${selected.id}`, { is_pinned: !selected.is_pinned }); setSelected(u); }} title="Ghim" className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"><Pin size={17} className={selected.is_pinned ? 'text-indigo-500' : ''} /></button>
                  <div className="flex rounded-lg overflow-hidden border dark:border-zinc-700">
                    {(['edit', 'preview', 'split'] as const).map(v => <button key={v} onClick={() => setView(v)} className={`px-2.5 py-1 text-xs ${view === v ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-zinc-800'}`}>{v === 'edit' ? 'Editor' : v === 'preview' ? 'Preview' : 'Split'}</button>)}
                  </div>
                  {selected.deleted_at ? (
                    <>
                      <button onClick={async () => { await apiPost(`/api/notes/${selected.id}/restore`, {}); toastMsg('Đã khôi phục'); loadNotes(); setSelected(null); }} className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-xs flex gap-1 items-center"><RotateCcw size={13} /> Khôi phục</button>
                      <button onClick={async () => { if (confirm('Xóa vĩnh viễn ghi chú này?')) { await apiDel(`/api/notes/${selected.id}`); loadNotes(); setSelected(null); } }} className="px-2 py-1 rounded-lg bg-red-600 text-white text-xs">Xóa vĩnh viễn</button>
                    </>
                  ) : (
                    <button onClick={async () => { await saveNote(); await apiPost(`/api/notes/${selected.id}/trash`, {}); toastMsg('Đã chuyển vào thùng rác'); loadNotes(); setSelected(null); }} className="px-2 py-1 rounded-lg bg-zinc-200 dark:bg-zinc-700 text-xs flex gap-1 items-center"><Trash2 size={13} /> Thùng rác</button>
                  )}
                </div>
              </div>
              <div className="flex-1 flex overflow-hidden">
                {(view === 'edit' || view === 'split') && <div className={`${view === 'split' ? 'w-1/2 border-r dark:border-zinc-800' : 'flex-1'} h-full`} onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); saveNote(); } }}><Editor value={draft.content} onChange={v => { setDraft(d => ({ ...d, content: v })); setDirty(true); }} /></div>}
                {(view === 'preview' || view === 'split') && (
                  <div ref={previewRef} className="flex-1 overflow-auto p-5 bg-white dark:bg-zinc-900">
                    <div className="prose max-w-none dark:prose-invert" dangerouslySetInnerHTML={{ __html: html }} />
                    {backlinks.length > 0 && <div className="mt-6 border-t pt-3"><h3 className="font-semibold flex gap-1 items-center"><Link2 size={15} /> Backlinks</h3>{backlinks.map((b: any) => <button key={b.id} className="block text-indigo-600 underline text-sm" onClick={() => setSelected(b)}>{b.title}</button>)}</div>}
                    <p className="text-xs text-zinc-400 mt-4">Ghi chú liên kết [[Tên ghi chú]] sẽ hiện ở Backlinks khi tên trùng khớp.</p>
                  </div>
                )}
              </div>
              <div className="border-t dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 flex gap-3 items-center flex-wrap text-sm shrink-0">
                <label className="flex gap-1 items-center cursor-pointer text-indigo-600"><Paperclip size={15} /> Đính kèm<input type="file" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) uploadAttachment(f); e.target.value = ''; }} /></label>
                {attachments.map((a: any) => <span key={a.id} className="flex items-center gap-1 bg-zinc-100 dark:bg-zinc-800 rounded-full px-2 py-0.5 text-xs"><a href={`/api/attachments/${a.id}/download`} className="underline">{a.original_name}</a><button onClick={async () => { await apiDel(`/api/attachments/${a.id}`); loadMeta(selected.id); }}>×</button></span>)}
                <button onClick={() => setShowVersions(!showVersions)} className="flex gap-1 items-center text-zinc-600 dark:text-zinc-300"><History size={15} /> Lịch sử ({versions.length})</button>
                <a href={`/api/notes/${selected.id}/export`} className="flex gap-1 items-center text-indigo-600"><Download size={15} /> Export .md</a>
                <span className="text-xs text-zinc-400 flex items-center gap-1"><Clock size={13} /> Tạo {new Date(selected.created_at + 'Z').toLocaleString('vi-VN')}</span>
              </div>
              {showVersions && (
                <div className="max-h-48 overflow-auto border-t dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-3 text-sm shrink-0">
                  <p className="font-semibold mb-1">Version history — snapshot lưu khi nội dung/tiêu đề thay đổi:</p>
                  {versions.length === 0 && <p className="text-zinc-400">Chưa có phiên bản cũ.</p>}
                  {versions.map((v: any) => <div key={v.id} className="flex justify-between gap-2 py-1 border-b dark:border-zinc-800"><span className="truncate">{v.title} — {new Date(v.created_at + 'Z').toLocaleString('vi-VN')}</span><button className="text-indigo-600 shrink-0" onClick={async () => { const u = await apiPost(`/api/notes/${selected.id}/versions/${v.id}/restore`, {}); setSelected(u); setDraft({ title: u.title, content: u.content, tags: u.tags.join(', ') }); loadMeta(selected.id); toastMsg('Đã khôi phục phiên bản'); }}>Khôi phục</button></div>)}
                </div>
              )}
            </>
          )}
        </main>
      </div>
      {toast && <div className="fixed bottom-4 right-4 bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 px-4 py-2 rounded-lg shadow-lg text-sm z-50">{toast}</div>}
    </div>
  );
}
