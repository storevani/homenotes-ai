// Block Editor (Tiptap v3) — integrated only because the round-trip gate
// PASSED 26/26 (scripts/roundtrip-test.ts). Markdown stays the only
// storage format: the editor parses markdown on load and serializes back
// to markdown on every real user edit. Unedited notes are NEVER rewritten
// just by opening them (programmatic setContent is suppressed from
// onChange; only user transactions emit).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent, ReactNodeViewRenderer, NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import {
  Bold, Italic, Strikethrough, Code, Heading1, Heading2, Heading3,
  List, ListOrdered, ListTodo, Quote, Code2, Table as TableIcon, Image as ImageIcon,
  Minus, MessageSquareQuote, ChevronDown, ChevronRight, Undo2, Redo2, Link2, GripVertical,
  Plus, Sparkles, AlertTriangle, X, Copy, Check, Blocks,
} from 'lucide-react';
import {
  createBlockEditorExtensions, splitFrontmatter, joinFrontmatter, detectUnsupported,
  Toggle,
  type UnsupportedWarning,
} from '../lib/blockEditor';
import { findSearchMatch } from '../lib/search';
import { api, apiGet } from '../lib/api';

// Toggle node view (v0.8.1): the native <details> cannot be opened by
// clicking inside ProseMirror, so in v0.8 a toggle's body was hidden AND
// unreachable in block mode. The node view renders its own header — a
// disclosure button plus an editable summary input — and an editable body.
// The node itself (name, attrs, markdown I/O) is unchanged, so round-trip
// serialization is identical; only the editor DOM differs. In the editor
// the toggle starts OPEN so its content is visible and editable; the
// collapsed state belongs to the Markdown Preview (native <details>).
function ToggleView({ node, updateAttributes }: NodeViewProps) {
  const [open, setOpen] = useState(true);
  const [summary, setSummary] = useState<string>(node.attrs.summary ?? '');
  useEffect(() => { setSummary(node.attrs.summary ?? ''); }, [node.attrs.summary]);
  const commit = (v: string) => { if (v !== (node.attrs.summary ?? '')) updateAttributes({ summary: v }); };
  return (
    <NodeViewWrapper className="hn-toggle-node">
      <div className="hn-toggle-head" contentEditable={false}>
        <button type="button" aria-label={open ? 'Thu gọn toggle' : 'Mở rộng toggle'} aria-expanded={open}
          onClick={() => setOpen(o => !o)}>
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>
        <input aria-label="Tiêu đề toggle" value={summary} placeholder="Tiêu đề toggle…"
          onChange={e => setSummary(e.target.value)}
          onBlur={() => commit(summary)}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }} />
      </div>
      <div className="hn-toggle-body" style={{ display: open ? undefined : 'none' }} contentEditable={open ? undefined : false}>
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

type SlashItem = { id: string; group: 'Văn bản' | 'Danh sách' | 'Nội dung' | 'Nâng cao'; label: string; hint: string; icon: React.ReactNode; aliases?: string[]; run: (ed: any) => void };

const AI_ACTIONS = [
  { id: 'summarize', label: 'Tóm tắt ghi chú' },
  { id: 'spellcheck', label: 'Sửa chính tả' },
  { id: 'rewrite', label: 'Viết lại rõ ràng hơn' },
  { id: 'translate', label: 'Dịch sang tiếng Anh' },
  { id: 'checklist', label: 'Tạo checklist từ ghi chú' },
];

export default function BlockEditor({ markdown, noteId, onChange, onUploadImage, searchRequest }: {
  markdown: string; noteId: number;
  onChange: (md: string) => void;
  onUploadImage: (f: File) => Promise<any>;
  searchRequest?: { query: string; nonce: number } | null;
}) {
  const fmRef = useRef<string | null>(null);
  const suppressRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragFromRef = useRef<number | null>(null);
  // Latest-ref pattern: the Tiptap editor instance is created once, so its
  // onUpdate/handleKeyDown closures would otherwise keep the FIRST render's
  // props/state forever (stale onChange would overwrite newer title edits;
  // stale slash=null would disable slash keyboard navigation entirely).
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange;
  const [warnings, setWarnings] = useState<UnsupportedWarning[]>([]);
  const [slash, setSlash] = useState<{ query: string; index: number; top: number; caretTop: number; left: number } | null>(null);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const [slashMenuH, setSlashMenuH] = useState(0);
  // Measure the slash menu's real height after each open/filter change so
  // the flip-above-caret decision below uses the true height, not only
  // the row estimate.
  useLayoutEffect(() => {
    if (!slash) { if (slashMenuH) setSlashMenuH(0); return; }
    const h = slashMenuRef.current?.offsetHeight ?? 0;
    if (h && h !== slashMenuH) setSlashMenuH(h);
  }, [slash, slashMenuH]);
  const [bubble, setBubble] = useState<{ top: number; left: number } | null>(null);
  const [linkInput, setLinkInput] = useState<string | null>(null);
  const [dragHandle, setDragHandle] = useState<{ top: number; pos: number } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState('');
  const [aiAction, setAiAction] = useState('');
  const [copied, setCopied] = useState(false);
  const [warningsOpen, setWarningsOpen] = useState(false);

  // (continued) latest refs for state/callbacks defined below useEditor.
  const slashRef = useRef<typeof slash>(null); slashRef.current = slash;
  const runSlashRef = useRef<(item?: SlashItem) => void>(() => {});
  const filteredSlashRef = useRef<(query: string) => SlashItem[]>(() => []);
  // moveBlock is defined below useEditor; the editor's handleDrop reads it
  // through this ref at event time.
  const moveBlockRef = useRef<(from: number, to: number) => void>(() => {});

  // The Toggle node gets a NodeView (editable summary + open/close) only
  // in the editor component — createBlockEditorExtensions() (used by the
  // round-trip test too) keeps the plain node, so the gate still measures
  // the same markdown I/O.
  const extensions = useMemo(() => {
    const exts = createBlockEditorExtensions();
    const i = exts.findIndex(e => e.name === 'toggle');
    if (i >= 0) exts[i] = Toggle.extend({ addNodeView() { return ReactNodeViewRenderer(ToggleView); } });
    return exts;
  }, []);

  // immediatelyRender: false — the editor is created in an effect after
  // mount instead of during render. Tiptap v3 schedules a 1 ms destroy
  // timer at construction time; with a lazy-loaded chunk + a large tree
  // the render/commit can take longer than 1 ms, so the timer destroys the
  // editor before the onRender effect runs, and a later setContent on the
  // destroyed instance crashes (commandManager === null).
  const editor = useEditor({
    extensions,
    immediatelyRender: false,
    content: '',
    onUpdate: ({ editor: ed }) => {
      if (suppressRef.current) { suppressRef.current = false; return; }
      const md = joinFrontmatter(fmRef.current, ed.getMarkdown());
      setWarnings(detectUnsupported(md));
      onChangeRef.current(md);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      const { from, to } = ed.state.selection;
      if (from === to) { setBubble(null); updateSlash(ed); return; }
      try {
        const start = ed.view.coordsAtPos(from);
        const end = ed.view.coordsAtPos(to);
        setBubble({ top: start.top - 48, left: (start.left + end.left) / 2 });
      } catch { setBubble(null); }
      setSlash(null);
    },
    editorProps: {
      attributes: { class: 'hn-block-editor', 'aria-label': 'Trình soạn thảo khối' },
      // Block drag-and-drop: handle the drop HERE (ProseMirror's
      // handleDrop runs before its default drop handling; returning true
      // claims the event). Handling it in a React onDrop on the container
      // runs AFTER ProseMirror's default handler, which inserts the dragged
      // text at the drop point and shifts every position moveBlock relies
      // on — that corrupted note content (stray pos digits, split words).
      handleDrop: (view, event) => {
        if (dragFromRef.current === null) return false;
        event.preventDefault();
        const from = dragFromRef.current;
        dragFromRef.current = null;
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (pos) moveBlockRef.current(from, pos.pos);
        return true;
      },
      handleKeyDown: (_view, event) => {
        const s = slashRef.current;
        if (!s) return false;
        const items = filteredSlashRef.current(s.query);
        if (event.key === 'ArrowDown') { event.preventDefault(); setSlash(prev => prev ? { ...prev, index: (prev.index + 1) % Math.max(items.length, 1) } : prev); return true; }
        if (event.key === 'ArrowUp') { event.preventDefault(); setSlash(prev => prev ? { ...prev, index: (prev.index - 1 + items.length) % Math.max(items.length, 1) } : prev); return true; }
        if (event.key === 'Enter') { event.preventDefault(); runSlashRef.current(items[s.index]); return true; }
        if (event.key === 'Escape') { event.preventDefault(); setSlash(null); return true; }
        return false;
      },
    },
  }, [extensions]);

  // Virtual keyboard (mobile): when the visual viewport shrinks, scroll
  // the caret back into view (same rationale as Editor.tsx — the editor
  // lives in an inner scroll container the browser does not scroll).
  useEffect(() => {
    if (!editor) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const h = () => {
      try { if (editor.view.hasFocus()) editor.view.dispatch(editor.view.state.tr.scrollIntoView()); } catch {}
    };
    vv.addEventListener('resize', h);
    return () => vv.removeEventListener('resize', h);
  }, [editor]);

  // Load the note once per mount (the parent remounts per note via key).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const { frontmatter, body } = splitFrontmatter(markdown);
    fmRef.current = frontmatter;
    setWarnings(detectUnsupported(markdown));
    suppressRef.current = true;
    editor.commands.setContent(body, { contentType: 'markdown' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || !searchRequest?.query) return;
    let selection: { from: number; to: number } | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (selection || !node.isText || !node.text) return;
      const match = findSearchMatch(node.text, searchRequest.query);
      if (match) selection = { from: pos + match.from, to: pos + match.to };
    });
    if (!selection) return;
    editor.commands.setTextSelection(selection);
    editor.commands.focus();
    editor.view.dispatch(editor.view.state.tr.scrollIntoView());
  }, [editor, searchRequest?.query, searchRequest?.nonce]);

  // AI availability probe (Phase E endpoint; absent on older servers).
  // NOTE: unknown GET paths fall through to the SPA index.html with HTTP
  // 200, so a bare "fetch succeeded" proves nothing — validate that the
  // response is really the JSON config object, not the HTML fallback.
  useEffect(() => {
    let alive = true;
    apiGet('/api/ai/config')
      .then(d => { if (alive) setAiAvailable(d !== null && typeof d === 'object'); })
      .catch(() => { if (alive) setAiAvailable(false); });
    return () => { alive = false; };
  }, []);

  const updateSlash = useCallback((ed: any) => {
    if (!ed) return;
    const { $from } = ed.state.selection;
    if ($from.parent.type.name !== 'paragraph') { setSlash(null); return; }
    // No slash menu inside inline code (or a code fence — the parent check
    // above already covers code blocks, whose parent is a codeBlock node).
    if ($from.marks().some((m: any) => m.type.name === 'code')) { setSlash(null); return; }
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n');
    const m = textBefore.match(/^\/([a-z0-9]*)$/i);
    if (!m) { setSlash(null); return; }
    try {
      const coords = ed.view.coordsAtPos($from.pos);
      setSlash(s => ({ query: m[1].toLowerCase(), index: 0, top: coords.bottom + 6, caretTop: coords.top, left: Math.min(coords.left, window.innerWidth - 280) }));
    } catch { setSlash(null); }
  }, []);

  const deleteSlashQuery = useCallback((ed: any) => {
    const { $from } = ed.state.selection;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n');
    const m = textBefore.match(/^\/([a-z0-9]*)$/i);
    if (m) ed.commands.deleteRange({ from: $from.pos - m[0].length, to: $from.pos });
  }, []);

  const slashItems: SlashItem[] = useMemo(() => [
    { id: 'h1', group: 'Văn bản', label: 'Tiêu đề 1', hint: 'Tiêu đề lớn của một phần', icon: <Heading1 size={16} />, run: ed => { deleteSlashQuery(ed); ed.chain().focus().toggleHeading({ level: 1 }).run(); } },
    { id: 'h2', group: 'Văn bản', label: 'Tiêu đề 2', hint: 'Tiêu đề vừa', icon: <Heading2 size={16} />, run: ed => { deleteSlashQuery(ed); ed.chain().focus().toggleHeading({ level: 2 }).run(); } },
    { id: 'h3', group: 'Văn bản', label: 'Tiêu đề 3', hint: 'Tiêu đề nhỏ', icon: <Heading3 size={16} />, run: ed => { deleteSlashQuery(ed); ed.chain().focus().toggleHeading({ level: 3 }).run(); } },
    { id: 'quote', group: 'Văn bản', label: 'Trích dẫn', hint: 'Nhấn mạnh một đoạn trích', icon: <Quote size={16} />, aliases: ['blockquote'], run: ed => { deleteSlashQuery(ed); ed.chain().focus().toggleBlockquote().run(); } },
    { id: 'bullet', group: 'Danh sách', label: 'Danh sách', hint: 'Danh sách gạch đầu dòng', icon: <List size={16} />, aliases: ['list'], run: ed => { deleteSlashQuery(ed); ed.chain().focus().toggleBulletList().run(); } },
    { id: 'ordered', group: 'Danh sách', label: 'Danh sách số', hint: 'Danh sách có thứ tự', icon: <ListOrdered size={16} />, aliases: ['list', 'numbered'], run: ed => { deleteSlashQuery(ed); ed.chain().focus().toggleOrderedList().run(); } },
    { id: 'task', group: 'Danh sách', label: 'Checklist', hint: 'Danh sách việc cần làm', icon: <ListTodo size={16} />, aliases: ['todo', 'checklist'], run: ed => { deleteSlashQuery(ed); ed.chain().focus().toggleTaskList().run(); } },
    { id: 'code', group: 'Nội dung', label: 'Khối code', hint: 'Đoạn mã nhiều dòng', icon: <Code2 size={16} />, aliases: ['codeblock', 'fence'], run: ed => { deleteSlashQuery(ed); ed.chain().focus().toggleCodeBlock().run(); } },
    { id: 'table', group: 'Nội dung', label: 'Bảng', hint: 'Bảng 3×3 có tiêu đề', icon: <TableIcon size={16} />, run: ed => { deleteSlashQuery(ed); ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); } },
    { id: 'image', group: 'Nội dung', label: 'Ảnh', hint: 'Tải ảnh và chèn vào trang', icon: <ImageIcon size={16} />, aliases: ['img'], run: ed => { deleteSlashQuery(ed); fileRef.current?.click(); } },
    { id: 'divider', group: 'Nội dung', label: 'Đường phân cách', hint: 'Tách các phần nội dung', icon: <Minus size={16} />, aliases: ['hr'], run: ed => { deleteSlashQuery(ed); ed.chain().focus().setHorizontalRule().run(); } },
    { id: 'callout', group: 'Nâng cao', label: 'Callout', hint: 'Khối ghi chú nổi bật', icon: <MessageSquareQuote size={16} />, aliases: ['note', 'alert'], run: ed => { deleteSlashQuery(ed); ed.chain().focus().insertContent({ type: 'callout', attrs: { type: 'NOTE', title: null }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ghi chú…' }] }] }).run(); } },
    { id: 'toggle', group: 'Nâng cao', label: 'Toggle', hint: 'Nội dung có thể thu gọn', icon: <ChevronDown size={16} />, aliases: ['details', 'collapse'], run: ed => { deleteSlashQuery(ed); ed.chain().focus().insertContent({ type: 'toggle', attrs: { summary: 'Chi tiết' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nội dung…' }] }] }).run(); } },
    { id: 'ai', group: 'Nâng cao', label: 'Hỏi AI…', hint: aiAvailable === false ? 'AI chưa khả dụng' : 'Tóm tắt, sửa hoặc dịch nội dung', icon: <Sparkles size={16} />, run: ed => { deleteSlashQuery(ed); setAiOpen(true); } },
  ], [deleteSlashQuery, aiAvailable]);

  // Ranked filter: an exact id/alias match (e.g. query "todo" -> the
  // Checklist item, "ai" -> the AI item) and a label/alias prefix match
  // outrank a plain substring hit (e.g. "details" contains "ai", which
  // used to put Toggle above the AI item).
  const filteredSlash = useCallback((query: string) => {
    if (!query) return slashItems;
    const q = query.toLowerCase();
    return slashItems
      .map(item => {
        const aliases = item.aliases ?? [];
        const score = item.id === q || aliases.includes(q) ? 0
          : item.label.toLowerCase().startsWith(q) || aliases.some(a => a.startsWith(q)) ? 1
          : (item.label + ' ' + item.hint + ' ' + item.id + ' ' + aliases.join(' ')).toLowerCase().includes(q) ? 2 : -1;
        return { item, score };
      })
      .filter(x => x.score >= 0)
      .sort((a, b) => a.score - b.score)
      .map(x => x.item);
  }, [slashItems]);

  const runSlash = useCallback((item?: SlashItem) => {
    if (!item || !editor) return;
    setSlash(null);
    item.run(editor);
  }, [editor]);
  runSlashRef.current = runSlash;
  filteredSlashRef.current = filteredSlash;

  // Drag handle: show a grip at the hovered top-level block (desktop only).
  // While the handle itself is pressed, its position is FROZEN: repositioning
  // on mousemove mid-gesture moves the drag source under the pointer and
  // the browser never initiates the native drag (and Playwright's stability
  // check never settles either).
  const dragFreezeRef = useRef(false);
  const onEditorMouseMove = useCallback((e: React.MouseEvent) => {
    if (!editor || dragFreezeRef.current || window.matchMedia('(pointer: coarse)').matches) return;
    // Moving onto the handle itself must NOT reposition it: posAtCoords
    // under the handle (which covers the text's left edge) resolves to a
    // neighbouring block, so the handle would jump away from the pointer
    // and the mousedown would land on the editor instead of the handle.
    if ((e.target as HTMLElement | null)?.closest?.('[data-drag-handle]')) return;
    try {
      const pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (!pos) { setDragHandle(null); return; }
      const $pos = editor.state.doc.resolve(pos.pos);
      const range = topLevelRange($pos);
      if (!range) { setDragHandle(null); return; }
      const coords = editor.view.coordsAtPos(range.start);
      setDragHandle({ top: coords.top, pos: range.start });
    } catch { setDragHandle(null); }
  }, [editor]);

  // Top-level block containing a resolved position. Drag handle + drop
  // target must move whole top-level blocks, never an inner paragraph of a
  // list item / table cell / callout: resolving to the inner block merged
  // the dragged text into it instead of moving the block.
  function topLevelRange($pos: any): { start: number; end: number } | null {
    if ($pos.depth === 0) {
      const after = $pos.nodeAfter;
      if (!after) return null;
      return { start: $pos.pos, end: $pos.pos + after.nodeSize };
    }
    return { start: $pos.before(1), end: $pos.after(1) };
  }

  const moveBlock = useCallback((from: number, to: number) => {
    if (!editor) return;
    const state = editor.view.state;
    const node = state.doc.nodeAt(from);
    if (!node) return;
    const size = node.nodeSize;
    const end = from + size;
    if (to >= from && to < end) return; // dropped inside itself
    const clamped = Math.min(Math.max(to, 0), state.doc.content.size - 1);
    const $to = state.doc.resolve(clamped);
    const range = topLevelRange($to);
    if (!range) return;
    const { start: blockStart, end: blockEnd } = range;
    if (blockEnd <= blockStart) return;
    // Insert before the target block when the drop point is in its upper
    // half, after it when in its lower half (block midpoint, not a fixed
    // pixel threshold — short blocks like H2 are only ~27px tall, so a
    // fixed 14px threshold makes their centre ambiguous).
    const topY = editor.view.coordsAtPos(blockStart).top;
    const bottomY = editor.view.coordsAtPos(Math.max(blockEnd - 1, blockStart)).bottom;
    const dropY = editor.view.coordsAtPos(clamped).top;
    const insertBefore = dropY <= (topY + bottomY) / 2 ? blockStart : blockEnd;
    const tr = state.tr;
    const slice = state.doc.slice(from, end);
    tr.delete(from, end);
    const insertPos = insertBefore > from ? insertBefore - size : insertBefore;
    tr.insert(insertPos, slice.content);
    editor.view.dispatch(tr);
  }, [editor]);
  moveBlockRef.current = moveBlock;

  const runAi = useCallback(async (action: string) => {
    setAiBusy(true); setAiAction(action); setAiResult('');
    try {
      const d = await api('/api/ai/run', { method: 'POST', body: JSON.stringify({ action, noteId }) });
      setAiResult(String(d.result || ''));
    } catch (e: any) { setAiResult(`Lỗi: ${e.message}`); }
    finally { setAiBusy(false); }
  }, [noteId]);

  const aiInsert = useCallback(() => {
    if (!editor || !aiResult) return;
    editor.chain().focus().insertContent(aiResult, { contentType: 'markdown' }).run();
    setAiOpen(false); setAiResult('');
  }, [editor, aiResult]);

  const aiReplace = useCallback(() => {
    if (!editor || !aiResult) return;
    const { from, to } = editor.state.selection;
    if (from !== to) {
      editor.chain().focus().deleteRange({ from, to }).insertContent(aiResult, { contentType: 'markdown' }).run();
    } else {
      editor.commands.setContent(aiResult, { contentType: 'markdown' });
    }
    setAiOpen(false); setAiResult('');
  }, [editor, aiResult]);

  const applyLink = useCallback(() => {
    if (!editor || linkInput === null) return;
    const url = linkInput.trim();
    if (url) editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    else editor.chain().focus().extendMarkRange('link').unsetLink().run();
    setLinkInput(null);
  }, [editor, linkInput]);

  const uploadImage = useCallback(async (f: File) => {
    const att = await onUploadImage(f);
    if (!att || !editor) return;
    editor.chain().focus().setImage({ src: `/api/attachments/${att.id}/download`, alt: att.original_name || '' }).run();
  }, [editor, onUploadImage]);

  const insertBlockAfter = useCallback((pos: number) => {
    if (!editor) return;
    const node = editor.state.doc.nodeAt(pos);
    if (!node) return;
    editor.chain().focus().insertContentAt(pos + node.nodeSize, { type: 'paragraph' }, { updateSelection: true }).run();
  }, [editor]);

  if (!editor) {
    return <div className="flex-1 flex items-center justify-center text-sm text-muted py-10">Đang mở Block Editor…</div>;
  }

  const items = slash ? filteredSlash(slash.query) : [];
  // Slash menu placement (v0.8.1): flip above the caret when there is not
  // enough room below, clamp to the viewport, scroll internally when tall
  // (14 two-line items are ~750px). Height is measured after mount; the
  // row estimate (~54px/item) covers the first frame.
  const slashEffH = slashMenuH || Math.min(items.length * 54 + 8, 480);
  let slashTop = slash?.top ?? 0;
  let slashMaxH = 480;
  if (slash) {
    const below = window.innerHeight - slash.top - 8;
    const above = slash.caretTop - 6 - 8;
    if (slashEffH > below && above > below) {
      slashTop = Math.max(8, slash.caretTop - 6 - slashEffH);
      slashMaxH = Math.max(80, Math.min(480, above));
    } else {
      slashMaxH = Math.max(80, Math.min(480, below));
    }
  }
  const tb = (active: boolean) => `min-w-[32px] min-h-[32px] shrink-0 inline-flex items-center justify-center rounded-lg ${active ? 'bg-selected text-accentink' : 'text-muted hover:bg-hover'}`;

  return (
    <div className="flex-1 flex flex-col overflow-hidden min-h-0">
      {/* Compact block toolbar: formatting follows the selection; block
          types live in the slash menu instead of competing for space. */}
      <div className="hn-block-toolbar flex items-center gap-1 px-3 sm:px-5 py-2 border-b border-line shrink-0">
        <div className="flex items-center gap-2 min-w-0 mr-auto">
          <span className="w-8 h-8 rounded-[10px] bg-accentsoft text-accentink inline-flex items-center justify-center shrink-0"><Blocks size={16} /></span>
          <div className="min-w-0">
            <p className="text-xs font-semibold leading-tight">Soạn thảo khối</p>
            <p className="text-[11px] text-muted truncate">Gõ <kbd>/</kbd> để chèn · bôi đen để định dạng</p>
          </div>
        </div>
        <button type="button" title="Hoàn tác (Ctrl+Z)" aria-label="Hoàn tác" className={tb(false)} disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}><Undo2 size={15} /></button>
        <button type="button" title="Làm lại (Ctrl+Shift+Z)" aria-label="Làm lại" className={tb(false)} disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}><Redo2 size={15} /></button>
        <button type="button" title="Thêm khối mới" aria-label="Thêm khối mới"
          className="min-h-[32px] px-2.5 shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-hover text-xs font-medium hover:bg-selected hover:text-accentink"
          onClick={() => editor.chain().focus().insertContentAt(editor.state.selection.to, { type: 'paragraph' }, { updateSelection: true }).run()}>
          <Plus size={14} /> <span className="hidden sm:inline">Khối mới</span>
        </button>
      </div>
      <input ref={fileRef} type="file" className="hidden" accept="image/*" onChange={async e => { const f = e.target.files?.[0]; if (f) await uploadImage(f); e.target.value = ''; }} />

      {/* Unsupported-syntax warnings (kept, never silently deleted) —
          collapsed to one line on purpose (v0.8.1 mobile UX): the full
          list used to take half the screen on a phone. */}
      {warnings.length > 0 && (
        <div className="mx-3 sm:mx-5 mt-2 rounded-[10px] border border-warning/40 bg-warnings text-xs px-3 py-2 shrink-0">
          <div className="flex items-center gap-2">
            <AlertTriangle size={13} className="shrink-0" />
            <p className="flex-1 min-w-0 truncate">
              {warnings.length === 1 ? warnings[0].detail : `${warnings.length} nội dung được giữ nguyên dạng gốc trong Block Editor.`}
            </p>
            <button type="button" onClick={() => setWarningsOpen(o => !o)} aria-expanded={warningsOpen}
              className="shrink-0 font-medium text-accentink hover:underline">
              {warningsOpen ? 'Thu gọn' : 'Chi tiết'}
            </button>
          </div>
          {warningsOpen && (
            <>
              <ul className="mt-1 space-y-0.5 list-disc pl-5">
                {warnings.map((w, i) => <li key={i}>{w.detail}</li>)}
              </ul>
              <p className="mt-1 text-muted">Muốn sửa trực tiếp, chuyển sang chế độ Markdown.</p>
            </>
          )}
        </div>
      )}

      {/* Editable area */}
      <div ref={containerRef} className="relative flex-1 overflow-y-auto" onMouseMove={onEditorMouseMove} onMouseLeave={() => setDragHandle(null)}
        onDragOver={e => { if (dragFromRef.current !== null) e.preventDefault(); }}>
        {/* NOTE: no React onDrop here — the drop is handled in
            editorProps.handleDrop, which runs before ProseMirror's default
            drop handling. A container onDrop runs after it and corrupted
            content (see handleDrop comment). */}
        <EditorContent editor={editor} className="hn-block-editor-wrap" />
        {dragHandle && (
          <div className="hn-block-gutter absolute z-10 hidden md:flex items-center"
            style={{ top: dragHandle.top - (containerRef.current?.getBoundingClientRect().top ?? 0) + (containerRef.current?.scrollTop ?? 0) }}>
            <button type="button" title="Thêm khối bên dưới" aria-label="Thêm khối bên dưới"
              className="min-w-[26px] min-h-[28px] inline-flex items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
              onClick={() => insertBlockAfter(dragHandle.pos)}><Plus size={14} /></button>
            <button type="button" title="Kéo để di chuyển khối" aria-label="Kéo để di chuyển khối"
              data-drag-handle draggable
              onMouseDown={() => { dragFreezeRef.current = true; window.addEventListener('mouseup', () => { dragFreezeRef.current = false; }, { once: true }); }}
              onDragStart={e => { dragFromRef.current = dragHandle.pos; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-homenotes-block', String(dragHandle.pos)); }}
              onDragEnd={() => { dragFromRef.current = null; dragFreezeRef.current = false; }}
              className="min-w-[24px] min-h-[28px] inline-flex items-center justify-center rounded-md text-muted hover:bg-hover cursor-grab active:cursor-grabbing">
              <GripVertical size={15} />
            </button>
          </div>
        )}
      </div>

      {/* Slash commands menu */}
      {slash && items.length > 0 && (
        <div ref={slashMenuRef} className="hn-slash-menu fixed z-50 w-[300px] max-w-[calc(100vw-16px)] rounded-[14px] border border-line bg-surface shadow-[var(--hn-shadow)] p-1.5 anim-menu-in overflow-y-auto"
          style={{ top: slashTop, left: slash.left, maxHeight: slashMaxH }}>
          <div className="px-2 pt-1 pb-1.5 text-[11px] text-muted">Chèn khối</div>
          {items.map((item, i) => {
            const showGroup = i === 0 || items[i - 1].group !== item.group;
            return <div key={item.id}>
              {showGroup && <div className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-faint">{item.group}</div>}
              <button type="button"
                className={`w-full flex items-center gap-3 px-2 py-2 rounded-[10px] text-sm text-left ${i === slash.index ? 'bg-selected' : 'hover:bg-hover'}`}
                onMouseEnter={() => setSlash(s => s ? { ...s, index: i } : s)} onClick={() => runSlash(item)}>
                <span className="w-8 h-8 rounded-lg border border-line bg-bg text-muted shrink-0 inline-flex items-center justify-center">{item.icon}</span>
                <span className="flex-1 min-w-0"><span className="block font-medium truncate">{item.label}</span><span className="block text-[11px] text-muted truncate">{item.hint}</span></span>
              </button>
            </div>;
          })}
        </div>
      )}

      {/* Bubble menu (text selection) */}
      {bubble && (
        <div className="fixed z-50 -translate-x-1/2 flex items-center gap-0.5 rounded-[12px] border border-line bg-surface shadow-[var(--hn-shadow)] px-1 py-1 anim-menu-in"
          style={{ top: bubble.top, left: Math.max(90, Math.min(bubble.left, window.innerWidth - 90)) }}>
          <button type="button" title="In đậm" aria-label="In đậm (bubble)" className={tb(editor.isActive('bold'))} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15} /></button>
          <button type="button" title="In nghiêng" aria-label="In nghiêng (bubble)" className={tb(editor.isActive('italic'))} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={15} /></button>
          <button type="button" title="Gạch ngang" aria-label="Gạch ngang (bubble)" className={tb(editor.isActive('strike'))} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={15} /></button>
          <button type="button" title="Code inline" aria-label="Code inline (bubble)" className={tb(editor.isActive('code'))} onClick={() => editor.chain().focus().toggleCode().run()}><Code size={15} /></button>
          <button type="button" title="Chèn liên kết" aria-label="Chèn liên kết (bubble)" className={tb(editor.isActive('link'))} onClick={() => setLinkInput(editor.getAttributes('link').href || '')}><Link2 size={15} /></button>
          {aiAvailable !== false && (
            <button type="button" title="Hỏi AI về đoạn đã chọn" aria-label="Hỏi AI (bubble)" className={tb(false)} onClick={() => setAiOpen(true)}><Sparkles size={15} /></button>
          )}
          {linkInput !== null && (
            <span className="flex items-center gap-1 pl-1">
              <input autoFocus value={linkInput} onChange={e => setLinkInput(e.target.value)} placeholder="https://… (trống để gỡ link)"
                className="w-44 rounded-lg border border-line bg-bg px-2 py-1.5 text-xs focus:border-accent focus:outline-none"
                onKeyDown={e => { if (e.key === 'Enter') applyLink(); if (e.key === 'Escape') setLinkInput(null); }} />
              <button type="button" className="min-h-[28px] px-2 rounded-lg bg-accent text-white text-xs font-medium" onClick={applyLink}>Áp dụng</button>
            </span>
          )}
        </div>
      )}

      {/* AI modal */}
      {aiOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/45 anim-fade-in" onClick={() => { setAiOpen(false); setAiResult(''); }}>
          <div className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto bg-surface rounded-t-2xl sm:rounded-2xl shadow-[var(--hn-shadow)] p-5 anim-scale-in" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="text-base font-semibold flex items-center gap-2"><Sparkles size={17} /> Hỏi AI về ghi chú này</div>
              <button type="button" aria-label="Đóng" onClick={() => { setAiOpen(false); setAiResult(''); }} className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[10px] hover:bg-hover"><X size={18} /></button>
            </div>
            {aiAvailable === false ? (
              <p className="text-sm text-muted mt-4">AI chưa khả dụng trên máy chủ này (cần cấu hình Ollama hoặc OpenAI-compatible). Nội dung ghi chú không được gửi đi đâu.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5 mt-4">
                  {AI_ACTIONS.map(a => (
                    <button key={a.id} type="button" disabled={aiBusy}
                      className={`min-h-[36px] px-3 rounded-[10px] text-sm font-medium ${aiAction === a.id && aiResult ? 'bg-accent text-white' : 'bg-hover'}`}
                      onClick={() => runAi(a.id)}>{a.label}</button>
                  ))}
                </div>
                {aiBusy && <p className="text-sm text-muted mt-4">AI đang xử lý…</p>}
                {aiResult && (
                  <div className="mt-4">
                    <p className="text-xs font-medium text-muted mb-1.5">Kết quả — xem trước, chưa chèn vào ghi chú:</p>
                    <pre className="whitespace-pre-wrap text-sm rounded-[10px] border border-line bg-bg p-3 max-h-[40dvh] overflow-y-auto">{aiResult}</pre>
                    <div className="flex flex-wrap gap-2 mt-3">
                      <button type="button" className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium" onClick={aiInsert}>Chèn vào ghi chú</button>
                      <button type="button" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium" onClick={aiReplace}>Thay thế vùng chọn / toàn bộ</button>
                      <button type="button" className="min-h-[40px] px-3 rounded-[10px] bg-hover text-sm font-medium inline-flex items-center gap-1.5"
                        onClick={async () => { try { await navigator.clipboard.writeText(aiResult); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {} }}>
                        {copied ? <Check size={14} /> : <Copy size={14} />} Sao chép
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
