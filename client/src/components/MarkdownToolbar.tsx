import { Heading2, Bold, Italic, Strikethrough, Link2, Code, SquareCode, List, ListOrdered, ListChecks, Table, Quote, Image, Undo2, Redo2 } from 'lucide-react';
import type { EditorHandle } from './Editor';

export type ToolbarAction = 'h2' | 'bold' | 'italic' | 'strike' | 'link' | 'code' | 'codeblock' | 'bullet' | 'numbered' | 'checklist' | 'table' | 'quote' | 'image';

export function applyToolbarAction(ed: EditorHandle | null, action: ToolbarAction, onPickImage?: () => void) {
  if (!ed) return;
  switch (action) {
    case 'h2': ed.prefixLines(l => l.replace(/^#{1,6}\s*/, '') ? `## ${l.replace(/^#{1,6}\s*/, '')}` : '## '); break;
    case 'bold': ed.wrapSelection('**', '**', 'in đậm'); break;
    case 'italic': ed.wrapSelection('*', '*', 'in nghiêng'); break;
    case 'strike': ed.wrapSelection('~~', '~~', 'gạch ngang'); break;
    case 'link': ed.wrapSelection('[', '](https://)', 'văn bản'); break;
    case 'code': ed.wrapSelection('`', '`', 'code'); break;
    case 'codeblock': ed.wrapBlock('```', '```'); break;
    case 'bullet': ed.prefixLines(l => (l.startsWith('- ') ? l : `- ${l}`)); break;
    case 'numbered': ed.prefixLines((l, i) => (l.match(/^\d+\.\s/) ? l : `${i + 1}. ${l}`)); break;
    case 'checklist': ed.prefixLines(l => (l.startsWith('- [ ] ') ? l : `- [ ] ${l.replace(/^- /, '')}`)); break;
    case 'table': ed.insertAtCursor('\n| Cột 1 | Cột 2 |\n| --- | --- |\n|  |  |\n'); break;
    case 'quote': ed.prefixLines(l => (l.startsWith('> ') ? l : `> ${l}`)); break;
    case 'image': onPickImage?.(); break;
  }
}

const ITEMS: { action: ToolbarAction; label: string; hint: string; Icon: any }[] = [
  { action: 'h2', label: 'Heading 2', hint: 'Tiêu đề cấp 2', Icon: Heading2 },
  { action: 'bold', label: 'Bold', hint: 'In đậm (Ctrl+B)', Icon: Bold },
  { action: 'italic', label: 'Italic', hint: 'In nghiêng (Ctrl+I)', Icon: Italic },
  { action: 'strike', label: 'Strikethrough', hint: 'Gạch ngang', Icon: Strikethrough },
  { action: 'link', label: 'Link', hint: 'Chèn liên kết', Icon: Link2 },
  { action: 'code', label: 'Inline code', hint: 'Code trong dòng', Icon: Code },
  { action: 'codeblock', label: 'Code block', hint: 'Khối code', Icon: SquareCode },
  { action: 'bullet', label: 'Bullet list', hint: 'Danh sách gạch đầu dòng', Icon: List },
  { action: 'numbered', label: 'Numbered list', hint: 'Danh sách đánh số', Icon: ListOrdered },
  { action: 'checklist', label: 'Checklist', hint: 'Danh sách việc cần làm', Icon: ListChecks },
  { action: 'table', label: 'Table', hint: 'Chèn bảng', Icon: Table },
  { action: 'quote', label: 'Quote', hint: 'Trích dẫn', Icon: Quote },
  { action: 'image', label: 'Image', hint: 'Tải ảnh đính kèm', Icon: Image },
];

export default function MarkdownToolbar({ editorRef, onPickImage }: { editorRef: React.RefObject<EditorHandle | null>; onPickImage: () => void }) {
  return (
    <div className="scrollbar-none flex items-center gap-0.5 overflow-x-auto px-2 py-1.5 border-b border-line bg-surface shrink-0" role="toolbar" aria-label="Markdown toolbar">
      <button type="button" title="Hoàn tác (Ctrl+Z)" aria-label="Hoàn tác" onMouseDown={e => e.preventDefault()} onClick={() => editorRef.current?.undo?.()} className="min-w-[42px] min-h-[42px] shrink-0 grid place-items-center rounded-lg hover:bg-hover"><Undo2 size={16}/></button>
      <button type="button" title="Làm lại (Ctrl+Shift+Z)" aria-label="Làm lại" onMouseDown={e => e.preventDefault()} onClick={() => editorRef.current?.redo?.()} className="min-w-[42px] min-h-[42px] shrink-0 grid place-items-center rounded-lg hover:bg-hover"><Redo2 size={16}/></button>
      {ITEMS.map(({ action, label, hint, Icon }) => (
        <button key={action} type="button" title={`${label} — ${hint}`} aria-label={hint}
          onMouseDown={e => e.preventDefault()}
          onClick={() => applyToolbarAction(editorRef.current, action, onPickImage)}
          className="min-w-[42px] min-h-[42px] sm:min-w-[36px] sm:min-h-[36px] shrink-0 inline-flex items-center justify-center rounded-[8px] text-muted hover:bg-hover hover:text-ink">
          <Icon size={16} />
        </button>
      ))}
    </div>
  );
}
