import { useEffect, useRef, useState } from 'react';
import type { Notebook } from '../lib/types';
import { Field, Modal, PrimaryButton, GhostButton, inputCls } from './ui';

export default function QuickCapture({ open, online, notebooks, defaultNotebookId, onClose, onSave }: {
  open: boolean; online: boolean; notebooks: Notebook[]; defaultNotebookId: number | null;
  onClose: () => void; onSave: (value: { title: string; content: string; notebook_id: number | null }) => Promise<boolean>;
}) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [notebookId, setNotebookId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const wasOpen = useRef(false);
  const requestClose = () => {
    if (busy) return;
    if ((title.trim() || content.trim()) &&
        !window.confirm('Bạn chưa lưu ghi chú nhanh này. Đóng sẽ mất nội dung đang nhập. Bạn muốn đóng?')) return;
    onClose();
  };
  useEffect(() => {
    if (open && !wasOpen.current) {
      setTitle(''); setContent('');
      setNotebookId(defaultNotebookId === null ? '' : String(defaultNotebookId));
      setBusy(false); setError('');
    }
    wasOpen.current = open;
  }, [open, defaultNotebookId]);
  const save = async () => {
    if (!online || busy || (!title.trim() && !content.trim())) return;
    setBusy(true); setError('');
    try {
      const saved = await onSave({ title: title.trim() || 'Ghi chú nhanh', content, notebook_id: notebookId ? Number(notebookId) : null });
      if (saved) { setTitle(''); setContent(''); onClose(); }
      else setError('Bản ghi chú đang mở chưa được lưu an toàn. Nội dung Quick Capture vẫn được giữ.');
    }
    catch (err) { setError(err instanceof Error ? err.message : 'Không tạo được ghi chú'); }
    finally { setBusy(false); }
  };
  return <Modal open={open} onClose={requestClose} title="Ghi chú nhanh">
    <div className="space-y-3">
      {!online && <div className="rounded-[10px] bg-warningsoft text-warning px-3 py-2 text-sm">Quick Capture cần mạng. Nháp đang mở không bị gửi hoặc xóa.</div>}
      {error && <div className="rounded-[10px] bg-dangersoft text-danger px-3 py-2 text-sm">Không lưu được: {error}</div>}
      <Field label="Tiêu đề"><input className={inputCls} value={title} onChange={e => setTitle(e.target.value)} placeholder="Tiêu đề ngắn…" autoFocus /></Field>
      <Field label="Nội dung Markdown"><textarea className={`${inputCls} min-h-36 resize-y`} value={content} onChange={e => setContent(e.target.value)} placeholder="Ghi nhanh ý tưởng, việc cần làm…" /></Field>
      <Field label="Notebook"><select className={inputCls} value={notebookId} onChange={e => setNotebookId(e.target.value)}><option value="">Không notebook</option>{notebooks.map(nb => <option key={nb.id} value={nb.id}>{nb.title}</option>)}</select></Field>
      <div className="flex justify-end gap-2 pt-2"><GhostButton onClick={requestClose}>Hủy</GhostButton><PrimaryButton onClick={() => void save()} disabled={!online || busy || (!title.trim() && !content.trim())}>{busy ? 'Đang lưu…' : 'Tạo ghi chú'}</PrimaryButton></div>
    </div>
  </Modal>;
}
