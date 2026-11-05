// Block Editor round-trip gate — scripts/roundtrip-test.ts
//
// Measures whether Markdown survives Markdown -> Block Editor -> Markdown
// WITHOUT losing content, using the EXACT shipped editor config
// (client/src/lib/blockEditor.ts). Two pipelines per input:
//   1. manager: MarkdownManager.parse -> serialize (pure markdown layer)
//   2. editor:  a real Tiptap Editor under jsdom, setContent(markdown) ->
//      getMarkdown() (includes ProseMirror schema normalization)
//
// Corpus: synthetic fixtures + every live note from a COPY of real data
// (never the production DB). The copy is made by the caller:
//   cp -a /tmp/hn-mig-data /tmp/hn-rt-data   (db + -wal + -shm + attachments)
// and passed as --data-dir.
//
// PASS criteria (SURVEY.md §5): words check 100% (no lost/extra words)
// AND structure check (same canonical doc). Any FAIL blocks integration.
//
// Usage:
//   npx tsx scripts/roundtrip-test.ts [--data-dir /tmp/hn-rt-data] [--fixtures-only]
import { JSDOM } from 'jsdom';

// jsdom globals MUST be installed before @tiptap/core is imported.
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost/' });
const g = globalThis as any;
g.window = dom.window;
g.document = dom.window.document;
// Node 24 exposes a getter-only global `navigator`; override it.
Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true });
g.HTMLElement = dom.window.HTMLElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.Text = dom.window.Text;
g.Range = dom.window.Range;
g.MutationObserver = dom.window.MutationObserver;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.getSelection = () => dom.window.getSelection();
g.requestAnimationFrame = (cb: any) => setTimeout(cb, 0);
g.cancelAnimationFrame = (id: any) => clearTimeout(id);
g.DOMParser = dom.window.DOMParser;
g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

const { BLOCK_EDITOR_EXTENSIONS, markdownToDoc, docToMarkdown, compareRoundTrip, splitFrontmatter, joinFrontmatter } =
  await import('../client/src/lib/blockEditor.ts');
const { Editor } = await import('@tiptap/core');
const { DatabaseSync } = await import('node:sqlite');
const { readFileSync } = await import('node:fs');

const args = process.argv.slice(2);
const dataDir = (args[args.indexOf('--data-dir') + 1] || '').replace(/\/$/, '');
const fixturesOnly = args.includes('--fixtures-only');

type Fixture = { name: string; md: string };

const FIXTURES: Fixture[] = [
  { name: 'headings', md: '# Tiêu đề 1\n\n## Tiêu đề 2\n\n### Tiêu đề 3\n\nĐoạn văn thường.' },
  { name: 'emphasis', md: 'Chữ **in đậm**, *in nghiêng*, ***cả hai***, ~~gạch ngang~~ và `code inline`.' },
  { name: 'link-image', md: 'Xem [Traefik docs](https://doc.traefik.io/traefik/) và ảnh ![sơ đồ](https://example.com/so-do.png "Sơ đồ mạng").' },
  { name: 'gfm-table', md: '| Host | IP | RAM |\n| ---- | --- | --- |\n| codex222 | 192.168.99.222 | 6 GB |\n| docker220 | 192.168.99.220 | 8 GB |' },
  { name: 'nested-task-list', md: '- [x] Cài đặt Proxmox\n- [ ] Bật backup tự động\n  - [x] Cấu hình storage\n  - [ ] Kiểm tra restore\n- [ ] Việc thường' },
  { name: 'code-fence', md: '```bash\nssh root@192.168.99.222\nsystemctl status crowdsec\n```\n\n```python\ndef hello():\n    return "xin chào"\n```' },
  { name: 'mermaid-fence', md: '```mermaid\ngraph TD; A[Start] --> B[Backup]; B --> C[Verify];\n```' },
  { name: 'katex-inline', md: 'Công thức $E = mc^2$ và $\\frac{a}{b}$ trong câu.' },
  { name: 'katex-block', md: 'Khối công thức:\n\n$$\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}$$' },
  { name: 'nested-blockquote', md: '> Blockquote cấp 1.\n> > Cấp 2 của quote.\n> > > Cấp 3.' },
  { name: 'hr', md: 'Đoạn trước.\n\n---\n\nĐoạn sau.' },
  { name: 'nested-list-3-levels', md: '- Cấp 1a\n  - Cấp 2a\n    - Cấp 3a\n    - Cấp 3b\n  - Cấp 2b\n- Cấp 1b\n\n1. Số một\n2. Số hai\n   1. Số con a\n   2. Số con b' },
  { name: 'wiki-link', md: 'Xem [[Cấu hình mạng]] và [[Proxmox]] để biết thêm. [[Trang không tồn tại]] cũng giữ nguyên.' },
  { name: 'attachment-link', md: 'File đính kèm: [notes.txt](/api/attachments/1/download) và ảnh ![ảnh chụp](/api/attachments/2/download).' },
  { name: 'raw-html-details', md: '<details>\n<summary>Chi tiết mạng</summary>\n\nVLAN 99 cho homelab, xem [[Cấu hình mạng]] để biết thêm.\n\n- Dòng 1\n- Dòng 2\n\n</details>' },
  { name: 'raw-html-br', md: 'Dòng một<br>Dòng hai<br/>Dòng ba.' },
  { name: 'frontmatter', md: '---\ntitle: Ghi chú kỹ thuật\ntags: [homelab, proxmox]\ncreated: 2026-11-05\n---\n\n# Nội dung sau frontmatter\n\nĐoạn văn bình thường.' },
  { name: 'vietnamese', md: '# Tiếng Việt có dấu\n\nCấu hình, bảo trì, khôi phục, đồng bộ, đường dẫn /root/homenotes-ai, email test@example.com.' },
  { name: 'mixed-paragraphs', md: 'Đoạn 1 với **bold** và [link](https://example.com).\n\nĐoạn 2 tách bằng dòng trống.\n\nĐoạn 3.' },
  { name: 'callout-all-types', md: '> [!NOTE]\n> Ghi chú thường.\n\n> [!TIP]\n> Mẹo hay.\n\n> [!IMPORTANT]\n> Rất quan trọng.\n\n> [!WARNING]\n> Cảnh báo.\n\n> [!CAUTION]\n> Nguy hiểm.' },
  { name: 'callout-with-list', md: '> [!NOTE]\n> Tiêu đề callout\n>\n> - Mục 1\n> - Mục 2\n>\n> Đoạn cuối trong callout.' },
  { name: 'toggle-with-code', md: '<details>\n<summary>Xem lệnh</summary>\n\n```bash\ndocker ps\n```\n\n</details>' },
  {
    name: 'kitchen-sink',
    md: `# Ghi chú kỹ thuật — Proxmox

> [!NOTE]
> Đây là callout dạng GitHub Alert, phải được giữ nguyên khi round-trip.

Công thức: $E = mc^2$ và khối KaTeX:

$$\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}$$

## Bảng cấu hình

| Host | IP | RAM |
| ---- | --- | --- |
| codex222 | 192.168.99.222 | 6 GB |
| docker220 | 192.168.99.220 | 8 GB |

- [x] Cài đặt Proxmox
- [ ] Bật backup tự động
  - [x] Cấu hình storage
  - [ ] Kiểm tra restore

\`\`\`mermaid
graph TD; A[Start] --> B[Backup]; B --> C[Verify];
\`\`\`

\`\`\`bash
ssh root@192.168.99.222
systemctl status crowdsec
\`\`\`

<details>
<summary>Chi tiết mạng</summary>

VLAN 99 cho homelab, xem [[Cấu hình mạng]] để biết thêm.

</details>

Liên kết ngoài: [Traefik docs](https://doc.traefik.io/traefik/) và ảnh ![sơ đồ](/api/attachments/1/download).

> Blockquote lồng nhau:
> > Cấp 2 của quote.

---

1. Bước một
2. Bước hai
   1. Bước con a
   2. Bước con b

Tiếng Việt có dấu: cấu hình, bảo trì, khôi phục, đồng bộ.`,
  },
];

type Row = { name: string; source: string; manager: ReturnType<typeof compareRoundTrip>; editor: ReturnType<typeof compareRoundTrip>; managerOut: string; editorOut: string };

function runOne(name: string, source: string, md: string, editor: any): Row {
  // Pipeline 1 — manager only.
  const { doc, frontmatter } = markdownToDoc(md);
  const managerOut = docToMarkdown(doc, frontmatter);
  const manager = compareRoundTrip(md, managerOut);
  // Pipeline 2 — full Editor (ProseMirror normalization included).
  const { body } = splitFrontmatter(md);
  editor.commands.setContent(body, { contentType: 'markdown' });
  const editorOut = joinFrontmatter(frontmatter, editor.getMarkdown());
  const editorResult = compareRoundTrip(md, editorOut);
  return { name, source, manager, editor: editorResult, managerOut, editorOut };
}

const rows: Row[] = [];
const editor = new Editor({ element: document.createElement('div'), extensions: BLOCK_EDITOR_EXTENSIONS, content: '' });

console.log('== Synthetic fixtures ==');
for (const f of FIXTURES) {
  const row = runOne(f.name, 'fixture', f.md, editor);
  rows.push(row);
  const m = row.manager.pass ? 'PASS' : 'FAIL';
  const e = row.editor.pass ? 'PASS' : 'FAIL';
  console.log(`[${m}/${e}] ${f.name}  (manager ${m}, editor ${e})`);
  if (!row.manager.pass) {
    console.log(`   manager: missing=[${row.manager.wordsMissing.slice(0, 8).join(', ')}] extra=[${row.manager.wordsExtra.slice(0, 8).join(', ')}] structOk=${row.manager.structOk} ${row.manager.structDiff.slice(0, 200)}`);
  }
  if (!row.editor.pass) {
    console.log(`   editor:  missing=[${row.editor.wordsMissing.slice(0, 8).join(', ')}] extra=[${row.editor.wordsExtra.slice(0, 8).join(', ')}] structOk=${row.editor.structOk} ${row.editor.structDiff.slice(0, 200)}`);
  }
}

if (!fixturesOnly && dataDir) {
  console.log('\n== Real data (copy) ==');
  console.log(`data dir: ${dataDir}`);
  const db = new DatabaseSync(`${dataDir}/homenotes.db`, { readOnly: true });
  const notes = db.prepare('SELECT id, title, content FROM notes WHERE deleted_at IS NULL ORDER BY id').all() as any[];
  console.log(`notes in copy: ${notes.length}`);
  for (const n of notes) {
    const row = runOne(`note#${n.id} ${n.title}`, 'real-data', n.content, editor);
    rows.push(row);
    const m = row.manager.pass ? 'PASS' : 'FAIL';
    const e = row.editor.pass ? 'PASS' : 'FAIL';
    console.log(`[${m}/${e}] note#${n.id} "${n.title}"`);
    if (!row.manager.pass) console.log(`   manager: missing=[${row.manager.wordsMissing.slice(0, 8).join(', ')}] extra=[${row.manager.wordsExtra.slice(0, 8).join(', ')}] structOk=${row.manager.structOk} ${row.manager.structDiff.slice(0, 200)}`);
    if (!row.editor.pass) console.log(`   editor:  missing=[${row.editor.wordsMissing.slice(0, 8).join(', ')}] extra=[${row.editor.wordsExtra.slice(0, 8).join(', ')}] structOk=${row.editor.structOk} ${row.editor.structDiff.slice(0, 200)}`);
  }
  db.close();
}

editor.destroy();

const mFail = rows.filter(r => !r.manager.pass);
const eFail = rows.filter(r => !r.editor.pass);
console.log(`\n== Summary ==`);
console.log(`total: ${rows.length} | manager PASS ${rows.length - mFail.length}/${rows.length} | editor PASS ${rows.length - eFail.length}/${rows.length}`);
if (mFail.length) console.log('manager FAIL:', mFail.map(r => r.name).join(', '));
if (eFail.length) console.log('editor FAIL:', eFail.map(r => r.name).join(', '));
console.log(`GATE: ${eFail.length === 0 && mFail.length === 0 ? 'PASS — safe to integrate' : 'FAIL — DO NOT integrate'}`);
process.exit(mFail.length || eFail.length ? 1 : 0);
