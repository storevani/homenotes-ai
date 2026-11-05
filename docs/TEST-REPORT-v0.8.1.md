# Báo cáo kiểm thử — HomeNotes AI v0.8.1 (polish trên nền v0.8.0)

Branch: `feature/appflowy-workspace` · App v0.8.1 · Schema v6 (không migration mới)
Ngày: 2026-11-05 · Test server riêng: cổng 3009, `DATA_DIR=/tmp/hn-v081-test-data` (tài khoản test `probe`; không chạm server 3000 của Robert, vẫn chạy v0.7.0)
Test scripts + screenshots: `/tmp/hn-v081-test/` (không commit test tạm). Playwright lấy từ `/tmp/hn-browser-test`.

## Tóm tắt

| Mục | Kết quả |
|---|---|
| 1. Dropdown Templates trong suốt | ✅ Sửa triệt để — portal + nền đặc, Light/Dark, desktop/mobile |
| 2. Toggle / Callout trong Block Editor + Preview | ✅ Alert render thành callout, Toggle mở/đóng + sửa được summary |
| 3. Slash Commands | ✅ Đủ 9 lệnh, `/todo` có alias, không mở trong code, menu lật khi gần mép |
| 4. Mobile UX | ✅ Banner 1 dòng, toolbar cuộn ngang, không tràn 360/390/430, caret không bị bàn phím che |
| 5. Bảo toàn dữ liệu (round-trip nhiều vòng) | ✅ **2 vòng 24/24, 5 vòng 24/24, dữ liệu thật 36/36** — cả hai pipeline |
| 6. Lưu dữ liệu | ✅ Flush khi rời note, auto-save/reload, version restore, offline, Nested Pages, backup restore 18/18 |

**Kết luận: đủ điều kiện push branch `feature/appflowy-workspace` (không merge, không deploy).** Không mất nội dung trong toàn bộ kiểm thử.

## 1. Dropdown Templates trong suốt

**Nguyên nhân (đo được, không đoán):** menu v0.8 là `absolute` trong sidebar cuộn (`overflow-y-auto`) và dùng animation fade-in opacity 200ms bắt đầu ở opacity 0. Probe đo: t≈0ms opacity 0; 60ms 0.98; 120ms 1. Ảnh chụp test v0.8 (`/tmp/hn-appflowy-test/ui-templates-menu.png`) chụp ngay sau khi menu mount nên bắt đúng lúc fade đang chạy — chữ sidebar lộ qua. Trạng thái ổn định vốn đã đặc.

**Sửa:** `client/src/components/MenuPopover.tsx` (mới) — portal ra `document.body`, `position: fixed`, `bg-surface` đặc + border + shadow ngay từ frame đầu; lật lên trên khi không đủ chỗ bên dưới, kẹp trong viewport, cuộn nội bộ khi cao; đóng khi click ngoài (backdrop trong suốt), Esc, resize, hoặc scroll làm anchor dịch >2px. Animation vào `.anim-menu-in` chỉ dùng `translate` (không đè `transform` của Tailwind như fade cũ — fade cũ cũng từng làm lệch `-translate-x-1/2` của bubble menu và toast, nay cả hai đã đổi sang animation mới). Chuyển sang MenuPopover: menu "Mới" ở Sidebar, menu "…" của notebook / PageTree / EditorPane, IconPicker. Trigger có `aria-haspopup`/`aria-expanded`, item có `role="menuitem"`.

**Kiểm chứng** (`verify-dropdown.mjs`, Playwright): opacity 1 ở t=50ms; nền Light `rgb(255,255,255)`, Dark `rgb(29,31,36)` + border `rgb(43,45,51)`; `position: fixed`, z-50, parent là `document.body`; đóng khi click ngoài, Esc, và cuộn sidebar thật; mở đúng ở dark mode sau khi sửa handler scroll.

**Screenshot trước/sau:**
- Trước (v0.8, bắt lúc fade): `/tmp/hn-appflowy-test/ui-templates-menu.png` (+ `dd-before-light.png`, `dd-t0.png`, `dd-t250.png` trong `/tmp/hn-v081-test/`)
- Sau: `/tmp/hn-v081-test/dd-after-light.png`, `/tmp/hn-v081-test/dd-after-dark.png` (menu đặc, đọc được, không chồng nội dung)
- Bản copy cho Robert: `~/workspace/your_files/homenotes-test/v081/dd-after-light.png`, `dd-after-dark.png`

## 2. Toggle / Callout trong Block Editor + Preview

**Lỗi cũ:** `[!NOTE]`/`[!WARNING]`/`[!TIP]` hiện thô trong blockquote ở Preview; `<details>` render đóng mặc định và không mở được bằng click trong ProseMirror (nội dung toggle vừa ẩn vừa không sửa được ở chế độ Block).

**Sửa:**
- Preview: `transformAlerts()` (`client/src/lib/markdown.ts`) biến `> [!TYPE]` thành thẻ callout `.hn-alert` (icon SVG + nhãn + tiêu đề, màu theo loại NOTE/TIP/IMPORTANT/WARNING/CAUTION), bỏ qua fenced code, chỉ 5 loại hợp lệ viết hoa. Metadata dùng chung ở `client/src/lib/callout.ts`. CSS `.hn-alert` + `.prose details` trong `client/src/index.css`.
- Block Editor: Callout `renderHTML` có header cố định (icon + nhãn loại + tiêu đề) trên phần thân; sửa crash `RangeError: Content hole must be the only child` bằng cách bọc hole trong `.hn-callout-body` riêng. Toggle có NodeView riêng trong `BlockEditor.tsx` (nút mở/đóng + ô sửa summary, mở mặc định) — node và markdown I/O không đổi nên gate round-trip vẫn đo cùng một thứ.
- `detectUnsupported` không còn cảnh báo toggle/callout (giờ là node hạng nhất; chỉ tiêu đề callout vẫn sửa ở source mode). Note-list preview lược bỏ marker `[!TYPE]` và thẻ `<details>`/`<summary>`.

**Kiểm chứng** (`verify-item2.mjs`, `check-banner.mjs`): round-trip gate 23/23 PASS; Preview 0 marker thô, 3 alert có SVG, details mở được bằng click; Block Editor hiện header Note/Warning/Tip có SVG, đóng/mở toggle được, sửa summary round-trip byte-identical cho phần còn lại của note; banner không hiện với note chỉ có callout/toggle. Screenshot: `/tmp/hn-v081-test/preview-after.png`, `preview-after-open.png`, `block-after.png`.

## 3. Slash Commands

**Sửa** (`client/src/components/BlockEditor.tsx`, `client/src/lib/blockEditor.ts`):
- `SlashItem` thêm `aliases`; `task` có `['todo', 'checklist']` (trước đây `/todo` không khớp gì — score −1); thêm `bullet: list`, `ordered: list/numbered`, `quote: blockquote`, `code: codeblock/fence`, `callout: note/alert`, `toggle: details/collapse`, `image: img`, `divider: hr`.
- `updateSlash` không mở menu khi con trỏ có `code` mark (inline code); code fence đã bị chặn bởi check paragraph trước đó.
- Menu lật lên trên caret khi không đủ chỗ bên dưới (đo chiều cao thật sau mount qua `slashMenuRef` + `useLayoutEffect`), kẹp viewport, cuộn nội bộ tối đa 480px.

**Kiểm chứng** (`verify-slash.mjs`, `verify-flip.mjs`): `/h1 /h2 /h3 /todo /table /code /quote /callout /toggle` đều tạo đúng block, không sót ký tự slash; `/todo` hiện "Checklist"; mũi tên chọn item thứ 3 ("Danh sách"), Esc đóng, click chuột chọn h3; `/h2` trong code block và inline code không mở menu; ở cuối note 25 đoạn, menu lật lên trên caret (menu 340–820, caret 826–846, viewport 900, 14 item). Screenshot: `/tmp/hn-v081-test/slash-a.png`, `slash-flip.png`.

## 4. Mobile UX

**Sửa** (`client/src/components/BlockEditor.tsx`, `client/src/components/Editor.tsx`):
- Banner cảnh báo thu gọn còn 1 dòng (icon + tóm tắt hoặc "`N` nội dung…") + nút "Chi tiết" / "Thu gọn" (`aria-expanded`) mở rộng danh sách đầy đủ.
- Toolbar Block Editor thêm `scrollbar-none` + nút `shrink-0` (khớp MarkdownToolbar).
- Bàn phím ảo: listener `visualViewport` resize cuộn caret vào tầm nhìn khi viewport thu lại (CodeMirror `scrollIntoView`, ProseMirror `tr.scrollIntoView`, chỉ khi editor đang focus). Viewport meta đã có `interactive-widget=resizes-content`.

**Kiểm chứng** (`verify-mobile.mjs`, `check-toolbar.mjs`): 360/390/430px đều `scrollWidth == innerWidth` (không tràn ngang); banner thu gọn cao 34px ở 390px, bấm "Chi tiết" hiện đủ 2 cảnh báo (KaTeX + wiki-link); toolbar block 695px / toolbar source 508px nội dung ở 390px, cả hai cuộn được tới 200px; chuyển Markdown → Block → Preview → Markdown giữ dòng đã gõ, server byte-identical; mô phỏng bàn phím (viewport 390×400, caret ở cuối note 20 đoạn): caret ở y 302–322 trong viewport 400px, thấy được. Screenshot: `/tmp/hn-v081-test/mobile-360.png`, `mobile-390.png`, `mobile-430.png`, `mobile-banner-collapsed.png`, `mobile-banner-expanded.png`, `mobile-keyboard.png`, `mobile-toolbar.png`.

## 5. Bảo toàn dữ liệu — round-trip nhiều vòng

**Thay đổi** (`scripts/roundtrip-test.ts`): thêm `--cycles N` (mặc định 2) — output mỗi vòng làm input vòng sau, output CUỐI so với gốc bằng cùng gate words + structure; báo vòng đầu tiên FAIL của từng pipeline. Fixture mới `v081-corpus` gộp đủ yêu cầu trong một note: heading + paragraph, bold/italic/inline code, checklist tick/chưa tick, bảng GFM, code fence có language (`bash`), Toggle details/summary, Alert NOTE + WARNING, link/ảnh/attachment, Unicode tiếng Việt. PASS nay vẫn báo các khác biệt chỉ-cú-pháp còn lại kèm ví dụ dòng đầu tiên khác nhau.

**Kết quả** (lưu tại `/tmp/hn-v081-test/roundtrip-2cycles.txt`, `roundtrip-5cycles.txt`, `roundtrip-realdata.txt`):
- 2 vòng, fixtures: **24/24 PASS** cả hai pipeline (manager + full Tiptap Editor).
- 5 vòng, fixtures: **24/24 PASS** cả hai pipeline. Độ trôi HỘI TỤ sau vòng 1 — output cuối ở 5 vòng giống hệt ở 2 vòng.
- 2 vòng, fixtures + bản sao dữ liệu thật (12 note từ server 3009): **36/36 PASS** cả hai pipeline.
- Gate: PASS — safe to integrate.

**Khác biệt chỉ-cú-pháp còn lại (gate chấp nhận — từ và cấu trúc không đổi):**
- KaTeX: backslash nhân đôi 1 lần ở vòng đầu (`\frac` → `\\frac`, `_` → `\_` trong khối `$$…$$`). Không tăng thêm ở vòng sau.
- Wiki-link: ngoặc bị escape (`[[Cấu hình mạng]]` → `\[\[Cấu hình mạng\]\]`). Không tăng thêm ở vòng sau.
- Blockquote lồng nhau: `> > Cấp 2` chuẩn hóa thành dòng `>` trống (cấu trúc doc vẫn giữ cấp lồng).
- `<br>` chuẩn hóa thành ngắt dòng thật; Toggle `</details>` và bảng GFM dịch vị trí dòng trống (dòng trống thêm/bớt ở cuối).
- Ý nghĩa: sau lần mở Block đầu tiên, source có thể khác bản gốc ở các điểm trên dù nội dung không đổi. Chưa sửa trong đợt này (ghi ở "Giới hạn còn tồn tại").

**Test UI mở-không-sửa** (`verify-viewonly.mjs`, `verify-viewonly2.mjs`): mở note corpus v0.8.1 ở Block → Preview → Source, không gõ gì, chờ quá debounce auto-save 1.2s — server byte-identical (967 ký tự), pill "Đã lưu". Banner ở chế độ Block hiện đúng 1 cảnh báo wiki-link. Lưu ý: với đúng 1 cảnh báo, banner hiện chi tiết của cảnh báo đó ("Wiki-link [[…]] được giữ dạng text.") chứ không hiện chuỗi "`N` nội dung…" — probe đầu check sai chuỗi nên báo false, đã sửa probe và xác nhận lại. Một lần đọc pill "Chưa lưu" thoáng qua khi chuyển chế độ không tái hiện ở lần chạy lại cẩn thận (pill "Đã lưu" suốt, server không đổi) — ghi nhận là trạng thái thoáng qua, không phải mất dữ liệu.

## 6. Lưu dữ liệu

### 6.1 Flush khi rời note — lỗi thật đã sửa

**Lỗi:** chuyển note hủy timer auto-save 1200ms (cleanup của effect), và bản sao localStorage 500ms có thể chưa kịp chạy — nội dung gõ ngay trước khi chuyển bị mất lặng. `selectNoteById` đã có flush từ trước, nhưng **`NoteList.onSelect` gọi `setSelected(n)` trực tiếp, bypass hoàn toàn** — và đó mới là đường click chính của người dùng. `CommandPalette` cũng có shortcut tương tự.

**Sửa** (`client/src/App.tsx`): `flushPendingSave()` — ghi đồng bộ draft vào localStorage TRƯỚC, hủy timer, rồi `await saveNote()`. Gọi ở mọi đường rời note: `selectNoteById`, `createNote`, `createChildNote`, `createFromTemplate`, `doImportMd`, `doLogout`, xác nhận logout-all / disable-2FA, `trashNote`, trash + restore-from-trash trong editor, nút "Danh sách" mobile. `NoteList.onSelect` và `CommandPalette.onSelect` nay đi qua `selectNoteById` (đồng thời lấy lại note từ server thay vì tin bản copy trong danh sách, có thể cũ). Không migration — sửa client-side; localStorage backup + banner khôi phục vẫn là lưới an toàn offline.

**Kiểm chứng** (`verify-save.mjs`, Playwright + API, server 3009):

| Test | Kết quả |
|---|---|
| A. Gõ 1 dòng rồi chuyển note sau 38ms (trước cả timer backup 500ms) | ✅ server có dòng |
| B. Auto-save (chờ 3s) + reload trang | ✅ server có dòng; editor sau reload vẫn có dòng |
| C. Lịch sử phiên bản: 3 → 4 version sau khi lưu dòng mới; khôi phục bản trước qua UI | ✅ có dòng cũ, không còn dòng mới |
| D. Offline (Playwright offline emulation): gõ khi offline | ✅ pill "Ngoại tuyến — chưa đồng bộ"; server CHƯA có dòng khi offline; có mạng lại tự lưu, pill "Đã lưu" |
| E. Gõ rồi bấm "+" tạo note mới ngay | ✅ server có dòng |

### 6.2 Nested Pages

**Kiểm chứng** (`verify-nested.mjs`, API + UI): tạo cha/con/cháu (id 16/17/18); ancestors của cháu `Cha > Con > Cháu`; move cháu về dưới cha (200, ancestors `Cha > Cháu`); chống vòng lặp qua move, qua PUT `parent_note_id`, và tự làm cha — cả ba đều 400 `cannot move a page into itself or its own descendant`; breadcrumb ở header editor hiện `Không notebook / Cha / Cháu` sau khi move.

### 6.3 Backup restore với nội dung Block Editor

**Kiểm chứng** (`verify-backup-restore.mjs`, `verify-restore-compare.mjs`): tạo backup mã hóa trên server 3009 (18 notes, 14 versions, 30116 bytes), tải `.hnbak`, restore bằng CLI (`scripts/restore-backup.mjs --force`) vào thư mục dữ liệu mới `/tmp/hn-v081-restore-data`, chạy server riêng cổng 3102, đăng nhập lại và so sánh — **18/18 note byte-identical** (title + content + parent_note_id). Note callout/toggle giữ `[!NOTE]` + `<details>`, note corpus giữ bảng GFM. Lưu ý khi test: cổng 3010 đã bị một server cũ (PID 15117, từ session trước) chiếm nên restore test dùng cổng 3102; server 3010 lạ đó không bị chạm tới.

## Kiểm thử hồi quy cuối đợt

- `npm run typecheck`: PASS (server + client).
- `npm run build`: PASS (~24–30s; chỉ còn cảnh báo chunk Mermaid ~2.6MB đã biết từ trước).
- Dự án **chưa có lint** (không có eslint config, không có script lint) — không bịa kết quả lint.
- Smoke API: login + notes + templates + backup create/download trên server 3009 đều 200/201.
- Round-trip gate cuối: 2 vòng 24/24, 5 vòng 24/24, dữ liệu thật 36/36 (xem §5).
- Secret scan trước mỗi commit: sạch (chỉ có password placeholder trong UI và password test tạm trong script test ở `/tmp`, không commit).

## Giới hạn còn tồn tại

- Tiêu đề callout vẫn chỉ sửa được ở Markdown source mode (header trong Block Editor chỉ để xem).
- Bubble menu vẫn có thể chạy khỏi mép trên viewport khi ở gần mép trên (ngoài phạm vi đợt này).
- KaTeX nhân đôi backslash 1 lần và wiki-link bị escape ngoặc ở vòng round-trip đầu (xem §5) — hội tụ, không tăng thêm, nhưng source sẽ khác bản gốc sau lần mở Block đầu tiên.
- TOTP secret vẫn chưa mã hóa trong SQLite; rate limit in-memory, reset khi restart; Docker build chưa test (Muse VM không có Docker); bundle ~2.6MB do Mermaid; bàn phím/cursor mobile chỉ kiểm chứng bằng giả lập Playwright, chưa test trên thiết bị thật; Ollama thật chưa chạy ở đâu; OpenAI-compatible chưa test với key thật; 9router không triển khai; Proxmox/K3s chưa có collector.
- Chưa merge vào default, chưa deploy docker220 — cần phê duyệt riêng.

## Commits (branch `feature/appflowy-workspace`)

| Commit | Mục |
|---|---|
| `f859e1c` | 1/6 — Dropdown Templates: portal menus |
| `4305d5a` | 2/6 — Render GitHub Alerts thành callout; Toggle sửa được trong Block Editor |
| `bd5db91` | 3/6 — Slash Commands: alias `/todo`, guard inline-code, menu lật trên caret |
| `61a02e9` | 4/6 — Mobile UX: banner thu gọn, toolbar cuộn, bàn phím |
| `04c96b2` | 5/6 — Gate round-trip nhiều vòng + corpus v0.8.1 |
| `d08f340` | 6/6 — Flush khi rời note, Nested Pages, backup restore |
| (bump 0.8.1) | package.json + `APP_VERSION` + badge sidebar, CHANGELOG, báo cáo này |
