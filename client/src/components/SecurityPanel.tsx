import { Shield, KeyRound, HardDrive } from 'lucide-react';
import { Modal, inputCls } from './ui';
import { RecoveryCodesBlock } from './LoginView';
import { fmtDateTime } from '../lib/types';

export default function SecurityPanel({ open, onClose, secStatus, secSessions, setupData, setupCode, setSetupCode,
  recoveryCodes, secErr, secMsg, disableForm, setDisableForm, regenForm, setRegenForm, pwForm, setPwForm,
  onStartSetup, onVerifySetup, onRegenerate, onRequestDisable, onChangePassword, onLogoutAll, onToggleRequire2fa, authBusy, onClearRecoveryCodes }: {
  open: boolean; onClose: () => void; secStatus: any; secSessions: any[]; setupData: any; setupCode: string; setSetupCode: (v: string) => void;
  recoveryCodes: string[] | null; secErr: string; secMsg: string;
  disableForm: { password: string; code: string }; setDisableForm: (f: { password: string; code: string }) => void;
  regenForm: { password: string; code: string }; setRegenForm: (f: { password: string; code: string }) => void;
  pwForm: { current: string; next: string; code: string }; setPwForm: (f: { current: string; next: string; code: string }) => void;
  onStartSetup: () => void; onVerifySetup: () => void; onRegenerate: () => void; onRequestDisable: () => void;
  onChangePassword: () => void; onLogoutAll: () => void; onToggleRequire2fa: (v: boolean) => void; authBusy: boolean; onClearRecoveryCodes: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} wide title={<span className="flex items-center gap-2"><Shield size={19} className="text-accent" /> Bảo mật & 2FA</span>}>
      {secErr && <div className="text-sm bg-dangersoft text-danger rounded-[10px] px-3 py-2 mb-3">{secErr}</div>}
      {secMsg && <div className="text-sm bg-successsoft text-success rounded-[10px] px-3 py-2 mb-3">{secMsg}</div>}
      <p className="text-sm text-muted">
        Trạng thái 2FA: <b className="text-ink">{secStatus ? (secStatus.enabled ? 'ĐÃ BẬT' : 'CHƯA BẬT') : '…'}</b>
        {secStatus?.require2fa ? ' · Chính sách bắt buộc 2FA đang BẬT.' : ''}
      </p>
      {!secStatus?.enabled ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-muted">Bật 2FA bằng app Authenticator (Google, Microsoft, 2FAS…). 2FA chỉ kích hoạt sau khi bạn nhập đúng mã hiện tại.</p>
          {!setupData && <button type="button" className="w-full min-h-[44px] bg-accent text-white rounded-[10px] text-sm font-medium" onClick={onStartSetup}>Bắt đầu bật 2FA</button>}
          {setupData && (
            <>
              <img src={setupData.qrDataUrl} alt="QR code 2FA" className="w-48 h-48 mx-auto bg-white rounded-[12px] p-2 border border-line" />
              <p className="text-sm text-muted text-center">Quét QR, hoặc nhập tay secret (chỉ hiện trong lúc thiết lập):</p>
              <p className="font-mono text-sm break-all bg-hover rounded-[10px] px-3 py-2">{setupData.secret}</p>
              <input className={`${inputCls} font-mono tracking-widest`} placeholder="Mã 6 số từ app" value={setupCode} onChange={e => setSetupCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" name="one-time-code" />
              <button type="button" disabled={authBusy} className="w-full min-h-[44px] bg-accent text-white rounded-[10px] text-sm font-medium disabled:opacity-60" onClick={onVerifySetup}>{authBusy ? 'Đang xác minh…' : 'Xác minh và bật 2FA'}</button>
            </>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-5">
          <div>
            <h3 className="font-semibold text-sm">Tạo lại recovery codes</h3>
            <p className="text-xs text-muted">Cần mật khẩu + mã TOTP (hoặc recovery code còn hiệu lực). Bộ cũ sẽ vô hiệu ngay.</p>
            <div className="flex gap-2 mt-2 flex-wrap">
              <input type="password" autoComplete="current-password" className={`${inputCls} flex-1 min-w-[140px]`} placeholder="Mật khẩu" value={regenForm.password} onChange={e => setRegenForm({ ...regenForm, password: e.target.value })} />
              <input className={`${inputCls} flex-1 min-w-[140px] font-mono`} placeholder="Mã TOTP" value={regenForm.code} onChange={e => setRegenForm({ ...regenForm, code: e.target.value })} autoComplete="one-time-code" inputMode="numeric" name="one-time-code" />
              <button type="button" className="min-h-[44px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium" onClick={onRegenerate}>Tạo lại</button>
            </div>
          </div>
          <div>
            <h3 className="font-semibold text-sm text-danger">Tắt 2FA</h3>
            <p className="text-xs text-muted">Cần mật khẩu + mã TOTP (hoặc recovery code). Tắt 2FA sẽ xóa secret và recovery codes, đồng thời đăng xuất tất cả thiết bị (kể cả thiết bị này).</p>
            <div className="flex gap-2 mt-2 flex-wrap">
              <input type="password" autoComplete="current-password" className={`${inputCls} flex-1 min-w-[140px]`} placeholder="Mật khẩu" value={disableForm.password} onChange={e => setDisableForm({ ...disableForm, password: e.target.value })} />
              <input className={`${inputCls} flex-1 min-w-[140px] font-mono`} placeholder="Mã TOTP" value={disableForm.code} onChange={e => setDisableForm({ ...disableForm, code: e.target.value })} autoComplete="one-time-code" inputMode="numeric" name="one-time-code" />
              <button type="button" className="min-h-[44px] px-4 rounded-[10px] bg-danger text-white text-sm font-medium" onClick={onRequestDisable}>Tắt 2FA</button>
            </div>
          </div>
        </div>
      )}
      <RecoveryCodesBlock codes={recoveryCodes} onCopied={() => {}} onDismiss={onClearRecoveryCodes} />
      <div className="mt-6 border-t border-line pt-4">
        <h3 className="font-semibold text-sm flex gap-1.5 items-center"><KeyRound size={15} /> Đổi mật khẩu (Argon2id)</h3>
        <p className="text-xs text-muted">Nếu đã bật 2FA, đổi mật khẩu cũng cần mã TOTP hoặc recovery code.</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
          <input type="password" autoComplete="current-password" className={inputCls} placeholder="Mật khẩu hiện tại" value={pwForm.current} onChange={e => setPwForm({ ...pwForm, current: e.target.value })} />
          <input type="password" autoComplete="new-password" className={inputCls} placeholder="Mật khẩu mới (≥8 ký tự)" value={pwForm.next} onChange={e => setPwForm({ ...pwForm, next: e.target.value })} />
          <input className={`${inputCls} font-mono`} placeholder="Mã 2FA (nếu đã bật)" value={pwForm.code} onChange={e => setPwForm({ ...pwForm, code: e.target.value })} autoComplete="one-time-code" inputMode="numeric" name="one-time-code" />
        </div>
        <button type="button" className="mt-2 min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium" onClick={onChangePassword}>Đổi mật khẩu</button>
      </div>
      <div className="mt-6 border-t border-line pt-4">
        <h3 className="font-semibold text-sm">Phiên đăng nhập</h3>
        {secSessions.length === 0 && <p className="text-xs text-muted mt-1">Chưa tải được danh sách phiên.</p>}
        {secSessions.map((s: any) => <p key={s.id} className="text-xs text-muted py-0.5">{fmtDateTime(s.created_at)} — {s.user_agent || '—'} — hết hạn {fmtDateTime(s.expires_at)}</p>)}
        <button type="button" className="mt-2 min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium" onClick={onLogoutAll}>Đăng xuất tất cả thiết bị</button>
      </div>
      {secStatus?.isAdmin && (
        <div className="mt-6 border-t border-line pt-4">
          <h3 className="font-semibold text-sm">Chính sách (quản trị viên — tài khoản đầu tiên)</h3>
          <label className="flex items-center gap-2 text-sm mt-2 min-h-[40px]">
            <input type="checkbox" checked={!!secStatus.require2fa} onChange={e => onToggleRequire2fa(e.target.checked)} className="accent-[var(--hn-accent)]" />
            Bắt buộc 2FA: tài khoản chưa bật 2FA sẽ phải thiết lập 2FA trước khi có phiên đầy đủ.
          </label>
        </div>
      )}
    </Modal>
  );
}

export function BackupPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={<span className="flex items-center gap-2"><HardDrive size={19} className="text-accent" /> Backup & Restore</span>}>
      <p className="text-sm text-muted">Google Drive backup mã hóa là tính năng Phase D — hiện chưa triển khai, nên phần này chỉ hiển thị trạng thái thật, không giả vờ đã kết nối.</p>
      <div className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between border border-line rounded-[10px] px-3 py-2.5"><span className="text-muted">Kết nối Google Drive</span><b>Chưa kết nối</b></div>
        <div className="flex justify-between border border-line rounded-[10px] px-3 py-2.5"><span className="text-muted">Lần backup thành công gần nhất</span><b>Chưa có</b></div>
        <div className="flex justify-between border border-line rounded-[10px] px-3 py-2.5"><span className="text-muted">Lịch tự động / Retention</span><b>Chưa cấu hình</b></div>
      </div>
      <div className="flex gap-2 mt-4 flex-wrap">
        <button type="button" disabled title="Chưa triển khai (Phase D)" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm opacity-60 cursor-not-allowed">Backup Now (Phase D)</button>
        <button type="button" disabled title="Chưa triển khai (Phase D)" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm opacity-60 cursor-not-allowed">Restore (Phase D)</button>
        <a href="/api/export/zip" className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm inline-flex items-center">Export ZIP (.md) — có sẵn</a>
        <a href="/api/export/all" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm inline-flex items-center">Export JSON — có sẵn</a>
      </div>
      <p className="text-xs text-muted mt-3">Trong lúc chờ Phase D, hãy dùng Export ZIP/JSON và lưu file đó ở nơi an toàn. Export không mã hóa và không thay thế backup mã hóa lên Drive.</p>
    </Modal>
  );
}
