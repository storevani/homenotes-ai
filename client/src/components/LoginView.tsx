import { NotebookPen, Copy, ShieldCheck } from 'lucide-react';
import { inputCls, SegmentedControl } from './ui';

export function RecoveryCodesBlock({ codes, onCopied }: { codes: string[] | null; onCopied: () => void }) {
  if (!codes) return null;
  return (
    <div className="mt-3 border border-warning/40 bg-warningsoft rounded-[12px] p-3">
      <p className="text-sm font-semibold">Recovery codes — chỉ hiển thị một lần. Lưu ngay, mỗi mã chỉ dùng được một lần.</p>
      <div className="grid grid-cols-2 gap-1 mt-2 font-mono text-sm">{codes.map(c => <span key={c}>{c}</span>)}</div>
      <div className="flex gap-2 mt-3">
        <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-ink text-bg text-sm inline-flex items-center gap-1.5" onClick={() => { navigator.clipboard.writeText(codes.join('\n')); onCopied(); }}><Copy size={14} /> Copy tất cả</button>
        <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-hover text-sm" onClick={() => {
          const blob = new Blob([codes.join('\n') + '\n'], { type: 'text/plain' });
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'homenotes-recovery-codes.txt'; a.click(); URL.revokeObjectURL(a.href);
        }}>Tải file .txt</button>
      </div>
    </div>
  );
}

export default function LoginView({ needsSetup, loginStep, setLoginStep, setupForm, setSetupForm, loginForm, setLoginForm,
  loginCode, setLoginCode, setupData, setupCode, setSetupCode, recoveryCodes, authErr, secErr, theme, setTheme,
  onSetup, onLogin, onLogin2fa, onStartSetup, onVerifySetup, onCopied }: {
  needsSetup: boolean; loginStep: 'password' | '2fa' | 'setup2fa'; setLoginStep: (s: 'password' | '2fa' | 'setup2fa') => void;
  setupForm: { username: string; password: string }; setSetupForm: (f: { username: string; password: string }) => void;
  loginForm: { username: string; password: string }; setLoginForm: (f: { username: string; password: string }) => void;
  loginCode: string; setLoginCode: (v: string) => void; setupData: any; setupCode: string; setSetupCode: (v: string) => void;
  recoveryCodes: string[] | null; authErr: string; secErr: string; theme: string; setTheme: (t: string) => void;
  onSetup: (e: React.FormEvent) => void; onLogin: (e: React.FormEvent) => void; onLogin2fa: (e: React.FormEvent) => void;
  onStartSetup: () => void; onVerifySetup: () => void; onCopied: () => void;
}) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-bg p-4">
      <div className="w-full max-w-sm bg-surface rounded-2xl shadow-[var(--hn-shadow)] border border-line p-6 anim-scale-in">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-[12px] bg-accent text-white inline-flex items-center justify-center"><NotebookPen size={20} /></span>
          <div>
            <h1 className="text-xl font-bold tracking-tight leading-none">HomeNotes AI</h1>
            <p className="text-xs text-muted mt-1">Ghi chú Markdown cho homelab của bạn</p>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between">
          <p className="text-sm text-muted">{needsSetup ? 'Thiết lập tài khoản admin lần đầu (chỉ khi chưa có user nào).' : 'Đăng nhập để sử dụng ghi chú của bạn.'}</p>
        </div>
        {authErr && <div className="mt-3 text-sm bg-dangersoft text-danger rounded-[10px] px-3 py-2">{authErr}</div>}
        {secErr && <div className="mt-3 text-sm bg-dangersoft text-danger rounded-[10px] px-3 py-2">{secErr}</div>}
        {loginStep === '2fa' ? (
          <form onSubmit={onLogin2fa} className="mt-4 space-y-3">
            <p className="text-sm text-muted flex gap-2"><ShieldCheck size={16} className="shrink-0 text-accent" /> Tài khoản đã bật 2FA. Nhập mã 6 số từ app Authenticator, hoặc một recovery code chưa dùng.</p>
            <input className={`${inputCls} font-mono tracking-widest`} placeholder="Mã 2FA / recovery code" value={loginCode} onChange={e => setLoginCode(e.target.value)} autoFocus />
            <button className="w-full min-h-[44px] bg-accent hover:brightness-110 text-white rounded-[10px] font-medium">Xác minh và đăng nhập</button>
            <button type="button" className="w-full text-sm text-muted min-h-[36px]" onClick={() => { setLoginStep('password'); setLoginCode(''); }}>← Quay lại bước mật khẩu</button>
          </form>
        ) : loginStep === 'setup2fa' ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-muted">Quản trị viên đã bật chính sách bắt buộc 2FA. Bạn cần thiết lập 2FA trước khi vào ứng dụng.</p>
            {!setupData && !recoveryCodes && <button type="button" className="w-full min-h-[44px] bg-accent hover:brightness-110 text-white rounded-[10px] font-medium" onClick={onStartSetup}>Bắt đầu thiết lập 2FA</button>}
            {setupData && (
              <>
                <img src={setupData.qrDataUrl} alt="QR code 2FA" className="w-48 h-48 mx-auto bg-white rounded-[12px] p-2 border border-line" />
                <p className="text-sm text-muted text-center">Quét bằng Google/Microsoft Authenticator hoặc 2FAS. Nếu không quét được, nhập tay secret:</p>
                <p className="font-mono text-sm break-all bg-hover rounded-[10px] px-3 py-2">{setupData.secret}</p>
                <input className={`${inputCls} font-mono tracking-widest`} placeholder="Mã 6 số từ app" value={setupCode} onChange={e => setSetupCode(e.target.value)} />
                <button type="button" className="w-full min-h-[44px] bg-accent hover:brightness-110 text-white rounded-[10px] font-medium" onClick={onVerifySetup}>Xác minh và bật 2FA</button>
              </>
            )}
            <RecoveryCodesBlock codes={recoveryCodes} onCopied={onCopied} />
          </div>
        ) : (
          <form onSubmit={needsSetup ? onSetup : onLogin} className="mt-4 space-y-3">
            <input className={inputCls} placeholder="Username" value={needsSetup ? setupForm.username : loginForm.username} onChange={e => needsSetup ? setSetupForm({ ...setupForm, username: e.target.value }) : setLoginForm({ ...loginForm, username: e.target.value })} autoFocus />
            <input type="password" className={inputCls} placeholder="Mật khẩu (tối thiểu 8 ký tự khi setup)" value={needsSetup ? setupForm.password : loginForm.password} onChange={e => needsSetup ? setSetupForm({ ...setupForm, password: e.target.value }) : setLoginForm({ ...loginForm, password: e.target.value })} />
            <button className="w-full min-h-[44px] bg-accent hover:brightness-110 text-white rounded-[10px] font-medium">{needsSetup ? 'Tạo tài khoản admin' : 'Đăng nhập'}</button>
            <p className="text-xs text-muted">Mật khẩu Argon2id. 2FA TOTP tương thích Google/Microsoft Authenticator, 2FAS.</p>
          </form>
        )}
        <div className="mt-5 pt-4 border-t border-line flex items-center justify-between">
          <span className="text-xs text-muted">Giao diện</span>
          <SegmentedControl value={theme as any} onChange={setTheme} ariaLabel="Chọn theme"
            options={[{ value: 'light', label: 'Sáng' }, { value: 'dark', label: 'Tối' }, { value: 'system', label: 'Hệ thống' }]} />
        </div>
        <p className="text-[11px] text-muted mt-3">Nhấn Ctrl+K sau khi đăng nhập để mở Command Palette.</p>
      </div>
    </div>
  );
}
