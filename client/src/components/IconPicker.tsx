import { X } from 'lucide-react';
import { LUCIDE_PAGE_ICONS, PAGE_EMOJIS, PageIcon } from './PageIcon';

// Page icon picker: a Lucide icon (functional icons everywhere else stay
// Lucide) or an emoji — emoji are only ever a *page* icon the user picks.
// Rendered inside MenuPopover (portal), so this root is plain content —
// the popover provides the surface, border and shadow.
export default function IconPicker({ value, onChange, onClose }: {
  value: string | null; onChange: (icon: string | null) => void; onClose: () => void;
}) {
  return (
    <div className="p-2">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-medium">Biểu tượng trang</p>
        <button type="button" aria-label="Đóng" onClick={onClose} className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover"><X size={15} /></button>
      </div>
      <p className="text-xs text-muted mb-1.5">Lucide</p>
      <div className="grid grid-cols-8 gap-1 max-h-[132px] overflow-y-auto">
        {Object.keys(LUCIDE_PAGE_ICONS).map(name => (
          <button key={name} type="button" title={name} aria-label={`Icon ${name}`}
            className={`min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg ${value === name ? 'bg-selected text-accentink' : 'text-muted hover:bg-hover'}`}
            onClick={() => { onChange(name); onClose(); }}>
            <PageIcon icon={name} size={16} />
          </button>
        ))}
      </div>
      <p className="text-xs text-muted mt-3 mb-1.5">Emoji</p>
      <div className="grid grid-cols-8 gap-1 max-h-[108px] overflow-y-auto">
        {PAGE_EMOJIS.map(e => (
          <button key={e} type="button" aria-label={`Emoji ${e}`}
            className={`min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-base ${value === e ? 'bg-selected' : 'hover:bg-hover'}`}
            onClick={() => { onChange(e); onClose(); }}>
            {e}
          </button>
        ))}
      </div>
      {value && (
        <button type="button" className="mt-3 w-full min-h-[36px] rounded-[10px] bg-hover text-sm font-medium" onClick={() => { onChange(null); onClose(); }}>
          Xóa biểu tượng
        </button>
      )}
    </div>
  );
}
