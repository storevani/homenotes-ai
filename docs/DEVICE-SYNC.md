# Bản sao ghi chú trên thiết bị (Node và Rust)

**Bật trên từng thiết bị trước khi máy chủ gặp sự cố.** Tính năng này giữ một
bản văn bản của tài khoản trong trình duyệt. Máy chủ vẫn là nơi nhận
và phân phối thay đổi. Hai máy không tự đồng bộ với nhau khi máy chủ tắt.

## Bật và kiểm tra

1. Dùng Node hoặc [bản Rust](../server-rust/README.md) qua HTTPS hoặc localhost.
   Đăng nhập cùng tài khoản trên từng máy riêng, không dùng cửa sổ ẩn danh.
2. Trong **Menu ứng dụng → Bản sao trên thiết bị**, chọn
   **Lưu bản sao trên thiết bị**. Đợi hoàn tất. Kiểm tra số ghi chú, giờ
   của bản sao và thử tìm một ghi chú cũ chưa từng mở trên máy này.
3. Khi ứng dụng hiển thị, nó kiểm tra định kỳ, khi trở lại tab hoặc có
   mạng. Chọn **Đồng bộ ngay** để kiểm tra ngay, nhất là trước khi đi xa.
   Nếu máy chủ không đổi, ứng dụng không tải lại văn bản. Nếu có thay đổi,
   bản v1 tải lại theo từng trang. Ghi chú đã xóa vĩnh viễn hoặc lùi phiên
   bản không tự động làm mất nội dung trong bản cũ: xuất trước khi xác nhận.
4. Chọn **Xuất JSON** và cất tệp ở nơi riêng tư khác. Kiểm tra có thể
   mở lại khi tắt mạng trên thiết bị thử. Cài đặt service worker thành công
   và còn bộ nhớ trình duyệt mới giúp mở lại trang khi máy chủ mất kết nối.

**Bản sao mới và ghi chú mới chờ gửi dùng AES-256-GCM.** Bản cũ được
thay bằng bản mã hóa sau khi tải lại đầy đủ. Khóa không xuất được lưu
cùng hồ sơ trình duyệt; mã chạy trong cùng trang vẫn dùng được khóa.
Cache và nháp được mã hóa bằng XChaCha20-Poly1305. Nếu chuyển đổi thất bại,
dữ liệu cũ có thể vẫn ở dạng rõ. JSON xuất ra không mã hóa. Chỉ dùng trên máy riêng. Đây
không phải mã hóa đầu cuối hay bản sao lưu toàn bộ máy chủ. Trình duyệt
có thể thu hồi dung lượng. Đăng xuất, xóa dữ liệu trang hoặc đổi trình
duyệt có thể làm mất quyền truy cập bản sao. Không dựa vào việc thu hồi
phiên từ xa để xóa dữ liệu đã lưu ở thiết bị đang ngoại tuyến.

## Nếu máy chủ ngừng hoạt động

- **Không đăng xuất, xóa dữ liệu trang hay tạo lại tài khoản trước khi
  xuất JSON.** Dùng đúng trình duyệt, hồ sơ và địa chỉ đã lưu bản sao.
  Tìm, đọc và xuất trong **Bản sao trên thiết bị**. Nếu có nút
  **Xuất bản sao cũ** ở màn hình thiết lập, xuất trước khi tiếp tục.
- Bản đã đối chiếu gồm tiêu đề, nội dung Markdown đầy đủ, thẻ, ghi chú
  trong thùng rác, ID cha/notebook và revision. Bản nháp chờ gửi, bản
  dự phòng cục bộ và nội dung đang sửa (nếu có) được lưu riêng trong JSON.
  Kiểm tra các bản này trước khi chọn nội dung cần giữ. Chỉ các dữ liệu
  đã tới thiết bị mới có thể khôi phục. Khi đã bật bản sao, trình duyệt
  lưu ngay ghi chú mới do chính máy đó tạo khi nhận đủ phản hồi, không
  đợi lần tải toàn bộ tiếp theo. Sau khi nhập hàng loạt, cần chọn **Đồng bộ
  ngay**: API nhập thư mục chỉ trả nội dung đầy đủ của ghi chú đầu tiên.
- Có thể sửa ghi chú đã có trên máy và giữ bản nháp chờ đồng bộ. Khi
  máy chủ cũ hoạt động trở lại, xung đột phiên bản phải được giải quyết
  thay vì tự lấy lần ghi cuối cùng. Bản sao không gồm tệp đính kèm,
  lịch sử, thông tin đăng nhập hay chat AI.
  Cần bản sao lưu `.hnbak` riêng để khôi phục đầy đủ hơn.
- Trên Node, chọn **Menu ứng dụng → Ghi chú ngoại tuyến** hoặc bấm tạo
  khi mất mạng. Bấm **Lưu trên thiết bị** trước khi đóng trang. Mở lại
  cùng tài khoản để gửi tự động. Xem nội dung chờ gửi trong menu này;
  chúng chưa thuộc bản xuất JSON. Không xóa dữ liệu trình duyệt.
  `POST /api/sync/create` dùng mã riêng cho mỗi lần tạo, không nhân đôi
  khi nhận lại yêu cầu. Không chuyển hàng đợi sang máy chủ mới sau restore.

## Chuyển JSON thành Markdown khi không có máy chủ

Chỉ cần Node 24 và [tệp lệnh độc lập](../scripts/recover-device-copy.mjs)
trên máy tin cậy. Không cần `npm install`, tài khoản hay kết nối mạng.

```sh
node scripts/recover-device-copy.mjs "homenotes-2026-12-13.json" "ghi-chu-khoi-phuc"
```

- Thay đường dẫn nguồn; **thư mục đích phải chưa tồn tại**. Chỉ nhận
  JSON UTF-8 `homenotes-device-v1`, tối đa 128 MiB và 50.000 mục. Không
  thay đổi tệp gốc. Chỉ xem kết quả là hoàn tất khi có `COMPLETE.txt`.
- Đọc trực tiếp tệp Markdown. Muốn nhập lại vào máy chủ mới, trong
  **Công cụ → Import thư mục Joplin** chọn **từng** thư mục
  `notes-0001`, `notes-0002`… (tối đa 500 tệp, 64 MiB mỗi đợt).
  Không chọn cả thư mục đích. Nhập lại sẽ tạo notebook và bản sao mới,
  không ghi đè hoặc tự hợp nhất với ghi chú cũ.
- Xem riêng `trash`, `drafts-queued`, `drafts-local`, `drafts-editor`
  và `manual` (nội dung quá 5 MiB hoặc có ký tự NUL). Chỉ nhập nội dung
  muốn giữ. Tên tệp có số thứ tự và ID để tránh trùng. Khi nhập Markdown,
  tiêu đề theo tên tệp; không phục hồi chính xác quan hệ cha-con, thẻ,
  ngày tháng, liên kết, quyền sở hữu, revision hay tệp đính kèm. Giữ JSON
  gốc để tra cứu và đối chiếu.

## Giao thức và tương thích

- `GET /api/sync/status` cần phiên đăng nhập. Trả `userId`, `username`,
  `scope`, `snapshot`, `total`. Đăng nhập và `/api/me` với
  `X-HomeNotes-Sync: 1` nhận thêm `user.syncScope`. Không dùng ID hoặc
  tên tài khoản riêng lẻ để nhận diện bản sao.
- `GET /api/sync/notes?limit=100` trả cùng thông tin, thêm `notes` và
  `nextCursor`. Gửi lại con trỏ trong `cursor` cho đến khi gặp `null`.
  Thứ tự ID tăng, 1–100 ghi chú/trang, dừng sau ghi chú làm văn bản đạt
  khoảng 2 MiB; không cắt nội dung một ghi chú lớn. Mỗi trang đọc ghi chú
  và thẻ, không giữ khóa giữa các yêu cầu.
- Mỗi thay đổi nội dung, di chuyển, thẻ, thùng rác hoặc xóa hẳn đều
  đổi dấu phiên bản trong cùng giao dịch SQLite. Con trỏ gắn với tài khoản,
  phiên bản và vị trí. Khi con trỏ hết hạn (`409`),
  tải lại từ đầu. Trình duyệt kiểm tra chủ sở hữu, thứ tự, số lượng và
  dấu phiên bản trước khi thay thế bằng một giao dịch IndexedDB. Không
  thay bản cũ nếu tải thiếu, hết dung lượng hoặc tab khác đã cập nhật.
- Ghi qua API đã có, với CSRF và `expected_revision` (`409 NOTE_CONFLICT`).
  Nếu gửi `X-HomeNotes-Sync-Scope` không khớp, Rust trả
  `412 SYNC_SCOPE_CHANGED`. Không tự chuyển hàng đợi sang tài khoản mới.
- SQLite bổ sung `device_sync_state`, trigger và trên Node thêm bảng
  `offline_creations`. Không ghi lại nội dung cũ hay thay đổi
  định dạng `.hnbak`. ID định danh tồn tại sau khởi động lại. Dựng DB mới
  hoặc khôi phục `.hnbak` thay hàng người dùng, nên định danh mới khác
  kể cả khi trùng ID và tên. Sao chép **nguyên tệp SQLite** thì giữ cả
  định danh cũ; không chạy hai bản sao cùng lúc. Trước khi quay lại Node,
  xuất bản sao từng máy và dừng Rust. Trước khi nâng cấp Node cũ, gửi
  hết nháp cũ: nháp chưa có định danh máy chủ sẽ được giữ riêng, không tự gửi.
