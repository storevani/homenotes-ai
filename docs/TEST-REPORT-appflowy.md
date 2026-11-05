# Báo cáo kiểm thử — Nâng cấp workspace kiểu AppFlowy (A→G)

Branch: `feature/appflowy-workspace` · Base: Phase D v0.6.0 (`b4b0359`) · App v0.8.0 · Schema v6
Ngày: 2026-11-05 · Test server riêng: cổng 3008, `DATA_DIR=/tmp/hn-appflowy-test-data` (không chạm server 3000 của Robert)

## Tóm tắt quyết định

| Giai đoạn | Kết quả |
|---|---|
| A. Templates | ✅ Xong — 8 mẫu seed, CRUD, tạo note từ mẫu, `{{date}}` |
| B. Nested Pages + Sidebar Tree | ✅ Xong — cây nhiều cấp, move/reorder, chặn cycle, trash/restore theo subtree |
| C. Icon + Cover | ✅ Xong — Lucide/emoji picker, cover qua attachment |
| D. Block Editor spike (Tiptap 3.32.2) | ✅ Xong — component tách biệt, chưa tích hợp |
| E. Round-trip gate | ✅ **PASS 26/26** (23 fixture tổng hợp + 3 note dữ liệu thật) |
| F. Tích hợp Block Editor | ✅ **Tích hợp** — chế độ song song với CodeMirror, mặc định `source`, opt-in từng note |
| G. Slash + Drag & Drop | ✅ Xong — slash menu, drag handle desktop, bubble menu, AI modal, import hardening |

**Quyết định tích hợp: TIẾP TỤC (gate PASS 100%).** Không mất dữ liệu trong toàn bộ kiểm thử.

## A. Templates (backend + UI)

- Migration 006 (additive-only, trong transaction): `notes.parent_note_id`, `notes.icon`, `notes.cover_attachment_id`, `notes.sort_order`, `notes.properties_json`, bảng `note_templates` + index `idx_notes_parent`.
- Seed 8 mẫu: ghi chú hằng ngày, nhật ký kỹ thuật, tài liệu cấu hình Linux, checklist bảo trì server, biên bản sự cố, kế hoạch công việc, tài liệu dự án, Markdown documentation. Placeholder `{{date}}` được điền bằng ngày hiện tại khi tạo note.
- API: `GET/POST/DELETE /api/templates`, `POST /api/notes/from-template` (kế thừa notebook của note cha, `sort_order` tự tính).
- UI: nút "Ghi chú mới" tách dropdown (note mới / trang con / từ mẫu / quản lý mẫu), modal quản lý mẫu (dùng, xóa 2 bước, lưu note hiện tại làm mẫu).

## B. Nested Pages + Sidebar Tree

- API nhận `parent_note_id` khi tạo/sửa note (validate: parent tồn tại, cùng user, chưa trash; chặn cycle bằng CTE đệ quy — parent không được là chính nó hoặc con cháu của nó, 400 khi vi phạm).
- `POST /api/notes/:id/move` (đổi parent + `before_id`/`after_id`, `sort_order` tính midpoint, renormalize 1024 khi khoảng cách < 2); `GET /api/notes/tree` (live notes, không content, giới hạn 1000); `GET /api/notes/:id/ancestors`.
- Quy tắc xóa đã chọn (ghi rõ): trash/khôi phục parent áp dụng cho **toàn bộ subtree** (kể cả trang đã trash riêng trước đó); xóa vĩnh viễn xóa toàn bộ subtree + file đính kèm. `DELETE` khi note chưa trash là no-op `{ok:true, deleted:0}` (giữ ngữ nghĩa gốc).
- Sidebar: cây PageTree dưới mỗi notebook + mục "Không notebook", thu gọn từng nút, kéo-thả desktop đổi parent/thứ tự, menu "⋯" (trang con mới / di chuyển tới…), menu "Move to" cho mobile. Breadcrumb đầy đủ `notebook / cha / … / note`. FTS5/search/trash/backlinks không vỡ khi note có parent (đã kiểm trong API suite).

## C. Icon + Cover

- `PageIcon.tsx`: map Lucide curated + emoji picker (emoji chỉ dùng làm page icon do user chọn — ngoại lệ duy nhất, không dùng làm icon hệ thống).
- Cover: upload qua luồng attachment sẵn có (không chèn link markdown), hiển thị banner ở đầu trang (hover đổi/xóa), icon nhỏ trong cây trang.
- API lưu `icon` (tối đa 32 ký tự, làm sạch) và `cover_attachment_id` (phải là attachment của chính note đó).

## D. Block Editor spike (Tiptap 3.32.2, MIT-only)

- `client/src/lib/blockEditor.ts` (không dùng React, dùng chung cho component và script test): custom node **Callout** (GitHub Alert `> [!NOTE/TIP/IMPORTANT/WARNING/CAUTION]`) và **Toggle** (`<details><summary>`), frontmatter giữ nguyên verbatim (editor chỉ sửa body), `detectUnsupported` (frontmatter, toggle, callout, KaTeX, wiki-link, mermaid, raw HTML).
- Extensions: paragraph, H1–H3, bullet/numbered/task list, quote, code block, divider, image, table, link, inline code, history (riêng `@tiptap/extension-history`, không có trong StarterKit v3).
- Bài học kỹ thuật (đã sửa trong spike, xem chi tiết trong code comment):
  - Custom block tokenizer **bắt buộc** khai báo `start` tường minh, nếu không MarkdownManager phá tokenize inline của paragraph thường.
  - Mỗi MarkdownManager/Editor cần một `Marked` instance mới — đăng ký lại tokenizer trên instance chung làm hỏng parse.
  - Inline code cần mark `Code` riêng, không thì `` `code` `` bị drop.
  - Autolink: quyết định bare-text phải dùng `ctx.meta.markText`, và chuỗi trả về phải chứa placeholder để extractor tách delimiter.
  - `<br>` serialize thành ` \n` (semantic-equivalent) khi có DOM; `details` renderHTML phải bọc content hole trong `<div>` (ProseMirror yêu cầu content hole là con duy nhất).
  - `@tiptap/react` v3 không export BubbleMenu — tự viết tay.

## E. Round-trip gate — PASS 26/26

Script: `scripts/roundtrip-test.ts` (chạy bằng tsx + jsdom; corpus + bản sao dữ liệu thật, **không bao giờ** test trên DB production).

- 23 fixture tổng hợp (headings, emphasis, link/image, GFM table, task list lồng nhau, code fence kèm mermaid, KaTeX inline/block, blockquote lồng, HR, list lồng 3 cấp, wiki link, attachment link, raw HTML details/br, frontmatter, tiếng Việt có dấu, callout đủ loại, toggle kèm code, kitchen-sink) × 2 pipeline (manager-only và full Editor dưới jsdom).
- 3 note dữ liệu thật (bản sao DB v0.6 đã migrate: "Ghi chú kỹ thuật — Proxmox", "Cấu hình mạng", "Nhật ký hàng ngày").
- Tiêu chí PASS: không mất ký tự (word-multiset), URL nguyên vẹn, code fence nguyên vẹn, checkbox giữ nguyên, số ô bảng giữ nguyên; FAIL ngay nếu mất đoạn text / KaTeX bị drop / details bị nuốt / wiki link biến mất / attachment đổi URL / bảng mất cột.
- **Kết quả: 26/26 PASS trên cả hai pipeline. Không có note FAIL. Gate cho phép tích hợp (F).**

Chạy lại sau tích hợp: `npx tsx scripts/roundtrip-test.ts --data-dir /tmp/hn-rt-data` → `total: 26 | manager PASS 26/26 | editor PASS 26/26 | GATE: PASS`.

## F. Tích hợp Block Editor (chế độ song song)

- `client/src/components/BlockEditor.tsx` (lazy-load qua `React.lazy` + Suspense — Tiptap nằm trong chunk riêng `blockEditor-*.js` ~514 KB, không vào bundle chính).
- Chế độ soạn thảo: SegmentedControl "Markdown / Khối" cạnh chế độ xem. Mặc định toàn cục `source` (localStorage `hn-editor-mode`); override từng note trong `properties_json.editor_mode` (lưu qua PUT khi đổi). Chuyển mode không mất nội dung/dirty state; auto-save + version snapshot chạy như cũ qua PUT markdown đã serialize.
- `blockKey` remount BlockEditor khi nội dung bị đổi từ bên ngoài (khôi phục version, toggle task từ preview khi đang ở block mode).
- Preview: ở block mode, checkbox task trong preview bị vô hiệu hóa logic (toggle ngay trong editor); toolbar Markdown source ẩn ở block mode.
- Import hardening (`App.importMd`): đọc file text, chạy `compareRoundTrip` qua dynamic import; nếu FAIL thì hiện `ConfirmDialog` liệt kê phần sẽ mất/thay đổi, chỉ import khi user xác nhận. Import trực tiếp khi PASS. Nội dung gốc luôn được lưu nguyên — cảnh báo chỉ nói về việc hiển thị/chuyển đổi sau này.
- CSS block editor: `client/src/index.css` (headings, task list, code, table, callout theo loại, toggle, ảnh, placeholder "Gõ / để chèn khối…"), dùng token `--hn-*`, đủ light + dark.

### Bug tìm được khi tích hợp (đã sửa, có test chứng minh)

1. **Crash `editor.commands` trên editor đã destroy (nghiêm trọng, đã sửa).** Tiptap v3 tạo editor trong render và hẹn destroy sau 1 ms nếu effect `onRender` chưa chạy kịp; với chunk lazy-load + cây render lớn, timer nổ trước effect, `commandManager` thành null, rồi effect `setContent` crash toàn app (error boundary). Sửa: `immediatelyRender: false` (editor tạo trong effect sau mount) + guard `editor.isDestroyed` trong mount effect.
2. **Stale closure trong `useEditor` (nghiêm trọng, đã sửa).** Editor chỉ tạo 1 lần nên `onUpdate` giữ `onChange` của render đầu tiên (ghi đè title mới bằng draft cũ) và `handleKeyDown` giữ `slash=null` ban đầu (phím tắt slash không bao giờ chạy). Sửa bằng latest-ref pattern (`onChangeRef`, `slashRef`, `runSlashRef`, `filteredSlashRef`).
3. **Probe AI bị SPA fallback lừa (đã sửa).** `GET /api/ai/config` trên branch chưa có endpoint trả về `index.html` với HTTP 200 → probe kết luận AI khả dụng (sai). Sửa: validate response phải là JSON object, không phải chuỗi HTML.
4. **Versions panel stale sau autosave (đã sửa).** `saveNote` không gọi `loadMeta` nên "Lịch sử (0)" dù server đã có snapshot. Sửa: `loadMeta(selected.id)` sau mỗi lần lưu thành công.
5. **Slash filter xếp Toggle trước AI (đã sửa).** Query "ai" khớp substring "details" (hint của Toggle) nên Enter chèn toggle thay vì mở AI. Sửa: xếp hạng (khớp id chính xác → label prefix → substring).
6. **Slash `/ai` không xóa chữ `/ai` (đã sửa).** Item AI mở modal nhưng để lại text `/ai`; nay `deleteSlashQuery` chạy như các item khác.

## G. Slash Commands + Drag & Drop blocks

- **Slash menu** (tự viết, không thêm dependency): gõ `/` ở đầu block → menu lọc theo query, ArrowUp/Down/Enter/Escape (xử lý trong `editorProps.handleKeyDown`, chạy trước keymap mặc định của ProseMirror). Items: H1–H3, bullet, numbered, checklist, quote, code, table 3×3, image, divider, callout, toggle, Hỏi AI. Nút "+" (mobile) chèn khối mới bên dưới.
- **Bubble menu** (tự viết): bôi đen text → bold/italic/strike/code/link (nhập URL inline) + Hỏi AI khi có.
- **Drag handle** (desktop, ẩn dưới breakpoint md và trên pointer thô): grip ở khối đang hover, kéo để di chuyển khối cấp cao nhất. Nút "+" thay thế trên mobile.
- **AI modal**: probe `GET /api/ai/config` khi mount; actions summarize/spellcheck/rewrite/translate/checklist qua `POST /api/ai/run {action, noteId}` (CSRF qua `lib/api`); kết quả preview với Chèn vào ghi chú / Thay thế vùng chọn / Sao chép / Đóng. Trên branch này endpoint chưa có → hiển thị **"AI chưa khả dụng"**, không fake kết quả. Sau rebase lên default v0.7.0 (có Phase E) modal sẽ nối endpoint thật.
- **Undo/Redo**: toolbar + `History` depth 100 (Ctrl+Z / Ctrl+Shift+Z của ProseMirror).

### Bug drag-and-drop tìm được khi test (đã sửa — từng gây hỏng dữ liệu)

7. **Drop làm hỏng nội dung note (nghiêm trọng, đã sửa).** Xử lý drop trong React `onDrop` của container chạy SAU handler mặc định của ProseMirror: ProseMirror chèn text/plain từ `dataTransfer` (chính là số vị trí block, vd "3", "25") vào điểm thả, rồi `moveBlock` tính trên vị trí đã lệch → cắt giữa từ ("Para b", "Para haia."). Sửa: (a) `dataTransfer` chỉ set custom format `application/x-homenotes-block`, không set text/plain; (b) xử lý drop trong `editorProps.handleDrop` (return true chặn default handling); (c) bỏ React `onDrop` của container (giữ `onDragOver` preventDefault để drop được phép).
8. **Di chuyển nhầm khối con (đã sửa).** `before(depth)` resolve tới paragraph con trong task item/table/callout → chèn text vào trong khối đó thay vì di chuyển khối. Sửa: helper `topLevelRange` — handle và drop target luôn resolve lên khối cấp cao nhất (depth 1).
9. **Handle nhảy khỏi con trỏ khi hover (đã sửa).** `posAtCoords` ngay trên handle (che mép trái text) resolve sang block kề → handle nhảy đi, mousedown rơi xuống editor. Sửa: bỏ qua mousemove khi target nằm trong handle (`data-drag-handle`) + đóng băng vị trí khi nhấn chuột xuống handle (`dragFreezeRef`).
10. **Ngưỡng chèn 14px mơ hồ với block ngắn (đã sửa).** H2 cao ~27px nên điểm giữa của nó chỉ cách đỉnh 13px — thả vào giữa H2 không bao giờ chèn sau nó. Sửa: dùng điểm giữa của khối (midpoint) thay vì ngưỡng cố định.

## Kết quả test (chạy lại sau mọi sửa chữa, 2026-11-05)

| Suite | Kết quả | Ghi chú |
|---|---|---|
| API A–C (`/tmp/hn-appflowy-test/api.mjs`) | **39/39 PASS** | templates, nested 3 cấp, cycle 400 ×3, move/reorder, icon, properties, trash/restore/delete subtree, FTS5, backup |
| UI A–C (`ui.mjs`, Playwright) | **12/12 PASS** | login, tạo note từ mẫu, breadcrumb, icon Lucide, cover, move dialog, drag-drop cây, không overflow 1440/768/390. 1 console 401 là `/api/me` trước login (có sẵn, vô hại) |
| Block F/G (`block.mjs`, Playwright) | **24/24 PASS** | xem §G bên dưới |
| Round-trip gate | **26/26 PASS** | 23 fixture + 3 note dữ liệu thật, cả 2 pipeline |
| Migration v0.6 → v0.8 (`verify-migration.mjs`) | **18/18 PASS** | DB thật v0.6 (3 notes, 1 version, 1 attachment, 1 backup v0.6): nội dung byte-identical, templates seed 8, backup v0.6 restore được, seeded templates không bị xóa |

### Chi tiết block.mjs 24/24

Mở block mode không ghi lại note chưa sửa (content + số version không đổi sau 3 s) · render H1/H2, task list 2 items, callout NOTE, toggle `<details>`, bảng 2 dòng dữ liệu, code block giữ `docker ps` · gõ text → autosave → quay về source mode vẫn thấy dòng đã gõ · tạo version snapshot sau sửa bằng block · sửa title ở source mode không bị block edit sau đó ghi đè (stale-closure guard) · slash menu mở với `/h2`, Enter tạo H2 · undo xóa callout vừa chèn bằng slash, redo khôi phục · AI modal hiện "AI chưa khả dụng" (endpoint chưa có, không fake) · panel Lịch sử hiện snapshot sau autosave · drag handle di chuyển đoạn xuống dưới H2 Checklist (kéo tay, thả vào text của task item) · không overflow ở 390px, nút "+" hiện, handle ẩn dưới md · dark theme bật được, không overflow 1440px.

### Lưu ý về test

- Test DB `/tmp/hn-appflowy-test-data` còn dữ liệu từ các lần chạy (note test trùng tên được xử lý bằng timestamp); `verify-migration.mjs` không idempotent — sau một lần restore thành công, server 3011 chứa user của backup (migtest) thay vì freshadmin, phải reset `/tmp/hn-fresh-data` + tạo lại admin mới chạy lại được.
- 1 console 401 trong mọi lần chạy UI là `GET /api/me` lúc chưa login (App.tsx session check) — có sẵn từ trước, không phải bug.

## Screenshots (`/tmp/hn-appflowy-test/`)

- A–C: `ui-desktop-main.png`, `ui-templates-menu.png`, `ui-from-template.png`, `ui-nested-tree.png`, `ui-icon-picker.png`, `ui-cover.png`, `ui-move-dialog.png`, `ui-mobile-390.png`
- F/G: `block-desktop.png`, `block-slash.png`, `block-ai.png`, `block-mobile-390.png`, `block-dark.png`

## Lỗi còn tồn tại / chưa làm

- Không có lỗi chức năng nào còn mở trong phạm vi A–G sau đợt test cuối. Các giới hạn đã biết từ trước vẫn giữ: TOTP secret chưa mã hóa trong SQLite, rate limit in-memory reset khi restart, Docker build chưa test (không có Docker trên Muse VM), bundle chính ~2.7 MB (Mermaid) + chunk blockEditor ~514 KB lazy-load.
- Drag handle: kéo-thả chỉ hỗ trợ chuột (desktop); mobile dùng nút "+" và menu Move to (theo thiết kế).
- AI trong editor sẽ nối endpoint thật sau khi rebase lên default v0.7.0 (Phase E) — hiện tại hiển thị đúng "AI chưa khả dụng".

## Commit

- `7ca275f` Docs: AppFlowy survey
- `36a98a1` AppFlowy A+B backend: migration 006, templates API, tree/move/subtree trash, backup v6
- `d1e3433` AppFlowy A+B+C frontend: PageTree drag-drop, templates modal, icon/cover, breadcrumb; backup v6 backward-compat fix
- `467782e` AppFlowy D+E spike: Tiptap 3.32.2 block editor config, round-trip script + gate PASS 26/26
- `6e8f129` AppFlowy F+G: integrate Block Editor (parallel mode, slash, drag-drop, AI modal) — wiring + CSS + History ext + test report + 10 bug fixes found while testing (xem §F/§G)

## Rebase (đã làm 2026-11-05)

- Branch base trên Phase D v0.6.0 đã rebase thành công lên default mới `e10a9ff` (v0.7.0, đã merge Phase D+E). Branch `feature/appflowy-workspace` giờ ở `459a14f`, 5 commit: `5e7c71e` (survey) → `51a75ef` (A+B backend) → `8b7594b` (A+B+C frontend) → `87bda4c` (D+E spike) → `459a14f` (F+G).
- Conflict đã resolve (giữ cả hai phía khi cả hai đều là tính năng thật, không chọn một bên):
  - `package.json`: version 0.8.0 (AppFlowy, cao hơn 0.7.0 của Phase E).
  - `server/src/db.ts`: hợp nhất migration 005 (Phase E: ai_chats/ai_messages/hl_*) + migration 006 (AppFlowy); `migrate()` chạy cả hai — 005 theo version `< 5`, 006 theo column `parent_note_id` còn thiếu, `user_version = max(cur, 6)`.
  - `server/src/backup.ts`: `CURRENT_SCHEMA_VERSION` 6, `APP_VERSION` 0.8.0; backup payload + manifest counts + `AUTO_INCREMENT_TABLES` + restore chứa **cả** bảng Phase E **và** `note_templates`; `verifyPayload` bỏ qua count key mà manifest cũ không có; restore chỉ xóa `note_templates` khi backup có key `templates` (fix d1e3433 suýt bị auto-merge làm mất — đã khôi phục thủ công).
  - `server/src/index.ts`: auto-merge sạch (endpoint templates/tree/move + endpoint AI/Homelab đều còn).
  - `client/src/App.tsx`: giữ cả hai bộ props ở Sidebar (Phase E: `onOpenAI/onOpenHomelab/mainView/onGoNotes`; AppFlowy: `treeNotes/onSelectNote/onMoveNote/onCreateChildNote/templates/onCreateFromTemplate/onOpenTemplates`) và EditorPane (Phase E: `onOpenAI`; AppFlowy: `ancestors/onChangeIcon/onSetCover/onClearCover/onSaveAsTemplate`); cộng thêm `editorMode/onSetEditorMode/blockKey` ở commit F+G.
  - `client/src/components/Sidebar.tsx`: giữ cả hai bộ props + nav AI Assistant/Homelab + PageTree/templates; badge version v0.8.
  - `client/src/components/EditorPane.tsx`: giữ cả hai bộ props (Phase E: `onOpenAI` + icon `Sparkles` + nút AI Assistant; AppFlowy: icon/cover/breadcrumb/editorMode/blockKey).
  - `scripts/test-phase-e.mjs`: assertion health version 0.7.0 → 0.8.0 (app đã lên 0.8.0 theo AppFlowy, script cũ mới hết hạn).
- Kiểm chứng lại sau rebase (server 3008 build mới, DATA_DIR reset mới để tránh DB test cũ thiếu bảng Phase E — DB test cũ được migrate bởi build tiền-rebase có `user_version` 6 nhưng chưa từng chạy migration 005; DB production không bị ảnh hưởng vì branch này chưa bao giờ deploy):
  - typecheck PASS, build PASS (~23 s), chunk `BlockEditor-*.js` lazy-load còn nguyên.
  - API A–C: **39/39 PASS**; UI A–C: **12/12 PASS**; Block F/G: **24/24 PASS** (assertion AI đổi theo thực tế mới: modal hiện các action Phase E thật — "Tóm tắt ghi chú" — thay vì "AI chưa khả dụng"; không click action vì chưa có Ollama chạy).
  - Round-trip gate: **26/26 PASS** (23 fixture + 3 note dữ liệu thật).
  - Migration v0.6 → 0.8: **18/18 PASS** — DB v0.6 gốc migrate đúng đường mới (005 rồi 006), có đủ bảng Phase E + `note_templates`, `user_version` 6.
  - Phase E API: **58/58 PASS** (kể cả "encrypted backup counts include Phase E tables").
  - Phase C regression: **PASS** — `scripts/run-phase-c-tests.sh` → `ALL PHASE-C TESTS PASS` (Flow A + rate + enforce + mig lên `user_version` 6 với đủ 9 bảng Phase D+E+AppFlowy + smoke). Lưu ý: hai lần chạy đầu fail giả do server mồ côi cổng 3102 từ lần chạy trước (test spawn child server nhưng `process.exit` không kill child; health check trả lời bởi server cũ trong khi server mới đang migrate) — đã kill đúng PID 15438 rồi chạy lại thì PASS; không phải lỗi app.
- Push: chỉ push branch `feature/appflowy-workspace`, KHÔNG merge vào default, KHÔNG deploy docker220.
