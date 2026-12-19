import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Link2, RefreshCw } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import { fmtDateTime } from '../lib/types';
import { Field, inputCls, Modal, PrimaryButton } from './ui';

type Summary = { pull: number; push: number; linked: number; files: number; conflicts: string[]; divergent: {id: string; title: string}[]; confirmation?: string };
type Status = { server?: string; running: boolean; account?: { enabled: number; connected: number; last_ok?: string; report?: string; error?: string } };

export default function JoplinPanel({close, refresh}: {close: () => void; refresh: () => void}) {
  const [status, setStatus] = useState<Status>();
  const [preview, setPreview] = useState<Summary>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const account = status?.account;
  const summary: Summary | undefined = preview ?? (account?.report ? JSON.parse(account.report) : undefined);
  const locked = busy || status?.running;
  useEffect(() => {
    let mounted = true;
    const update = () => apiGet('/api/joplin').then(value => { if (mounted) setStatus(value); })
      .catch(() => { if (mounted) setError('Không tải được trạng thái Joplin.'); });
    void update();
    const timer = window.setInterval(update, 10000);
    return () => { mounted = false; clearInterval(timer); };
  }, []);
  async function run(action: string, id?: string) {
    if (locked) return;
    setBusy(true); setError('');
    try {
      const result = await apiPost('/api/joplin', action === 'connect' ? {action, email, password} : {action, id, confirmation: preview?.confirmation});
      setPreview(action === 'preview' ? result : undefined);
      if (action === 'enable' || action === 'sync' || action === 'keepBoth') refresh();
    } catch (reason) {
      setPreview(undefined);
      setError(reason instanceof Error ? reason.message : 'Không đồng bộ được.');
    } finally {
      setPassword('');
      await apiGet('/api/joplin').then(setStatus).catch(() => setError('Kiểm tra lại kết nối.'));
      setBusy(false);
    }
  }
  const secondary = 'min-h-[44px] px-3 rounded-xl bg-hover text-sm font-medium disabled:opacity-50';
  return <Modal open title="Đồng bộ Joplin" onClose={close}>
    <div className="space-y-4 text-sm">
      <div className="rounded-2xl border border-line bg-gradient-to-br from-selected to-surface p-4">
        <div className="flex items-center gap-2 font-semibold"><RefreshCw size={17} className={locked ? 'animate-spin' : ''}/>
          {locked ? 'Đang xử lý…' : !status ? 'Đang kết nối…' : !account?.connected ? 'Chưa kết nối' : account.enabled ? 'Đồng bộ hai chiều · mỗi phút' : 'Chưa bật đồng bộ'}</div>
        <p className="mt-1 break-all text-muted">{status?.server}</p>
        {account?.last_ok && <p className="mt-2 text-xs">Lần gần nhất: {fmtDateTime(account.last_ok)}</p>}
      </div>
      {(error || account?.error) && <p role="alert" className="text-danger">{error || account?.error}</p>}
      {status && !status.server && <p>Cần đặt JOPLIN_SERVER_URL trong cấu hình máy chủ HomeNotes trước khi kết nối.</p>}
      {status?.server && !account?.connected && <form className="space-y-3" onSubmit={event => { event.preventDefault(); void run('connect'); }}>
        <Field label="Email Joplin"><input className={inputCls} type="email" required autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} /></Field>
        <Field label="Mật khẩu Joplin"><input className={inputCls} type="password" required autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} /></Field>
        <p className="text-muted">Chỉ lưu phiên đăng nhập đã mã hóa. Kết nối chưa thay đổi ghi chú.</p>
        <button type="submit" disabled={locked} className={secondary}>Kết nối Joplin</button>
      </form>}
      {!!account?.connected && <>
        {summary && <section className="space-y-2">
          <h3 className="font-semibold">{preview ? 'Xem trước · chưa ghi dữ liệu' : 'Kết quả gần nhất'}</h3>
          <div className="grid grid-cols-3 gap-2 text-xs">
            {([[ArrowDownToLine,'Nhận',summary.pull],[ArrowUpFromLine,'Gửi',summary.push],[Link2,'Khớp',summary.linked]] as const).map(([Icon,label,count]) => {
              return <div key={label} className="rounded-xl border border-line p-3"><Icon size={16} className="text-accent mb-2"/>{label}<b className="block text-xl">{count}</b></div>;
            })}
          </div>
          <p className="text-xs text-muted">Số mục gồm ghi chú, sổ và thẻ. Tệp đính kèm: {summary.files}.</p>
          {!preview && !!account.enabled && summary.divergent?.map(item => <div key={item.id} className="flex items-center gap-2 rounded-xl border border-line p-2">
            <span className="flex-1 truncate">{item.title}</span>
            <button disabled={locked} className={secondary} onClick={() => { if (window.confirm('Giữ bản Joplin và tách bản trên máy chủ HomeNotes thành ghi chú riêng có hậu tố (HomeNotes)?')) void run('keepBoth', item.id); }}>Giữ cả hai</button>
          </div>)}
          {summary.conflicts.length > 0 && <details className="rounded-xl bg-warningsoft p-3 break-words"><summary>{summary.conflicts.length} mục giữ riêng, không ghi đè</summary>{summary.conflicts.map((message,index) => <p key={index} className="mt-2">{message}</p>)}</details>}
        </section>}
        {!account.enabled && <p>Phạm vi: toàn bộ tài khoản. Sao lưu cả hai kho trước khi hợp nhất. Không tự xóa vĩnh viễn. Khi cùng sửa một ghi chú, giữ riêng hai bản.</p>}
        <div className="flex flex-wrap gap-2">
          {account.enabled ? <><PrimaryButton disabled={locked} onClick={() => run('sync')}>Đồng bộ ngay</PrimaryButton><button disabled={locked} className={secondary} onClick={() => run('pause')}>Tạm dừng</button></> : <>
            <button disabled={locked} className={secondary} onClick={() => run('preview')}>Xem trước</button>
            {preview && <PrimaryButton disabled={locked} onClick={() => { if (window.confirm('Đã sao lưu cả hai kho? Xác nhận ghi thay đổi và bật đồng bộ hai chiều.')) void run('enable'); }}>Hợp nhất và bật đồng bộ</PrimaryButton>}
          </>}
          <button className="min-h-[44px] px-2 text-danger" disabled={locked} onClick={() => run('disconnect')}>Ngắt kết nối</button>
        </div>
      </>}
    </div>
  </Modal>;
}
