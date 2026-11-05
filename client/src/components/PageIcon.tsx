import type { LucideIcon } from 'lucide-react';
import {
  FileText, BookOpen, NotebookPen, Server, Folder, FolderOpen, Database, Cloud,
  Terminal, Code2, Wrench, Settings, CalendarDays, CheckSquare, AlertTriangle,
  ClipboardList, Lightbulb, Rocket, Shield, Globe, Cpu, HardDrive, Network,
  Star, Heart, Zap, Target, Timer, Archive, Layers, GitBranch, Lock, Eye,
} from 'lucide-react';

// Curated Lucide icons a user may pick as a page icon. Stored in the DB as
// the kebab-case key below; functional/navigation icons always use Lucide
// directly — emoji are only ever a *page* icon chosen by the user.
export const LUCIDE_PAGE_ICONS: Record<string, LucideIcon> = {
  'file-text': FileText, 'book-open': BookOpen, 'notebook-pen': NotebookPen,
  'server': Server, 'folder': Folder, 'folder-open': FolderOpen,
  'database': Database, 'cloud': Cloud, 'terminal': Terminal, 'code': Code2,
  'wrench': Wrench, 'settings': Settings, 'calendar': CalendarDays,
  'check-square': CheckSquare, 'alert-triangle': AlertTriangle,
  'clipboard-list': ClipboardList, 'lightbulb': Lightbulb, 'rocket': Rocket,
  'shield': Shield, 'globe': Globe, 'cpu': Cpu, 'hard-drive': HardDrive,
  'network': Network, 'star': Star, 'heart': Heart, 'zap': Zap,
  'target': Target, 'timer': Timer, 'archive': Archive, 'layers': Layers,
  'git-branch': GitBranch, 'lock': Lock, 'eye': Eye,
};

export const PAGE_EMOJIS = [
  '📅', '📝', '🔧', '🐧', '🖥️', '🚨', '✅', '📁', '📚', '💡',
  '🎯', '🧪', '🔍', '📊', '🗂️', '🏠', '🚀', '⚙️', '🛡️', '💾',
  '🌐', '📡', '🔑', '🧰', '📋', '🗒️', '⭐', '🔥', '💻', '🖨️',
  '📷', '🎨', '🎵', '📈', '📉', '🧠', '💬', '🗓️', '⏰', '🔔', '📦',
];

export function isEmojiIcon(icon: string): boolean {
  const chars = Array.from(icon || '');
  return chars.length >= 1 && chars.length <= 3 && /[^\x00-\x7F]/.test(icon);
}

export function PageIcon({ icon, size = 15, className = '' }: { icon: string | null; size?: number; className?: string }) {
  if (icon && isEmojiIcon(icon)) {
    return <span className={`inline-flex shrink-0 items-center justify-center leading-none ${className}`} style={{ fontSize: size }}>{icon}</span>;
  }
  const C = (icon && LUCIDE_PAGE_ICONS[icon]) || FileText;
  return <C size={size} className={`shrink-0 ${className}`} />;
}
