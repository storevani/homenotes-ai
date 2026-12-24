# UI Redesign — HomeNotes AI 0.4.0

## Thiết kế hiện hành: tối giản (2026-12-24)

- **Khung:** ba cột (cột trái, danh sách, ghi chú), không có thanh đầu trang. Dưới 1280px cột trái thành ngăn kéo; dưới 1024px danh sách và ghi chú là hai màn riêng.
- **Màu:** nền trung tính, token ở đầu `client/src/index.css`. Nền (`hn-theme`) và màu nhấn (`hn-accent`) lưu trong localStorage, khai báo ở `client/src/lib/themes.ts`. Chữ trắng nằm trên `--hn-accent`; chữ mang màu nhấn dùng `--hn-accent-ink`.
- **Chữ:** Be Vietnam Pro, đóng gói cục bộ.
- **Viết tại chỗ:** `client/src/lib/livePreview.ts` chỉ dùng decoration của CodeMirror, không sửa văn bản, nên Joplin không thấy thay đổi giả. Bảng, khối mã và công thức vẫn hiện mã nguồn khi Viết. Chỉ ảnh đính kèm trên máy chủ được hiển thị, ảnh từ trang khác thì không tải.
- **Trạng thái Joplin** ở cuối cột trái đọc `GET /api/joplin` mỗi 30 giây khi tab đang mở.

Các phần bên dưới là thiết kế cũ, giữ để đối chiếu.

## Bộ chủ đề giao diện

Menu ứng dụng → **Chọn giao diện**, hoặc nút **Chọn màu** ở màn đăng nhập,
hiển thị bảy lựa chọn: Theo hệ thống, Lá trà, Đêm yên tĩnh, Đại dương,
Hoàng hôn, Hải trình anime và Cô gái anime. Command Palette cũng hỗ trợ
chuyển trực tiếp giữa các chủ đề. Lựa chọn hiển thị được lưu ở `hn-theme`
trong localStorage; ghi chú vẫn chỉ lưu trong SQLite. Chế độ Theo hệ thống
tiếp tục đổi sáng/tối theo thiết bị. Hai minh họa SVG là tác phẩm gốc,
đóng gói trong `client/public/themes/`, không dùng nhân vật có bản quyền
hay tải ảnh từ dịch vụ bên ngoài. Biến màu chuẩn nằm trong
`client/src/index.css`; danh sách chủ đề nằm trong `client/src/lib/themes.ts`.

## Cập nhật giao diện 2026-12-06

Thiết kế hiện hành dùng màu giấy ấm và xanh lá trầm (Light), xanh đêm và
xanh lá (Dark); token trong `client/src/index.css` là nguồn chuẩn. Font
Be Vietnam Pro cho giao diện và Newsreader cho tiêu đề được đóng gói cục bộ,
không tải từ CDN. Sidebar phân cấp điều hướng rõ hơn; danh sách có icon,
preview, trạng thái chọn và hỗ trợ bàn phím; vùng soạn thảo tự xuống hàng
khi hẹp để tiêu đề không bị che; màn đăng nhập có bố cục hai cột trên desktop.
Mọi nút đang hoạt động giữ nguyên chức năng. Có xử lý reduced motion và
focus-visible. Phần mô tả 0.4.0 bên dưới lưu lại thiết kế cũ để đối chiếu.

Giao diện viết lại từ App.tsx nguyên khối (476 dòng) thành App Shell +
components, giữ nguyên 100% backend, schema và API Phase A/B/C. Không có
chức năng nào bị đổi hành vi; chỉ thay cách hiển thị và tổ chức.

## Lựa chọn kỹ thuật

- Tailwind v4, component tự viết (không thêm shadcn): đủ Modal,
  ConfirmDialog, Toast, SegmentedControl, Skeleton, EmptyState với ít
  dependency hơn và kiểm soát token tốt hơn.
- Icon: toàn bộ Lucide, không emoji làm icon chính.
- Font: Inter qua font stack hệ thống (bundled, không Google Fonts CDN),
  monospace hệ thống cho code/markdown source. Tiếng Việt có dấu hiển thị
  tốt với stack này.
- CodeMirror 6 giữ nguyên, nâng cấp: compartment theme sáng/tối (đổi theme
  không tạo lại view), line wrapping, syntax highlighting markdown,
  Tab chèn 2 khoảng trắng, đồng bộ doc khi đổi note/khôi phục version.

## Design tokens (client/src/index.css, Tailwind v4 @theme inline)

| Token | Light | Dark |
|---|---|---|
| bg | #FAFAFC | #101114 |
| sidebar | #F5F6F9 | #17181C |
| surface | #FFFFFF | #1D1F24 |
| text / muted | #18181B / #71717A | #F4F4F5 / #A1A1AA |
| border | #E4E4E7 | #2B2D33 |
| accent | Indigo/Violet tiết chế | Indigo/Violet tiết chế |

Border mảnh trung tính, không viền đen đậm chia cột; shadow rất nhẹ;
animation 150–250ms; radius 8–12px; đủ trạng thái hover/focus/active/
disabled/loading. Theme Light/Dark/System, lưu localStorage như cũ.

## Cấu trúc component (client/src/components/)

- `App.tsx` — shell/orchestrator duy nhất: state, API calls, phím tắt
  toàn cục (Ctrl+K palette, Ctrl+S lưu, Esc thoát Focus Mode/đóng drawer),
  modal đổi tên/xóa notebook, dialog xác nhận, toast.
- `Sidebar.tsx` — 252px desktop (thu gọn 68px), drawer + overlay trên
  mobile; All/Recent/Favorites/Pinned/Trash, cây notebook thu gọn được,
  menu "…" đổi tên/xóa bằng modal xác nhận (không xóa trực tiếp);
  Tags; công cụ Import/Export; nhóm Coming Soon gọn (AI/Homelab Phase E,
  Backup & Restore Phase D — disabled, ghi rõ phase); profile + Security +
  Logout ở cuối.
- `NoteList.tsx` — 320px desktop; item card bo tròn không viền đen đậm,
  tiêu đề + preview 2 dòng + thời gian tương đối + tags; quick actions
  pin/favorite/trash khi hover; sort client-side (updated/created/title —
  API chưa hỗ trợ sort nên sort sau khi fetch, ghi rõ ở đây);
  skeleton khi tải lần đầu, empty state.
- `EditorPane.tsx` — header breadcrumb notebook/note, tiêu đề lớn,
  trạng thái auto-save (đang lưu/đã lưu/lưu lỗi + thử lại), favorite/pin,
  Focus Mode (ẩn sidebar + list, editor căn giữa, Esc thoát), menu thao
  tác; select notebook, ô tags; segmented Soạn thảo/Xem trước/Chia đôi
  trên desktop; footer word/char count, thời gian tạo, đính kèm, lịch sử
  version, export .md, backlinks. Dán/kéo-thả file và nút ảnh đều upload
  thật qua API rồi chèn markdown `![name](/api/attachments/:id/download)`.
  Đổi chế độ xem không làm mất nội dung chưa lưu (draft sống ở App).
- `Editor.tsx` — forwardRef handle: focus, insertAtCursor, wrapSelection,
  prefixLines, wrapBlock; toolbar gọi đúng các hàm này.
- `MarkdownToolbar.tsx` — H2, bold, italic, strikethrough, link, inline
  code, code block, bullet, numbered, checklist, table, quote, image;
  nút dùng onMouseDown preventDefault để không mất focus editor.
- `MarkdownPreview.tsx` — render HTML đã sanitize, nút Copy cho code
  block (gắn idempotent), chạy Mermaid sau khi HTML đổi.
- `CommandPalette.tsx` — Ctrl+K/Cmd+K, tìm ghi chú qua API search FTS5
  thật (debounce 250ms, tối đa 8 kết quả), tạo note, điều hướng filter,
  chuyển theme, mở Security, chuyển notebook; ↑/↓/Enter/Esc.
- `LoginView.tsx` — setup/login, bước 2FA, setup 2FA (QR + secret nhập
  tay), recovery codes (copy/tải txt), chọn theme.
- `SecurityPanel.tsx` — modal Bảo mật & 2FA (đổi mật khẩu, phiên, chính
  sách admin), thay toàn bộ `confirm()` bằng ConfirmDialog; `BackupPanel`
  hiển thị trạng thái thật của Phase D (chưa kết nối, chưa có backup) và
  link Export ZIP/JSON có sẵn — không giả vờ đã backup.
- `ui.tsx` — IconButton, PrimaryButton, GhostButton, Field, inputCls,
  Modal, ConfirmDialog, Toast, SkeletonList, EmptyState, SegmentedControl.

## Quyết định mobile (điểm phàn nàn nhiều nhất trước đây)

- Header app 1 hàng, cao đúng 56px; logo truncate, không xuống dòng.
- Sidebar dạng drawer có overlay, bấm ngoài/X để đóng.
- Note list full màn hình, không 3 cột; nút "Danh sách" quay lại list.
- Mobile Editor CHỈ 1 chế độ tại 1 thời điểm: khi view là split, mobile
  tự hiển thị 1 pane theo segmented Soạn thảo/Xem trước (không ép split
  thành 2 khối xếp chồng như bản cũ). Khi view là split trên mobile, chỉ
  hiện segmented mobile (đã sửa lỗi trùng 2 segmented).
- Toolbar cuộn ngang, touch target tối thiểu ~44px ở header/nút chính,
  nội dung không bị header/footer che.
- Kiểm tra không tràn ngang (`scrollWidth <= viewport`) ở 360, 390, 430,
  768, 1024, 1440, 1920 cho cả list view và editor view — đều pass.

## Trạng thái đã xử lý

Login, 2FA (mật khẩu → mã → setup QR), empty notes/notebook, search no
results (palette), loading skeleton, saving/saved/save failed, network
error bằng toast (không `alert()`), delete confirmation bằng modal (xóa
vĩnh viễn note, xóa notebook, tắt 2FA, đăng xuất tất cả), import/export,
attachment upload, Settings/Security, Backup & Restore (trạng thái thật).

## Phần chưa làm (không tuyên bố xong)

- Phase D (Drive backup mã hóa), Phase E (AI/Homelab) vẫn disabled + ghi
  phase, không chiếm nhiều không gian.
- Sort vẫn là client-side (API chưa có tham số sort).
- Docker build chưa test trên Muse VM (không có Docker).
- Chưa merge vào branch mặc định, chưa push, chưa deploy docker220.
