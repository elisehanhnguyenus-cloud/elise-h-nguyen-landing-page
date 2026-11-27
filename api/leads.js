import { put } from '@vercel/blob';
import { isAllowedOrigin, rateLimiter, firstForwardedIp } from './_guard.js';

// ============================================================
// /api/leads — nhận form liên hệ → Notion (+ file đính kèm → Vercel Blob)
// Bảo vệ: chỉ nhận từ chính website (Origin), honeypot chống bot,
// giới hạn tần suất theo IP, validate dữ liệu, allowlist loại file.
// ============================================================

const DATABASE_ID = process.env.NOTION_DATABASE_ID || '3308ed608af9804c8401c5599ef4f556';
// Vercel Functions chỉ nhận body tối đa 4.5MB. Tệp 3MB → ~4.0MB base64 + các trường khác → vẫn lọt.
// Đổi số này thì đổi cả MAX_FILE và nhãn "≤ 3MB" ở index.html / assets/js/site.js.
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const ALLOWED_EXT = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const isRateLimited = rateLimiter('leads', 5, 10 * 60 * 1000);

// @vercel/blob mặc định thử lại 10 lần (chờ tăng dần) khi Blob lỗi → function có thể hết giờ
// trước khi kịp ghi Notion. Giới hạn số lần thử + thời gian chờ để lead luôn được ghi.
if (!process.env.VERCEL_BLOB_RETRIES) process.env.VERCEL_BLOB_RETRIES = '2';
const UPLOAD_TIMEOUT_MS = 6000;

// Chủ đề trên form → option có sẵn trong cột Subject của Notion. Giữ danh sách cố định:
// Notion tự tạo option mới khi gặp tên lạ, nên không bao giờ ghi thẳng chuỗi khách gửi.
// Chủ đề gốc vẫn được ghi đầy đủ ở đầu cột Message.
const SUBJECT_MAP = {
  'Strategic Brand Advisory': 'Consulting',
  'Copywriting & Narrative': 'Storytelling',
  'Publishing & Editorial': 'Storytelling',
  'Call Request': 'Consulting',
  'Booking & Appointment': 'Consulting',
};

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Tên tệp an toàn: lấy đuôi từ tên GỐC (không cắt mất đuôi khi tên dài), bỏ dấu tiếng Việt ở phần thân.
function safeFileName(name) {
  const base = name.replace(/^.*[\\/]/, '').normalize('NFC');
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9._-]/g, '_').replace(/_+/g, '_')
    .slice(0, 70) || 'file';
  return { ext, safeName: `${stem}.${ext}` };
}

// Notion giới hạn mỗi đoạn rich_text 2000 ký tự → chia nhỏ thay vì cắt cụt (tối đa 100 đoạn).
// Duyệt theo code point để không tách đôi emoji; đo theo .length (UTF-16) cho chắc.
function richText(s) {
  const parts = [];
  let cur = '';
  for (const ch of s) {
    if (cur.length + ch.length > 1990) { parts.push(cur); cur = ''; }
    cur += ch;
  }
  if (cur) parts.push(cur);
  return parts.slice(0, 100).map((content) => ({ text: { content } }));
}

// Upload có hạn giờ: Blob lỗi/treo thì vẫn ghi lead vào Notion (kèm ghi chú), không làm hỏng cả lead.
async function uploadWithTimeout(pathname, buffer, contentType) {
  const ac = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ac.abort(); reject(new Error('upload_timeout')); }, UPLOAD_TIMEOUT_MS);
  });
  try {
    const blob = await Promise.race([
      put(pathname, buffer, { access: 'public', addRandomSuffix: true, contentType, abortSignal: ac.signal }),
      timeout,
    ]);
    return blob.url;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }
  if (!isAllowedOrigin(req.headers.host, req.headers.origin || req.headers.referer)) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }
  const ip = firstForwardedIp(req.headers['x-forwarded-for']) || req.headers['x-real-ip'] || 'unknown';
  if (isRateLimited(ip)) {
    return res.status(429).json({ success: false, message: 'Bạn gửi quá nhanh, vui lòng thử lại sau ít phút.' });
  }

  const NOTION_TOKEN = process.env.NOTION_SECRET;
  if (!NOTION_TOKEN) {
    console.error('NOTION_SECRET chưa được cấu hình trên Vercel.');
    return res.status(503).json({ success: false, message: 'Hệ thống nhận yêu cầu đang tạm gián đoạn.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};

  // Honeypot: người thật không thấy ô "website"; bot điền vào → giả vờ thành công, không ghi gì.
  if (str(body.website, 10)) {
    return res.status(200).json({ success: true, message: 'Lead recorded successfully!' });
  }

  const fullName = str(body.fullName, 120);
  const email = str(body.email, 200);
  const company = str(body.company, 200);
  const subject = str(body.subject, 80);
  const message = str(body.message, 5000);
  const portfolioLink = str(body.portfolioLink, 500);

  if (fullName.length < 2 || !EMAIL_RE.test(email) || message.length < 3) {
    return res.status(400).json({ success: false, message: 'Vui lòng điền đủ họ tên, email hợp lệ và nội dung.' });
  }
  if (portfolioLink && !/^https?:\/\/\S+$/i.test(portfolioLink)) {
    return res.status(400).json({ success: false, message: 'Link tài liệu phải bắt đầu bằng http:// hoặc https://' });
  }

  // ---- Tệp đính kèm: kiểm tra trước, upload sau (lỗi upload không chặn việc ghi lead) ----
  let fileStored = null; // null = khách không gửi tệp
  let fileNote = '';
  const attachment = body.attachment;
  if (attachment && typeof attachment === 'object' && typeof attachment.data === 'string' && typeof attachment.name === 'string') {
    const { ext, safeName } = safeFileName(attachment.name);
    if (!ALLOWED_EXT[ext]) {
      return res.status(400).json({ success: false, message: 'Chỉ nhận file PDF, DOC, DOCX, JPG, PNG.' });
    }
    // base64 dài hơn ~1.37× dung lượng thật — chặn sớm trước khi decode
    if (attachment.data.length > MAX_FILE_BYTES * 1.4) {
      return res.status(413).json({ success: false, message: 'Tệp vượt quá 3MB — vui lòng gửi link Drive/Dropbox thay vì đính kèm.' });
    }
    const fileBuffer = Buffer.from(attachment.data, 'base64');
    if (fileBuffer.length > MAX_FILE_BYTES) {
      return res.status(413).json({ success: false, message: 'Tệp vượt quá 3MB — vui lòng gửi link Drive/Dropbox thay vì đính kèm.' });
    }
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      console.error('BLOB_READ_WRITE_TOKEN chưa được cấu hình — tệp đính kèm không được lưu.');
      fileStored = false;
    } else {
      try {
        const url = await uploadWithTimeout(`leads/${safeName}`, fileBuffer, ALLOWED_EXT[ext]);
        fileStored = true;
        fileNote = `Tệp đính kèm: ${url}`;
      } catch (e) {
        console.error('Blob upload failed:', e && e.message);
        fileStored = false;
      }
    }
    if (!fileStored) fileNote = `⚠ Khách có gửi tệp "${safeName}" nhưng hệ thống chưa lưu được — hãy xin lại tệp qua email.`;
  }

  try {
    // Link và ghi chú tệp đặt LÊN ĐẦU để không bao giờ bị mất khi khách viết dài.
    const header = [`[${subject || 'Contact Form'}]`];
    if (portfolioLink) header.push(`Link Portfolio/CV: ${portfolioLink}`);
    if (fileNote) header.push(fileNote);
    const fullMessage = `${header.join('\n')}\n\n${message}`;

    const properties = {
      'Name': { title: [{ text: { content: fullName } }] },
      'Email': { email: email },
      'Company': { rich_text: [{ text: { content: company } }] },
      'Subject': { select: { name: SUBJECT_MAP[subject] || 'Other' } },
      'Message': { rich_text: richText(fullMessage) },
    };

    const response = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${NOTION_TOKEN}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28',
      },
      body: JSON.stringify({ parent: { database_id: DATABASE_ID }, properties }),
    });

    if (!response.ok) {
      console.error('Notion Error:', await response.text());
      throw new Error('notion_failed');
    }

    return res.status(200).json({ success: true, message: 'Lead recorded successfully!', fileStored });
  } catch (error) {
    console.error('Server Error:', error);
    // Không trả chi tiết lỗi nội bộ cho client
    return res.status(500).json({ success: false, message: 'Chưa gửi được, vui lòng thử lại hoặc email trực tiếp.' });
  }
}
