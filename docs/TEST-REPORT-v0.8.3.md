# Test report — v0.8.3: di chuyển note vào notebook (dropdown + kéo-thả)

## Lỗi người dùng báo
Trên bản deploy docker220 v0.8.2, di chuyển note vào notebook không hoạt động —
cả hai đường: dropdown "Chọn notebook" trên đầu EditorPane và kéo-thả note vào
notebook ở sidebar. Robert xác nhận cả hai đều lỗi.

## Tái hiện (v0.8.2, server test riêng cổng 3104, NODE_ENV=production)
Test bằng API trực tiếp (cookie + CSRF thật) và bằng Playwright UI thật
(hostname `hn-lan-test` để giống điều kiện IP LAN). Kết quả trên bản lỗi:

| Ca | Đường | Kết quả v0.8.2 |
|----|-------|----------------|
| A1 | PUT top-level A→B | PASS (đổi được) |
| A2 | PUT note con (nested) A→B | FAIL — HTTP 200 nhưng `notebook_id` vẫn là A |
| A3 | POST /move về gốc notebook B | FAIL — HTTP 200 nhưng notebook không đổi |
| A4 | POST /move note con xuống dưới note ở B | PASS |
| A5 | PUT parent A→B, con/cháu có theo không | FAIL — parent sang B, con/cháu ở lại A |
| A6/A10 | Chống vòng lặp (PUT + /move) | PASS — 400 |
| A7 | Auto-save sau khi chuyển có kéo note về không | PASS — không (nghi vấn race bị bác bỏ) |
| U1 | Dropdown note gốc A→B (UI) | PASS |
| U2 | Dropdown note con A→B (UI) | FAIL — dropdown tự trả về A |
| U3 | Modal "Di chuyển tới…" → "Gốc của notebook B" | FAIL — toast "Đã di chuyển trang" nhưng DB không đổi |
| U4 | Kéo-thả sắp xếp trong cùng notebook | PASS |
| U5 | Kéo note thả lên thư mục notebook B (UI) | FAIL — không có gì xảy ra |
| U6 | Gõ xong đổi notebook ngay (race auto-save, UI) | PASS |

## Nguyên nhân gốc rễ (chung cho cả hai đường — không phải lỗi riêng từng UI)
1. **PUT `/api/notes/:id`** (`server/src/index.ts`): khi note đang có
   `parent_note_id`, server ép `notebook_id = parent.notebook_id`, ghi đè giá
   trị client gửi. Note con không thể đổi notebook bằng dropdown (A2/U2).
2. **POST `/api/notes/:id/move`** không có tham số `notebook_id`: notebook chỉ
   đổi khi đổi parent. Chuyển về gốc của notebook khác là không thể qua
   endpoint này (A3). Modal "Gốc của notebook B" gọi đúng endpoint này với
   `parent_note_id: null` nên im lặng không làm gì, dù toast vẫn báo thành
   công (U3).
3. **Sidebar**: mỗi `PageTree` giữ `dragId` riêng trong state của nó, nên kéo
   note từ cây notebook A sang cây notebook B bị cây đích bỏ qua hoàn toàn;
   hàng thư mục notebook không có drop handler nào (U5).
4. **Không cascade**: đổi notebook của parent không đổi notebook của con/cháu
   → con ở lại notebook cũ, biến mất khỏi cây (A5).
5. Nghi vấn race auto-save đã được kiểm tra và **bác bỏ**: `saveNote` chỉ gửi
   title/content/tags, không gửi `notebook_id` (A7/U6 PASS cả trước và sau sửa).

## Đã sửa (v0.8.3)
- `server/src/index.ts` PUT: chỉ ép notebook theo parent khi client đổi
  parent; khi client chỉ đổi `notebook_id`, tôn trọng nó — note con được tách
  về gốc của notebook mới (con không thể ở khác notebook với parent, nếu không
  sẽ biến mất khỏi cây). Đổi notebook thì cả subtree theo cùng, `sort_order`
  tính lại ở vị trí mới.
- `server/src/index.ts` POST `/move`: thêm tham số `notebook_id` (đổi về gốc
  của notebook đích; `null` = về "Không notebook"; không gửi thì giữ notebook
  cũ). Đổi notebook thì cả subtree theo cùng.
- `client/src/App.tsx`: `moveNote` nhận thêm `notebookId`; modal "Gốc của
  notebook X" truyền đúng `nb.id`, "Không notebook" truyền `null`.
- `client/src/components/PageTree.tsx`: `dragId` chuyển lên Sidebar dùng chung
  (kéo xuyên notebook được); thả vào vùng trống của cây thì truyền notebook
  của cây đó; thả trước/trong một hàng thì truyền notebook của cây đích.
- `client/src/components/Sidebar.tsx`: hàng thư mục notebook thành drop target
  (thả note lên thư mục = chuyển về gốc notebook đó), có highlight khi kéo qua.

## Kiểm chứng sau sửa (cùng bộ test, server test riêng cổng 3104)
- API: **13/13 PASS** (A1–A12, gồm A3b giữ notebook khi không gửi notebook_id,
  A9 /move cả subtree theo, A11 notebook không tồn tại → 400, A12 vòng
  A→B→A).
- UI Playwright: **6/6 PASS** (U1–U6, gồm U4 kéo xuyên notebook và xếp đúng
  trước hàng đích, U5 thả lên thư mục notebook).
- Lưu ý test: `locator.dragTo()` của Playwright thất bại giả trong U4 khi
  sidebar phải cuộn giữa lúc kéo (drop không xảy ra) — kéo bằng chuột thủ
  công từng bước thì PASS; đây là giới hạn của công cụ test, không phải lỗi app.
- Typecheck PASS, build PASS. Không migration mới (DB vẫn `user_version` 6).
