# Elise Hạnh Nguyễn — Personal Website

Website cá nhân: landing page + case study + tạp chí (blog) + chatbot Kat. Deploy trên Vercel.

## Cấu trúc

```
index.html            Trang chủ
work/*.html           5 case study (Emperor Cruises, Lux Cruises Group, Diamond Bay, Lazada, Selly)
blog/*.html           Tạp chí (3 bài + trang danh sách)
privacy.html          Chính sách bảo mật
api/chat.js           Backend chatbot Kat (Vercel Function, Node.js, gọi Claude)
api/leads.js          Backend lead → Notion + Vercel Blob
api/sheet.js          Chuyển lead sang Google Sheets (Apps Script)
api/_guard.js         Kiểm tra nguồn + giới hạn tần suất dùng chung
assets/js/common.js   Script chung mọi trang (năm ở footer, menu mobile)
assets/js/site.js     Script trang chủ (chat Kat, thu lead, form liên hệ)
assets/css/styles.css CSS build sẵn từ Tailwind (KHÔNG sửa tay — sửa src/tailwind.css rồi build lại)
src/tailwind.css      Nguồn CSS + design tokens trong tailwind.config.js
scripts/              Script tối ưu ảnh
```

## Biến môi trường (Vercel → Project Settings → Environment Variables)

| Tên | Bắt buộc | Ghi chú |
|---|---|---|
| `ANTHROPIC_API_KEY` | ✅ | Khoá Claude Console của Elise cho chatbot Kat (từ 11/12/2026 Kat gọi thẳng Claude, không qua máy chủ trung gian). **Không bao giờ hardcode vào code.** Biến `AI_API_KEY` của bản cũ không còn được đọc |
| `CLAUDE_MODEL` | — | Đổi model mà không sửa mã, ví dụ `claude-sonnet-5-5`. Mặc định `claude-haiku-5-5` |
| `AI_MAX_OUTPUT_TOKENS` | — | Trần token mỗi câu trả lời của Kat, tính cả phần model suy nghĩ. Mặc định 4000. Giá trị dưới 1500 bị bỏ qua vì sẽ cắt mất đoạn `LEAD_DATA` cuối câu trả lời (mất SĐT khách) |
| `NOTION_SECRET` | ✅ | Token Notion integration cho lead |
| `BLOB_READ_WRITE_TOKEN` | — | Vercel Blob, để upload file đính kèm từ form (tối đa 3MB — giới hạn body 4.5MB của Vercel). Thiếu biến này thì lead vẫn vào Notion, kèm ghi chú "chưa lưu được tệp", và khách được nhắc gửi tệp qua email |
| `NOTION_DATABASE_ID` | — | Database lead trong Notion (có giá trị mặc định) |
| `GAS_URL` | — | URL web app Google Apps Script nhận lead vào Sheets (có giá trị mặc định) |
| `GAS_TOKEN` | — | Mã bí mật gửi kèm tới Apps Script. **Chỉ đặt sau khi Apps Script đã kiểm tra và bỏ trường `token`**, nếu không mã sẽ bị ghi thành một cột trong Sheet |
| `ALLOWED_ORIGINS` | — | Tên miền khác được phép gọi API, cách nhau bằng dấu phẩy (ví dụ khi gắn domain mới song song domain cũ) |

## Bảo mật API

- `api/_guard.js`: kiểm tra Origin/Referer và giới hạn tần suất dùng chung cho `/api/chat`, `/api/leads`, `/api/sheet`. Bộ đếm nằm trong bộ nhớ từng instance nên chỉ chặn spam đơn giản — lớp chặn bền là rule **Rate Limiting** trong Vercel Firewall.
- Trình duyệt không gọi thẳng Google Apps Script; mọi lead vào Sheets đi qua `/api/sheet`.
- Nội dung AI và tên khách luôn được escape trước khi hiển thị; nút trong chat dùng `data-*` + một bộ lắng nghe chung, không dùng `onclick` nội tuyến.
- CSP `script-src 'self'`: **không viết `<script>` inline hay `onclick=` trong HTML** — trình duyệt sẽ chặn. Mọi JavaScript đặt trong `assets/js/` (đã có trong `content` của Tailwind, nhớ `npm run build:css` khi thêm class mới trong JS).
- `.vercelignore` là **allowlist**: chỉ file được liệt kê (`!/...`) mới lên server. Thêm trang/thư mục mới cần lên web thì thêm dòng tương ứng.
- `package-lock.json` được deploy để Vercel cài đúng phiên bản đã vá; chạy `npm audit` định kỳ.
- Cache: font cache 1 năm (immutable); ảnh 1 ngày; CSS/JS luôn kiểm tra bản mới — sửa xong là khách thấy ngay.

## Lệnh

```bash
npm install
npm run build:css   # build lại CSS sau khi sửa class/tokens
npm run watch:css   # build tự động khi đang dev
npm run images      # tối ưu lại ảnh trong assets/images
```

## Khi mua domain

Tìm và thay toàn bộ `web1-chi-one.vercel.app` bằng domain mới trong: `index.html`, `work/*.html`, `blog/*.html`, `privacy.html`, `sitemap.xml`, `robots.txt` (đã đánh dấu chú thích `ĐỔI KHI CÓ DOMAIN`).
