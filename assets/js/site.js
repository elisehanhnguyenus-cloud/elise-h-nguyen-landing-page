// ============================================================
// Trang chủ: chat Kat, thu lead (Google Sheets / Notion), form liên hệ.
// File riêng thay vì script inline để CSP chặn được mọi script lạ (script-src 'self').
// ============================================================

// CTA sách → chọn sẵn chủ đề Publishing
document.querySelectorAll('.js-book-cta').forEach(function (el) {
  el.addEventListener('click', function () {
    var s = document.getElementById('subject');
    if (s) s.value = this.dataset.subject || 'Publishing & Editorial';
  });
});

// ============================================================
// GOOGLE SHEETS — Lead capture (qua /api/sheet; URL Apps Script nằm ở server)
// ============================================================
function newSessionId() { return 'session_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7); }
let AI_CHAT_SESSION_ID = newSessionId();
let _extractedLeadData = {};
let _chatHistoryText = '';
let _sentLead = null;      // bản lead gửi THÀNH CÔNG gần nhất của phiên này
let _sendingLead = false;
let _leadQueued = false;

// Danh tính khách ở cửa sổ chat — hết hạn sau 30 ngày (máy dùng chung không gán nhầm người).
const LEAD_TTL_MS = 30 * 24 * 60 * 60 * 1000;
function getStoredLead() {
  try {
    const v = JSON.parse(localStorage.getItem('kat-lead') || 'null');
    if (v && v.name && Date.now() - (v.at || 0) < LEAD_TTL_MS) return v;
    localStorage.removeItem('kat-lead');
  } catch (e) {}
  return null;
}

// Khối ||LEAD_DATA: {...}|| do AI chèn cuối câu trả lời (có thể nhiều dòng, có thể lặp lại).
const LEAD_RE = /\|\|\s*LEAD_DATA:\s*(\{[\s\S]*?\})\s*\|\|/g;
function hideLeadData(s) {
  return String(s)
    .replace(LEAD_RE, '')
    .replace(/\|\|\s*LEAD_DATA[\s\S]*$/, '') // khối chưa đóng (đang stream)
    .replace(/\|\|?(?:L(?:E(?:A(?:D(?:_(?:D(?:A(?:T(?:A)?)?)?)?)?)?)?)?)?\s*$/, ''); // dấu hiệu vừa tới một nửa
}
const LEAD_KEYS = ['name', 'phone', 'email', 'interest', 'intent_level'];
function parseLeadBlock(raw) {
  try { return JSON.parse(raw); } catch (e) {}
  // JSON lỗi (nháy đơn, dấu phẩy thừa…) → bóc từng trường cho chắc.
  const out = {};
  LEAD_KEYS.forEach(function (k) {
    const m = raw.match(new RegExp('["\']?' + k + '["\']?\\s*:\\s*["\']([^"\'\\n]*)["\']'));
    if (m) out[k] = m[1];
  });
  return out;
}

const INTENT_RANK = { cold: 1, warm: 2, hot: 3 };
function currentLeadRow() {
  const stored = getStoredLead() || {};
  return {
    // Tên khách tự nhập ở cổng chat đầy đủ hơn tên AI đoán ra → ưu tiên.
    name: stored.name || _extractedLeadData.name || '',
    email: _extractedLeadData.email || stored.email || '',
    phone: _extractedLeadData.phone || '',
    interest: _extractedLeadData.interest || '',
    intent_level: _extractedLeadData.intent_level || ''
  };
}
// Chỉ thêm một dòng Sheets khi có thông tin THẬT SỰ mới — tránh một khách thành nhiều dòng.
function hasNewLeadInfo(row, prev) {
  if (!prev) return true;
  const digits = function (s) { return String(s || '').replace(/\D/g, ''); };
  if (digits(row.phone) && digits(row.phone) !== digits(prev.phone)) return true;
  if (row.email && row.email.toLowerCase() !== String(prev.email || '').toLowerCase()) return true;
  if (row.interest && !prev.interest) return true;
  if ((INTENT_RANK[row.intent_level] || 0) > (INTENT_RANK[prev.intent_level] || 0)) return true;
  return false;
}
async function syncLead() {
  if (_sendingLead) { _leadQueued = true; return; }
  const row = currentLeadRow();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(row.email) && String(row.phone).replace(/\D/g, '').length < 6) return;
  if (!hasNewLeadInfo(row, _sentLead)) return;
  _sendingLead = true;
  const sid = AI_CHAT_SESSION_ID;
  const ok = await sendLeadToGoogleSheets(row, _chatHistoryText);
  _sendingLead = false;
  // Gửi lỗi thì KHÔNG đánh dấu đã gửi → lần có dữ liệu kế tiếp sẽ gửi lại.
  if (ok && sid === AI_CHAT_SESSION_ID) _sentLead = row;
  if (_leadQueued) { _leadQueued = false; syncLead(); }
}

function processAIResponse(aiResponse, chatHistoryArray) {
  let formattedHistory = '';
  if (chatHistoryArray && chatHistoryArray.length > 0) {
    var pairs = [];
    for (var i = 0; i < chatHistoryArray.length; i++) {
      var msg = chatHistoryArray[i];
      var cleanContent = hideLeadData(msg.content).trim();
      if (!cleanContent) continue;
      var role = msg.role === 'user' ? 'Khách' : 'Kat';
      var snippet = cleanContent.length > 400 ? cleanContent.substring(0, 400) + '…' : cleanContent;
      pairs.push('[' + (i + 1) + '] ' + role + ': ' + snippet);
    }
    formattedHistory = '=== LỊCH SỬ CHAT [' + chatHistoryArray.length + ' tin] - ' + new Date().toLocaleString('vi-VN') + ' ===\n\n' + pairs.join('\n\n');
  }
  if (formattedHistory) _chatHistoryText = formattedHistory;

  let found = false;
  for (const m of String(aiResponse).matchAll(LEAD_RE)) {
    const leadData = parseLeadBlock(m[1]);
    LEAD_KEYS.forEach(function (k) {
      if (typeof leadData[k] === 'string' && leadData[k].trim()) { _extractedLeadData[k] = leadData[k].trim(); found = true; }
    });
  }
  // Gửi ngay khi AI nhận ra thông tin mới (SĐT, nhu cầu, mức quan tâm).
  if (found) syncLead();
  return hideLeadData(aiResponse).trim();
}

async function sendLeadToGoogleSheets(leadData, chatHistoryText, extraFields) {
  var payloadObj = {
    name: leadData.name || '', phone: leadData.phone || '', email: leadData.email || '',
    company: (extraFields && extraFields.company) || '',
    subject: (extraFields && extraFields.subject) || '',
    source: String(window.location.href),
    sessionId: AI_CHAT_SESSION_ID,
    chatHistory: chatHistoryText || '',
    portfolioLink: (extraFields && extraFields.portfolioLink) || '',
    attachmentName: (extraFields && extraFields.attachmentName) || '',
    timestamp: new Date().toLocaleString('vi-VN'),
    interest: leadData.interest || (extraFields && extraFields.interest) || '',
    intent_level: leadData.intent_level || (extraFields && extraFields.intent_level) || ''
  };
  var body = JSON.stringify(payloadObj);
  // keepalive giúp lead kịp gửi khi khách rời trang, nhưng trình duyệt chỉ cho body keepalive ≤ 64KB (tính theo byte).
  var bytes = body.length * 3;
  try { bytes = new Blob([body]).size; } catch (e) {}
  for (var attempt = 0; attempt < 2; attempt++) {
    try {
      var res = await fetch('/api/sheet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: bytes < 60000 });
      if (res.ok) return true;
      if (res.status < 500) return false; // dữ liệu bị từ chối / gửi quá nhanh — gửi lại cũng vô ích
    } catch (err) { console.warn('Lỗi gửi Google Sheets:', err); }
    if (attempt === 0) await new Promise(function (r) { setTimeout(r, 2500); });
  }
  return false;
}

// ============================================================
// CHATBOT
// ============================================================
(function () {
  const refs = {
    toggle: document.getElementById('chat-toggle'),
    window: document.getElementById('chat-window'),
    close: document.getElementById('close-chat'),
    form: document.getElementById('chat-form'),
    input: document.getElementById('chat-input'),
    messages: document.getElementById('chat-messages'),
    submit: document.getElementById('chat-submit'),
    iconOpen: document.getElementById('chat-icon-open'),
    iconClose: document.getElementById('chat-icon-close')
  };
  if (!refs.toggle || !refs.window) return;

  let isOpen = false;
  let chatHistory = [];
  let busy = false;        // đang chờ Kat trả lời
  let chatGen = 0;         // tăng khi khách bấm "Đổi thông tin" → bỏ mọi câu trả lời cũ đang về
  let chatAbort = null;
  const gate = document.getElementById('chat-gate');
  const gateForm = document.getElementById('gate-form');

  function toggleChat() {
    isOpen = !isOpen;
    refs.window.classList.toggle('hidden', !isOpen);
    refs.window.classList.toggle('flex', isOpen);
    if (refs.iconOpen) { refs.iconOpen.hidden = isOpen; refs.iconClose.hidden = !isOpen; }
    if (isOpen) {
      const lead = getStoredLead();
      if (!lead) { showGate(); return; }
      if (!refs.messages.children.length) {
        const b = addBubble('Chào mừng trở lại, **' + lead.name + '**! Kat có thể giúp gì cho Bạn hôm nay?', false);
        b.insertAdjacentHTML('beforeend', '<div class="mt-2"><button type="button" data-chat-action="reset" class="text-[11px] text-stone underline underline-offset-2 hover:text-clay">Không phải bạn? Đổi thông tin</button></div>');
      }
      if (refs.input) refs.input.focus();
    }
  }

  function showGate() {
    if (!gate) return;
    gate.classList.remove('hidden');
    gate.classList.add('flex');
  }

  if (gateForm) {
    gateForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = document.getElementById('gate-name').value.trim();
      var email = document.getElementById('gate-email').value.trim();
      try { localStorage.setItem('kat-lead', JSON.stringify({ name: name, email: email, at: Date.now() })); } catch (err) {}
      if (gate) { gate.classList.add('hidden'); gate.classList.remove('flex'); }
      if (!_chatHistoryText) {
        _chatHistoryText = '[Bat dau phien] ' + new Date().toLocaleString('vi-VN') + ' — Khach ' + name + ' (' + email + ') vao phong tu van Kat.';
      }
      syncLead();
      var welcomeMsg = 'Xin chào **' + name + '**! Em là Kat — Concierge Advisor của chị Elise.\n\nEm đã ghi nhận thông tin liên hệ của anh/chị. Để em hỗ trợ tốt nhất, anh/chị đang cần tư vấn về lĩnh vực nào?'
        + '\n\n[BTN:Chiến lược thương hiệu][BTN:AI Automation][BTN:Mentoring Cá nhân][BTN:Yêu cầu Call 1:1]';
      setTimeout(function () { addBubble(welcomeMsg, false); }, 300);
      if (refs.input) refs.input.focus();
    });
  }

  refs.toggle.addEventListener('click', toggleChat);
  if (refs.close) refs.close.addEventListener('click', toggleChat);

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatContent(html) {
    if (!html) return '';
    html = escapeHtml(hideLeadData(html));
    html = html.replace(/\[SAVE_TO_NOTION:.*?\]/g, '');
    // Nút: nhãn đã được escape ở trên nên an toàn trong thuộc tính; bỏ * và # để không lẫn với định dạng.
    html = html.replace(/\[BTN:([^\]]*)\]/g, (match, label) => {
      const l = label.replace(/[*#]/g, '').trim();
      if (!l) return '';
      const isAction = /Đặt lịch|Yêu cầu|Gửi yêu cầu|Tư vấn|Clarity|Contact/i.test(l);
      const attr = isAction ? 'data-chat-action="calendar"' : `data-quick-reply="${l}"`;
      return `<button type="button" ${attr} class="inline-block m-1 px-3.5 py-2 bg-paper border border-clay/30 text-clay rounded-md text-[10px] font-semibold uppercase tracking-wider hover:bg-clay hover:text-paper transition">${l}</button>`;
    });
    html = html.replace(/\[DETAILS:(.*?)\](.*?)\[\/DETAILS\]/gs, (match, title, content) => {
      return `<details class="service-folder bg-clay/5 border border-clay/10 rounded-lg p-3 mb-4 cursor-pointer group"><summary class="font-semibold text-clay text-[11px] uppercase tracking-wider flex items-center justify-between list-none">${title.trim()}<svg class="ic group-open:rotate-180 transition-transform" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary><div class="mt-3 text-sm leading-relaxed text-stone border-t border-clay/10 pt-3">${content.trim().replace(/\n/g, '<br>')}</div></details>`;
    });
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong class="font-semibold text-clay">$1</strong>');
    html = html.replace(/### (.*)/g, '<h4 class="font-semibold text-sm mt-4 mb-2 border-l-2 border-clay pl-3">$1</h4>');
    html = html.replace(/^- (.*)/gm, '<div class="flex gap-2 mt-2 leading-relaxed"><span class="text-clay">●</span><span>$1</span></div>');
    return html.replace(/\n\n/g, '<br><br>').replace(/\n/g, '<br>');
  }

  function addBubble(text, isUser = false, isRaw = false) {
    if (!refs.messages) return;
    const wrap = document.createElement('div');
    wrap.className = `flex items-end gap-2 ${isUser ? 'justify-end' : 'justify-start'} bubble-in mb-4`;
    const b = document.createElement('div');
    b.className = isUser
      ? 'bg-clay text-paper p-4 rounded-xl rounded-tr-sm max-w-[85%] leading-relaxed text-sm'
      : 'bg-paper p-4 rounded-xl rounded-tl-sm max-w-[85%] leading-relaxed text-sm border border-line';
    b.innerHTML = isRaw ? text : formatContent(text);
    wrap.appendChild(b);
    refs.messages.appendChild(wrap);
    refs.messages.scrollTop = refs.messages.scrollHeight;
    return b;
  }

  const TYPING_HTML = '<div class="typing-indicator flex gap-1"><span class="typing-dot"></span><span class="typing-dot" style="animation-delay:0.2s"></span><span class="typing-dot" style="animation-delay:0.4s"></span></div>';

  // Trả về false nếu tin chưa được nhận (đang chờ câu trả lời trước) để ô nhập giữ nguyên chữ.
  function processChat(text) {
    if (!text || busy) return false;
    busy = true;
    if (refs.submit) refs.submit.disabled = true;
    runChat(text);
    return true;
  }

  async function runChat(text) {
    const gen = chatGen;
    const ac = new AbortController();
    chatAbort = ac;
    const timer = setTimeout(function () { ac.abort(); }, 90000);
    addBubble(text, true);
    chatHistory.push({ role: 'user', content: text });
    const typingBubble = addBubble(TYPING_HTML, false, true);
    const removeTyping = function () { if (typingBubble && typingBubble.parentElement) typingBubble.parentElement.remove(); };
    let aiBubble = null;
    let fullAiContent = '';
    let failed = false;
    try {
      const stored = getStoredLead();
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, history: chatHistory.slice(-20), lead: stored ? { name: stored.name } : {} }),
        signal: ac.signal
      });
      if (!response.ok || !response.body) throw new Error('Failed');
      const reader = response.body.getReader();
      // Đệm theo dòng + decode dạng stream: sự kiện bị cắt giữa hai lần đọc (kể cả giữa ký tự tiếng Việt) không bị mất.
      const decoder = new TextDecoder();
      let buf = '';
      const handleLine = function (line) {
        line = line.trim();
        if (!line.startsWith('data:') || gen !== chatGen) return;
        let data;
        try { data = JSON.parse(line.slice(5).trim()); } catch (e) { return; }
        if (data && typeof data.content === 'string' && data.content) {
          if (!aiBubble) { removeTyping(); aiBubble = addBubble('', false, true); }
          fullAiContent += data.content;
          aiBubble.innerHTML = formatContent(fullAiContent);
          refs.messages.scrollTop = refs.messages.scrollHeight;
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop();
        lines.forEach(handleLine);
      }
      buf += decoder.decode();
      if (buf) handleLine(buf);
      if (!fullAiContent) throw new Error('empty');
    } catch (err) {
      failed = true;
    } finally {
      clearTimeout(timer);
    }
    if (gen !== chatGen) return; // khách đã "Đổi thông tin" — bỏ câu trả lời của phiên cũ

    removeTyping();
    if (fullAiContent) {
      chatHistory.push({ role: 'assistant', content: fullAiContent });
      const cleanContent = processAIResponse(fullAiContent, chatHistory);
      if (aiBubble) aiBubble.innerHTML = formatContent(cleanContent);
    }
    if (failed) {
      addBubble(fullAiContent
        ? 'Kết nối bị gián đoạn giữa chừng. Bạn có thể hỏi lại, hoặc gửi yêu cầu qua form Liên hệ bên dưới nhé.'
        : 'Em gặp chút gián đoạn kết nối. Bạn vui lòng thử lại, hoặc gửi yêu cầu qua form Liên hệ bên dưới nhé.');
      // Trả lại tin khách vừa gõ để không phải gõ lại (vd. số điện thoại).
      if (!fullAiContent && refs.input && !refs.input.value) refs.input.value = text;
    }
    busy = false;
    if (refs.submit) refs.submit.disabled = false;
    if (isOpen && refs.input) refs.input.focus();
  }

  if (refs.form) {
    refs.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const msg = refs.input.value.trim();
      if (msg && processChat(msg)) refs.input.value = '';
    });
  }

  function handleChatAction(type) {
    if (type === 'reset') {
      chatGen++;
      if (chatAbort) chatAbort.abort();
      busy = false;
      if (refs.submit) refs.submit.disabled = false;
      try { localStorage.removeItem('kat-lead'); } catch (e) {}
      chatHistory = [];
      _extractedLeadData = {};
      _chatHistoryText = '';
      _sentLead = null;
      _leadQueued = false;
      AI_CHAT_SESSION_ID = newSessionId();
      refs.messages.innerHTML = '';
      if (gateForm) gateForm.reset();
      showGate();
      return;
    }
    if (type === 'calendar') {
      const contactEl = document.getElementById('contact');
      if (contactEl) contactEl.scrollIntoView({ behavior: 'smooth' });
      if (isOpen) toggleChat();
    } else if (type === 'services') {
      processChat('Tôi muốn tìm hiểu về các dịch vụ');
    }
  }

  refs.window.addEventListener('click', (e) => {
    const b = e.target.closest('[data-chat-action],[data-quick-reply]');
    if (!b) return;
    if (b.dataset.chatAction) handleChatAction(b.dataset.chatAction);
    else processChat(b.dataset.quickReply);
  });

  // ============================================================
  // CONTACT FORM — gửi thật, báo trạng thái thật
  // ============================================================
  const contactForm = document.getElementById('leadForm');
  const attachmentInp = document.getElementById('attachment');
  const fileNameDisplay = document.getElementById('fileNameDisplay');
  // Vercel chỉ nhận body ≤ 4.5MB; tệp 3MB sau base64 ≈ 4.0MB. Đổi số này thì đổi cả api/leads.js và nhãn ở index.html.
  const MAX_FILE = 3 * 1024 * 1024;
  const TOO_BIG = 'Tệp vượt quá 3MB — vui lòng gửi link Drive/Dropbox thay vì đính kèm.';
  let _lastFormSig = '';

  if (attachmentInp && fileNameDisplay) {
    attachmentInp.addEventListener('change', function () {
      if (this.files && this.files.length > 0) {
        if (this.files[0].size > MAX_FILE) {
          fileNameDisplay.textContent = 'Tệp vượt quá 3MB — vui lòng dùng link';
          fileNameDisplay.classList.add('text-clay');
          this.value = '';
          return;
        }
        fileNameDisplay.textContent = this.files[0].name;
        fileNameDisplay.classList.add('text-clay');
      } else {
        fileNameDisplay.textContent = 'PDF, DOCX, JPG, PNG';
        fileNameDisplay.classList.remove('text-clay');
      }
    });
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  if (contactForm) {
    contactForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = document.getElementById('submitBtn');
      var status = document.getElementById('formStatus');
      if (!contactForm.reportValidity()) return;

      var fullName = document.getElementById('fullName').value.trim();
      var company = document.getElementById('company').value.trim();
      var email = document.getElementById('email').value.trim();
      var subject = document.getElementById('subject').value;
      var message = document.getElementById('message').value.trim();
      var portfolioLink = document.getElementById('portfolioLink').value.trim();
      var file = (attachmentInp && attachmentInp.files && attachmentInp.files[0]) || null;

      status.hidden = false;
      if (file && file.size > MAX_FILE) {
        status.className = 'mt-3 text-sm text-center font-sans text-red-700';
        status.textContent = TOO_BIG;
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Đang gửi…';
      status.className = 'mt-3 text-sm text-center font-sans text-stone';
      status.textContent = 'Đang gửi thông tin…';

      // 1) Google Sheets (kèm lịch sử chat nếu có) — gửi một lần cho mỗi nội dung form; bấm gửi lại không tạo dòng trùng.
      var formSig = JSON.stringify([fullName, email, company, subject, message, portfolioLink, file ? file.name + ':' + file.size : '']);
      if (formSig !== _lastFormSig) {
        _lastFormSig = formSig;
        var formDetails = '[Contact Form]\nTên: ' + fullName + '\nEmail: ' + email + '\nCông ty: ' + (company || 'N/A') + '\nChủ đề: ' + subject + '\nNội dung: ' + message;
        var fullChatLog = (_chatHistoryText ? _chatHistoryText + '\n\n' : '') + formDetails;
        sendLeadToGoogleSheets(
          { name: fullName, phone: _extractedLeadData.phone || '', email: email, interest: _extractedLeadData.interest || '', intent_level: _extractedLeadData.intent_level || '' },
          fullChatLog,
          { company: company, subject: subject, portfolioLink: portfolioLink, attachmentName: file ? file.name : '' }
        ).then(function (ok) { if (!ok && _lastFormSig === formSig) _lastFormSig = ''; });
      }

      // 2) Notion qua /api/leads — chờ kết quả thật
      var userMsg = '';
      try {
        var attachment = null;
        if (file) {
          attachment = { name: file.name, contentType: file.type || 'application/octet-stream', data: await readFileAsBase64(file) };
        }
        var res = await fetch('/api/leads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fullName: fullName, company: company, email: email, subject: subject, message: message, portfolioLink: portfolioLink, attachment: attachment, website: (document.getElementById('hpWebsite') || {}).value || '' })
        });
        var resBody = null;
        try { resBody = await res.json(); } catch (e2) {}
        if (!res.ok) {
          userMsg = (resBody && resBody.message) || (res.status === 413 ? TOO_BIG : '');
          throw new Error('leads_' + res.status);
        }
        status.className = 'mt-3 text-sm text-center font-sans text-clay font-medium';
        status.textContent = (file && resBody && resBody.fileStored === false)
          ? 'Đã gửi thành công! Riêng tệp đính kèm chưa tải lên được — bạn vui lòng gửi tệp qua email elisehanhnguyenus@gmail.com. Elise sẽ phản hồi bạn trong 1–2 ngày làm việc.'
          : 'Đã gửi thành công! Elise sẽ phản hồi bạn qua email trong 1–2 ngày làm việc.';
        contactForm.reset();
        _lastFormSig = '';
        if (fileNameDisplay) { fileNameDisplay.textContent = 'PDF, DOCX, JPG, PNG'; fileNameDisplay.classList.remove('text-clay'); }
      } catch (err) {
        status.className = 'mt-3 text-sm text-center font-sans text-red-700';
        status.textContent = userMsg || 'Chưa gửi được. Bạn vui lòng thử lại, hoặc email trực tiếp: elisehanhnguyenus@gmail.com';
      } finally {
        btn.disabled = false;
        btn.textContent = 'Gửi yêu cầu tư vấn';
      }
    });
  }
})();
