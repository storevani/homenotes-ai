// Shared Block Editor configuration (Tiptap v3 + @tiptap/markdown).
//
// This module is React-free on purpose: the BlockEditor component AND the
// round-trip test script (scripts/roundtrip-test.ts, run under tsx + jsdom)
// import the exact same extension list and markdown I/O helpers, so the
// gate measures the shipped editor, not a parallel implementation.
//
// Design decisions (Robert's architecture choices):
// - Markdown stays the only storage format. The editor parses markdown
//   into ProseMirror and serializes back to markdown on save.
// - Frontmatter is preserved verbatim: the editor edits the body only;
//   the frontmatter block is stripped before parsing and re-prepended on
//   serialize, byte-identical.
// - Callout = GitHub Alert `> [!NOTE]` etc. Toggle = HTML
//   `<details><summary>`. Both are first-class nodes with custom
//   tokenizers, so they survive round-trip instead of being flattened.
// - Anything the editor cannot represent is KEPT, never silently deleted:
//   unsupported syntax is detected (detectUnsupported) and warned about;
//   KaTeX / wiki-links / raw HTML travel through the pipeline as text and
//   the round-trip test proves they are not lost.
import { Node } from '@tiptap/core';
import { Document } from '@tiptap/extension-document';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Text } from '@tiptap/extension-text';
import { Heading } from '@tiptap/extension-heading';
import { Bold } from '@tiptap/extension-bold';
import { Italic } from '@tiptap/extension-italic';
import { Strike } from '@tiptap/extension-strike';
import { Code } from '@tiptap/extension-code';
import { Link as LinkExtension } from '@tiptap/extension-link';
import { BulletList, OrderedList, ListItem } from '@tiptap/extension-list';
import { Blockquote } from '@tiptap/extension-blockquote';
import { CodeBlock } from '@tiptap/extension-code-block';
import { HorizontalRule } from '@tiptap/extension-horizontal-rule';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Image } from '@tiptap/extension-image';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableCell } from '@tiptap/extension-table-cell';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import { History } from '@tiptap/extension-history';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import { Marked } from 'marked';
import { CALLOUT_META, calloutIconDom, type CalloutType as SharedCalloutType } from './callout';

export const CALLOUT_TYPES = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as const;
export type CalloutType = (typeof CALLOUT_TYPES)[number];

const CALLOUT_RE = /^> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([^\n]*)\n((?:>.*(?:\n|$))*)/;

// GitHub Alert callout: `> [!NOTE]`, `> [!TIP]`, … — a block node whose
// body is normal block content (paragraphs, lists, …), never nested
// callouts (MVP rule: no nested callout).
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      type: { default: 'NOTE' },
      title: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },

  renderHTML({ node }) {
    // Fixed, non-editable header (icon + type label + optional title) so
    // the callout's type is visible in the editor — v0.8 showed only the
    // body, hiding both the type and the title. The header is
    // contenteditable=false, so ProseMirror's parser skips it and the
    // content hole (0) below still owns the node's content. Serialization
    // to markdown is unaffected (renderMarkdown, not renderHTML).
    const type = (node.attrs.type || 'NOTE') as SharedCalloutType;
    const meta = CALLOUT_META[type] ?? CALLOUT_META.NOTE;
    const head: any[] = [
      'div',
      { contenteditable: 'false', class: 'hn-callout-head' },
      calloutIconDom(type),
      ['span', { class: 'hn-callout-label' }, meta.label],
    ];
    if (node.attrs.title) head.push(['span', { class: 'hn-callout-title' }, node.attrs.title]);
    // The content hole (0) MUST be the only child of its parent node
    // (ProseMirror throws otherwise) — so the body lives in its own
    // wrapper div, like the Toggle's summary + content div.
    return ['div', { 'data-callout': type, class: 'hn-callout' }, head, ['div', { class: 'hn-callout-body' }, 0]];
  },

  markdownTokenName: 'callout',

  markdownTokenizer: {
    name: 'callout',
    level: 'block',
    // IMPORTANT: an explicit `start` is REQUIRED. Without it,
    // MarkdownManager generates a default start callback that calls the
    // tokenizer with a fresh lexer — and that breaks marked's inline
    // tokenization of ordinary paragraphs (verified empirically:
    // paragraph text is silently dropped). With an explicit start,
    // paragraphs parse correctly.
    start: (src: string) => src.search(/> \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/),
    tokenize(src: string, _tokens: unknown, lexer: any) {
      const m = src.match(CALLOUT_RE);
      if (!m) return undefined;
      const bodyLines = m[3].split('\n').map(l => l.replace(/^> ?/, ''));
      // Drop the trailing empty line produced by the final newline.
      while (bodyLines.length && bodyLines[bodyLines.length - 1] === '') bodyLines.pop();
      const body = bodyLines.join('\n');
      return {
        type: 'callout',
        raw: m[0],
        calloutType: m[1],
        title: m[2].trim() || null,
        tokens: body ? lexer.blockTokens(body) : [],
      };
    },
  },

  parseMarkdown(token: any, helpers: any) {
    const content = helpers.parseChildren(token.tokens || []);
    return helpers.createNode(
      'callout',
      { type: token.calloutType, title: token.title ?? null },
      content.length ? content : [{ type: 'paragraph' }],
    );
  },

  renderMarkdown(node: any, helpers: any) {
    const title = node.attrs?.title ? ` ${node.attrs.title}` : '';
    const body = helpers.renderChildren(node.content || [], '\n\n');
    const lines = body.split('\n').map((l: string) => (l ? `> ${l}` : '>'));
    return `> [!${node.attrs?.type || 'NOTE'}]${title}\n${lines.join('\n')}`;
  },
});

const DETAILS_RE = /^<details>[ \t]*\n<summary>([\s\S]*?)<\/summary>[ \t]*\n([\s\S]*?)\n<\/details>[ \t]*\n?/;

// Toggle: HTML `<details><summary>…</summary>…</details>`. The summary is
// an attribute; the body is normal block content.
export const Toggle = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      summary: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'details' }];
  },

  renderHTML({ node }) {
    // The content hole (0) must be the ONLY child of its parent node, so
    // the summary and the content live in separate wrappers.
    return ['details', {}, ['summary', {}, node.attrs.summary || ''], ['div', {}, 0]];
  },

  markdownTokenName: 'toggle',

  markdownTokenizer: {
    name: 'toggle',
    level: 'block',
    // See Callout: an explicit `start` is required, otherwise marked's
    // inline tokenization of ordinary paragraphs breaks.
    start: '<details>',
    tokenize(src: string, _tokens: unknown, lexer: any) {
      const m = src.match(DETAILS_RE);
      if (!m) return undefined;
      return {
        type: 'toggle',
        raw: m[0],
        summary: m[1].trim(),
        tokens: m[2].trim() ? lexer.blockTokens(m[2]) : [],
      };
    },
  },

  parseMarkdown(token: any, helpers: any) {
    const content = helpers.parseChildren(token.tokens || []);
    return helpers.createNode(
      'toggle',
      { summary: token.summary ?? '' },
      content.length ? content : [{ type: 'paragraph' }],
    );
  },

  renderMarkdown(node: any, helpers: any) {
    const body = helpers.renderChildren(node.content || [], '\n\n');
    return `<details>\n<summary>${node.attrs?.summary || ''}</summary>\n\n${body}\n</details>`;
  },
});

// Link: render a bare URL/email as plain text instead of expanding it to
// `[text](href)` when the href is redundant (GFM autolink). Without this,
// opening a note that contains `test@example.com` and saving it rewrites
// the source to `[test@example.com](mailto:test@example.com)` —
// semantically equivalent, but noisy and surprising. Re-parsing the bare
// text autolinks it back to the same link node, so the round-trip is exact.
//
// Note on the mechanism: marks are serialized by extracting an opening
// and a closing delimiter from renderMarkdown called with a placeholder
// text node; the real span text arrives as `ctx.meta.markText`. The
// returned string MUST contain the placeholder (via
// helpers.renderChildren) so the extractor can split opening/closing
// around it — returning the real text would make the extractor find no
// placeholder and drop the delimiters entirely.
const AppLink = LinkExtension.extend({
  renderMarkdown(node: any, helpers: any, ctx: any) {
    const href: string = node.attrs?.href ?? '';
    const title: string = node.attrs?.title ?? '';
    const markText: string | undefined = ctx?.meta?.markText;
    const placeholder: string = helpers.renderChildren(node);
    if (!title && markText !== undefined && (href === markText || href === `mailto:${markText}`)) {
      return placeholder; // bare text: no opening/closing delimiters
    }
    return title ? `[${placeholder}](${href} "${title}")` : `[${placeholder}](${href})`;
  },
});

// The exact extension list shipped in the editor. The round-trip test
// builds its MarkdownManager from this same list (via
// createBlockEditorExtensions + a fresh Marked instance per manager, so
// custom tokenizers never accumulate on a shared marked instance —
// re-registering them on every manager/editor creation corrupts parsing).
const BASE_EXTENSIONS = [
  Document,
  Paragraph,
  Text,
  Heading.configure({ levels: [1, 2, 3] }),
  Bold,
  Italic,
  Strike,
  Code,
  AppLink.configure({ openOnClick: false }),
  BulletList,
  OrderedList,
  ListItem,
  Blockquote,
  CodeBlock,
  HorizontalRule,
  HardBreak,
  Image,
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  TaskList,
  TaskItem.configure({ nested: true }),
  History.configure({ depth: 100 }),
  Callout,
  Toggle,
];

// @tiptap/markdown bundles its own nested copy of marked, whose type is
// not identical to the top-level one — cast through any. Both copies are
// marked 16.4.2, and the instance passed here is the only one used.
const freshMarked = (): any => new Marked();

// One fresh extension list per editor/manager instance. Each instance gets
// its own Marked parser so custom tokenizers (callout/toggle) are
// registered exactly once per instance.
export function createBlockEditorExtensions() {
  return [
    ...BASE_EXTENSIONS,
    Markdown.configure({ marked: freshMarked(), markedOptions: { gfm: true, breaks: false } }),
  ];
}

// Module-level list for convenience (single Editor mount in the app).
export const BLOCK_EDITOR_EXTENSIONS = createBlockEditorExtensions();

export function createMarkdownManager(): MarkdownManager {
  return new MarkdownManager({ marked: freshMarked(), extensions: createBlockEditorExtensions() });
}

// ---- Frontmatter: preserved verbatim, never edited in the block editor ----
const FRONTMATTER_RE = /^---\n[\s\S]*?\n---(?:\n|$)/;

export function splitFrontmatter(md: string): { frontmatter: string | null; body: string } {
  const m = md.match(FRONTMATTER_RE);
  if (!m) return { frontmatter: null, body: md };
  return { frontmatter: m[0].replace(/\n$/, ''), body: md.slice(m[0].length) };
}

export function joinFrontmatter(frontmatter: string | null, body: string): string {
  if (!frontmatter) return body;
  return `${frontmatter}\n\n${body.replace(/^\n+/, '')}`;
}

// Markdown -> ProseMirror JSON (frontmatter stripped, returned separately).
export function markdownToDoc(md: string): { doc: any; frontmatter: string | null } {
  const { frontmatter, body } = splitFrontmatter(md);
  const manager = createMarkdownManager();
  return { doc: manager.parse(body), frontmatter };
}

// ProseMirror JSON -> Markdown (frontmatter re-prepended verbatim).
export function docToMarkdown(doc: any, frontmatter: string | null): string {
  const manager = createMarkdownManager();
  const body = manager.serialize(doc);
  return joinFrontmatter(frontmatter, body);
}

// ---- Unsupported-syntax detection (warn, never silently delete) ----
export type UnsupportedWarning = { kind: string; detail: string };

export function detectUnsupported(md: string): UnsupportedWarning[] {
  const out: UnsupportedWarning[] = [];
  const { frontmatter, body } = splitFrontmatter(md);
  if (frontmatter) out.push({ kind: 'frontmatter', detail: 'Khối frontmatter được giữ nguyên, không sửa trong Block Editor.' });
  // NOTE (v0.8.1): <details> toggle and GitHub Alert callouts are NOT
  // listed here — they are first-class nodes now (editable summary/body
  // for toggles, editable body + visible type/title for callouts), not
  // kept-as-text syntax. Only the callout title is still source-only.
  const katexBlock = body.match(/\$\$[\s\S]*?\$\$/g);
  if (katexBlock) out.push({ kind: 'katex-block', detail: `${katexBlock.length} khối KaTeX ($$…$$) — giữ dạng text, xem lại trong Preview.` });
  const katexInline = body.replace(/\$\$[\s\S]*?\$\$/g, '').match(/\$[^$\n]+\$/g);
  if (katexInline) out.push({ kind: 'katex-inline', detail: `${katexInline.length} công thức KaTeX inline ($…$) — giữ dạng text.` });
  if (/\[\[[^\]]+\]\]/.test(body)) out.push({ kind: 'wiki-link', detail: 'Wiki-link [[…]] được giữ dạng text.' });
  if (/```mermaid/.test(body)) out.push({ kind: 'mermaid', detail: 'Khối Mermaid được giữ dạng code fence.' });
  const rawHtml = body.replace(/<details[\s\S]*?<\/details>/g, '').match(/<[a-z][^>]*>/gi);
  if (rawHtml) out.push({ kind: 'raw-html', detail: `HTML thô: ${[...new Set(rawHtml)].slice(0, 3).join(', ')} — giữ dạng text.` });
  return out;
}

// ---- Round-trip comparison (the gate) ----
// Two checks, both must pass:
// 1. Word multiset: every word (letters/digits) of the original must be
//    present in the round-tripped output with the same multiplicity, and
//    no new words may appear. This catches lost text, dropped KaTeX,
//    swallowed details, vanished wiki-links, changed attachment URLs and
//    lost table cells — regardless of formatting normalization.
// 2. Structure: parse both sides back to JSON docs and deep-compare a
//    canonical form (node types, heading levels, task checked states,
//    table shape, code languages, callout types, toggle summaries).
const ENTITY_MAP: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function extractWords(md: string): Map<string, number> {
  let s = md;
  for (const [k, v] of Object.entries(ENTITY_MAP)) s = s.split(k).join(v);
  // HTML tags are syntax, not content: `<br>` contributes no words, and a
  // `<details>` wrapper must not hide or invent content words. (Content
  // inside tags is kept — only the `<...>` markup itself is removed.)
  s = s.replace(/<[^>]*>/g, ' ');
  const words = s.match(/[\p{L}\p{N}]+/gu) || [];
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  return counts;
}

export function canonicalDoc(node: any): any {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(canonicalDoc);
  if (node.type === 'text') {
    return { t: 'text', x: (node.text || '').replace(/\s+/g, ' ').trim(), m: (node.marks || []).map((mk: any) => mk.type).sort() };
  }
  const attrs: Record<string, unknown> = {};
  for (const k of ['level', 'checked', 'language', 'type', 'summary', 'title', 'href', 'src', 'alt', 'colspan', 'rowspan', 'colwidth']) {
    if (node.attrs && node.attrs[k] !== undefined && node.attrs[k] !== null) attrs[k] = node.attrs[k];
  }
  return {
    t: node.type,
    ...(Object.keys(attrs).length ? { a: attrs } : {}),
    ...(node.content ? { c: node.content.map(canonicalDoc) } : {}),
  };
}

export type RoundTripResult = {
  wordsOk: boolean; wordsMissing: string[]; wordsExtra: string[];
  structOk: boolean; structDiff: string;
  pass: boolean;
};

export function compareRoundTrip(original: string, roundtripped: string): RoundTripResult {
  const a = extractWords(original);
  const b = extractWords(roundtripped);
  const missing: string[] = [];
  const extra: string[] = [];
  for (const [w, n] of a) {
    const m = b.get(w) ?? 0;
    if (m < n) missing.push(`${w}×${n - m}`);
  }
  for (const [w, n] of b) {
    const m = a.get(w) ?? 0;
    if (m < n) extra.push(`${w}×${n - m}`);
  }
  const wordsOk = missing.length === 0 && extra.length === 0;

  let structOk = true;
  let structDiff = '';
  try {
    const manager = createMarkdownManager();
    const docA = canonicalDoc(manager.parse(splitFrontmatter(original).body));
    const docB = canonicalDoc(manager.parse(splitFrontmatter(roundtripped).body));
    const sa = JSON.stringify(docA);
    const sb = JSON.stringify(docB);
    structOk = sa === sb;
    if (!structOk) {
      // Find the first differing position for a readable diff.
      let i = 0;
      while (i < Math.min(sa.length, sb.length) && sa[i] === sb[i]) i++;
      structDiff = `khác tại ký tự ${i}: gốc=…${sa.slice(Math.max(0, i - 80), i + 120)}… vs sau=…${sb.slice(Math.max(0, i - 80), i + 120)}…`;
    }
  } catch (e: any) {
    structOk = false;
    structDiff = `lỗi parse khi so sánh cấu trúc: ${e.message}`;
  }

  return { wordsOk, wordsMissing: missing, wordsExtra: extra, structOk, structDiff, pass: wordsOk && structOk };
}
