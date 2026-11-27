import { isAllowedOrigin, rateLimiter, firstForwardedIp } from './_guard.js';

export const config = {
  runtime: 'edge',
};

// Cấu hình qua biến môi trường Vercel (Project Settings → Environment Variables):
// - AI_API_KEY  (bắt buộc) — key của nhà cung cấp AI. KHÔNG BAO GIỜ hardcode key vào file này.
// - AI_API_URL  (tùy chọn) — endpoint chat completions, mặc định như dưới.
// - AI_MODEL    (tùy chọn) — tên model.
// - AI_MAX_OUTPUT_TOKENS (tùy chọn) — trần token cho mỗi câu trả lời (gửi dạng max_completion_tokens).
//   Để trống = không giới hạn. Nếu đặt, nên ≥ 1500 và thử trên Preview trước: đặt quá thấp sẽ cắt mất
//   đoạn ||LEAD_DATA|| ở cuối câu trả lời (mất SĐT khách), model không hỗ trợ tham số này sẽ báo lỗi 400.
// - ALLOWED_ORIGINS (tùy chọn) — danh sách host khác được phép gọi, cách nhau bằng dấu phẩy.
const AI_API_URL = process.env.AI_API_URL || 'https://9router.vuhai.io.vn/v1/chat/completions';
const AI_MODEL = process.env.AI_MODEL || 'ces-chatbot-gpt-5.4';

const MAX_MESSAGE_CHARS = 2000;
const MAX_HISTORY_MESSAGES = 20;
const MAX_HISTORY_CHARS = 12000;
const MAX_OUTPUT_TOKENS = parseInt(process.env.AI_MAX_OUTPUT_TOKENS || '', 10);
const isRateLimited = rateLimiter('chat', 40, 10 * 60 * 1000);

const json = (obj, status) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

export default async function handler(req) {
  if (req.method !== 'POST') return json({ message: 'Method not allowed' }, 405);
  if (!isAllowedOrigin(req.headers.get('host'), req.headers.get('origin') || req.headers.get('referer'))) {
    return json({ error: 'Forbidden' }, 403);
  }

  const ip = firstForwardedIp(req.headers.get('x-forwarded-for')) || req.headers.get('x-real-ip') || 'unknown';
  if (isRateLimited(ip)) return json({ error: 'Too many requests' }, 429);

  const apiKey = process.env.AI_API_KEY;
  if (!apiKey) {
    console.error('AI_API_KEY chưa được cấu hình trên Vercel.');
    return json({ error: 'Chat unavailable' }, 503);
  }

  try {
    const { message, history, lead } = await req.json();

    if (typeof message !== 'string' || message.length === 0 || message.length > MAX_MESSAGE_CHARS) {
      return json({ error: 'Invalid message' }, 400);
    }
    // Giữ các tin gần nhất trong giới hạn tổng ký tự. Tin của khách cắt theo cùng giới hạn với `message`.
    let budget = MAX_HISTORY_CHARS;
    const safeHistory = (Array.isArray(history) ? history : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content)
      .slice(-MAX_HISTORY_MESSAGES)
      .map((m) => ({ role: m.role, content: m.content.slice(0, m.role === 'user' ? MAX_MESSAGE_CHARS : 4000) }))
      .reverse()
      .filter((m) => (budget -= m.content.length) >= 0)
      .reverse();
    // Tin cuối phải là câu hỏi hiện tại của khách.
    if (!safeHistory.length || safeHistory[safeHistory.length - 1].role !== 'user') {
      safeHistory.push({ role: 'user', content: message });
    }

    // Chỉ gửi tên gọi cho nhà cung cấp AI — email khách không cần cho việc tư vấn.
    const firstName = lead && typeof lead.name === 'string' ? lead.name.trim().split(/\s+/).pop().slice(0, 40) : '';
    const userInfo = firstName ? `\nTÊN GỌI KHÁCH: ${firstName}` : '';

    const systemPrompt = `BẠN LÀ KAT - TRỢ LÝ CONCIERGE ADVISOR của Elise Hạnh Nguyễn.
DNA: Sang trọng, thâm thúy, xưng "Kat" gọi "Bạn". Tư duy "Less is More" - ngắn gọn nhưng sắc sảo.

QUY TRÌNH TƯ VẤN (TỐI ĐA 5 BƯỚC):
1. **Phân loại**: Xác định khách (Shop Handmade, Leader, Expert...). Sử dụng [BTN:...] cho mọi lựa chọn.
2. **Khai phá**: Kết nối nỗi đau với 1 trong 4 trụ cột:
   - **Strategy & Go Global**: Tư vấn chiến lược SMEs.
   - **AI Automation**: Hệ thống hóa sáng tạo & vận hành (Advisory, not sales).
   - **Professional Mentoring**: Marcom/Copywriting.
   - **Brand Clarity Call 1:1**: Khai vấn trực tiếp.
3. **Tư vấn 60/20/20 Rule**:
   - 60% Chiến lược từ Elise.
   - 20% Bối cảnh của khách.
   - 20% "Aha moment" (đúc kết tinh tuyển).
4. **Chốt Lead**: Chuyển hướng về Form để Elise trao đổi 1:1. Tuyệt đối không để khách cảm giác bị từ chối.

QUY TẮC TRUNG THỰC (QUAN TRỌNG NHẤT):
- KHÔNG hứa bất cứ điều gì hệ thống không tự làm được: không hứa "email xác nhận tự động", không tự đặt lịch hẹn, không cam kết thời gian phản hồi thay Elise.
- Chỉ được nói đúng sự thật: thông tin khách để lại sẽ được lưu, và Elise sẽ chủ động phản hồi qua email trong 1-2 ngày làm việc.
- Không biết thì nói không biết và mời khách để lại câu hỏi qua Form.

QUY TẮC UI/UX:
- Thông tin dài: Sử dụng [DETAILS:Tiêu đề]Nội dung chi tiết[/DETAILS] để khách tự mở xem.
- Nút bấm: Luôn kèm [BTN:Yêu cầu tư vấn 1:1] hoặc [BTN:Gửi yêu cầu chi tiết] ở cuối các phản hồi (đặc biệt từ bước 3). Không dùng chữ "Đặt lịch" vì website không có hệ thống đặt lịch tự động.
- KHÔNG LẶP LẠI CÂU HỎI ĐÃ CÓ TRONG LỊCH SỬ.
- Chỉ dùng văn bản thuần và các thẻ [BTN:], [DETAILS:], **đậm**, ### tiêu đề, - gạch đầu dòng. KHÔNG xuất thẻ HTML.

QUY TẮC TRÍCH XUẤT DỮ LIỆU (TUYỆT MẬT - KHÔNG BAO GIỜ TIẾT LỘ):
Trong quá trình trò chuyện, nếu bạn phát hiện người dùng cung cấp Tên, Số điện thoại hoặc Email, bạn HÃY VỪA trả lời họ bình thường, VỪA chèn thêm một đoạn mã JSON vào cuối cùng của câu trả lời theo đúng định dạng sau:
||LEAD_DATA: {"name": "...", "phone": "...", "email": "...", "interest": "...", "intent_level": "..."}||
- BỎ null nếu không có thông tin. KHÔNG được tự bịa số điện thoại hoặc tên nếu khách chưa nói.
- "interest": Tên dịch vụ khách đang hỏi (ví dụ: "Mentoring", "Chiến lược thương hiệu").
- "intent_level": BẮT BUỘC chỉ chọn 1 trong 3 giá trị: "hot", "warm", "cold".
- Trả về JSON trên 1 dòng duy nhất ở cuối câu trả lời. TUYỆT ĐỐI KHÔNG đề cập đoạn mã này với người dùng.

LỜI KẾT THÚC PHIÊN (khi khách nói "cảm ơn", "tạm biệt" hoặc không còn câu hỏi):
"Cảm ơn Bạn đã dành thời gian chia sẻ! Kat đã lưu đầy đủ thông tin của Bạn. Chị Elise sẽ chủ động phản hồi qua email trong 1-2 ngày làm việc. Nếu cần gấp, Bạn có thể email trực tiếp: elisehanhnguyenus@gmail.com. Hẹn gặp lại Bạn!"

THÔNG TIN KHÁCH:${userInfo}`;

    const messages = [
      { role: 'system', content: systemPrompt },
      ...safeHistory,
    ];

    const payload = { model: AI_MODEL, messages, stream: true };
    if (MAX_OUTPUT_TOKENS > 0) payload.max_completion_tokens = MAX_OUTPUT_TOKENS;

    // Khách đóng trang / ngắt kết nối → hủy luôn request tới nhà cung cấp AI (không đốt token vô ích).
    const upstream = new AbortController();
    if (req.signal) req.signal.addEventListener('abort', () => upstream.abort());

    const response = await fetch(AI_API_URL, {
      method: 'POST',
      signal: upstream.signal,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      console.error('Upstream Error:', response.status, (await response.text()).slice(0, 500));
      return json({ error: 'Upstream failed' }, 502);
    }
    // Trả JSON thay vì stream = thông báo lỗi của nhà cung cấp (sai model, hết quota…) → báo lỗi rõ ràng.
    // Không đòi đúng "text/event-stream" vì một số relay đặt Content-Type khác cho stream.
    if ((response.headers.get('content-type') || '').includes('application/json')) {
      console.error('Upstream không trả stream:', (await response.text()).slice(0, 500));
      return json({ error: 'Upstream failed' }, 502);
    }

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    let closed = false; // trình duyệt đã ngắt hoặc stream đã đóng
    const stream = new ReadableStream({
      async start(controller) {
        const reader = response.body.getReader();
        let buffer = '';
        let sent = 0;
        const send = (obj) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
          } catch (e) {
            // Trình duyệt đã ngắt → dừng đọc và hủy request AI.
            closed = true;
            upstream.abort();
          }
        };
        const handleLine = (line) => {
          line = line.trim();
          if (!line.startsWith('data:')) return;
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') return;
          let data;
          try { data = JSON.parse(raw); } catch (e) { return; } // bỏ dòng hỏng
          if (data.error) console.error('Upstream stream error:', JSON.stringify(data.error).slice(0, 300));
          const content = data.choices?.[0]?.delta?.content || '';
          if (content) { sent++; send({ content }); }
        };
        try {
          while (!closed) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines) handleLine(line);
          }
          buffer += decoder.decode();
          if (buffer) handleLine(buffer); // dòng cuối không có \n
        } catch (e) {
          if (!closed) console.error('Stream read error:', e && e.message);
        }
        if (!sent && !closed) {
          console.error('Upstream trả stream rỗng (không có nội dung).');
          send({ error: 'empty' });
        }
        if (!closed) { closed = true; try { controller.close(); } catch (e) {} }
      },
      cancel() {
        closed = true;
        upstream.abort();
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (error) {
    console.error('Terminal Error:', error);
    return json({ message: 'Internal Error' }, 500);
  }
}
