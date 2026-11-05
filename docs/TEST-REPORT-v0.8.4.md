# Test Report — v0.8.4: Menu "Mới" bị bẹp khi sidebar thu gọn / trong drawer mobile

Ngày: 2026-11-05. Server test riêng: cổng 3106, `NODE_ENV=production`,
`DATA_DIR=/tmp/hn-v084-test-data` (không động vào cổng 3000). Playwright +
Chromium thật, qua hostname `hn-lan-test` (không phải localhost).

## Lỗi người dùng báo (có ảnh chụp màn hình)

Menu "Mới" (nút chevron cạnh nút "+" tím ở sidebar) khi mở ra chỉ hiện một
dải hẹp ~40–55px: chữ "Ghi chú mới", "Mới từ mẫu" ngắt vụn từng âm tiết
xuống nhiều dòng, các mục template bị cắt, không đọc/không bấm được.

## Nguyên nhân gốc rễ — hai lỗi chồng nhau

### Lỗi 1 (đúng ảnh của Robert): menu lấy chiều rộng từ anchor, anchor hẹp
`client/src/components/Sidebar.tsx:121` (bản cũ): menu "Mới" là MenuPopover
duy nhất KHÔNG truyền `width` (mọi menu khác đều có `width={176|208|300}`).
`MenuPopover.tsx` khi không có `width` thì lấy `rect.width` của anchor —
anchor là wrapper của hàng nút "Mới". Khi sidebar thu gọn còn 68px thì
wrapper chỉ rộng ~44px → menu rộng 43px, chữ ngắt từng âm tiết.
Tái hiện đo được (desktop 1440, sidebar thu gọn, Light và Dark):
menu 43×523.5px, các text node "Biên bản sự cố", "Checklist bảo trì
server", "Ghi chú hằng ngày", "Kế hoạch công việc", "Markdown
documentation" bị cắt ngang. Sidebar mở rộng thì menu 227px, bình thường.

### Lỗi 2: cùng một `content` render hai lần, ref trỏ vào phần tử ẩn
`Sidebar.tsx` (bản cũ) dùng chung một biến JSX `content` cho cả drawer
mobile lẫn aside desktop, cùng một `newMenuAnchorRef`. Ref trỏ vào phần tử
mount sau cùng — trên mobile đó là aside desktop đang `display:none`
(rect 0,0,0,0) → menu trong drawer render rộng 0px ở góc trái trên, và có
tới 2 menu giống hệt nhau trong DOM (locator strict-mode của Playwright
báo 2 phần tử). Đây là lỗi riêng của drawer mobile, khác lỗi 1.

## Đã sửa

- `client/src/components/MenuPopover.tsx`: khi không có `width` tường minh,
  chiều rộng mặc định lấy `max(rect.width, 200)` thay vì `rect.width`
  (vẫn kẹp theo viewport) — lưới an toàn để không bao giờ có menu dạng
  dải hẹp nữa, dù anchor có hẹp đến đâu.
- `client/src/components/Sidebar.tsx`:
  - Menu "Mới" có `width={240}` tường minh.
  - Anchor lấy từ sự kiện click (`closest('[data-new-menu-anchor]')`) nên
    luôn thuộc về instance đang hiển thị; ref chỉ còn là fallback.
  - Tách `SidebarBody` thành component riêng có state của chính nó (menu,
    drag, collapse): drawer mobile và aside desktop mỗi bên một instance,
    không còn chia sẻ ref/state, không còn 2 menu trùng nhau trong DOM.
  - Badge version sidebar lên v0.8.4.

## Kiểm chứng (Playwright, sau sửa)

| Ca | Kết quả |
|---|---|
| Desktop 1440, sidebar mở rộng, Light | menu 240px, không cắt chữ, 1 instance — PASS |
| Desktop 1440, sidebar thu gọn, Light | menu 240px (x=8), không cắt, không tràn ngang — PASS |
| Desktop 1440, sidebar thu gọn, Dark | menu 240px, nền `rgb(29,31,36)` — PASS |
| Mobile 360 / 390 / 430, drawer | menu 240px (x=12, y=152), không cắt, không tràn ngang, đúng 1 instance — PASS |
| Bấm "Ghi chú mới" trong menu (desktop thu gọn) | editor mở ra, tạo được note — PASS |
| Bấm "Quản lý mẫu…" trong menu (mobile 390) | modal Templates mở — PASS |
| Menu "…" notebook (desktop) | 176px — PASS |
| Menu thao tác EditorPane (desktop) | 208px — PASS |
| IconPicker (desktop) | 300px — PASS |
| Kéo-thả note vào hàng notebook sau khi tách SidebarBody | `notebook_id` 1 → 2 đúng — PASS (drag xuyên cây không hỏng) |

Tổng: 10/10 PASS (verify.mjs) + 2/2 PASS (supplement.mjs: IconPicker,
drag-drop). Typecheck PASS, build PASS (~24s). Không migration mới
(DB vẫn `user_version` 6).

Ảnh đối chiếu: `~/workspace/your_files/homenotes-test/v084/`
(`before-collapsed-light.png` = menu 43px trước sửa,
`after-collapsed-light.png` = menu 240px sau sửa,
`after-mobile-390-drawer-light.png`, `after-collapsed-dark.png`).
