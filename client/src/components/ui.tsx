import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { X, CheckCircle2, AlertTriangle } from 'lucide-react';

export function IconButton({ title, onClick, children, active, danger, disabled, className = '' }: {
  title: string; onClick?: () => void; children: ReactNode; active?: boolean; danger?: boolean; disabled?: boolean; className?: string;
}) {
  return (
    <button type="button" title={title} aria-label={title} disabled={disabled} onClick={onClick}
      className={`min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[10px] text-muted hover:bg-hover hover:text-ink disabled:opacity-40 disabled:cursor-not-allowed ${active ? 'bg-selected text-accentink' : ''} ${danger ? 'hover:bg-dangersoft hover:text-danger' : ''} ${className}`}>
      {children}
    </button>
  );
}

export function PrimaryButton({ children, onClick, disabled, className = '' }: { children: ReactNode; onClick?: () => void; disabled?: boolean; className?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`min-h-[40px] px-4 rounded-[10px] bg-accent hover:brightness-110 active:brightness-95 text-white text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed ${className}`}>
      {children}
    </button>
  );
}

export function GhostButton({ children, onClick, danger, className = '' }: { children: ReactNode; onClick?: () => void; danger?: boolean; className?: string }) {
  return (
    <button type="button" onClick={onClick}
      className={`min-h-[36px] px-3 rounded-[10px] text-sm font-medium ${danger ? 'bg-dangersoft text-danger hover:brightness-95' : 'bg-hover text-ink hover:brightness-95'} ${className}`}>
      {children}
    </button>
  );
}

export function Field({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      {label && <span className="block text-xs font-medium text-muted mb-1.5">{label}</span>}
      {children}
    </label>
  );
}

export const inputCls = 'w-full min-h-[44px] rounded-[10px] border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none';

export function Modal({ open, onClose, title, children, wide, closable = true }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean; closable?: boolean }) {
  // Esc closes the topmost modal (also lets keyboard users dismiss dialogs
  // without hunting for the X button).
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (closable && e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose, closable]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/45 anim-fade-in" onClick={closable ? onClose : undefined} role="dialog" aria-modal="true">
      <div className={`w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-lg'} max-h-[92dvh] overflow-y-auto bg-surface rounded-t-2xl sm:rounded-2xl shadow-[var(--hn-shadow)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] anim-scale-in`} onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="text-base font-semibold">{title}</div>
          {closable && <button type="button" aria-label="Đóng" onClick={onClose} className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[10px] hover:bg-hover"><X size={18} /></button>}
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, title, body, confirmLabel, danger, onCancel, onConfirm }: {
  open: boolean; title: string; body: ReactNode; confirmLabel: string; danger?: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} title={<span className="flex items-center gap-2"><AlertTriangle size={18} className="text-warning" />{title}</span>}>
      <div className="text-sm text-muted leading-relaxed">{body}</div>
      <div className="flex justify-end gap-2 mt-5">
        <GhostButton onClick={onCancel}>Hủy</GhostButton>
        <button type="button" onClick={onConfirm} className={`min-h-[40px] px-4 rounded-[10px] text-white text-sm font-medium ${danger ? 'bg-danger hover:brightness-110' : 'bg-accent hover:brightness-110'}`}>{confirmLabel}</button>
      </div>
    </Modal>
  );
}

export function Toast({ msg, kind }: { msg: string; kind?: 'ok' | 'err' }) {
  if (!msg) return null;
  return (
    <div className="fixed bottom-[max(1rem,calc(env(safe-area-inset-bottom,0px)+0.5rem))] left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-5 z-[60] anim-menu-in" role="status">
      <div className="flex items-center gap-2 bg-ink text-bg px-4 py-2.5 rounded-[12px] shadow-[var(--hn-shadow)] text-sm max-w-[92vw]">
        {kind === 'err' ? <AlertTriangle size={16} className="text-warning shrink-0" /> : <CheckCircle2 size={16} className="text-success shrink-0" />}
        <span>{msg}</span>
      </div>
    </div>
  );
}

export function SkeletonList() {
  return (
    <div className="p-3 space-y-3" aria-label="Đang tải">
      {[0, 1, 2, 3, 4].map(i => (
        <div key={i} className="rounded-[12px] border border-line p-3 space-y-2">
          <div className="skeleton h-4 rounded w-3/4" />
          <div className="skeleton h-3 rounded w-full" />
          <div className="skeleton h-3 rounded w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center px-6 py-10 anim-fade-in">
      <div className="w-12 h-12 rounded-2xl bg-hover text-muted flex items-center justify-center mb-3">{icon}</div>
      <p className="font-medium text-sm">{title}</p>
      <p className="text-sm text-muted mt-1 max-w-[280px]">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SegmentedControl<T extends string>({ options, value, onChange, ariaLabel }: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; ariaLabel?: string;
}) {
  return (
    <div className="inline-flex rounded-[10px] bg-hover p-0.5" role="tablist" aria-label={ariaLabel}>
      {options.map(o => (
        <button key={o.value} type="button" role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={`min-h-[32px] px-3 rounded-lg text-xs font-medium ${value === o.value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="px-2 mt-4 mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{children}</div>;
}
