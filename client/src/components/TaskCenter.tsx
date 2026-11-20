import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Circle, ListChecks, Search } from 'lucide-react';
import { apiGet } from '../lib/api';
import { useDialogFocus } from '../lib/dialogFocus';
import type { Notebook, TaskItem } from '../lib/types';
import { fmtRelative } from '../lib/types';
import { EmptyState, inputCls } from './ui';

export default function TaskCenter({ open, notebooks, onClose, onOpenTask }: {
  open: boolean; notebooks: Notebook[]; onClose: () => void; onOpenTask: (task: TaskItem) => void;
}) {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [status, setStatus] = useState<'open' | 'done' | 'all'>('open');
  const [notebookId, setNotebookId] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useDialogFocus(open, root, onClose);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true); setError('');
    apiGet('/api/tasks').then(value => { if (!cancelled) setTasks(value); })
      .catch((err: Error) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, retry]);

  const filtered = useMemo(() => tasks.filter(task => {
    if (status === 'open' && task.checked) return false;
    if (status === 'done' && !task.checked) return false;
    if (notebookId === 'unfiled' && task.notebookId !== null) return false;
    if (notebookId !== 'all' && notebookId !== 'unfiled' && task.notebookId !== Number(notebookId)) return false;
    const needle = query.trim().toLocaleLowerCase('vi-VN');
    return !needle || `${task.text} ${task.noteTitle}`.toLocaleLowerCase('vi-VN').includes(needle);
  }), [tasks, status, notebookId, query]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-bg flex flex-col anim-fade-in" role="dialog" aria-modal="true" aria-label="Task Center" ref={root} tabIndex={-1}>
      <header className="min-h-16 pt-[env(safe-area-inset-top,0px)] px-4 sm:px-6 border-b border-line bg-surface flex items-center gap-3 shrink-0">
        <span className="w-9 h-9 rounded-[10px] bg-accentsoft text-accentink inline-flex items-center justify-center"><ListChecks size={19} /></span>
        <div className="min-w-0"><h2 className="font-semibold">Task Center</h2><p className="text-xs text-muted">Checklist từ mọi ghi chú Markdown</p></div>
        <button type="button" onClick={onClose} className="ml-auto min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium">Đóng</button>
      </header>
      <div className="p-4 sm:p-6 border-b border-line bg-sidebar flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 min-w-0"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input className={`${inputCls} pl-9`} value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm công việc hoặc ghi chú…" autoFocus /></div>
        <select className={`${inputCls} sm:w-48`} value={notebookId} onChange={e => setNotebookId(e.target.value)}><option value="all">Mọi notebook</option><option value="unfiled">Không notebook</option>{notebooks.map(nb => <option key={nb.id} value={nb.id}>{nb.title}</option>)}</select>
        <div className="inline-flex rounded-[10px] bg-hover p-0.5 shrink-0">{([['open', 'Chưa xong'], ['done', 'Đã xong'], ['all', 'Tất cả']] as const).map(([value, label]) => <button key={value} type="button" onClick={() => setStatus(value)} className={`min-h-[40px] px-3 rounded-lg text-xs font-medium ${status === value ? 'bg-surface shadow-sm text-ink' : 'text-muted'}`}>{label}</button>)}</div>
      </div>
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">
        <div className="max-w-4xl mx-auto space-y-2">
          {loading && <p className="text-sm text-muted py-8 text-center">Đang quét checklist…</p>}
          {error && <p role="alert" className="text-sm text-danger py-8 text-center">Không tải được Task Center: {error} <button type="button" className="underline" onClick={() => setRetry(n => n + 1)}>Thử lại</button></p>}
          {!loading && !error && filtered.length === 0 && <EmptyState icon={<ListChecks size={22} />} title="Không có công việc phù hợp" body="Thêm checklist dạng - [ ] trong ghi chú Markdown để thấy tại đây." />}
          {filtered.map(task => <button key={`${task.noteId}:${task.line}`} type="button" onClick={() => onOpenTask(task)} className="w-full text-left rounded-[12px] border border-line bg-surface hover:bg-hover px-4 py-3 flex gap-3">
            {task.checked ? <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-success" /> : <Circle size={19} className="mt-0.5 shrink-0 text-muted" />}
            <span className="min-w-0 flex-1"><span className={`block text-sm ${task.checked ? 'line-through text-muted' : 'text-ink'}`}>{task.text}</span><span className="block text-xs text-muted mt-1 truncate">{task.noteTitle} · dòng {task.line} · {fmtRelative(task.updatedAt)}</span></span>
          </button>)}
        </div>
      </main>
    </div>
  );
}
