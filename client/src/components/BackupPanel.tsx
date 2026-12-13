// Backup & Restore panel (Phase D).
// Encrypted backups (AES-256-GCM, passphrase-derived key). The passphrase /
// recovery key is used transiently and never stored. Restoring replaces all
// data and revokes every session, so the UI reloads to the login screen.
import { useEffect, useState } from 'react';
import { HardDrive, Download, ShieldCheck, RefreshCw, Trash2, KeyRound, Cloud, Copy, Check } from 'lucide-react';
import { api, apiGet, apiPost } from '../lib/api';
import { Modal, inputCls, ConfirmDialog, Field } from './ui';
import { fmtDateTime } from '../lib/types';

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
function countsLabel(json: string): string {
  try {
    const c = JSON.parse(json);
    return `${c.notes ?? 0} ghi chú · ${c.notebooks ?? 0} notebook · ${c.attachments ?? 0} file đính kèm`;
  } catch { return ''; }
}
function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function BackupPanel({ open, onClose, toast }: { open: boolean; onClose: () => void; toast: (m: string, kind?: 'ok' | 'err') => void }) {
  const [status, setStatus] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [drive, setDrive] = useState<any>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [genKey, setGenKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [created, setCreated] = useState<any>(null);
  const [sched, setSched] = useState({ schedule: 'off', customMinutes: 360, retention: 7 });
  const [autoPass, setAutoPass] = useState('');
  const [verifyFor, setVerifyFor] = useState<any>(null);
  const [verifyPass, setVerifyPass] = useState('');
  const [verifyResult, setVerifyResult] = useState<any>(null);
  const [restoreFor, setRestoreFor] = useState<any>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePass, setRestorePass] = useState('');
  const [deleteFor, setDeleteFor] = useState<any>(null);
  const [driveForm, setDriveForm] = useState({ clientId: '', clientSecret: '' });

  async function load() {
    try {
      const [st, hs, dr] = await Promise.all([apiGet('/api/backup/status'), apiGet('/api/backup/list'), apiGet('/api/drive/status')]);
      setStatus(st); setHistory(hs); setDrive(dr);
      setSched({ schedule: st.schedule, customMinutes: st.customMinutes, retention: st.retention });
    } catch (e: any) { setErr(e.message); }
  }
  useEffect(() => {
    if (open) { setErr(''); setCreated(null); setGenKey(null); setVerifyResult(null); load(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ]);

  async function doCreate() {
    if (passphrase.length < 8) { setErr('Passphrase phải từ 8 ký tự trở lên.'); return; }
    setBusy(true); setErr(''); setCreated(null);
    try {
      const r = await apiPost('/api/backup/create', { passphrase });
      setCreated(r);
      setPassphrase('');
      if (r.driveError) toast('Đã lưu trên máy chủ, chưa xác minh được bản trên Drive.', 'err');
      else toast(r.driveFileId ? 'Đã lưu trên máy chủ và xác minh trên Drive.' : 'Đã lưu bản sao trên máy chủ.');
      load();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function doGenerateKey() {
    setErr('');
    try {
      const r = await apiGet('/api/backup/recovery-key');
      setGenKey(r.key); setCopied(false);
    } catch (e: any) { setErr(e.message); }
  }
  async function doSaveSchedule() {
    setBusy(true); setErr('');
    try {
      await apiPost('/api/backup/settings', sched);
      toast('Đã lưu lịch backup');
      load();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function doSetupAuto() {
    if (autoPass.length < 8) { setErr('Passphrase tự động phải từ 8 ký tự trở lên.'); return; }
    setBusy(true); setErr('');
    try {
      await apiPost('/api/backup/setup-auto', { passphrase: autoPass });
      setAutoPass('');
      toast('Đã lưu khóa backup tự động (mã hóa bằng khóa máy chủ).');
      load();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function doVerify() {
    if (!verifyFor) return;
    if (verifyPass.length < 8 && !status?.autoKeySet) { setErr('Nhập passphrase của bản backup này.'); return; }
    setBusy(true); setErr(''); setVerifyResult(null);
    try {
      const r = await apiPost(`/api/backup/${verifyFor.id}/verify`, { passphrase: verifyPass });
      setVerifyResult(r);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function doRestore() {
    if (restorePass.length < 8) { setErr('Nhập passphrase của bản backup này.'); return; }
    setBusy(true); setErr('');
    try {
      let r: any;
      if (restoreFile) {
        const fd = new FormData();
        fd.append('file', restoreFile);
        fd.append('passphrase', restorePass);
        r = await api('/api/backup/restore', { method: 'POST', body: fd });
      } else if (restoreFor) {
        r = await apiPost('/api/backup/restore', { backupId: restoreFor.id, passphrase: restorePass });
      } else { setErr('Chưa chọn bản backup để khôi phục.'); return; }
      toast('Đã khôi phục backup. Hãy đăng nhập lại.');
      // Sessions were revoked server-side; the SPA must reload to login.
      setTimeout(() => window.location.reload(), 800);
      void r;
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function doDelete() {
    if (!deleteFor) return;
    setBusy(true); setErr('');
    try {
      await api(`/api/backup/${deleteFor.id}`, { method: 'DELETE' });
      setDeleteFor(null);
      toast('Đã xóa bản backup');
      load();
    } catch (e: any) { setDeleteFor(null); setErr(e.message); load(); }
    finally { setBusy(false); }
  }
  async function doDriveSetup() {
    if (!driveForm.clientId.trim() || !driveForm.clientSecret.trim()) { setErr('Nhập đủ OAuth client ID và client secret.'); return; }
    setBusy(true); setErr('');
    try {
      await apiPost('/api/drive/setup', driveForm);
      setDriveForm({ clientId: '', clientSecret: '' });
      toast('Đã lưu cấu hình Drive (mã hóa).');
      load();
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  }
  async function doDriveAuthUrl() {
    setErr('');
    try {
      const r = await apiGet('/api/drive/auth-url');
      window.open(r.url, '_blank', 'noopener');
      toast('Đã mở trang cấp quyền Google — quay lại đây sau khi cấp quyền xong.');
    } catch (e: any) { setErr(e.message); }
  }

  return (
    <>
      <Modal open={open} onClose={onClose} wide title={<span className="flex items-center gap-2"><HardDrive size={19} className="text-accent" /> Backup &amp; Restore</span>}>
        {err && <div className="text-sm bg-dangersoft text-danger rounded-[10px] px-3 py-2 mb-3">{err}</div>}
        <p className="text-sm text-muted">
          Backup mã hóa AES-256-GCM, khóa suy ra từ passphrase của bạn. Passphrase / recovery key <b className="text-ink">không bao giờ</b> được lưu trên server — mất passphrase thì không khôi phục được backup.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-4 text-sm">
          <div className="border border-line rounded-[10px] px-3 py-2.5">
            <div className="text-xs text-muted">Google Drive · {drive?.connected ? 'Đã kết nối' : 'Chưa kết nối'}</div>
            <b>{status?.drive?.lastOk ? 'Đã xác minh: ' + fmtDateTime(status.drive.lastOk) : 'Chưa có bản đã xác minh'}</b>
            {drive?.email && <div className="text-xs text-muted truncate">{drive.email}</div>}
            {status?.drive?.lastError && <p role="alert" className="text-xs text-danger mt-1">{status.drive.lastError}</p>}
            {status?.drive?.retentionError && <p className="text-xs text-danger mt-1">{status.drive.retentionError}</p>}
          </div>
          <div className="border border-line rounded-[10px] px-3 py-2.5">
            <div className="text-xs text-muted">Lần lưu thành công trên máy chủ</div>
            <b>{status?.lastOk ? fmtDateTime(status.lastOk) : 'Chưa có'}</b>
            {status?.lastError && <p role="alert" className="text-xs text-danger mt-1">{status.lastError}</p>}
            {status?.retentionError && <p className="text-xs text-danger mt-1">{status.retentionError}</p>}
          </div>
          <div className="border border-line rounded-[10px] px-3 py-2.5"><div className="text-xs text-muted">Lịch tự động</div><b>{status?.schedule === 'off' ? 'Tắt' : status?.schedule === '6h' ? 'Mỗi 6 giờ' : status?.schedule === 'daily' ? 'Hằng ngày' : status?.schedule === 'weekly' ? 'Hằng tuần' : `Tùy chỉnh ${status?.customMinutes} phút`}</b></div>
        </div>

        <h3 className="font-semibold text-sm mt-6">Backup ngay</h3>
        <p className="text-xs text-muted mt-1">Nhập passphrase (≥8 ký tự), hoặc bấm “Tạo recovery key” để hệ thống sinh một khóa — khóa chỉ hiện một lần, hãy lưu ngoài server.</p>
        <div className="flex gap-2 mt-2 flex-wrap">
          <input type="password" autoComplete="new-password" className={`${inputCls} flex-1 min-w-[180px]`} placeholder="Passphrase cho bản backup này" value={passphrase} onChange={e => setPassphrase(e.target.value)} />
          <button type="button" disabled={busy} onClick={doCreate} className="min-h-[44px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium disabled:opacity-60">{busy ? 'Đang tạo…' : 'Backup ngay'}</button>
          <button type="button" onClick={doGenerateKey} className="min-h-[44px] px-4 rounded-[10px] bg-hover text-sm font-medium inline-flex items-center gap-1.5"><KeyRound size={15} /> Tạo recovery key</button>
        </div>
        {genKey && (
          <div className="mt-3 border border-line rounded-[10px] p-3 bg-hover">
            <p className="text-xs text-muted">Recovery key — chỉ hiện một lần. Lưu ngay ra ngoài server, rồi dùng nó làm passphrase khi backup/restore:</p>
            <p className="font-mono text-sm break-all mt-1.5">{genKey}</p>
            <div className="flex gap-2 mt-2 flex-wrap">
              <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-surface border border-line text-sm inline-flex items-center gap-1.5"
                onClick={async () => { try { await navigator.clipboard.writeText(genKey); setCopied(true); } catch { setErr('Không copy được — hãy chọn và copy tay.'); } }}>
                {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Đã copy' : 'Sao chép'}
              </button>
              <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-surface border border-line text-sm"
                onClick={() => downloadText('homenotes-recovery-key.txt', `HomeNotes AI — backup recovery key (chỉ hiện một lần)\n\n${genKey}\n\nLưu file này ở nơi an toàn, ngoài server. Mất key thì không khôi phục được backup.\n`)}>
                Tải file .txt
              </button>
              <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-surface border border-line text-sm" onClick={() => { setGenKey(null); setPassphrase(''); }}>Tôi đã lưu xong</button>
            </div>
          </div>
        )}
        {created && (
          <div className="mt-3 border border-line rounded-[10px] p-3">
            <p className="text-sm font-medium flex items-center gap-1.5"><ShieldCheck size={16} className="text-success" /> Đã tạo backup {created.fileName} ({fmtSize(created.size)})</p>
            <p className="text-xs text-muted mt-1">{countsLabel(JSON.stringify(created.counts))} · checksum {String(created.checksum).slice(0, 16)}…</p>
            <a href={`/api/backup/${created.id}/download`} className="inline-flex items-center gap-1.5 mt-2 min-h-[36px] px-3 rounded-[10px] bg-accent text-white text-sm font-medium"><Download size={15} /> Tải file .hnbak về</a>
            {created.driveFileId && <span className="text-xs text-muted ml-2">Đã xác minh trên Drive.</span>}
            {created.driveError && <span className="text-xs text-danger ml-2">{created.driveError}</span>}
          </div>
        )}

        <h3 className="font-semibold text-sm mt-6">Lịch tự động &amp; retention</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
          <Field label="Lịch backup">
            <select className={inputCls} value={sched.schedule} onChange={e => setSched({ ...sched, schedule: e.target.value })}>
              <option value="off">Tắt</option>
              <option value="6h">Mỗi 6 giờ</option>
              <option value="daily">Hằng ngày</option>
              <option value="weekly">Hằng tuần</option>
              <option value="custom">Tùy chỉnh</option>
            </select>
          </Field>
          {sched.schedule === 'custom' && (
            <Field label="Khoảng cách (phút, 15–43200)">
              <input type="number" min={15} max={43200} className={inputCls} value={sched.customMinutes} onChange={e => setSched({ ...sched, customMinutes: Number(e.target.value) })} />
            </Field>
          )}
          <Field label="Số bản giữ ở mỗi nơi (3–100)">
            <input type="number" min={3} max={100} className={inputCls} value={sched.retention} onChange={e => setSched({ ...sched, retention: Number(e.target.value) })} />
          </Field>
        </div>
        <p className="text-xs text-muted mt-1.5">Máy chủ và Drive giữ bản sao riêng. Drive chỉ dọn bản cũ khi đã xác minh đủ số bản mới hơn. Nếu tải lên hoặc xác minh thất bại, các bản cũ trên Drive vẫn được giữ lại.</p>
        <button type="button" disabled={busy} onClick={doSaveSchedule} className="mt-2 min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium disabled:opacity-60">Lưu lịch</button>

        <h3 className="font-semibold text-sm mt-6">Khóa backup tự động</h3>
        <p className="text-xs text-muted mt-1">
          {status?.autoKeySet ? 'Đã lưu khóa tự động (mã hóa bằng khóa máy chủ). Backup theo lịch sẽ dùng khóa này.' : 'Chưa lưu khóa — backup theo lịch sẽ không chạy cho đến khi bạn nhập passphrase ở đây. Passphrase không được lưu, chỉ khóa suy ra từ nó được lưu dạng mã hóa.'}
        </p>
        <div className="flex gap-2 mt-2 flex-wrap">
          <input type="password" autoComplete="new-password" className={`${inputCls} flex-1 min-w-[180px]`} placeholder="Passphrase dùng cho backup tự động" value={autoPass} onChange={e => setAutoPass(e.target.value)} />
          <button type="button" disabled={busy} onClick={doSetupAuto} className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium disabled:opacity-60">Lưu khóa tự động</button>
          {status?.autoKeySet && <button type="button" onClick={async () => { await apiPost('/api/backup/auto-key/clear', {}); toast('Đã xóa khóa backup tự động'); load(); }} className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium">Xóa khóa</button>}
        </div>

        <h3 className="font-semibold text-sm mt-6">Lịch sử backup ({history.length}{status?.count > history.length ? '/' + status.count : ''})</h3>
        {history.some(b => b.storage === 'drive') && (
          <label className="block text-xs text-muted mt-2">Khôi phục từ tệp .hnbak đã tải về
            <input type="file" accept=".hnbak" className="block mt-1 w-full" onChange={e => { const file = e.target.files?.[0]; if (file) { setRestoreFor(null); setRestoreFile(file); setRestorePass(''); setErr(''); } e.target.value = ''; }} />
          </label>
        )}
        {history.length === 0 && <p className="text-sm text-muted mt-2">Chưa có bản backup nào. Hãy bấm “Backup ngay” ở trên.</p>}
        <div className="space-y-2 mt-2">
          {history.map((b: any) => (
            <div key={b.id} className="border border-line rounded-[10px] px-3 py-2.5">
              <div className="flex items-center gap-2 text-sm flex-wrap">
                <b className="truncate">{b.file_name}</b>
                <span className="text-xs text-muted ml-auto shrink-0">{fmtSize(b.size)} · {b.storage === 'drive' ? 'Chỉ trên Drive' : b.drive_file_id ? 'Máy chủ + Drive' : 'Máy chủ'}</span>
              </div>
              <p className="text-xs text-muted mt-0.5">{fmtDateTime(b.created_at)} · {countsLabel(b.counts_json)}</p>
              {b.drive_file_id && <p className="text-xs text-muted mt-1">{b.status === 'drive_verified' ? 'Đã xác minh trên Drive' : 'Chưa xác minh trên Drive'}{!drive?.connected ? ' · Kết nối lại Drive để xóa.' : ''}</p>}
              <div className="flex gap-1.5 mt-2 flex-wrap">
                {b.storage === 'drive' ? (
                  <p className="text-xs text-muted self-center">Tải tệp .hnbak từ Google Drive để khôi phục.</p>
                ) : <>
                  <a href={`/api/backup/${b.id}/download`} className="min-h-[36px] px-3 rounded-[10px] bg-hover text-sm inline-flex items-center gap-1.5"><Download size={14} /> Tải xuống</a>
                  <button type="button" onClick={() => { setVerifyFor(b); setVerifyPass(''); setVerifyResult(null); setErr(''); }} className="min-h-[36px] px-3 rounded-[10px] bg-hover text-sm inline-flex items-center gap-1.5"><ShieldCheck size={14} /> Xác minh</button>
                  <button type="button" onClick={() => { setRestoreFor(b); setRestoreFile(null); setRestorePass(''); setErr(''); }} className="min-h-[36px] px-3 rounded-[10px] bg-hover text-sm inline-flex items-center gap-1.5"><RefreshCw size={14} /> Khôi phục</button>
                </>}
                <button type="button" disabled={busy || (b.drive_file_id && !drive?.connected)} onClick={() => setDeleteFor(b)} className="min-h-[36px] px-3 rounded-[10px] bg-dangersoft text-danger text-sm inline-flex items-center gap-1.5 disabled:opacity-50"><Trash2 size={14} /> Xóa</button>
              </div>
            </div>
          ))}
        </div>

        <h3 className="font-semibold text-sm mt-6 flex items-center gap-1.5"><Cloud size={15} /> Google Drive</h3>
        <p className="text-xs text-muted mt-1">
          Trạng thái: <b className="text-ink">{drive?.connected ? 'Đã kết nối' : 'Chưa kết nối'}</b>
          {drive?.clientConfigured ? ' · Đã lưu OAuth client (mã hóa).' : ' · Chưa có OAuth client.'}
          {' '}Drive dùng quyền tối thiểu <code>drive.file</code> (chỉ file do app tạo). Adapter đã viết xong nhưng <b className="text-ink">chưa test với tài khoản Google thật</b> — cần bạn phê duyệt và cung cấp OAuth client ID/secret khi sẵn sàng.
        </p>
        {!drive?.connected && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
            <input className={inputCls} placeholder="OAuth client ID" value={driveForm.clientId} onChange={e => setDriveForm({ ...driveForm, clientId: e.target.value })} />
            <input type="password" autoComplete="off" className={inputCls} placeholder="OAuth client secret" value={driveForm.clientSecret} onChange={e => setDriveForm({ ...driveForm, clientSecret: e.target.value })} />
          </div>
        )}
        <div className="flex gap-2 mt-2 flex-wrap">
          {!drive?.connected && (
            <>
              <button type="button" disabled={busy} onClick={doDriveSetup} className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium disabled:opacity-60">Lưu cấu hình Drive</button>
              <button type="button" disabled={!drive?.clientConfigured || busy} onClick={doDriveAuthUrl} className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium disabled:opacity-60">Mở trang cấp quyền Google</button>
            </>
          )}
          {drive?.connected && (
            <button type="button" onClick={async () => { await apiPost('/api/drive/disconnect', {}); toast('Đã ngắt kết nối Drive'); load(); }} className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium">Ngắt kết nối Drive</button>
          )}
        </div>

        <div className="flex gap-2 mt-6 flex-wrap border-t border-line pt-4">
          <a href="/api/export/zip" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm inline-flex items-center">Export ZIP (.md) — có sẵn</a>
          <a href="/api/export/all" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm inline-flex items-center">Export JSON — có sẵn</a>
        </div>
        <p className="text-xs text-muted mt-2">Export không mã hóa và không thay thế backup mã hóa. Khôi phục bằng CLI khi server chết: xem <code>docs/backup-restore.md</code> và chạy <code>npm run restore -- &lt;file.hnbak&gt; --data-dir &lt;dir&gt;</code>.</p>
      </Modal>

      <Modal open={!!verifyFor} onClose={() => { setVerifyFor(null); setVerifyResult(null); }} title="Xác minh bản backup">
        <p className="text-sm text-muted">Giải mã và kiểm tra checksum của <b className="text-ink">{verifyFor?.file_name}</b>. Không ghi gì lên server.</p>
        <input type="password" autoComplete="off" className={`${inputCls} mt-3`} placeholder="Passphrase của bản backup (để trống nếu dùng khóa tự động)" value={verifyPass} onChange={e => setVerifyPass(e.target.value)} />
        {verifyResult && (
          <div className="mt-3 text-sm border border-line rounded-[10px] p-3">
            <p className="font-medium text-success">✓ Backup hợp lệ — checksum khớp.</p>
            <p className="text-xs text-muted mt-1">{verifyFor?.created_at ? `Tạo lúc ${fmtDateTime(verifyFor.created_at)} · ` : ''}{countsLabel(JSON.stringify(verifyResult.manifest?.counts || {}))}</p>
            <p className="text-xs text-muted font-mono break-all mt-1">fingerprint: {verifyResult.fingerprint}</p>
          </div>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium" onClick={() => { setVerifyFor(null); setVerifyResult(null); }}>Đóng</button>
          <button type="button" disabled={busy} onClick={doVerify} className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium disabled:opacity-60">{busy ? 'Đang kiểm tra…' : 'Xác minh'}</button>
        </div>
      </Modal>

      <Modal open={!!restoreFor || !!restoreFile} onClose={() => { setRestoreFor(null); setRestoreFile(null); }} title="Khôi phục từ backup">
        <p className="text-sm text-muted leading-relaxed">
          Khôi phục sẽ <b className="text-danger">thay thế toàn bộ dữ liệu hiện tại</b> (ghi chú, notebook, tag, version, attachment, tài khoản) bằng dữ liệu trong bản backup.
          Mọi phiên đăng nhập sẽ bị thu hồi — bạn phải đăng nhập lại, 2FA vẫn áp dụng. Hãy backup hiện tại trước nếu cần.
        </p>
        <div className="mt-3 space-y-2">
          <label className="block text-sm">
            <span className="block text-xs font-medium text-muted mb-1.5">Hoặc chọn file .hnbak từ máy</span>
            <input type="file" accept=".hnbak" className="w-full text-sm" onChange={e => { const f = e.target.files?.[0]; if (f) { setRestoreFile(f); setRestoreFor(null); } e.target.value = ''; }} />
          </label>
          <p className="text-sm">Đang khôi phục: <b>{restoreFile ? restoreFile.name : restoreFor?.file_name}</b></p>
          <input type="password" autoComplete="off" className={inputCls} placeholder="Passphrase của bản backup" value={restorePass} onChange={e => setRestorePass(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium" onClick={() => { setRestoreFor(null); setRestoreFile(null); }}>Hủy</button>
          <button type="button" disabled={busy} onClick={doRestore} className="min-h-[40px] px-4 rounded-[10px] bg-danger text-white text-sm font-medium disabled:opacity-60">{busy ? 'Đang khôi phục…' : 'Khôi phục (thay thế dữ liệu)'}</button>
        </div>
      </Modal>

      <ConfirmDialog open={!!deleteFor} title="Xóa bản backup?"
        body={<>Bản backup “{deleteFor?.file_name}” sẽ bị xóa khỏi {deleteFor?.storage === 'drive' ? 'Google Drive' : deleteFor?.drive_file_id ? 'máy chủ và Google Drive' : 'máy chủ'}. Không thể hoàn tác. Không thể xóa bản cuối cùng trên máy chủ.</>}
        confirmLabel="Xóa backup" danger
        onCancel={() => setDeleteFor(null)} onConfirm={doDelete} />
    </>
  );
}
