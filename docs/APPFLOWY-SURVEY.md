# KHẢO SÁT: HomeNotes AI → Trải nghiệm kiểu AppFlowy (Block Editor + Slash Commands)

> Phạm vi: CHỈ khảo sát, không sửa code. Ngày khảo sát: 2026-11-05.
> Repo: `~/workspace/homenotes-ai`, phiên bản trong `package.json`: **0.7.0** (Phase E đang làm dở trên branch khác, working tree có code chưa commit — khảo sát chỉ đọc).
> Nguồn AppFlowy: trang công khai, docs, blog, bài so sánh — KHÔNG clone repo, KHÔNG đọc/copy mã nguồn AppFlowy.

---

## 1. Kiến trúc hiện tại — tóm tắt

### Stack
- Client: React 19.1.1 + TypeScript 5.9 (strict) + Vite 7 + Tailwind CSS v4, icon Lucide.
- Server: Express 4 + `node:sqlite` (WAL, `PRAGMA foreign_keys = ON`), FTS5. Không ORM.
- Không có lint script; có `typecheck`, `build`, `test:smoke` (`scripts/smoke.mjs`).
- Bundle hiện tại đã nặng: main chunk ~2,6 MB do Mermaid (cảnh báo Vite chunk > 500 kB còn tồn tại từ v0.4).

### Dữ liệu ghi chú — Markdown thuần là source of truth
- `server/src/db.ts` — `notes.content TEXT`: **Markdown thuần**, tiêu đề tách riêng cột `title`.
- `notes`: `id, notebook_id, title, content, is_pinned, is_favorite, deleted_at, created_at, updated_at, user_id` (user_id từ migration 003, v0.5).
- `notebooks`: `id, title, parent_id` — **đã có cây nhiều cấp** (sidebar render đệ quy, thu gọn từng nút, đổi tên/xóa qua menu `…`).
- `tags` + `note_tags` (N–N); `note_versions`: snapshot **toàn bộ title+content cũ** mỗi lần PUT đổi title/content (`server/src/index.ts:463`), đọc tối đa 50 bản; khôi phục version lại snapshot tiếp bản hiện tại trước khi ghi đè.
- `attachments`: file trên đĩa `DATA_DIR/attachments`, cột `stored_name/original_name/mime/size`; chèn vào markdown dạng `![tên](/api/attachments/{id}/download)` nếu là ảnh, `[tên](...)` nếu file khác; preview hậu xử lý link non-image thành attachment card (icon/tên/size/Tải xuống) — `client/src/components/MarkdownPreview.tsx`.
- `backlinks`: bảng riêng, server tự refresh khi tạo/sửa note bằng cách parse `[[...]]` theo tiêu đề (`refreshBacklinks`, `index.ts:94-101`).
- FTS5: `notes_fts` (title, content) + trigger INSERT/UPDATE/DELETE — tìm kiếm chạy trực tiếp trên markdown.
- Import: upload 1 file `.md/.txt` → tạo note mới, title = tên file, content = nguyên văn file (`index.ts:550`). Export: `.md` từng note = `# {title}\n\n{content}`; JSON tất cả; ZIP tất cả (kèm attachments từ v0.5).
- Backup Phase D: `.hnbak` mã hóa AES-256-GCM, manifest hash SHA-256 **trên chuỗi content markdown** — mọi thay đổi định dạng lưu trữ đều ảnh hưởng backup/restore.

### Editor hiện tại
- `client/src/components/Editor.tsx` (131 dòng): CodeMirror 6, `markdown()` + `closeBrackets()` + `lineWrapping`, theme sáng/tối qua Compartment. API imperative `EditorHandle`: `insertAtCursor`, `wrapSelection`, `prefixLines`, `wrapBlock` — toolbar dùng đúng API này.
- `client/src/components/MarkdownToolbar.tsx` (54 dòng): 13 nút icon (H2, bold, italic, strike, link, code, code block, bullet, numbered, checklist, table, quote, image) — đều chèn/áp cú pháp markdown vào source.
- Preview: `client/src/lib/markdown.ts` — `marked` (GFM, `breaks: true`) + DOMPurify + highlight.js + KaTeX (inline `$...$`, block `$$...$$`) + Mermaid (hậu xử lý ` ```mermaid `).
- `client/src/components/EditorPane.tsx` (207 dòng): 3 chế độ Soạn thảo / Xem trước / Chia đôi (mobile chỉ 1 pane), header có breadcrumb `notebook / tiêu đề`, tiêu đề sửa trực tiếp, notebook selector, tags, Focus Mode (giới hạn `max-w-[860px]`, Esc thoát), footer word/char count, versions, backlinks, attachments; checklist trong preview bấm được (toggle dòng `- [ ]` thứ N trong source, `App.tsx: toggleTask`).
- `client/src/App.tsx` (540 dòng): state tập trung. Auto-save debounce **1200 ms** + `saveSeq` chống ghi đè sai thứ tự + `beforeunload` warning + draft backup localStorage (chỉ đề xuất khôi phục, không tự áp; server luôn là source of truth) + retry khi online lại. Phím tắt: Ctrl/Cmd+K palette, Ctrl+S lưu, Esc thoát Focus Mode. Sidebar/note list resize kéo thả (lưu localStorage), thu gọn được.
- Phase E đang làm dở (trong working tree, chưa commit): `server/src/ai.ts`, `server/src/homelab.ts`, `client/src/components/AIPanel.tsx` (396 dòng), `HomelabView.tsx`, migration 005 (`ai_chats`, `ai_messages`, `hl_servers`, `hl_incidents`, `hl_checklists`, `hl_status`). AI panel đã có nguyên tắc "xem trước rồi mới chèn" (`insertAIResult`: append hoặc replace, `App.tsx`).

### Chưa có (so với mục tiêu AppFlowy)
- Không có block editor, slash menu, drag handle, contextual toolbar, undo/redo ngoài CodeMirror-native.
- Notes phẳng trong notebook: **không có note con** (không có `notes.parent_id`), không icon/cover cho note/notebook, không page properties ngoài created/updated/tags, không templates, không Full Width (chỉ Focus Mode 860px), breadcrumb chỉ là text `notebook / title`.
- Không có Database/Kanban/Table/Calendar; không có task properties (Status/Priority/Due Date).

### Điểm khiến chuyển sang block editor khó / cần cẩn trọng
1. **Mọi thứ hạ tầng đọc markdown trực tiếp**: FTS5, backup manifest (hash content), export, version history, `plainPreview` (strip markdown cho danh sách), `toggleTask` (đếm dòng `- [ ]`). Đổi định dạng lưu trữ = phải sửa tất cả.
2. **KaTeX + Mermaid là tính năng thật đang chạy**: KaTeX inline/block và ` ```mermaid ` đều là cú pháp markdown tùy biến — không thư viện block editor OSS nào hỗ trợ sẵn cả hai.
3. **Wiki link `[[...]]` + backlinks** chạy bằng parse tiêu đề trên chuỗi markdown — block editor cần node/link tùy biến để không làm vỡ.
4. **Attachment link `/api/attachments/{id}/download`** là cú pháp markdown thường — block editor phải giữ nguyên chuỗi này khi serialize, nếu không preview card và download gãy.
5. **Auto-save + version snapshot** gắn vào `PUT /api/notes/:id` nhận `{title, content, tags}` — block editor phải serialize về đúng chuỗi markdown trước khi gọi API này, nếu không mỗi lần gõ sẽ tạo version rác hoặc mất nội dung.
6. **Undo/redo hiện là của CodeMirror**; chuyển mode sẽ có 2 lịch sử độc lập — cần quy ước rõ.

---

## 2. Pattern AppFlowy đáng học (tóm tắt từ nguồn công khai)

AppFlowy: workspace mã nguồn mở (Flutter + Rust, AGPL-3.0), dữ liệu lưu dạng JSON documents + assets, self-host nặng (Postgres + Redis + MinIO + GoTrue). HomeNotes giữ SQLite monolith — đó là lựa chọn đơn giản hóa có chủ ý, không bắt chước hạ tầng AppFlowy.

| Pattern | Nội dung đáng học | Áp dụng cho HomeNotes |
|---|---|---|
| Block Editor | Mọi nội dung là block: paragraph, H1–H3, to-do, bullet/numbered, toggle, callout, quote, code, table, image, file, divider, sub-page, database embed. 20+ loại block. | Lấy danh mục block làm checklist MVP; không cần đủ 20+ loại ngay. |
| Slash Menu | Gõ `/` mở menu chèn block; `/ai` mở AI writer; `@` mention; `[[` tạo/liên kết sub-page; mobile dùng nút `+` thay cho `/`. | Slash `/` + `/ai`; mobile dùng nút `+` (pattern này giải quyết luôn bài toán bàn phím cảm ứng). |
| Drag handle | Hover hiện handle bên trái block, kéo thả sắp xếp; menu block: duplicate, delete, turn into, copy link. | Drag handle desktop; mobile thay bằng menu thao tác trên block (không kéo thả bằng tay). |
| Contextual toolbar | Bôi đen text → floating toolbar (bold/italic/underline/strike/code/link, Ask AI). | Bubble menu khi chọn text; tích hợp "Ask AI" vào đó (Phase E đã có AI panel). |
| Pages/Workspace | Sidebar cây nhiều cấp, icon + cover cho page, Favorites/Recent/Trash, templates, page properties (created/updated), breadcrumb, Full Width, zoom-in focus vào 1 block. | Notebook tree đã có — mở rộng thành cây pages; icon/cover/properties là cột mới (xem §5). |
| Database Views | Cùng một tập record hiển thị dạng Grid / Board (Kanban) / Calendar / Gallery; field: text, number, select, multi-select, date, checkbox, status, priority; record là 1 page đầy đủ. | Chỉ chuẩn bị kiến trúc ở đợt này (xem §4, mục Database). |
| AI | Tóm tắt, cải thiện văn bản, hỏi đáp trên nhiều page (RAG), tự điền field database; BYO key hoặc model local. | Phase E đã đi đúng hướng (Ollama local + FTS5 RAG + trích nguồn); block editor chỉ thêm điểm chạm inline (`/ai`, Ask AI trên selection). |
| Offline-first | Làm việc offline, đồng bộ khi có mạng. | HomeNotes đã có offline pill + retry auto-save + local draft backup — giữ nguyên. |

---

## 3. Đánh giá thư viện Block Editor

Phiên bản kiểm tra ngày 2026-11-05 qua npm registry (không cài đặt, không chạy thử):

| Tiêu chí | **Tiptap v3** (`@tiptap/react` + `@tiptap/markdown`) | **BlockNote 0.57.0** | **Milkdown 7.22.1 (Crepe)** | Giữ CodeMirror 6 + tự viết lớp block UI |
|---|---|---|---|---|
| Core | ProseMirror, headless, MIT. Core **3.32.2**. | ProseMirror + Tiptap 3, **MPL-2.0**. Core 0.57.0. | ProseMirror + remark, MIT. | Đã chạy ổn định trong app. |
| Markdown round-trip | `@tiptap/markdown` (MIT, song hướng, chính chủ): CommonMark + GFM — headings 1–6, bullet/ordered/**task**/nested lists, **bảng pipe cơ bản** (không merged cell); custom block qua cú pháp `:::`; màu/font-size/layout/metadata **bị drop** (ghi rõ trong docs). | **Lossy cả hai chiều, có ghi rõ trong docs**: `blocksToMarkdownLossy()` / `tryParseMarkdownToBlocks()`; parser tối thiểu CommonMark+GFM; children của block không phải list-item bị **un-nest**; style bị bỏ; custom block cần tự viết converter. Native format là JSON blocks (lossless) — muốn lossless phải đổi storage sang JSON. | **Tốt nhất**: markdown-first, mọi thao tác đi qua remark AST; serializer remark là chuẩn round-trip GFM (bảng, task list ổn định). | Hoàn hảo theo định nghĩa (không chuyển đổi gì cả) — nhưng không có WYSIWYG block. |
| KaTeX / Mermaid | Không có sẵn (extension Mathematics là **Pro — trả phí**, tránh). Cần custom node lưu TeX thô + render KaTeX trong NodeView; Mermaid giữ dạng code block `language=mermaid` → round-trip được. | Không có math block sẵn; cần custom block; code block có `language` nên Mermaid giữ được dạng fence. | Crepe có sẵn LaTeX plugin; code block bình thường. | Đã chạy (KaTeX + Mermaid trong preview). |
| Wiki link `[[...]]` / attachment link | Cần custom node/mark (dạng Mention mở rộng hoặc link với scheme riêng); làm được, có tiền lệ trong cộng đồng. | Cần custom inline content; làm được. | Cần custom remark plugin; làm được. | Đã chạy bằng parse chuỗi. |
| Hiệu năng note dài | ProseMirror render toàn bộ DOM (không virtualize). Note 30 KB đã test mượt với CodeMirror; Tiptap xử lý tốt mức này; note 100 KB+ cần test riêng. Docs Tiptap nhắc tối ưu large-doc ở bản Pro. | "Medium" theo khảo sát độc lập; docs cảnh báo markdown không diễn đạt hết block. | Medium; remark parse/serialize mỗi lần đổi. | Tốt nhất hiện tại (CodeMirror virtualize dòng). |
| Tích hợp với code hiện tại | Headless → tự build slash/bubble/drag bằng component Tailwind + Lucide sẵn có; khớp design system v0.4/v0.5; `EditorHandle` hiện tại có thể giữ nguyên interface (insert/wrap/prefix) hoặc thay bằng API Tiptap. Cần Floating UI cho menu (`@floating-ui/dom` là peer bắt buộc của menu v3). | Ship UI riêng (Mantine/ariakit/`@blocknote/shadcn` cho Tailwind) — sẽ đấu với design system hiện có; theme phải override bằng CSS var. | Crepe **phụ thuộc Vue 3** (kéo thêm 1 framework vào app React); React integration không có prop `value`/`onChange` native; phải tự cầu nối. | Không tích hợp gì thêm; nhưng mọi tính năng block phải tự viết (slash, drag, bubble) trên nền text thuần — thực chất là viết lại 1 editor. |
| Bundle (ước tính, chưa đo thật) | StarterKit ~50 KB gz (theo khảo sát độc lập); + markdown/table/task-list/image/mention/bubble ≈ +60–100 KB gz. **Bắt buộc lazy-load** bằng `React.lazy` (editor chỉ tải khi mở note). | ~120 KB full UI (theo khảo sát độc lập); core unpacked ~4,9 MB trên npm (gồm types/assets — không phải số bundle thực). | ~80–120 KB với Crepe (theo khảo sát độc lập); Bundlephobia không có số liệu cho các package Milkdown. | 0 KB thêm. |
| Mobile / touch + drag handle | contenteditable trên mobile "workable"; drag handle phải tự làm; pattern chuẩn: ẩn handle trên touch, dùng nút `+`/menu block. | Tương tự (cùng nền ProseMirror); drag handle có sẵn trên desktop, mobile vẫn cần fallback. | Tương tự; Crepe có BlockEdit. | Tốt nhất trên mobile hiện tại (đã test 360–430px). |
| Maturity / license / cộng đồng | Mature nhất: v3 stable từ 7/2025 (3.0.1), 3.32.2 hiện tại; cộng đồng lớn nhất; MIT cho toàn bộ package cần dùng; **tránh** `@tiptap-pro/*` (private registry, cần tài khoản + subscription) và Conversion REST service (trả phí). | Trẻ hơn, phát triển nhanh 2024–2026; MPL-2.0 (copyleft yếu — được dùng trong app private, nhưng phải lưu ý nghĩa vụ khi phân phối); **tránh** gói `xl-*` (AGPL-3.0 hoặc proprietary). | Mature vừa; MIT; cộng đồng nhỏ hơn Tiptap; weekly downloads ~261k `@milkdown/core` (9/2026) — thấp hơn hẳn Tiptap. | — |
| Undo/Redo | ProseMirror history có sẵn (Ctrl+Z / Ctrl+Shift+Z). | Có sẵn (history plugin). | Có sẵn. | Có sẵn của CodeMirror. |
| Collaboration (sau này) | `y-prosemirror` + `@tiptap/extension-collaboration` (Yjs). | Yjs qua Webrtc/Websocket provider. | `@milkdown/plugin-collab` + Yjs. | Không. |

### Khuyến nghị: **Tiptap v3 + `@tiptap/markdown` (phương án chính)**

Lý do quyết định, theo thứ tự:
1. **Markdown phải giữ làm định dạng lưu trữ duy nhất.** FTS5, backup `.hnbak` (hash content), export, version history đều đọc chuỗi markdown. Trong 3 ứng viên, chỉ Tiptap có serializer markdown song hướng do chính vendor duy trì, hỗ trợ đúng 2 thứ HomeNotes dùng nhiều nhất (GFM tables, task lists), và cho custom node qua `:::` để giữ KaTeX/Mermaid/wiki-link/attachment.
2. **Headless khớp design system hiện có.** HomeNotes đã có tokens, Toast/Modal/SegmentedControl, Lucide — Tiptap không ép UI, BlockNote ép UI của nó.
3. **BlockNote xây trên Tiptap** — chọn Tiptap là bỏ 1 lớp trung gian; đổi lại, BlockNote cho sẵn slash/drag/bubble đẹp hơn. Nhưng giá phải trả là markdown lossy có ghi rõ trong docs + custom block chỉ nhận inline content (callout nhiều block là bài toán cấu trúc đã được ghi nhận trong migration spec của dự án khác: callout phải flatten hoặc giả lập bằng CSS nesting).
4. **Milkdown round-trip tốt nhất nhưng Crepe kéo Vue 3 vào app React** — chi phí kiến trúc không xứng đáng khi Tiptap đã đủ tốt cho subset GFM mà HomeNotes dùng.

**Phương án dự phòng: Milkdown (Crepe)** — chỉ dùng nếu bài kiểm tra round-trip (§5) chứng minh Tiptap mất mát vượt ngưỡng cho phép trên dữ liệu thật (đặc biệt bảng phức tạp hoặc KaTeX). Khi đó chấp nhận chi phí cầu nối React–Vue và viết lại slash/drag theo plugin Milkdown.

**Không khuyến nghị: BlockNote** — chỉ chọn nếu Robert chấp nhận đổi storage sang JSON blocks (lossless) và bỏ yêu cầu markdown round-trip hoàn hảo; điều đó đồng nghĩa viết lại FTS5/export/backup/version — ngoài phạm vi và trái mục tiêu "giữ khả năng quản lý Markdown".

**Giữ CodeMirror 6** trong mọi phương án: nó trở thành **Markdown source mode** (đã có sẵn `Editor.tsx`), không xóa. Block editor và source mode chia sẻ cùng chuỗi `draft.content` trong `App.tsx`.

Packages cần cho phương án chính (đều MIT, pin cùng version 3.x mới nhất lúc triển khai):
`@tiptap/react`, `@tiptap/core`, `@tiptap/pm`, `@tiptap/starter-kit`, `@tiptap/markdown`, `@tiptap/extension-table` (+ row/cell/header — v3 gộp trong 1 package), `@tiptap/extension-task-list`, `@tiptap/extension-task-item`, `@tiptap/extension-image`, `@tiptap/extension-link`, `@tiptap/extension-mention`, `@tiptap/extension-bubble-menu`, `@tiptap/extension-placeholder`, `@floating-ui/dom`. Tự viết: slash menu (dựa trên Mention + suggestion), drag handle (ProseMirror decoration + HTML5 drag), custom nodes: math, callout, toggle, wiki-link, attachment-image/file. Ước tính tích hợp: spike round-trip 1–2 ngày, MVP block editor 1–2 tuần (1 dev/agent), custom nodes + test thêm 1 tuần.

---

## 4. Bảng tính năng — độ phức tạp + thứ tự

Độ phức tạp: S = < 1 ngày, M = 1–3 ngày, L = 3–7 ngày, XL = > 1 tuần (ước tính cho 1 agent/dev, chưa tính test trình duyệt).

### Đợt 1 — MVP Block Editor (làm trước, theo đúng yêu cầu "Block Editor + Slash Commands trước")
| # | Tính năng | Độ phức tạp | Ghi chú |
|---|---|---|---|
| 1.0 | Spike: prototype Tiptap + `@tiptap/markdown` trong route/component tách biệt + bộ test round-trip (§5) | M | **Gate bắt buộc trước khi viết MVP.** Fail gate → chuyển phương án dự phòng. |
| 1.1 | Block editor: paragraph, H1–H3, bullet/numbered/task list, quote, code block, divider, image | L | Dùng StarterKit + table/task-list/image; lazy-load. |
| 1.2 | Slash Commands `/` (heading, list, checklist, quote, code, table, image, divider, `/ai`) | M | Dựa trên Mention + suggestion; menu dùng component sẵn có. |
| 1.3 | Contextual toolbar (bubble menu) khi bôi đen: bold/italic/strike/code/link + Ask AI | S–M | `@tiptap/extension-bubble-menu`; Ask AI nối vào AIPanel Phase E. |
| 1.4 | Undo/Redo (Ctrl+Z / Ctrl+Shift+Z) + hiển thị trạng thái trong toolbar | S | ProseMirror history có sẵn; quy ước lịch sử riêng từng mode. |
| 1.5 | Markdown source mode (CodeMirror hiện tại) + toggle chế độ, giữ nguyên nội dung khi đổi mode | M | Cùng `draft.content`; toggle không được làm mất dirty state; auto-save chạy như cũ. |
| 1.6 | Drag handle desktop: kéo thả sắp xếp block; menu block: duplicate/delete/move up-down/turn into | M | Tự viết bằng ProseMirror decoration + HTML5 drag; mobile dùng menu thay cho kéo. |
| 1.7 | Toggle block + Callout block (custom node) | M | Cần quyết cú pháp serialize (xem câu hỏi §6): `:::` fence hoặc `> [!NOTE]` / `<details>`. |
| 1.8 | Math (KaTeX inline/block) + Mermaid code block qua custom node | M | Math: custom node lưu TeX thô; Mermaid: code block `language=mermaid` + render ở preview như hiện tại. |
| 1.9 | Wiki link `[[...]]` (gõ `[[` gợi ý note, click nhảy note) + giữ backlinks server | M | Custom node/mark; server `refreshBacklinks` không đổi (vẫn parse markdown). |
| 1.10 | Attachment block: ảnh (Image node, giữ nguyên URL `/api/attachments/{id}/download`), file (link → card như preview hiện tại) | M | Upload/paste/drag-drop giữ luồng `EditorPane.handleFiles`; serialize phải giữ nguyên chuỗi link. |
| 1.11 | Import/export Markdown cứng hóa: export giữ nguyên `# title` + content; import `.md` → parse qua Tiptap rồi serialize lại, báo diff nếu mất mát | M | Dùng chung bộ test round-trip; import file lạ phải qua chế độ xem trước diff. |

### Đợt 2 — Pages & Workspace
| # | Tính năng | Độ phức tạp | Ghi chú |
|---|---|---|---|
| 2.1 | Nested pages: thêm `notes.parent_note_id` (nullable, self-reference) + sidebar cây hiển thị note dưới notebook và dưới note cha + breadcrumb đầy đủ | M | Migration cộng thêm cột, không sửa dữ liệu cũ; API `PUT /api/notes/:id` nhận thêm `parent_note_id` (chặn cycle: parent không được là chính nó hoặc con cháu của nó). |
| 2.2 | Page icon + cover: cột `notes.icon TEXT` (tên icon Lucide, không dùng emoji làm icon chính theo quy tắc nhà) + `notes.cover_attachment_id` (FK attachments, nullable) | S–M | Cover upload tái dùng luồng attachment sẵn có. |
| 2.3 | Page properties hiển thị: created/updated/tags (đã có) + `properties_json` (xem §4 Database) | S | Chỉ hiển thị; chưa có UI sửa properties phức tạp. |
| 2.4 | Kéo thả sắp xếp trang trong sidebar (thay đổi parent/thứ tự) | M | Cần thêm cột `notes.sort_order INTEGER DEFAULT 0` + endpoint reorder; dùng HTML5 DnD desktop, menu "Move to" trên mobile. |
| 2.5 | Full Width mode (bỏ `max-w-[860px]` của Focus Mode) + Focus Mode hiện có | S | Toggle lưu localStorage. |
| 2.6 | Templates: bảng `note_templates` (id, title, icon, content markdown, created_at) + menu "Mới từ template" + tạo template từ note hiện tại | M | Seed 8 template theo yêu cầu: ghi chú hằng ngày, nhật ký kỹ thuật, tài liệu cấu hình Linux, checklist bảo trì server, biên bản sự cố, kế hoạch công việc, tài liệu dự án, Markdown documentation. Template lưu markdown thuần nên không phụ thuộc block editor. |

### Đợt 3 — AI trong Editor (dựa trên Phase E đã có)
| # | Tính năng | Độ phức tạp | Ghi chú |
|---|---|---|---|
| 3.1 | Ask AI trên đoạn bôi đen (từ bubble menu) + `/ai` trong slash menu | M | Nối vào `POST /api/ai/run` Phase E; kết quả hiện trong panel, user chọn Chèn/Thay thế/Bỏ qua — giữ nguyên tắc preview-before-apply. |
| 3.2 | Tóm tắt / viết lại / sửa chính tả / dịch VI–EN / giải thích lệnh Linux-Docker-Bash-code / tạo checklist từ note | S–M | Là các prompt preset trên cùng 1 endpoint AI; không cần code mới nhiều. |
| 3.3 | Chat với trang hiện tại + chat nhiều note (RAG FTS5, trích nguồn) | M | Phase E đã có khung; block editor chỉ thêm nút "Chat với trang này" trong editor. |

### Đợt sau — Database & Kanban (CHỈ chuẩn bị kiến trúc, không làm engine)
- **Không triển khai** Grid/Board/Calendar engine, filter/sort/group, formula, relation trong đợt này.
- Chuẩn bị tối thiểu, không phá schema:
  - Thêm cột `notes.properties_json TEXT NOT NULL DEFAULT '{}'` (migration 006, cùng đợt với `parent_note_id`/`icon`/`cover_attachment_id`/`sort_order`): lưu `{status, priority, due_date, ...}`. SQLite có JSON1 nên truy vấn được bằng `json_extract(properties_json, '$.status')` + index expression khi cần — đủ để sau này làm Kanban view (lọc note theo status) mà không cần bảng task riêng.
  - Quy ước: task = note có `properties_json.status` khác rỗng; Kanban sau này chỉ là 1 view đọc (group by status) trên cùng bảng notes, không tạo bảng tasks mới. Nếu sau này cần field riêng cho task (assignee, estimate…), thêm key vào JSON, không đổi schema.
  - Liên kết task ↔ ghi chú: dùng lại `[[wiki link]]` + `backlinks` đã có, không tạo bảng quan hệ mới.
  - Calendar view sau này: đọc `json_extract(properties_json, '$.due_date')`; không cần bảng lịch riêng.
- Rủi ro cần tránh: đừng tạo bảng `tasks`/`databases`/`views` riêng ngay từ đầu — sẽ sinh 2 nguồn sự thật (note vs task) và phải đồng bộ.

---

## 5. Kế hoạch chuyển đổi định dạng + rollback (quan trọng nhất)

### Nguyên tắc
1. **`notes.content` (markdown thuần) giữ làm source of truth duy nhất.** Không đổi storage sang JSON blocks.
2. **Chỉ migration cộng thêm** (nullable columns, bảng mới). Không sửa/không xóa dữ liệu cũ trong migration.
3. **Block editor là lớp hiển thị/chỉnh sửa**, không phải định dạng lưu trữ: mở note → parse markdown → ProseMirror doc; mỗi lần đổi → serialize về markdown → đưa vào pipeline auto-save hiện có (`draft.content` → `PUT /api/notes/:id`, debounce 1200 ms, `saveSeq`, version snapshot).
4. **Mọi thay đổi đều có thể quay lại** bằng 1 công tắc, không cần migrate ngược.

### Migration 006 (đề xuất, gộp 1 lần)
```sql
ALTER TABLE notes ADD COLUMN parent_note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL;
ALTER TABLE notes ADD COLUMN icon TEXT;
ALTER TABLE notes ADD COLUMN cover_attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL;
ALTER TABLE notes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN properties_json TEXT NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS note_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, icon TEXT, content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_parent ON notes(parent_note_id);
```
- Tất cả cột mới nullable hoặc có default → migration chạy trên DB cũ không mất dữ liệu, không cần backfill (trừ `sort_order` = 0).
- Chạy trong transaction; chỉ bump `user_version` khi thành công; thất bại → rollback transaction, DB giữ nguyên.

### Feature flag + rollout
- Setting mới trong bảng `settings`: `editor_mode` = `source` (mặc định) | `block`; toggle trong Settings + toggle nhanh trong editor.
- Rollout 3 nấc: (1) dev/test DB — block editor chỉ bật bằng flag; (2) per-note opt-in: mở 1 note cũ bằng block editor chỉ khi user bấm "Thử Block Editor" trên note đó, các note khác vẫn source mode; (3) sau khi gate round-trip (§ dưới) PASS trên toàn bộ dữ liệu thật (bản sao) → đổi mặc định thành `block`, source mode vẫn còn 1 click.
- **Rollback tức thì**: đổi `editor_mode` về `source` → toàn app quay lại CodeMirror; dữ liệu không cần migrate ngược vì storage vẫn là markdown. Ghi rõ trong UI: "Block Editor (beta)".

### Kiểm tra round-trip — quy trình bắt buộc trước khi bật mặc định
- Script mới `scripts/roundtrip-test.mjs` (chạy bằng Node, không cần server): dùng đúng config Tiptap sẽ ship (StarterKit + markdown + table + task-list + custom nodes) để parse markdown → serialize → so sánh.
- Corpus kiểm tra (2 lớp):
  - (a) Fixtures tổng hợp: mỗi tính năng markdown 1 file — headings 1–6, emphasis, link, image, GFM table (căn lề, cell rỗng), task list lồng nhau, code fence (kèm `mermaid`, ngôn ngữ lạ), KaTeX inline `$x$` + block `$$x$$`, blockquote lồng nhau, HR, list lồng 3 cấp, wiki link `[[...]]`, attachment link `/api/attachments/N/download` (ảnh + file), raw HTML (`<details>`, `<br>`), frontmatter, ký tự Việt có dấu, emoji trong text.
  - (b) **Bản sao dữ liệu thật**: copy file `homenotes.db` + thư mục attachments sang `/tmp` (KHÔNG bao giờ test trên DB production), chạy round-trip trên toàn bộ notes (title + content), báo cáo từng note.
- Tiêu chí PASS/FAIL (ghi rõ, không cảm tính):
  - PASS lõi (bắt buộc 100%): không mất ký tự nội dung nào; URL link/ảnh giữ nguyên; nội dung code fence giữ nguyên byte; trạng thái checkbox `- [ ]`/`- [x]` giữ nguyên; số ô bảng giữ nguyên; tiêu đề các cấp giữ nguyên.
  - Chấp nhận được (ghi vào allowlist kèm lý do, từng trường hợp): chuẩn hóa bullet `*` → `-`; khoảng trắng trong bảng pipe; bỏ `#` đóng cuối heading (`## T ##` → `## T`); dòng trống cuối file.
  - FAIL ngay (dù chỉ 1 note): mất đoạn text; KaTeX bị drop thành text rỗng; HTML `<details>` bị nuốt; wiki link biến mất; attachment link đổi URL; bảng mất cột.
- Gate: **100% corpus (b) PASS lõi** mới được đổi mặc định sang block; nếu không đạt, block editor ở lại opt-in per-note và danh sách note FAIL được hiển thị cho user (mở các note đó bằng source mode).
- Chạy lại bộ test này trong CI/kiểm thử mỗi lần đổi config Tiptap hoặc thêm custom node.

### Rollback khi migration thất bại
- Trước migration: tạo backup `.hnbak` Phase D + copy file `homenotes.db` sang vị trí an toàn (runbook trong `docs/backup-restore.md` đã có CLI restore `scripts/restore-backup.mjs`).
- Migration trong transaction: lỗi giữa chừng → SQLite rollback, `user_version` không tăng, app khởi động lại với schema cũ.
- Sau migration (trường hợp xấu phát hiện muộn): vì migration chỉ cộng cột, **không cần migrate ngược** — chỉ cần tắt flag `editor_mode` và (nếu muốn) bỏ qua các cột mới; dữ liệu cũ nguyên vẹn. Khôi phục từ `.hnbak` chỉ cần khi file DB hỏng vật lý.
- Version history là lưới an toàn cuối: mỗi lần lưu block editor đều snapshot markdown cũ (cơ chế hiện có), user khôi phục từng note từ UI "Lịch sử".

### Rủi ro lớn nhất + cách giảm thiểu
| Rủi ro | Mức | Giảm thiểu |
|---|---|---|
| **Mất mát âm thầm khi serialize lần đầu** (KaTeX/HTML/toggle/callout bị drop mà user không để ý, rồi auto-save ghi đè) | Cao | Round-trip gate 100% trên bản sao dữ liệu thật; per-note opt-in trước khi bật mặc định; version snapshot mỗi lần lưu; lần đầu mở note cũ bằng block editor thì hiện cảnh báo nếu diff phát hiện mất mát (so sánh trước/sau ở client trước khi save). |
| Toggle/callout không có cú pháp markdown chuẩn → mỗi thư viện serialize 1 kiểu, export ra ngoài không đọc được | Trung bình | Quyết cú pháp trước khi code (§6): ưu tiên `:::` fence (Tiptap-native) + custom marked extension cho preview; fallback blockquote `> [!NOTE]`. |
| ProseMirror + React 19 + Tailwind v4: xung đột CSS/event (đặc biệt NodeView React) | Trung bình | Spike sớm; dùng ReactNodeViewRenderer chính thức; không dùng `contenteditable` lồng nhau. |
| Hiệu năng note rất dài (100 KB+) | Trung bình | Giữ source mode cho note dài (ngưỡng cấu hình, vd > 150 KB tự đề xuất source mode); đo bằng test 30 KB/100 KB trong Playwright. |
| Mobile: contenteditable iOS/Android (gõ tiếng Việt, autocorrect, bàn phím) | Trung bình | Ẩn drag handle trên touch; nút `+` chèn block; test gõ tiếng Việt có dấu trên emulator 390px; giữ source mode làm lối thoát. |
| Phase E đang làm dở cùng repo | Thấp (quy trình) | Block editor làm trên branch riêng, không động vào `AIPanel.tsx`/`ai.ts` ngoài điểm nối `/ai` + bubble Ask AI; rebase sau khi Phase E merge. |

---

## 6. Câu hỏi cần Robert quyết

1. **Chấp nhận chuẩn hóa markdown ở mức nào?** Ví dụ bullet `*` → `-`, bảng pipe được căn lại — có chấp nhận làm "khác biệt cho phép" hay yêu cầu byte-identical tuyệt đối (khi đó phải chọn Milkdown hoặc giữ CodeMirror)?
2. **Cú pháp cho Toggle và Callout khi export markdown?** Lựa chọn: (a) `:::` fence (Tiptap-native, ngoài HomeNotes ít tool đọc được), (b) `> [!NOTE]` GitHub alert (đọc được ở nhiều nơi, nhưng preview cần custom render), (c) HTML `<details>` (đọc được trên GitHub, nhưng Tiptap markdown mặc định drop HTML).
3. **Có cho phép block editor tạo ra nội dung mà markdown thuần không diễn đạt được không** (vd màu chữ, căn lề, nested callout)? Nếu có → phải chấp nhận mất mát khi export; nếu không → giới hạn block chỉ trong subset GFM.
4. **Nested pages: note con nằm dưới note cha, hay giữ nguyên "note chỉ nằm trong notebook"?** Nếu làm note con thì sidebar cây sẽ sâu thêm 1 cấp; có cần drag note giữa các notebook/note cha ngay từ đầu không?
5. **Icon cho page dùng Lucide (tên icon) hay emoji?** Quy tắc nhà hiện tại: không dùng emoji làm icon chính — giữ Lucide thì cần UI chọn icon; dùng emoji thì nhanh nhưng trái quy tắc.
6. **Thứ tự: làm Block Editor MVP trước rồi mới Templates/Pages, hay làm Templates + nested pages trước (rẻ hơn, ít rủi ro hơn) để user dùng ngay trong lúc chờ block editor?**
7. **Database/Kanban: có muốn bắt đầu từ `properties_json` như đề xuất (§4) hay muốn bảng `tasks` riêng ngay từ đầu?** (Khuyến nghị: JSON, xem §4.)

---

## Nguồn tham khảo (công khai, đã tra cứu 2026-11-05)
- AppFlowy — trang sản phẩm, Play Store, blog so sánh AppFlowy vs Outline; docs "Documents" (block types, slash menu, nested pages, `/ai`); bài Railway deploy (kiến trúc self-host).
- Tiptap docs: Markdown basic usage (tiptap.dev/docs/editor/markdown), Export Markdown (CommonMark, bảng hỗ trợ: paragraphs, H1–H6, lists incl. task lists, basic pipe tables; drop: colors/font sizes/layout/metadata); npm `@tiptap/core` latest **3.32.2** (MIT); đánh giá độc lập 2026-07-24 (Tiptap 3.29.0, toàn bộ package MIT, Pro extensions cần tài khoản riêng).
- BlockNote docs: Format Interoperability (Markdown lossy cả hai chiều; parser tối thiểu CommonMark+GFM; khuyến nghị parse Markdown→HTML bằng `marked` rồi `tryParseHTMLToBlocks` nếu cần hơn subset); Export HTML (lossy); npm `@blocknote/core` latest **0.57.0** (MPL-2.0, built on Tiptap 3.31.3).
- Milkdown/Crepe: khảo sát Pinax 2026-06-15 (markdown-first qua remark, round-trip tốt nhất; Crepe ~80 KB); Strapi 5 React Markdown Editors Compared (`@milkdown/crepe` phụ thuộc Vue 3, React không có prop `value`/`onChange` native; Milkdown 7.22.1).
- Bài học migration BlockNote thực tế (dali-os spec 2026-07-31): callout đa-block là thay đổi cấu trúc; custom block chỉ nhận inline content; cần gate Phase 0.
