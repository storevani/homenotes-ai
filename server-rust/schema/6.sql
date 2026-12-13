CREATE TABLE IF NOT EXISTS note_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  icon TEXT,
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_parent ON notes(parent_note_id);
WITH seeds(title,icon,content) AS (VALUES
('Ghi chú hằng ngày','📅','# Ghi chú ngày {{date}}

## Hôm nay làm gì

- [ ]' || ' ' || '
- [ ]' || ' ' || '

## Ghi chú nhanh



## Ngày mai

- [ ]' || ' ' || '
'),
('Nhật ký kỹ thuật','🔧','# Nhật ký kỹ thuật — {{date}}

## Bối cảnh



## Đã làm

-' || ' ' || '

## Vấn đề gặp phải



## Kết luận

'),
('Tài liệu cấu hình Linux','🐧','# Cấu hình:' || ' ' || '

## Môi trường

- OS:' || ' ' || '
- Host:' || ' ' || '

## Các bước cấu hình

```bash
# lệnh cấu hình
```

## Kiểm tra

```bash
# lệnh kiểm tra
```

## Ghi chú

'),
('Checklist bảo trì server','🖥️','# Bảo trì server — {{date}}

## Kiểm tra định kỳ

- [ ] CPU/RAM/disk còn đủ
- [ ] Kiểm tra log lỗi
- [ ] Cập nhật package hệ thống
- [ ] Kiểm tra backup gần nhất
- [ ] Kiểm tra chứng chỉ SSL
- [ ] Kiểm tra container đang chạy

## Ghi chú

'),
('Biên bản sự cố','🚨','# Sự cố:' || ' ' || '

- **Thời gian phát hiện:** {{date}}
- **Hệ thống ảnh hưởng:**' || ' ' || '
- **Mức độ:**' || ' ' || '

## Triệu chứng



## Nguyên nhân



## Cách khắc phục



## Bài học / phòng ngừa

- [ ]' || ' ' || '
'),
('Kế hoạch công việc','✅','# Kế hoạch tuần {{date}}

## Mục tiêu

1.' || ' ' || '
2.' || ' ' || '

## Công việc

- [ ]' || ' ' || '
- [ ]' || ' ' || '

## Ưu tiên

| Việc | Ưu tiên | Hạn |
| --- | --- | --- |
|  | Cao |  |
'),
('Tài liệu dự án','📁','# Dự án:' || ' ' || '

## Tổng quan



## Mục tiêu

-' || ' ' || '

## Kiến trúc



## Tiến độ

- [ ]' || ' ' || '

## Tài liệu liên quan

'),
('Markdown documentation','📝','# Tiêu đề

## Tổng quan

Nội dung giới thiệu ngắn gọn.

## Sử dụng

```bash
# ví dụ lệnh
```

## Tham khảo

- [Liên kết](https://example.com)
')
)
INSERT INTO note_templates(title,icon,content)
SELECT * FROM seeds WHERE NOT EXISTS(SELECT 1 FROM note_templates);
