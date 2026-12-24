# CHANGELOG — HomeNotes AI

## [Chưa đánh số] — 2026-12-24 — Dọn thùng rác
> Thêm `GET/DELETE /api/trash`; không đổi `user_version`. Xem `docs/TEST-REPORT-empty-trash.md`.
- Nút **Dọn sạch thùng rác**, xác nhận kèm số ghi chú. Chỉ xóa đúng các ghi chú đã xác nhận và còn trong thùng rác.
- Menu từng dòng trong thùng rác có **Khôi phục** và **Xóa vĩnh viễn**.
- Joplin: ghi chú đã xóa vĩnh viễn không còn báo "Thiếu bản gốc" và không bị tải về lại; bản bên Joplin nằm trong thùng rác của Joplin. Nếu ghi chú đó được sửa hoặc khôi phục bên Joplin thì vẫn báo để người dùng tự quyết định.

## [Chưa đánh số] — 2026-12-24 — Giao diện tối giản
> Chỉ thay client, không đổi API hay `user_version`. Xem `docs/UI-REDESIGN.md`.
- Bỏ thanh đầu trang. Cột trái gồm tìm kiếm, sổ, thẻ, trạng thái Joplin và Cài đặt; nhập/xuất, sao lưu, bảo mật, mẫu và AI nằm trong Cài đặt.
- Chế độ Viết hiển thị Markdown ngay trong trình soạn thảo; dòng có con trỏ hiện mã nguồn. Nội dung lưu không bị viết lại.
- Mục lục, sổ, thẻ, tệp đính kèm, lịch sử và cỡ chữ gom vào khung Chi tiết.
- Bảy chủ đề cũ thay bằng nền Sáng/Tối/Theo hệ thống và bốn màu nhấn; lựa chọn cũ tự chuyển sang màu gần nhất.

## [Chưa đánh số] — 2026-12-24 — Tăng tốc giao diện
> Không đổi `user_version`. Xem `docs/TEST-REPORT-speed.md`.
- Mở lần đầu tải 600 KB thay vì 5,6 MB; gõ ghi chú dài ở chế độ chia đôi khoảng 40 ms/phím thay vì 250 ms (CPU giả lập chậm 4 lần).
- Danh sách không còn dừng ở 200 ghi chú: cuộn để tải tiếp; lọc theo thẻ tìm trên toàn bộ ghi chú.
- Tự lưu không còn tải lại toàn bộ danh sách, cây, sổ và thẻ.

## [1.0.0] — 2026-11-09 — Stable Release
> Phiên bản ổn định 1.0.0. Toàn bộ tính năng cốt lõi hoàn tất, kiểm thử an toàn dữ liệu, bảo mật và trải nghiệm mobile PWA.
### UI & Mobile PWA
- Polish vùng an toàn (safe area insets) toàn diện: app header, mobile sidebar drawer, AI Assistant drawer/chat input, Task Center, và Toast thông báo tránh bị che bởi notch/Dynamic Island và Home Indicator bar.
- Service Worker cập nhật cache shell v6 (homenotes-shell-v6).
- Chuẩn hóa icon công cụ: sửa icon Import Markdown từ Search sang FileText, thêm icon Download cho export JSON/ZIP, dọn bỏ badge nhãn phát triển Phase D.
### Security & Reliability
- Mã hóa TOTP AES-256-GCM tại chỗ và khi backup/restore di động.
- Xác thực quyền sở hữu đa tài khoản (IDOR protection) trên toàn bộ tài nguyên note, notebook, version, task, attachment, export.
- Kiểm thử hồi quy 73/73 feature checks, hardening, ownership, migration DB cũ sang user_version=7, và 24/24 Markdown round-trip tests đạt tuyệt đối.

## [0.8.6] — 2026-11-09 — Data safety hardening
> Không đổi schema (`user_version` vẫn 7). Bảng Homelab cũ được giữ trong SQLite/backup để tương thích, nhưng UI, API và collector đã bị gỡ.
### Security
- Mã hóa `totp_secret` và `totp_pending_secret` bằng AES-256-GCM (`sk1`) với server key ngoài SQLite; migration startup mã hóa transaction toàn bộ secret plaintext cũ và vẫn giữ đăng nhập 2FA hoạt động. Backup chứa secret plaintext chỉ bên trong payload đã mã hóa, rồi mã hóa lại bằng key host đích khi restore để disaster recovery không phụ thuộc key máy nguồn.
- Thêm regression `scripts/test-ownership.mjs`: hai tài khoản, note/notebook/version/backlink/attachment/export không đọc hoặc sửa chéo; backup vẫn admin-only.
- API không tồn tại trả JSON 404 trước SPA fallback; route Homelab cũ không còn trả shell HTTP 200.
### Offline
- Cache note và draft cục bộ được scope theo user. Logout xóa cache đã đồng bộ nhưng giữ hàng đợi chưa sync, đồng thời cảnh báo trước khi đăng xuất.
- Xung đột offline có màn hình so sánh bản server/offline và ba lựa chọn rõ: giữ server, tạo bản sao offline, hoặc ghi bản offline lên revision mới nhất.
### Removed
- Gỡ Homelab UI, API, SSH collector và chunk frontend. Không xóa bảng/dữ liệu legacy để tránh migration phá hủy và giữ khả năng restore backup cũ.
### Validation
- API feature 70/70, ownership PASS, TOTP plaintext migration PASS, cross-key backup portability PASS, hardening PASS, PWA/offline PASS, Markdown round-trip 24/24, typecheck và production build PASS.

## [0.8.5] — 2026-11-06 — Responsive UI fixes
> Không migration mới (DB vẫn `user_version` 7). Xem `docs/TEST-REPORT-v0.8.5.md`.
### Fixed
- Backup restore: defer foreign-key checks đến lúc commit transaction, tránh lỗi `FOREIGN KEY constraint failed` khi note có cover attachment hoặc dữ liệu liên bảng được thay thế theo thứ tự tạm thời chưa hoàn chỉnh.
- Thêm regression suite `scripts/test-features.mjs` phủ 68 kiểm tra API: workspace/note tree, version, tag/search, import/export, attachment, AI fake, homelab, trash và backup restore.
- Drawer mobile: logo, tên ứng dụng và badge phiên bản co đúng trong 280px; tên notebook/note dài không còn tạo phần tử rộng gần 500px rồi bị cắt cưỡng bức.
- Editor mobile: action Yêu thích, Ghim, AI và Focus chuyển vào menu `…` dưới 640px, trả lại chiều rộng cho tiêu đề note.
- Laptop 1024px: khi mở note, danh sách note tạm ẩn đến breakpoint `xl`; nút “Danh sách” vẫn hiện để quay lại. Split view không còn bị ép thành hai cột khoảng 220px.
- Giữ Markdown toolbar cuộn ngang trên mobile; đây là overflow nội bộ có chủ ý, không làm document tràn ngang.
- Đồng bộ version API/backup metadata thành `0.8.5`.
- Kiểm chứng bằng Chromium/Puppeteer ở 1440×900, 1024×768, 768×1024, 390×844 và 320×700; không có document-level horizontal overflow.

## [0.8.4] — 2026-11-05 — Fix: menu "Mới" bị bẹp khi sidebar thu gọn / trong drawer mobile
> Không migration mới (DB vẫn `user_version` 6). Xem docs/TEST-REPORT-v0.8.4.md.
### Fixed — Menu "Mới" bị cắt thành dải hẹp
- Nguyên nhân 1 (đúng ảnh Robert gửi): menu "Mới" là MenuPopover duy nhất không truyền `width`, nên lấy chiều rộng từ anchor — wrapper hàng nút "Mới" chỉ rộng ~44px khi sidebar thu gọn 68px → menu rộng 43px, chữ ngắt vụn từng âm tiết. Đo được trước sửa: 43×523.5px, nhiều mục template bị cắt ngang.
- Nguyên nhân 2 (drawer mobile): cùng một `content` render hai lần (drawer + aside desktop) và chia sẻ một anchor ref — ref trỏ vào aside desktop đang ẩn (rect 0,0,0,0) nên menu trong drawer render rộng 0px ở góc trái, lại có 2 menu trùng nhau trong DOM.
- Sửa: menu "Mới" có `width={240}` tường minh; `MenuPopover` kẹp chiều rộng mặc định tối thiểu 200px khi không có `width`; anchor lấy từ sự kiện click (luôn thuộc instance đang hiển thị); tách `SidebarBody` thành component riêng có state của chính nó cho drawer và aside.
- Kiểm chứng: Playwright 10/10 PASS (desktop 1440 thu gọn/mở rộng, Light + Dark; mobile 360/390/430 trong drawer — menu 240px, không cắt chữ, không tràn ngang, đúng 1 instance; bấm "Ghi chú mới" tạo được note; "Quản lý mẫu…" mở modal) + 2/2 PASS bổ sung (IconPicker 300px; kéo-thả note vào notebook sau khi tách component vẫn đúng).

## [0.8.3] — 2026-11-05 — Fix: di chuyển note vào notebook (dropdown + kéo-thả)
> Không migration mới (DB vẫn `user_version` 6). Cả hai đường di chuyển note sang notebook khác đều im lặng không làm gì trên v0.8.2 (xem docs/TEST-REPORT-v0.8.3.md).
### Fixed — Di chuyển note vào notebook
- Nguyên nhân chung ở server: PUT `/api/notes/:id` ép `notebook_id` theo parent nên note con không đổi notebook được bằng dropdown; POST `/api/notes/:id/move` không có tham số `notebook_id` nên không thể chuyển về gốc notebook khác (modal "Gốc của notebook B" gọi endpoint này nên toast báo thành công nhưng DB không đổi); đổi notebook của parent không cascade xuống con/cháu. Nghi vấn race auto-save đã kiểm tra và bác bỏ (`saveNote` chỉ gửi title/content/tags).
- Sửa server: PUT chỉ ép notebook theo parent khi client đổi parent; khi chỉ đổi `notebook_id` thì tôn trọng nó (note con được tách về gốc notebook mới, cả subtree theo cùng). `/move` nhận thêm `notebook_id` (`null` = về "Không notebook", không gửi = giữ notebook cũ); đổi notebook thì cả subtree theo cùng, `sort_order` tính lại ở vị trí mới.
- Sửa client: `moveNote` truyền `notebook_id`; modal truyền đúng notebook đích; `dragId` của PageTree chuyển lên Sidebar dùng chung để kéo xuyên notebook; hàng thư mục notebook thành drop target (có highlight); thả trước/trong một hàng thì truyền notebook của cây đích.
- Kiểm chứng: API 13/13 PASS, UI Playwright 6/6 PASS (dropdown note gốc + note con, modal, kéo xuyên notebook + xếp đúng vị trí, thả lên thư mục notebook, gõ xong đổi notebook ngay). Chống vòng lặp vẫn 400 (PUT + /move), notebook không tồn tại → 400, vòng A→B→A đúng.
### Note
- `locator.dragTo()` của Playwright thất bại giả khi sidebar phải cuộn giữa lúc kéo; kéo bằng chuột thủ công từng bước thì PASS — giới hạn của công cụ test, không phải lỗi app.

## [0.8.2] — 2026-11-05 — Hotfix: cookie Secure làm mất phiên đăng nhập qua HTTP LAN
> Không migration mới (DB vẫn `user_version` 6). Fix lỗi production: sau khi deploy v0.8.1 lên docker220, đăng nhập xong vẫn báo "Không tạo được ghi chú: unauthorized".
### Fixed — Cookie `Secure` qua HTTP thuần
- Nguyên nhân gốc rễ (`server/src/index.ts:40`, hàm `cookies()`): cờ `Secure` được bật khi `NODE_ENV === 'production'` (Dockerfile đặt production). Trình duyệt từ chối lưu/gửi cookie `Secure` qua HTTP thuần trên origin không phải localhost → sau khi đăng nhập, trình duyệt không có cookie `hn_session` → mọi API cần đăng nhập trả 401. Test trên `127.0.0.1` không tái hiện được vì localhost được trình duyệt coi là secure context.
- Sửa: cờ `Secure` chỉ bật khi `COOKIE_SECURE === '1'` (mặc định TẮT — đúng cho deploy HTTP LAN hiện tại; khi chạy sau HTTPS/Traefik, người vận hành đặt `COOKIE_SECURE=1` trong `.env`). Không hardcode `Secure=false` vĩnh viễn. `clearCookie()` vốn không có `Secure` nên giữ nguyên; đã quét toàn repo, chỉ có đúng một chỗ đặt `Secure`.
- `.env.example` thêm `COOKIE_SECURE` kèm chú thích; `docs/deployment.md` thêm mục "Quy tắc cookie Secure".
- Tái hiện trên VM (Playwright + Chromium thật, qua hostname không phải localhost để mô phỏng IP LAN): code cũ — 0 cookie sau đăng nhập, bấm "Ghi chú mới" hiện đúng toast "Không tạo được ghi chú: unauthorized"; code mới — cookie `hn_session` được lưu, tạo ghi chú thành công, đọc lại được.
- Redeploy docker220 giữ nguyên volume `homenotes-data`: tài khoản `hunter` còn nguyên, `require_2fa = 0`.

## [0.8.1] — 2026-11-05 — Polish đợt 1 trên nền v0.8.0 (chưa merge, chưa deploy)
> Nhánh `feature/appflowy-workspace`. Không migration mới (DB vẫn `user_version` 6). Sửa lỗi UI thấy rõ (dropdown Templates trong suốt, render Toggle/Callout, Slash Commands, Mobile UX), thêm gate round-trip nhiều vòng + corpus bảo toàn dữ liệu, và sửa lỗi mất nội dung khi chuyển note (xem docs/TEST-REPORT-v0.8.1.md).
### Fixed — Templates dropdown trong suốt (mục 1)
- Nguyên nhân thật: menu `absolute` trong sidebar cuộn (`overflow-y-auto`) + animation fade-in opacity 200ms (bắt đầu ở opacity 0) — ảnh chụp test v0.8 bắt đúng lúc fade đang chạy nên chữ sidebar lộ qua. Trạng thái ổn định vốn đã đặc.
- `client/src/components/MenuPopover.tsx` (mới): portal ra `document.body`, `position: fixed`, nền `bg-surface` đặc + border + shadow ngay từ frame đầu; lật lên trên khi không đủ chỗ bên dưới, kẹp trong viewport, cuộn nội bộ khi cao; đóng khi click ngoài, Esc, resize, hoặc scroll làm anchor dịch chuyển (>2px). Animation vào chỉ dùng `translate` (`.anim-menu-in`) để không đè `transform` của các class Tailwind khác.
- Chuyển sang MenuPopover: menu "Mới" ở Sidebar, menu "…" của notebook / PageTree / EditorPane, IconPicker. Cùng animation mới cho bubble menu và toast (fade cũ từng làm lệch `-translate-x-1/2` của chúng).
- Kiểm chứng: opacity 1 ở t=50ms; nền đặc Light `rgb(255,255,255)` / Dark `rgb(29,31,36)` + border; đóng khi click ngoài / Esc / cuộn thật; desktop + mobile, cả hai theme.
### Fixed — Block Editor: Toggle + Callout (mục 2)
- Preview: `transformAlerts()` (`client/src/lib/markdown.ts`) render `> [!NOTE]`… thành thẻ callout có icon SVG + màu theo loại (NOTE/TIP/IMPORTANT/WARNING/CAUTION); `[!TYPE]` thô không còn hiện. `<details>` mở/đóng được bằng click, giữ nguyên nội dung.
- Block Editor: header callout (icon + nhãn loại + tiêu đề, không sửa được) trên phần thân; Toggle có NodeView riêng (nút mở/đóng + ô sửa summary, mở mặc định để đọc/sửa được — trước đây `<details>` gốc không mở được bằng click trong ProseMirror nên nội dung toggle vừa ẩn vừa không sửa được). Sửa crash `Content hole must be the only child` bằng cách bọc hole trong `.hn-callout-body` riêng.
- `detectUnsupported` không còn cảnh báo toggle/callout (giờ là node hạng nhất; chỉ tiêu đề callout vẫn sửa ở source mode). Note-list preview lược bỏ marker `[!TYPE]` và thẻ `<details>`/`<summary>`.
### Fixed — Slash Commands (mục 3)
- `/todo` nay có alias (`todo`, `checklist`) nên gõ `/todo` hiện "Checklist" (trước đây không khớp gì). Thêm alias: `bullet: list`, `ordered: list/numbered`, `quote: blockquote`, `code: codeblock/fence`, `callout: note/alert`, `toggle: details/collapse`, `image: img`, `divider: hr`.
- Menu Slash không mở trong code fence và inline code (đã có check paragraph; thêm guard `code` mark qua `$from.marks()`).
- Menu lật lên trên caret khi không đủ chỗ bên dưới (đo chiều cao thật sau mount), kẹp viewport, cuộn nội bộ tối đa 480px. Chọn bằng Enter / mũi tên / chuột, đóng bằng Esc; lệnh thay CHÍNH XÁC chuỗi slash đã nhập.
- Kiểm chứng: `/h1 /h2 /h3 /todo /table /code /quote /callout /toggle` đều tạo đúng block, không sót ký tự slash; `/h2` trong code block và inline code không mở menu; menu lật lên trên ở cuối note 25 đoạn.
### Fixed — Mobile UX (mục 4)
- Banner cảnh báo bảo toàn Markdown thu gọn còn 1 dòng (đo được cao 34px ở 390px) + nút "Chi tiết" / "Thu gọn" mở rộng khi cần (trước đây chiếm nửa màn hình).
- Toolbar Block Editor có `scrollbar-none` + nút `shrink-0` (khớp MarkdownToolbar): cuộn ngang mượt, không gãy hàng, không tràn trang (390px: toolbar block 695px nội dung, toolbar source 508px, cả hai cuộn được tới 200px).
- Bàn phím ảo: `visualViewport` resize → editor đang focus tự cuộn caret vào tầm nhìn (CodeMirror `scrollIntoView`, ProseMirror `tr.scrollIntoView`). Viewport meta đã có `interactive-widget=resizes-content`.
- Kiểm chứng 360/390/430px: `scrollWidth == innerWidth` (không tràn ngang); chuyển Markdown → Block → Preview → Markdown giữ nguyên nội dung, server byte-identical; caret thấy được sau khi thu viewport xuống 390×400.
### Added — Gate round-trip nhiều vòng + corpus bảo toàn dữ liệu (mục 5)
- `scripts/roundtrip-test.ts`: thêm `--cycles N` (mặc định 2) — output mỗi vòng làm input vòng sau, so sánh output CUỐI với gốc bằng cùng gate words+structure; báo vòng đầu tiên FAIL của từng pipeline. Fixture mới `v081-corpus`: heading + paragraph, bold/italic/inline code, checklist tick/chưa tick, bảng GFM, code fence có language, Toggle details/summary, Alert NOTE + WARNING, link/ảnh/attachment, Unicode tiếng Việt — tất cả trong một note.
- PASS nay vẫn báo các khác biệt chỉ-cú-pháp còn lại kèm ví dụ dòng đầu tiên khác nhau (dòng trống thêm/bớt được ghi rõ số dòng).
- Kết quả: 2 vòng 24/24 fixture PASS cả hai pipeline; 5 vòng 24/24 PASS (độ trôi hội tụ sau vòng 1 — nhân đôi backslash KaTeX và escape ngoặc wiki-link KHÔNG tăng thêm ở các vòng sau); 2 vòng trên bản sao dữ liệu thật (12 note) 36/36 PASS.
- Test UI mở note ở Block mà KHÔNG sửa gì: server byte-identical (967 ký tự), pill "Đã lưu"; banner hiện đúng 1 cảnh báo wiki-link ở chế độ Block.
### Fixed — Lưu dữ liệu: flush khi rời note (mục 6)
- Lỗi thật: chuyển note hủy timer auto-save 1200ms (cleanup của effect), và bản sao localStorage 500ms có thể chưa kịp chạy — nội dung gõ ngay trước khi chuyển bị mất lặng. `selectNoteById` đã có flush, nhưng `NoteList.onSelect` gọi `setSelected(n)` trực tiếp, bypass hoàn toàn — và đó mới là đường click chính. `CommandPalette` cũng có shortcut tương tự.
- `flushPendingSave()` (`client/src/App.tsx`): ghi đồng bộ draft vào localStorage TRƯỚC, hủy timer, rồi `await saveNote()`. Gọi ở mọi đường rời note: `selectNoteById`, `createNote`, `createChildNote`, `createFromTemplate`, `doImportMd`, `doLogout`, logout-all / disable-2FA, `trashNote`, trash + restore-from-trash trong editor, nút "Danh sách" mobile; `NoteList.onSelect` và `CommandPalette.onSelect` nay đi qua `selectNoteById`.
- Kiểm chứng: (A) gõ rồi chuyển note sau 38ms — server vẫn có dòng; (B) auto-save + reload — nội dung còn nguyên; (C) lịch sử phiên bản 3 → 4, khôi phục qua UI đúng bản cũ; (D) offline — pill "Ngoại tuyến — chưa đồng bộ", server chưa có dòng khi offline, tự lưu lại khi có mạng; (E) gõ rồi bấm "+" tạo note mới ngay — server vẫn có dòng.
- Nested Pages: tạo cha/con/cháu, ancestors `Cha > Con > Cháu`, move cháu về dưới cha (200, ancestors `Cha > Cháu`), chống vòng lặp qua move / PUT / tự làm cha đều 400; breadcrumb ở header editor hiện đúng chuỗi cha.
- Backup restore với nội dung Block: backup mã hóa của DB test (18 notes, 14 versions) restore bằng CLI vào thư mục mới, chạy server riêng — 18/18 note byte-identical (title + content + parent_note_id); note callout/toggle giữ `[!NOTE]` + `<details>`, note corpus giữ bảng GFM.
### Chưa làm (không tuyên bố xong)
- Chưa merge vào default, chưa deploy docker220. Tiêu đề callout vẫn chỉ sửa được ở Markdown source mode. Bubble menu vẫn có thể chạy khỏi mép trên viewport khi ở gần mép trên (ngoài phạm vi đợt này). KaTeX nhân đôi backslash 1 lần ở vòng round-trip đầu (`\frac` → `\\frac`) và wiki-link bị escape ngoặc (`[[` → `\[\[`) — hội tụ, không tăng thêm, gate chấp nhận vì từ + cấu trúc không đổi, nhưng source sẽ khác bản gốc sau lần mở Block đầu tiên.

## [0.8.0] — 2026-11-05 — AppFlowy workspace: Templates + Nested Pages + Icon/Cover + Block Editor (rebased lên default v0.7.0, chưa merge, chưa deploy)
> Nhánh `feature/appflowy-workspace` base Phase D v0.6.0, rebase lên default `e10a9ff` (v0.7.0, đã merge Phase D+E) sau khi A–G xong. Rebase giữ cả hai phía ở mọi conflict (xem docs/TEST-REPORT-appflowy.md §Rebase). AI trong Block Editor nay nối endpoint Phase E thật (trước rebase hiển thị "AI chưa khả dụng").
### Added — Templates + Nested Pages + Icon/Cover (migration 006, `user_version` → 6)
- Migration 006 (additive-only, trong transaction): `notes.parent_note_id` (nullable, FK notes), `notes.icon`, `notes.cover_attachment_id` (FK attachments), `notes.sort_order`, `notes.properties_json` (mặc định `'{}'`), bảng `note_templates` + index `idx_notes_parent`. Seed 8 mẫu (ghi chú hằng ngày, nhật ký kỹ thuật, tài liệu cấu hình Linux, checklist bảo trì server, biên bản sự cố, kế hoạch công việc, tài liệu dự án, Markdown documentation), placeholder `{{date}}`.
- API: `GET/POST/DELETE /api/templates`, `POST /api/notes/from-template`, `GET /api/notes/tree`, `GET /api/notes/:id/ancestors`, `POST /api/notes/:id/move` (đổi parent + before/after, chặn cycle bằng CTE đệ quy, 400 khi vi phạm). Trash/restore theo subtree (xóa cha → cả cây vào trash, khôi phục cùng nhau); xóa vĩnh viễn xóa cả subtree + file đính kèm.
- UI: Sidebar cây PageTree (thu gọn từng nút, kéo-thả desktop, menu "Move to", nút "Ghi chú mới" tách dropdown), breadcrumb `notebook / cha / … / note`, modal quản lý mẫu, IconPicker (Lucide + emoji — emoji chỉ làm page icon do user chọn), cover qua luồng attachment sẵn có.
### Added — Block Editor (Tiptap 3.32.2, MIT-only, lazy-load)
- `client/src/lib/blockEditor.ts`: custom node Callout (GitHub Alert) + Toggle (`<details>`), frontmatter giữ nguyên verbatim, `detectUnsupported` (KaTeX, wiki-link, mermaid, raw HTML). Chế độ song song với CodeMirror source mode (mặc định `source`, opt-in từng note qua `properties_json.editor_mode`), chuyển mode không mất nội dung, auto-save + version snapshot như cũ.
- Slash Commands `/` (heading, list, checklist, quote, code, table, image, divider, callout, toggle, Hỏi AI), bubble menu khi bôi đen, drag handle desktop (nút "+" trên mobile), undo/redo, AI modal nối `POST /api/ai/run` (preview trước khi chèn/thay thế, không fake khi endpoint thiếu), import `.md` có cảnh báo diff round-trip.
- Round-trip gate **PASS 26/26** (23 fixture tổng hợp + 3 note dữ liệu thật, cả hai pipeline manager + full Editor).
### Fixed (tìm được khi tích hợp/test, xem báo cáo)
- Crash `editor.commands` trên editor đã destroy do timer 1 ms của Tiptap v3 → `immediatelyRender: false` + guard `isDestroyed`. Stale closure trong `useEditor` (onChange cũ ghi đè title mới, phím tắt slash không chạy) → latest-ref pattern. Probe AI bị SPA fallback (HTML 200) lừa → validate JSON object. Versions panel stale sau autosave → `loadMeta` sau mỗi lần lưu. Drag-and-drop làm hỏng nội dung note (ProseMirror chèn text/plain vị trí block) → chỉ set custom format + xử lý trong `editorProps.handleDrop`. Drag nhầm khối con → `topLevelRange` (luôn khối cấp cao nhất). Restore backup cũ xóa mất template seed → chỉ xóa `note_templates` khi backup có key `templates`.
### Test (xem docs/TEST-REPORT-appflowy.md)
- API 39/39, UI 12/12, Block 24/24, round-trip 26/26, migration v0.6→0.8 18/18, Phase E API 58/58, Phase C regression (A + rate + enforce + mig v6 + smoke) — tất cả PASS sau rebase trên build 0.8.0.
### Chưa làm (không tuyên bố xong)
- Chưa deploy docker220, chưa merge vào default. AI thật cần Ollama (chưa cài ở đâu). Docker build chưa test (Muse VM không có Docker). TOTP secret vẫn chưa mã hóa trong SQLite; rate limit in-memory reset khi restart.

## [0.7.0] — 2026-11-05 — Phase E: AI Provider Adapter + AI Sidebar + Homelab Module (local, chưa push, chưa merge, chưa deploy)
> Nhánh `feature/phase-e-ai-homelab` tạo từ `feature/phase-d-backup` (v0.6.0) nên chứa cả Phase D. Khi merge, merge D trước rồi E fast-forward theo. AI thật CHƯA chạy với Ollama ở đâu cả — xem mục "Chưa làm".
### Added — AI (server/src/ai.ts, server/src/index.ts, client/src/components/AIPanel.tsx)
- Adapter `AIProvider` (`chat()` non-streaming + `chatStream()` async generator): `OllamaProvider` (`/api/chat`, NDJSON stream, mặc định `http://127.0.0.1:11434`, model cấu hình được, không hardcode), `OpenAICompatibleProvider` (`/chat/completions`, SSE stream, base URL + model + API key), `FakeProvider` (chỉ dùng cho test, trả lời canned theo marker `[ACTION:...]`, ghi rõ là fake). **9router KHÔNG triển khai** — Robert chưa cho phép riêng; cấu hình provider `9router` bị từ chối 400.
- API AI: `GET/POST /api/ai/config` (admin-only: provider, baseUrl, model, test; API key lưu settings `ai_openai_key_enc` mã hóa bằng khóa server, không bao giờ trả về), `POST /api/ai/test` (admin-only, gọi `/api/tags` hoặc `/models`), `POST /api/ai/run` (6 thao tác: summarize, spellcheck, rewrite, translate, checklist, log — rate limit 20 lần/10 phút/user, in-memory), `POST /api/ai/chat` (RAG + SSE khi `stream:true`), `GET/POST /api/ai/chats`, `GET/DELETE /api/ai/chats/:id`.
- RAG thật qua FTS5: `ragSearch` dùng ngữ nghĩa OR (câu hỏi tự nhiên hiếm khi khớp mọi từ) lấy top 5 note theo rank, đưa vào context dạng `[SOURCES]…[/SOURCES]` kèm tiêu đề note; mỗi câu trả lời chat đều trả `sources` (id + title) để UI trích dẫn. `/api/notes?q=` giữ ngữ nghĩa AND (keyword search). Chat history lưu trong DB theo user (bảng `ai_chats`, `ai_messages`, migration 005) để xem lại, không chỉ session.
- UI AI Sidebar (panel phải desktop, drawer full-width mobile): tab Thao tác (6 action + ô dán log cho Phân tích log), tab Chat (chế độ note hiện tại / note đã chọn / tìm FTS5), tab Lịch sử (mở/xóa hội thoại). Trước khi gửi, UI hiển thị hộp consent nêu rõ sẽ gửi nội dung nào tới provider nào (số ký tự), cảnh báo rõ khi provider là remote; kết quả có nút "Chèn vào note" (append; rewrite/spellcheck có thêm "Thay thế nội dung"), "Sao chép", "Bỏ qua" — KHÔNG tự ghi đè note. Sidebar: mục "AI Assistant" nay là nút thật (không còn disabled Coming Soon); nút Sparkles trên EditorPane mở panel.
### Added — Homelab (server/src/homelab.ts, server/src/index.ts, client/src/components/HomelabView.tsx)
- Migration 005 (`user_version` 4 → 5): bảng `ai_chats`, `ai_messages`, `hl_servers`, `hl_incidents`, `hl_checklists`, `hl_checklist_items`, `hl_status` (cache kết quả thu thập + timestamp). Backup `.hnbak` nay gồm cả bảng Phase E (verify bỏ qua counts Phase E thiếu trong backup cũ để tương thích ngược).
- API Homelab (admin-only): servers CRUD (`GET/POST /api/homelab/servers`, `PUT/DELETE /api/homelab/servers/:id`), `POST /api/homelab/servers/:id/collect` (khóa in-flight theo server), `GET /api/homelab/overview`, incidents CRUD, checklists + items CRUD.
- Collector SSH chỉ đọc (`server/src/homelab.ts`, `execFile ssh`, BatchMode, StrictHostKeyChecking=yes, `UserKnownHostsFile` từ env `HOMENOTES_SSH_KNOWN_HOSTS` hoặc `~/.ssh/known_hosts`, ConnectTimeout 10s, timeout 20s): script kết hợp `uptime` + `free -m` + `df -h /` + `docker ps` (luôn exit 0 để không mất số liệu tốt khi docker ps lỗi quyền), `systemctl is-active` cho từng service (fallback tên container Docker). KHÔNG BAO GIỜ fake số liệu: chưa cấu hình hoặc lỗi → UI hiển thị "Chưa thu thập"/"Không lấy được số liệu" + lý do. Lỗi SSH được sanitize thành thông báo ngắn gọn, không lộ dòng lệnh ssh, đường dẫn identity file hay known_hosts.
- UI Homelab (mục thật trong sidebar, thay Coming Soon): tổng quan server (card uptime/RAM/disk/Docker containers/services + tuổi của số liệu cached), thêm/sửa/xóa server (host, port, SSH user, identity file, ProxyCommand, services, ghi chú), nút Thu thập từng server/tất cả, Nhật ký sự cố (thêm/đóng/mở lại/xóa), Checklist bảo trì (tạo/tick/thêm việc/xóa).
### Fixed
- RAG AND-semantics trả 0 nguồn cho câu hỏi tự nhiên → đổi sang OR (xem trên).
- Collector SSH lỗi host-key verification vì ssh tra known_hosts mặc định khác `$HOME` khi chạy dưới root → truyền explicit `-o UserKnownHostsFile`.
- Script collect kết hợp exit non-zero khi `docker ps` bị permission denied, làm mất cả uptime/free/df → thêm `; true` (luôn exit 0).
- Services check đọc nhầm dòng stdout đầu của `systemctl is-active` nên báo sai Docker-container services inactive → suppress stdout của systemctl, echo đúng một từ `active`/`inactive`.
- Lỗi SSH thô lộ toàn bộ dòng lệnh (identity file, ProxyCommand, known_hosts) lên UI Homelab → sanitize thành thông báo ngắn (xem trên).
- `fmtRelative` cộng `'Z'` vào chuỗi ISO đã có `'Z'` nên hiển thị timestamp thô ở "Thu thập …" → nay nhận cả datetime SQLite lẫn ISO (cùng lỗi `fmtDateTime` đã sửa ở Phase D).
- Modal `ui.tsx` không đóng bằng Escape (phát hiện khi test UI: nút đóng AI panel bị kẹt) → thêm handler Escape.
- Test migration Phase C kỳ vọng `user_version=3` → cập nhật thành 5 + assert 8 bảng Phase D+E tồn tại sau migrate (`scripts/test-phase-c.mjs`).
### Test (xem docs/TEST-REPORT-phase-e.md)
- API 58/58 PASS (FakeProvider đủ 6 action, RAG trích đúng nguồn, SSE stream, mock Ollama qua HTTP server local, collect thật codex222: uptime "3 days, 14:09", RAM 6196 MB, disk 70%, docker ps unavailable báo trung thực; backup Phase E verify OK). Smoke PASS. Playwright UI 21/21 PASS (AI panel consent/insert/auto-save, chat RAG có trích nguồn, settings, Homelab dead-host, incident + checklist, không tràn ngang 1440/390/360, header 56px). Phase C hồi quy: a, rate, enforce, mig đều PASS trên v0.7.0 (mig: DB Phase B nâng lên user_version=5, note cũ + rehash Argon2id còn nguyên).
### Chưa làm (không tuyên bố xong)
- **AI thật chưa chạy với Ollama ở đâu cả**: Muse VM không có Ollama, không đủ RAM chạy LLM local; codex222 KHÔNG có Ollama (đã kiểm tra read-only: không binary, không API 11434, không port AI nào). Test AI dùng FakeProvider + mock Ollama HTTP server local (đúng format `/api/chat` NDJSON và `/api/tags`). Cần Robert cài Ollama + pull model trên codex222 (6GB RAM chỉ vừa model nhỏ như llama3.2:3b / qwen2.5:3b) hoặc docker220 — hướng dẫn trong docs/ai-homelab.md, KHÔNG tự cài lên server của Robert.
- 9router chưa triển khai (chưa được phép riêng). Proxmox/K3s chưa có collector riêng trong phase này; Traefik/CrowdSec chỉ theo dõi qua `systemctl is-active` trên proxy210 (chưa thử vì chưa có transport tới proxy210 — xem báo cáo). Docker build chưa test (Muse VM không có Docker), image tag 0.7.0. TOTP secret vẫn chưa mã hóa trong SQLite; rate limit AI + login in-memory reset khi restart; AI chat streaming chỉ lưu message sau khi stream hoàn tất; mobile keyboard/cursor chỉ kiểm chứng bằng Playwright emulation, không phải thiết bị thật; bundle ~2.6MB (Mermaid).
- Deploy docker220 / merge / push: chưa có phê duyệt.

## [0.6.0] — 2026-11-05 — Phase D: Encrypted Backup Engine (local, chưa push, chưa merge, chưa deploy)
### Added
- Backup engine (`server/src/backup.ts`): snapshot nhất quán bằng `VACUUM INTO` (backup API của `node:sqlite` không khả dụng trên Node 24.22); mã hóa AES-256-GCM + scrypt KDF (N=32768, r=8, p=1, maxmem 64 MiB); file `.hnbak` gồm header plaintext tối thiểu + payload mã hóa + GCM tag; manifest (schema version, counts, SHA-256 từng note/file đính kèm/toàn bộ payload); verify recompute checksum trước restore; recovery key 8 nhóm × 4 ký tự hiển thị một lần; khóa server at-rest (`HOMENOTES_SERVER_KEY` hoặc `DATA_DIR/.server-key` tự sinh 0600) mã hóa khóa auto-backup và token Drive. Backup gồm users (password hash, TOTP secret, recovery-code hash), notebooks, notes, tags, versions, attachments (cả bytes), settings trừ key `drive_*`; sessions KHÔNG restore — sau restore toàn bộ session bị vô hiệu, user đăng nhập lại.
- Google Drive adapter (`server/src/drive.ts`): interface `StorageProvider` + `LocalProvider` + `FakeDriveProvider` (test) + `GoogleDriveProvider` (OAuth2, scope least-privilege `drive.file`, thư mục "HomeNotes AI Backups", refresh token). Code đầy đủ nhưng CHƯA test với tài khoản Google thật — UI hiển thị "Chưa kết nối".
- API backup/Drive (`server/src/index.ts`, admin-only): status, list, recovery-key, create, download, verify, restore (revokes sessions, trả `loggedOut: true`), delete (từ chối xóa bản cuối), settings (schedule off/6h/daily/weekly/custom 15–43200 phút, retention 3–100), setup-auto, auto-key/clear, drive status/setup/auth-url/callback/disconnect. Scheduler trong tiến trình server, catch-up sau ~60 giây khi lỡ lịch; retention mặc định 7, tối thiểu 3, không bao giờ xóa hết.
- Migration 004 (`server/src/db.ts`, schema change duy nhất của phase): bảng `backups` mới + seed key settings backup; `user_version` 3 → 4; đã test migrate DB v0.5 thật, dữ liệu còn nguyên.
- UI Backup & Restore (`client/src/components/BackupPanel.tsx`, thay stub trong `SecurityPanel.tsx`): status cards, Backup Now (passphrase + tạo recovery key hiển thị một lần), lịch + retention, khóa auto-backup, history (Download/Verify/Restore/Delete), modal verify/restore, Drive setup. Sidebar mục Backup & Restore nay mở panel thật (không còn disabled).
- CLI restore (`scripts/restore-backup.mjs` + npm script `restore`): chạy độc lập không cần server, prompt passphrase ẩn (stdin/env `HN_BACKUP_PASSPHRASE`), `--dry-run` (chỉ verify) và `--force` (gõ RESTORE để xác nhận); restore vào thư mục tạm, verify xong mới swap, thất bại giữ nguyên DB cũ + bản sao an toàn.
- ErrorBoundary tối thiểu (`client/src/main.tsx`): lỗi render hiện màn hình khôi phục + nút tải lại thay vì trắng trang.
### Fixed
- Bug thật (nghiêm trọng): sau khi verify backup thành công, đóng modal Verify làm cả panel biến mất và app trắng trang — do `verifyFor.created_at` không có `?.` trong khi React vẫn evaluate children của Modal đã đóng; sửa bằng guard + clear `verifyResult` khi đóng modal.
- `fmtDateTime` cộng thêm `'Z'` vào chuỗi ISO đã có `'Z'` nên hiển thị ISO thô ở card "Lần backup thành công"; nay nhận cả datetime SQLite lẫn ISO.
- 3 bug tìm trong lúc test: scrypt cần `maxmem` 64 MiB; `sqlite_sequence` không có UNIQUE nên `ON CONFLICT` lỗi (đổi sang UPDATE rồi INSERT); CLI import `backup.js` trước khi đặt `DATA_DIR` nên mở nhầm DB (đặt env trước import đầu tiên).
### Test (xem docs/TEST-REPORT-phase-d.md)
- API 52/52 PASS; CLI restore 18/18 PASS — restore thật A → B: counts giống hệt (4 notes, 2 notebooks, 4 tags, 2 versions, 3 attachments), checksum note 100%, fingerprint B khớp A (`542cfd2e…f6d833a`), login sau restore cần 2FA và TOTP hoạt động, attachment txt nguyên vẹn, session A không dùng được trên B.
- Migration v0.5 → v0.6 PASS; scheduler catch-up PASS; FakeDrive roundtrip PASS; smoke PASS; Phase C suite PASS trên v0.6.0; Playwright UI 18/18 PASS (Backup Now → download → verify → restore qua UI, schedule daily, dark mode, mobile 390 không tràn ngang, header 56px, không tràn 360/768/1024).
### Chưa làm (không tuyên bố xong)
- Drive CHƯA test với tài khoản Google thật (cần OAuth client ID/secret khi Robert phê duyệt); TOTP secret vẫn chưa mã hóa trong SQLite (backup mã hóa chỉ bảo vệ file backup lúc xuất); rate limit in-memory reset khi restart; Docker build chưa test (Muse VM không có Docker), image tag 0.6.0; deploy docker220 chưa làm, cần phê duyệt riêng.

## [0.5.0] — 2026-11-05 — UI/UX Polish, Bug Fix & Security Hardening (local, chưa push, chưa deploy)
### Security (P0 — 2FA)
- Code review + test thật chứng minh: tái tạo recovery codes vô hiệu hóa TOÀN BỘ mã cũ (DELETE trước khi INSERT, trong transaction); mã mới chỉ hiển thị một lần, lưu chỉ dạng hash SHA-256 có salt; mã cũ dùng đăng nhập không được nữa sau tái tạo, mã mới dùng được.
- Rate limit: login bước 1 và bước 2 TOTP đều 5 lần sai / 5 phút; bước 2: lần sai thứ 6 trả 429; challenge TOTP 5 phút, single-use, hủy sau 5 lần sai; không cấp session trước bước 2; TOTP replay protection (cùng mã trong cùng step 30 giây bị từ chối).
- Tắt 2FA / đổi mật khẩu / đăng xuất tất cả đều thu hồi session cũ (session cũ sau đó 401). Thông báo đăng nhập giống nhau cho sai username và sai password ("invalid credentials") — không tiết lộ tài khoản tồn tại.
- Sửa 2 bug UI 2FA: toast "Đã tạo tài khoản admin" không còn đọng lại màn hình 2FA (clear khi đổi loginStep); sau khi bắt buộc setup 2FA trong lúc login, Security panel tự mở để người dùng kịp thấy recovery codes. Recovery codes bị xóa khỏi state khi đóng panel + nút "Đã lưu xong".
- Login/2FA form: loading state chống double-submit, autocomplete (username/current-password/new-password/one-time-code), inputMode numeric cho ô TOTP, paste mã 6 số tự điền, tự focus ô mã khi vào bước 2FA.
### Fixed (P1 — attachments & ownership)
- Lỗi thật: mọi file upload đều bị chèn dạng `![...](...)` nên file .txt hiển thị ảnh lỗi. Nay: ảnh → Markdown image, file khác → link thường; preview thay link non-image bằng attachment card (icon theo loại, tên, kích thước, nút Tải xuống), không render `<img>` cho non-image; ảnh legacy bị hỏng cũng được thay bằng card.
- Sửa bug phát hiện khi xem screenshot: card đính kèm bị lồng nhau sau khi đổi theme (effect chạy lại thay cả link Tải xuống trong card cũ) — nay loại trừ `.hn-attach-dl` khỏi selector.
- Note-list preview: viết lại `plainPreview` — strip code block, image/link syntax, wiki link, URL trần, đường dẫn `/api/`, dòng phân cách bảng (`---`).
- Lỗ hổng quyền truy cập: notes/notebooks trước đây không có `user_id` nên tài khoản nào cũng đọc được note/attachment của tài khoản khác. Migration 003 thêm `user_id` cho notes/notebooks, backfill về user đầu tiên, thêm index; mọi endpoint notes/notebooks/tags/versions/backlinks/attachments/import/export đều scope theo người gọi (foreign row trả 404, không lộ sự tồn tại); tạo note trong notebook của người khác trả 400. Đã kiểm chứng migration thật: DB v0.4 nâng lên `user_version=3`, note/attachment cũ còn nguyên, đăng nhập được.
- Export ZIP nay kèm attachment của từng note dưới `attachments/<noteId>-<tên file>`.
### Changed (P2–P5 — desktop, mobile, editor, login UI)
- Desktop: bỏ logo trùng ở header (chỉ sidebar giữ logo); bỏ nút search thừa ở sidebar (header search + Ctrl+K còn lại); tăng tương phản chữ Dark Mode (`--hn-muted` #A1A1AA → #B3B3BA, `--hn-faint` #71717A → #86868F); sidebar và note list resize được bằng kéo thả (sidebar 200–360px, note list 240–480px, lưu localStorage) và thu gọn được (nút collapse + rail mở lại); sửa bug resize chỉ cộng một bước do stale closure.
- Mobile: viewport `viewport-fit=cover, interactive-widget=resizes-content`; toolbar cuộn ngang một hàng, scrollbar ẩn; editor scrollIntoView dòng đang nhập khi focus/chèn; header luôn 1 hàng 56px ở 360px; không tràn ngang 360/390/430/768/1024.
- Offline: pill "Ngoại tuyến — chưa đồng bộ" khi mất mạng (navigator.onLine + sự kiện online/offline), tự retry lần lưu đang chờ khi có mạng lại.
- Editor: sửa bug mất/hỏng nội dung khi gõ nhanh (effect thay toàn bộ doc khi React value stale) — nay chỉ thay doc khi thay đổi từ bên ngoài (đổi note, restore version, toggle checklist), giữ nguyên con trỏ; con trỏ bắt đầu ở cuối tài liệu khi mở note; auto-save có sequence guard (chỉ lần lưu mới nhất cập nhật UI); draft backup localStorage (`hn-draft-<noteId>`, debounce 500ms, xóa sau khi lưu thành công) + banner "Khôi phục nháp / Bỏ qua" khi có nháp mới hơn server — server luôn là source of truth, không áp dụng ngầm.
- Checklist trong preview nay tương tác được (click đổi `- []` ↔ `- [x]` trong source). Command Palette sửa race focus (focus đồng bộ thay vì setTimeout 30ms).
- Modal max-height `92dvh`, cuộn nội dung tốt; Security panel inputs có autocomplete; nút copy/tải recovery codes qua Blob/clipboard, không ghi mã vào log/console.
- `scripts/test-phase-c.mjs` (phase mig): kỳ vọng `user_version` cập nhật 2 → 3 theo migration 003, thêm assert backfill `user_id` cho note legacy.
### Chưa làm (không tuyên bố xong)
- Phase D (backup Google Drive mã hóa + CLI restore) và Phase E (AI + Homelab) vẫn chưa triển khai; sort vẫn client-side; Docker build chưa test (Muse VM không có Docker) — Dockerfile + docker-compose đã rà soát sẵn sàng cho build mới (image tag 0.5.0), chưa build/thay thế bản đang chạy; TOTP secret lưu chưa mã hóa trong SQLite; rate limit in-memory, reset khi restart; login rate-limit key gồm username nên có thể bị khóa có chủ đích (đánh đổi theo thiết kế); bundle main chunk ~2.6MB (gzip ~800KB) do Mermaid (cảnh báo Vite đã có từ trước).

## [0.4.0] — 2026-11-05 — UI Redesign (local, chưa push, chưa deploy)
### Changed
- Viết lại toàn bộ giao diện từ App.tsx nguyên khối thành App Shell +
  components (`Sidebar`, `NoteList`, `EditorPane`, `MarkdownToolbar`,
  `CommandPalette`, `LoginView`, `SecurityPanel`, `Toast`,
  `ConfirmDialog`…); backend, schema và API giữ nguyên, mọi nút đang hoạt
  động vẫn hoạt động.
- Design system Tailwind v4 tự viết (không thêm shadcn): tokens Light
  bg #FAFAFC / sidebar #F5F6F9 / surface #FFFFFF / text #18181B/#71717A
  / border #E4E4E7; Dark bg #101114 / sidebar #17181C / surface #1D1F24
  / text #F4F4F5/#A1A1AA / border #2B2D33; accent Indigo/Violet tiết chế;
  icon Lucide thống nhất, không emoji; theme Light/Dark/System.
- Sidebar 252px thu gọn được (drawer + overlay trên mobile), cây
  notebook có menu đổi tên/xóa bằng modal xác nhận; Note List 320px với
  sort client-side (updated/created/title), skeleton, empty state, quick
  actions pin/favorite/trash; nhóm Coming Soon gọn (AI/Homelab Phase E,
  Backup & Restore Phase D — disabled, ghi rõ phase).
- Editor: header breadcrumb + tiêu đề lớn + trạng thái auto-save tinh tế
  (đang lưu/đã lưu/lưu lỗi + thử lại, vẫn hỗ trợ Ctrl+S), Focus Mode (Esc
  thoát), toolbar markdown thật sự chèn vào CodeMirror, footer word/char
  count + đính kèm + lịch sử version + backlinks; preview typography đẹp
  (heading, table cuộn ngang, code block + nút Copy, quote border accent).
- Mobile thật: header 1 hàng 56px, drawer, list full màn hình, editor chỉ
  1 pane tại 1 thời điểm (split trên mobile tự thành Soạn thảo/Xem trước);
  không tràn ngang ở 360–1920 (đã kiểm chứng bằng Playwright).
- Command Palette kiểu Linear/Raycast (Ctrl+K): search FTS5 thật, tạo
  note, điều hướng filter/notebook, chuyển theme, mở Security.
- Trạng thái: toast thay `alert()`, modal thay `confirm()` (xóa vĩnh viễn,
  xóa notebook, tắt 2FA, đăng xuất tất cả); Backup & Restore hiển thị
  trạng thái thật của Phase D + link Export có sẵn.
- Sửa lỗi phát hiện khi test: nhãn segmented tiếng Anh, thiếu class
  `hn-preview` khiến CSS preview không áp dụng, trùng segmented trên
  mobile + split, nút "Danh sách" gãy dòng.
### Chưa làm (không tuyên bố xong)
- Phase D, Phase E vẫn chưa triển khai; sort vẫn client-side; Docker
  build chưa test (Muse VM không có Docker); chưa merge, chưa push, chưa
  deploy docker220 (cần phê duyệt riêng).

## [0.3.0] — 2026-11-05 — Phase C (local, chưa push, chưa deploy)
### Added
- Argon2id cho mật khẩu mới và đổi mật khẩu (m=19456, t=2, p=1); user cũ
  dùng scrypt (Phase B) khi đăng nhập đúng sẽ tự rehash sang Argon2id;
  scrypt không còn được ghi mới và sẽ bị gỡ khi không còn row scrypt.
- TOTP 2FA (otpauth, RFC 6238, tương thích Google/Microsoft Authenticator,
  2FAS): QR code + secret nhập tay, secret chờ kích hoạt không dùng để
  đăng nhập, chỉ kích hoạt sau khi nhập đúng mã hiện tại.
- Login 2 bước: mật khẩu đúng mà chưa có 2FA thì chưa có session; challenge
  dùng 1 lần, hết hạn 5 phút; chống replay bằng step đã dùng gần nhất;
  rate limit riêng cho bước 2FA (5 sai / 5 phút -> 429).
- Recovery codes: 10 mã dùng 1 lần, chỉ hiển thị 1 lần (UI copy/tải txt),
  chỉ lưu hash SHA-256 có salt riêng; tạo lại sau khi xác thực lại.
- Tắt/tạo lại 2FA và đổi mật khẩu cần xác thực lại (mật khẩu + mã TOTP hoặc
  recovery code); tắt 2FA thu hồi mọi session; đổi mật khẩu đăng xuất các
  phiên khác.
- Chính sách bắt buộc 2FA cho admin (tài khoản đầu tiên), mặc định TẮT; khi
  bật, tài khoản chưa có 2FA phải hoàn thành setup 2FA bằng challenge trước
  khi có session đầy đủ.
- UI Security Settings: trạng thái 2FA, bật/tắt, recovery codes, đổi mật
  khẩu, danh sách phiên + đăng xuất tất cả, công tắc chính sách (admin).
- Migration 002 (`user_version=2`): cột totp, bảng recovery_codes,
  totp_challenges, settings; giữ nguyên dữ liệu Phase B (đã test migrate
  từ DB Phase B thật).
- Test Phase C (`scripts/test-phase-c.mjs` + `scripts/run-phase-c-tests.sh`)
  và `docs/TEST-REPORT-phase-c.md`; hồi quy smoke Phase B vẫn pass.
- Dockerfile: bổ sung build tools Alpine cho module native argon2.
### Chưa làm (không tuyên bố xong)
- Phase D: Google Drive backup mã hóa + CLI restore + schedule/retention.
- Phase E: AI Assistant + Homelab monitoring.
- Docker build chưa test được trên Muse VM (không có Docker); UI trình duyệt
  thật chưa click thử. Deploy lên docker220: chưa thực hiện, cần phê duyệt
  riêng của Robert.
### Lưu ý
- TOTP secret lưu trong file SQLite: bảo vệ file DB bằng quyền hệ thống và
  backup mã hóa (Phase D); chưa có mã hóa secret tại chỗ trong Phase C.
- Git: commit LOCAL trên branch feature/phase-c-2fa; chưa push.

## [0.2.0] — 2026-11-05 — Phase A + Phase B (local, chưa push, chưa deploy)
### Added
- Phase A: README, AGENTS, ARCHITECTURE, SECURITY, docs/deployment,
  docs/backup-restore; schema SQLite migration 001 + FTS5; API design.
- Phase B MVP: setup admin lần đầu, login/logout/logout-all, session cookie
  HttpOnly + CSRF, rate limit login; notebooks nhiều cấp; notes CRUD,
  pin/favorite, tags + lọc, trash + restore + xóa vĩnh viễn; editor CodeMirror 6,
  preview + split view, Markdown GFM, code highlight, KaTeX, Mermaid;
  search FTS5; backlinks [[...]]; version history + restore; upload attachment;
  import/export Markdown, JSON, ZIP; auto-save (debounce) + cảnh báo rời trang
  khi chưa lưu; dark/light/system theme; responsive (sidebar thu gọn mobile).
- Dockerfile multi-stage, docker-compose.yml, .env.example, healthcheck,
  non-root user, volumes SQLite + attachments.
- Smoke test `scripts/smoke.mjs` và `docs/TEST-REPORT-phase-b.md`.
### Chưa làm (không tuyên bố xong)
- Phase C: Argon2id + TOTP 2FA + recovery codes.
- Phase D: Google Drive backup mã hóa + CLI restore + schedule/retention.
- Phase E: AI Assistant + Homelab monitoring.
- Deploy lên docker220: chưa thực hiện, cần phê duyệt riêng của Robert.
### Lưu ý
- Mật khẩu Phase B dùng scrypt (tạm); Phase C chuyển Argon2id.
- Git: commit LOCAL trên branch feature/phase-a-b; chưa push (gh chưa login).

## Unreleased — hardening and performance

- Removed the noisy preserved-Markdown warning banner from Block Editor.
- Added mobile/PWA safe-area spacing so the status bar no longer covers the
  top action icons; bumped the app-shell cache version.
- Added strict CSP, cross-origin isolation headers, API `no-store`, and
  `X-Robots-Tag` before public internet exposure.
- Added exact-IP reverse-proxy trust support and secure cookie deletion.
- Return `404` for missing file-like and dotfile probes instead of the SPA shell.
- Added OAuth `state` validation and escaped Drive callback errors.
- Replaced arbitrary SSH `ProxyCommand` execution with validated `ProxyJump`.
- Added optimistic note revisions and serialized client saves to prevent stale overwrites.
- Added attachment magic-byte checks and a separate Markdown import pipeline.
- Fixed per-user tag counts, expired auth cleanup and rate-limit window reset.
- Added DB indexes for sessions, challenges, notes, versions, attachments and backlinks.
- Reduced note-list payloads and removed tag N+1 queries.
- Upgraded Multer 2 and Archiver 8; pinned patched `minimatch`.
- Added Docker build-context exclusions, reproducible installs, log rotation and graceful shutdown.
- Lazy-loaded optional UI panels and added hardening regression tests.
