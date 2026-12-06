import { useEffect, useRef, useState } from 'react';
import { NotebookPen, Copy, ShieldCheck, Palette } from 'lucide-react';
import { inputCls } from './ui';
import ThemePicker from './ThemePicker';
import { themes, type ThemeId } from '../lib/themes';

export function RecoveryCodesBlock({ codes, onCopied, onDismiss }: { codes: string[] | null; onCopied: () => void; onDismiss?: () => void }) {
  if (!codes) return null;
  return (
    <div className="mt-3 border border-warning/40 bg-warningsoft rounded-[12px] p-3">
      <p className="text-sm font-semibold">Recovery codes — chỉ hiển thị một lần. Lưu ngay, mỗi mã chỉ dùng được một lần.</p>
      <div className="grid grid-cols-2 gap-1 mt-2 font-mono text-sm">{codes.map(c => <span key={c}>{c}</span>)}</div>
      <div className="flex gap-2 mt-3 flex-wrap">
        <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-ink text-bg text-sm inline-flex items-center gap-1.5" onClick={() => { navigator.clipboard.writeText(codes.join('\n')); onCopied(); }}><Copy size={14} /> Copy tất cả</button>
        <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-hover text-sm" onClick={() => {
          const blob = new Blob([codes.join('\n') + '\n'], { type: 'text/plain' });
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'homenotes-recovery-codes.txt'; a.click(); URL.revokeObjectURL(a.href);
        }}>Tải file .txt</button>
        {onDismiss && <button type="button" className="min-h-[36px] px-3 rounded-[10px] bg-hover text-sm" onClick={onDismiss}>Đã lưu xong</button>}
      </div>
    </div>
  );
}

// Paste handler for the 2FA field: a 6-digit TOTP pastes as digits;
// a recovery code (XXXX-XXXX-XXXX) pastes verbatim.
export function handleTotpPaste(e: React.ClipboardEvent, setCode: (v: string) => void) {
  const text = e.clipboardData?.getData('text') || '';
  const digits = text.replace(/\D/g, '');
  if (/^\d{6}$/.test(digits) && text.replace(/[\s-]/g, '').length === 6) {
    e.preventDefault(); setCode(digits);
  }
}

export default function LoginView({ needsSetup, loginStep, setLoginStep, setupForm, setSetupForm, loginForm, setLoginForm,
  loginCode, setLoginCode, setupData, setupCode, setSetupCode, recoveryCodes, authErr, secErr, theme, setTheme, authBusy,
  onSetup, onLogin, onLogin2fa, onStartSetup, onVerifySetup, onCopied }: {
  needsSetup: boolean; loginStep: 'password' | '2fa' | 'setup2fa'; setLoginStep: (s: 'password' | '2fa' | 'setup2fa') => void;
  setupForm: { username: string; password: string }; setSetupForm: (f: { username: string; password: string }) => void;
  loginForm: { username: string; password: string }; setLoginForm: (f: { username: string; password: string }) => void;
  loginCode: string; setLoginCode: (v: string) => void; setupData: any; setupCode: string; setSetupCode: (v: string) => void;
  recoveryCodes: string[] | null; authErr: string; secErr: string; theme: ThemeId; setTheme: (t: ThemeId) => void; authBusy: boolean;
  onSetup: (e: React.FormEvent) => void; onLogin: (e: React.FormEvent) => void; onLogin2fa: (e: React.FormEvent) => void;
  onStartSetup: () => void; onVerifySetup: () => void; onCopied: () => void;
}) {
  const codeRef = useRef<HTMLInputElement>(null);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  // React reuses the password <input> DOM node for the 2FA code input
  // (same position, same tag), so autoFocus does not re-fire on the step
  // switch — focus the code field explicitly instead.
  useEffect(() => {
    if (loginStep === '2fa' || (loginStep === 'setup2fa' && setupData)) {
      const t = setTimeout(() => codeRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [loginStep, setupData]);
  return (
    <>
    <div className="min-h-dvh flex items-center justify-center bg-bg p-4 sm:p-8 hn-editor-blank">
      <div className="w-full max-w-[1040px] min-h-[600px] grid lg:grid-cols-[1fr_1fr] rounded-[28px] overflow-hidden border border-line bg-surface shadow-[var(--hn-shadow)] anim-scale-in">
        <div className="hn-login-hero hidden lg:flex flex-col justify-between p-12 xl:p-16 bg-accent text-white relative overflow-hidden">
          <div className="absolute -right-24 -top-24 w-80 h-80 rounded-full border-[60px] border-white/10 pointer-events-none" />
          <div className="absolute -left-20 bottom-10 w-64 h-64 rounded-full border-[46px] border-white/10 pointer-events-none" />
          <div className="relative flex items-center gap-3"><NotebookPen size={26} strokeWidth={1.7} /><span className="font-display text-2xl font-semibold">HomeNotes</span></div>
          <div className="relative">
            <span className="text-xs font-bold uppercase tracking-[0.22em] text-white/75">Không gian riêng của bạn</span>
            <h2 className="font-display text-6xl leading-[1.08] tracking-tight mt-5">Ý tưởng đáng giữ lại. Theo cách của bạn.</h2>
            <p className="mt-6 text-base leading-relaxed text-white/80 max-w-sm">Ghi chép, sắp xếp và tìm lại những điều quan trọng trong một nơi yên tĩnh.</p>
          </div>
          <span className="relative text-xs text-white/65 tracking-wide">Riêng tư · Tự lưu trữ · Luôn trong tầm tay</span>
        </div>
        <div className="flex items-center justify-center p-6 sm:p-10 xl:p-14">
      <div className="w-full max-w-[390px]">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-[12px] bg-accent text-white inline-flex items-center justify-center"><NotebookPen size={20} /></span>
          <div>
            <h1 className="font-display text-[27px] font-semibold tracking-tight leading-none">HomeNotes</h1>
            <p className="text-xs text-muted mt-1">Ghi chú Markdown cho homelab của bạn</p>
          </div>
        </div>
        <div className="hn-login-mobile-art" aria-hidden="true" />
        <div className="mt-9">
          <p className="font-display text-3xl font-semibold tracking-tight">{needsSetup ? 'Bắt đầu từ đây.' : 'Chào mừng trở lại.'}</p>
          <p className="text-sm text-muted mt-2">{needsSetup ? 'Thiết lập tài khoản quản trị đầu tiên.' : 'Đăng nhập để tiếp tục với ghi chú của bạn.'}</p>
        </div>
        {authErr && <div className="mt-3 text-sm bg-dangersoft text-danger rounded-[10px] px-3 py-2">{authErr}</div>}
        {secErr && <div className="mt-3 text-sm bg-dangersoft text-danger rounded-[10px] px-3 py-2">{secErr}</div>}
        {loginStep === '2fa' ? (
          <form onSubmit={onLogin2fa} className="mt-4 space-y-3">
            <p className="text-sm text-muted flex gap-2"><ShieldCheck size={16} className="shrink-0 text-accent" /> Tài khoản đã bật 2FA. Nhập mã 6 số từ app Authenticator, hoặc một recovery code chưa dùng.</p>
            <input ref={codeRef} className={`${inputCls} font-mono tracking-widest`} placeholder="Mã 2FA / recovery code" value={loginCode}
              onChange={e => setLoginCode(e.target.value)} onPaste={e => handleTotpPaste(e, setLoginCode)}
              autoFocus autoComplete="one-time-code" inputMode="numeric" name="one-time-code" disabled={authBusy} />
            <button disabled={authBusy} className="w-full min-h-[44px] bg-accent hover:brightness-110 text-white rounded-[10px] font-medium disabled:opacity-60">{authBusy ? 'Đang xác minh…' : 'Xác minh và đăng nhập'}</button>
            <button type="button" className="w-full text-sm text-muted min-h-[36px]" onClick={() => { setLoginStep('password'); setLoginCode(''); }}>← Quay lại bước mật khẩu</button>
          </form>
        ) : loginStep === 'setup2fa' ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-muted">Quản trị viên đã bật chính sách bắt buộc 2FA. Bạn cần thiết lập 2FA trước khi vào ứng dụng.</p>
            {!setupData && !recoveryCodes && <button type="button" disabled={authBusy} className="w-full min-h-[44px] bg-accent hover:brightness-110 text-white rounded-[10px] font-medium disabled:opacity-60" onClick={onStartSetup}>Bắt đầu thiết lập 2FA</button>}
            {setupData && (
              <>
                <img src={setupData.qrDataUrl} alt="QR code 2FA" className="w-48 h-48 mx-auto bg-white rounded-[12px] p-2 border border-line" />
                <p className="text-sm text-muted text-center">Quét bằng Google/Microsoft Authenticator hoặc 2FAS. Nếu không quét được, nhập tay secret:</p>
                <p className="font-mono text-sm break-all bg-hover rounded-[10px] px-3 py-2">{setupData.secret}</p>
                <input ref={codeRef} className={`${inputCls} font-mono tracking-widest`} placeholder="Mã 6 số từ app" value={setupCode}
                  onChange={e => setSetupCode(e.target.value)} onPaste={e => handleTotpPaste(e, setSetupCode)}
                  autoComplete="one-time-code" inputMode="numeric" name="one-time-code" disabled={authBusy} />
                <button type="button" disabled={authBusy} className="w-full min-h-[44px] bg-accent hover:brightness-110 text-white rounded-[10px] font-medium disabled:opacity-60" onClick={onVerifySetup}>{authBusy ? 'Đang xác minh…' : 'Xác minh và bật 2FA'}</button>
              </>
            )}
            <RecoveryCodesBlock codes={recoveryCodes} onCopied={onCopied} />
          </div>
        ) : (
          <form onSubmit={needsSetup ? onSetup : onLogin} className="mt-4 space-y-3">
            <input className={inputCls} placeholder="Username" autoComplete="username" name="username" disabled={authBusy}
              value={needsSetup ? setupForm.username : loginForm.username} onChange={e => needsSetup ? setSetupForm({ ...setupForm, username: e.target.value }) : setLoginForm({ ...loginForm, username: e.target.value })} autoFocus />
            <input type="password" className={inputCls} placeholder="Mật khẩu (tối thiểu 8 ký tự khi setup)" autoComplete={needsSetup ? 'new-password' : 'current-password'} name="password" disabled={authBusy}
              value={needsSetup ? setupForm.password : loginForm.password} onChange={e => needsSetup ? setSetupForm({ ...setupForm, password: e.target.value }) : setLoginForm({ ...loginForm, password: e.target.value })} />
            <button disabled={authBusy} className="w-full min-h-[44px] bg-accent hover:brightness-110 text-white rounded-[10px] font-medium disabled:opacity-60">{authBusy ? 'Đang xử lý…' : needsSetup ? 'Tạo tài khoản admin' : 'Đăng nhập'}</button>
            <p className="text-xs text-muted">Mật khẩu Argon2id. 2FA TOTP tương thích Google/Microsoft Authenticator, 2FAS.</p>
          </form>
        )}
        <div className="mt-5 pt-4 border-t border-line flex items-center justify-between gap-3">
          <span className="text-xs text-muted">Giao diện: {themes.find(option => option.id === theme)?.name}</span>
          <button type="button" onClick={() => setThemePickerOpen(true)} className="min-h-[36px] px-3 rounded-lg bg-hover text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-selected"><Palette size={15} /> Chọn màu</button>
        </div>
        <p className="text-[11px] text-muted mt-3">Nhấn Ctrl+K sau khi đăng nhập để mở Command Palette.</p>
      </div>
      </div>
    </div>
    </div>
    <ThemePicker open={themePickerOpen} onClose={() => setThemePickerOpen(false)} value={theme} onChange={setTheme} />
    </>
  );
}
