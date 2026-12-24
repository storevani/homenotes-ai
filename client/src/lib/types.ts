export type Note = {
  id: number; notebook_id: number | null; parent_note_id: number | null;
  title: string; content: string; icon: string | null; cover_attachment_id: number | null;
  sort_order: number; properties_json: Record<string, unknown>;
  revision: number;
  is_pinned: boolean; is_favorite: boolean; deleted_at: string | null;
  created_at: string; updated_at: string; tags: string[];
  search_snippet?: string;
};
export type Notebook = { id: number; title: string; parent_id: number | null };
// Lightweight tree payload (GET /api/notes/tree): everything the sidebar
// and breadcrumbs need, without content.
export type TreeNote = {
  id: number; notebook_id: number | null; parent_note_id: number | null;
  title: string; icon: string | null; sort_order: number;
  is_pinned: boolean; is_favorite: boolean; updated_at: string;
};
export type Template = { id: number; title: string; icon: string | null; content: string; created_at: string };
export type NoteVersion = { id: number; title: string; content: string; created_at: string };
export type TaskItem = {
  noteId: number; noteTitle: string; notebookId: number | null; updatedAt: string;
  line: number; checked: boolean; text: string;
};
export type Ancestor = { id: number; title: string; icon: string | null };
export type EditorMode = 'source' | 'block';
export type TagCount = { name: string; count: number };
export type ViewMode = 'edit' | 'preview' | 'split';
export type SaveState = 'idle' | 'saving' | 'local' | 'backup' | 'saved' | 'error';

export function fmtRelative(iso: string): string {
  const s = String(iso || '');
  // Accept both SQLite datetimes ("2026-11-05 06:16:51", needs 'Z') and ISO
  // strings that already end in 'Z' (e.g. hl_status.collected_at) — appending
  // 'Z' to an ISO string makes it unparseable and leaked the raw timestamp.
  const d = new Date(s.endsWith('Z') || s.includes('T') ? s : s + 'Z');
  if (Number.isNaN(d.getTime())) return iso;
  const diff = Date.now() - d.getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'Vừa xong';
  if (min < 60) return `${min} phút trước`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} giờ trước`;
  const day = Math.floor(h / 24);
  if (day < 7) return `${day} ngày trước`;
  return d.toLocaleDateString('vi-VN');
}
export function fmtDateTime(iso: string): string {
  const s = String(iso || '');
  // SQLite datetimes ("2026-11-05 06:16:51") need a 'Z' suffix to parse as
  // UTC; ISO strings already ending in 'Z' (or containing 'T') parse as-is.
  const d = new Date(s.endsWith('Z') || s.includes('T') ? s : s + 'Z');
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('vi-VN');
}
export function plainPreview(content: string, max = 110): string {
  // Strip markdown so the list shows clean text — never a raw API path.
  let t = content
    .replace(/```[\s\S]*?```/g, ' ') // code blocks
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // images (incl. attachment images)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links -> keep only the text
    .replace(/\[\[([^\]]+)\]\]/g, '$1') // wiki links -> title
    .replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/g, ' ') // GitHub Alert markers (v0.8.1: never show raw [!NOTE])
    .replace(/<details>|<\/details>|<summary>|<\/summary>/gi, ' ') // toggle tags
    .replace(/https?:\/\/\S+/g, ' ') // bare URLs
    .replace(/\/api\/\S+/g, ' ') // stray API paths (defense in depth)
    .replace(/^[|:\- ]+$/gm, ' ') // table separator lines (|---|---|)
    .replace(/[#>*`~_|]/g, ' ')
    .replace(/^\s*[-+]\s+\[[ xX]\]\s*/gm, ' ')
    .replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : '— trống —';
}
export function fmtFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
export function isImageMime(mime: string): boolean {
  return String(mime || '').toLowerCase().startsWith('image/');
}
export function isImageName(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(String(name || ''));
}
export function countWords(text: string): { words: number; chars: number } {
  const chars = text.length;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return { words, chars };
}
export function sortNotes(notes: Note[], sort: 'updated' | 'created' | 'title'): Note[] {
  const arr = [...notes];
  if (sort === 'title') return arr.sort((a, b) => a.title.localeCompare(b.title, 'vi') || b.id - a.id);
  const field = sort === 'created' ? 'created_at' : 'updated_at';
  return arr.sort((a, b) => a[field] === b[field] ? b.id - a.id : a[field] > b[field] ? -1 : 1);
}
