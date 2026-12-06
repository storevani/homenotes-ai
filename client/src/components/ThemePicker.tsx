import { Check, Palette } from 'lucide-react';
import { themes, type ThemeId } from '../lib/themes';
import { Modal } from './ui';

export default function ThemePicker({ open, onClose, value, onChange }: {
  open: boolean; onClose: () => void; value: ThemeId; onChange: (theme: ThemeId) => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={<span className="flex items-center gap-2"><Palette size={19} /> Chọn giao diện</span>} wide>
      <p className="text-sm text-muted mb-4">Chọn một không gian phù hợp cảm hứng của bạn. Chỉ thay đổi cách hiển thị, không ảnh hưởng ghi chú.</p>
      {(['Cơ bản', 'Sắc màu', 'Truyện tranh'] as const).map(group => (
        <div key={group} className="mb-5 last:mb-0">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted mb-2">{group}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {themes.filter(theme => theme.group === group).map(theme => (
              <button key={theme.id} type="button" aria-pressed={value === theme.id}
                onClick={() => { onChange(theme.id); onClose(); }}
                className={`min-w-0 rounded-2xl border-2 p-2 text-left transition-[border-color,transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[var(--hn-shadow)] ${value === theme.id ? 'border-accent' : 'border-line hover:border-linestrong'}`}>
                <span className="relative block h-20 sm:h-24 rounded-xl overflow-hidden border border-black/5"
                  style={{ backgroundColor: theme.colors[0], backgroundImage: 'art' in theme ? `url(${theme.art})` : undefined, backgroundSize: 'cover', backgroundPosition: 'center' }}>
                  {!('art' in theme) && <span className="absolute inset-y-2 left-2 w-1/4 rounded-md" style={{ backgroundColor: theme.colors[1] }} />}
                  {!('art' in theme) && <span className="absolute top-3 bottom-3 left-[36%] right-2 rounded-md shadow-sm" style={{ backgroundColor: theme.id === 'dark' ? '#202e29' : '#fffefa' }} />}
                  <span className="absolute bottom-3 left-[42%] w-1/3 h-1.5 rounded-full" style={{ backgroundColor: theme.colors[2] }} />
                  {value === theme.id && <span className="absolute right-2 top-2 grid place-items-center w-6 h-6 rounded-full bg-accent text-white"><Check size={15} /></span>}
                </span>
                <span className="block mt-2 text-xs sm:text-sm font-semibold text-ink truncate">{theme.name}</span>
                <span className="block text-[11px] text-muted leading-snug mt-0.5 min-h-[2.5em]">{theme.description}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </Modal>
  );
}
