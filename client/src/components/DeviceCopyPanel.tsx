import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, HardDrive, RefreshCw, Trash2 } from 'lucide-react';
import { clearDeviceCopy, copyInfo, deviceError, exportCopy, pullCopy, readCopy,
  type ActiveEdit, type CopyInfo, type DeviceOwner } from '../lib/deviceCopy';
import { fmtDateTime, type Note } from '../lib/types';
import { getOfflineDrafts, hasUnverifiedDrafts } from '../lib/offline';
import { Modal, inputCls } from './ui';

const button = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium disabled:opacity-50';
export default function DeviceCopyPanel({ user, open, close, edit, openNote }: {
  user: DeviceOwner; open: boolean; close: () => void; edit?: ActiveEdit;
  openNote: (id: number) => void;
}) {
  const { id, username, syncScope } = user;
  const owner = useMemo(() => ({ id, username, syncScope }), [id, username, syncScope]);
  const [info, setInfo] = useState<CopyInfo | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [problem, setProblem] = useState('');
  const [progress, setProgress] = useState('');
  const [message, setMessage] = useState('');
  const [ready, setReady] = useState(false);
  const [persistent, setPersistent] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const refresh = useCallback(async (manual: boolean) => {
    if (inFlight.current || !owner.syncScope) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const timeout = window.setTimeout(() => controller.abort('timeout'), 120_000);
    if (manual) {
      setProblem(''); setMessage(''); setProgress('Đang kiểm tra máy chủ…');
      // Persistence is a browser decision, not an assumption about IndexedDB.
      void navigator.storage?.persist?.().then(setPersistent).catch(() => setPersistent(false));
    }
    try {
      const result = await pullCopy(owner, controller.signal, manual, (received, total) => {
        setProgress('Đang tải ' + received + ' / ' + total + ' ghi chú…');
      });
      if (controller.signal.aborted) return;
      setInfo(result); setProblem('');
      if (manual && result) setMessage('Đã đối chiếu với máy chủ.');
    } catch (error) {
      if (!controller.signal.aborted) setProblem(deviceError(error));
    } finally {
      clearTimeout(timeout);
      if (inFlight.current === controller) {
        if (controller.signal.reason === 'timeout') setProblem('Máy chủ phản hồi quá chậm. Lần tải chưa hoàn tất.');
        inFlight.current = null;
        setProgress('');
      }
    }
  }, [owner]);

  useEffect(() => {
    if (!syncScope) return;
    let live = true;
    const check = () => { if (document.visibilityState === 'visible') void refresh(false); };
    copyInfo(owner).then(saved => {
      if (!live) return;
      setInfo(saved); setReady(true);
      if (saved) check();
    }).catch(e => { if (live) setProblem(deviceError(e)); });
    const timer = window.setInterval(check, 60_000);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      live = false;
      inFlight.current?.abort();
      inFlight.current = null;
      window.clearInterval(timer);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [owner, refresh, syncScope]);

  useEffect(() => {
    if (!open) { setSelected(null); setQuery(''); setNotes([]); return; }
    if (!syncScope) return;
    let active = true;
    void navigator.storage?.persisted?.().then(setPersistent).catch(() => setPersistent(false));
    readCopy(owner).then(copy => {
      if (!active) return;
      setNotes(copy?.notes ?? []);
      setInfo(copy?.info ?? null);
    }).catch(e => { if (active) setProblem(deviceError(e)); });
    return () => { active = false; };
  }, [open, owner, syncScope, info?.savedAt]);

  async function download() {
    try {
      const incomplete = await exportCopy(owner, edit);
      setMessage(incomplete ? 'Đã xuất ghi chú nhưng không đọc đủ bản nháp. Giữ dữ liệu trình duyệt trên máy này.'
        : 'Đã tạo tệp JSON. Hãy cất tệp ở nơi riêng tư.');
    } catch (e) { setProblem(deviceError(e)); }
  }
  async function remove() {
    if (!info || !window.confirm('Xóa bản sao trên thiết bị này và dừng đồng bộ? Không xóa dữ liệu trên máy chủ hoặc các bản nháp đang chờ.')) return;
    try {
      await clearDeviceCopy(owner, info);
      setInfo(null); setNotes([]); setSelected(null); setMessage('Đã xóa bản sao trên thiết bị.'); setProblem('');
    } catch (e) { setProblem(deviceError(e)); }
  }
  const matches = useMemo(() => {
    const search = query.trim().toLocaleLowerCase('vi');
    return search ? notes.filter(n => [n.title, n.content, ...n.tags].some(s => s.toLocaleLowerCase('vi').includes(search))) : notes;
  }, [notes, query]);
  if (!open) return null;
  const current = notes.find(n => n.id === selected);
  const pending = getOfflineDrafts(id).length;
  return <Modal open onClose={close} wide title={<span className="flex items-center gap-2"><HardDrive size={19} /> Bản sao trên thiết bị</span>}>
    <div className="space-y-4 text-sm leading-relaxed">
      <div className="rounded-xl border border-line bg-bg p-4">
        <p className="font-semibold">{info ? info.total + ' ghi chú · ' + fmtDateTime(info.savedAt) : 'Lưu ghi chú để đọc khi máy chủ không hoạt động'}</p>
        {!!info?.createdSincePull?.length && <p className="mt-1 text-muted">Đã lưu thêm {info.createdSincePull.length} ghi chú mới trên máy này sau lần đồng bộ toàn bộ gần nhất.</p>}
        <p className="mt-1 text-muted">Gồm nội dung Markdown, thẻ và thùng rác. Không tải tệp đính kèm, lịch sử hay khóa đăng nhập.</p>
        <p className="mt-1 text-muted">{info?.encrypted ? 'Bản sao đã mã hóa trên thiết bị.' : 'Đồng bộ để mã hóa bản sao.'} Khóa lưu trong trình duyệt. Tệp JSON xuất ra không mã hóa. Đăng xuất sẽ xóa bản sao.</p>
        {info && !persistent && <p className="mt-2 text-warning">Trình duyệt chưa đảm bảo lưu lâu dài. Hãy xuất JSON để giữ một bản độc lập.</p>}
        {info && !navigator.serviceWorker?.controller && <p className="mt-2 text-warning">Chưa xác nhận có thể mở lại ứng dụng khi mất mạng. Hãy lưu tệp JSON trước khi đóng.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button + ' bg-accent text-white'} onClick={() => void refresh(true)} disabled={!!progress || !ready}>
          <RefreshCw size={16} className={progress ? 'motion-safe:animate-spin' : ''} />{info ? 'Đồng bộ ngay' : 'Lưu bản sao trên thiết bị'}
        </button>
        {info && <>
          <button type="button" className={button + ' border border-line hover:bg-hover'} onClick={() => void download()}><Download size={16} />Xuất JSON</button>
          <button type="button" className={button + ' text-danger hover:bg-dangersoft'} disabled={!!progress} onClick={() => void remove()}><Trash2 size={16} />Xóa bản sao</button>
        </>}
      </div>
      {syncScope && hasUnverifiedDrafts(id) && <p className="text-warning">Có nháp cũ chưa xác minh được máy chủ. Các nháp này vẫn nằm riêng trên thiết bị, không tự gửi hoặc gộp vào JSON. Hãy mở bằng phiên bản cũ trước khi xóa dữ liệu trình duyệt.</p>}
      {!syncScope && <p className="text-warning">Máy chủ chưa hỗ trợ bản sao hoặc phiên cần đăng nhập lại.</p>}
      <div role="status" aria-live="polite">
        {progress || message}
        {problem && <p className="text-danger">{problem}</p>}
      </div>
      {info && <>
        <p className="text-xs text-muted">Đây là bản đã tải, chỉ để đọc. Tệp JSON lưu riêng nháp và bản dự phòng trên máy. Có {pending} ghi chú chờ gửi.</p>
        {current ? <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className={button + ' bg-hover'} onClick={() => setSelected(null)}>← Danh sách bản sao</button>
            {!current.deleted_at && <button type="button" className={button + ' text-accentink bg-accentsoft'} onClick={() => { close(); openNote(current.id); }}>Mở trong trình soạn thảo</button>}
          </div>
          <h3 className="mt-3 font-semibold break-words">{current.title || 'Không tiêu đề'}</h3>
          <pre className="mt-2 max-h-[35dvh] overflow-auto whitespace-pre-wrap break-words font-sans">{current.content}</pre>
        </div> : <>
          <input type="search" className={inputCls} aria-label="Tìm trong bản sao" placeholder="Tìm trong bản sao…" value={query} onChange={e => setQuery(e.target.value)} />
          <div className="max-h-[30dvh] overflow-auto divide-y divide-line">
            {matches.map(note => <button type="button" key={note.id} onClick={() => setSelected(note.id)} className="flex items-center w-full min-h-[44px] gap-2 text-left px-2 hover:bg-hover">
              <span className="truncate">{note.title || 'Không tiêu đề'}</span>
              {note.deleted_at && <span className="text-xs text-muted shrink-0">Thùng rác</span>}
            </button>)}
            {!matches.length && <p className="text-muted">Không có ghi chú phù hợp.</p>}
          </div>
        </>}
      </>}
    </div>
  </Modal>;
}
