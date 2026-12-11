/** @type {import('tailwindcss').Config} */
// Bảng màu + font của giao diện "bản cũ" (03/2026), dựng lại 12/2026 trên nền bảo mật mới.
// Tên token giữ nguyên (paper, clay, line…) vì assets/js/site.js và các trang con đang dùng.
export default {
  content: ['./index.html', './privacy.html', './tin-tuc/*.html', './work/*.html', './blog/*.html', './assets/js/*.js'],
  theme: {
    extend: {
      colors: {
        paper: '#FCF9F4',      // nền chính — giấy ngà
        cream: '#F3EEE6',      // nền thẻ / ô nhập
        sand: '#E7E1D8',       // nền dải Đối tác, footer
        line: '#E0D5C8',       // viền
        ink: '#1C1C19',        // chữ chính
        stone: '#4F453B',      // chữ phụ (đủ tương phản trên nền ngà)
        clay: '#C05C3F',       // đất nung — nút, chatbot
        'clay-deep': '#A64D33',
        bronze: '#71522C',     // nâu đồng — nhãn, chữ nhấn
        gold: '#735C00',       // vàng ô-liu — chữ ký "Nữ Quân Sư"
        espresso: '#31302D',   // nền đậm (trang con đang ẩn)
        pine: '#2E4B43',
        indigo2: '#2C3A52',
      },
      fontFamily: {
        serif: ['"Noto Serif"', 'Georgia', 'serif'],
        sans: ['"Be Vietnam Pro"', 'system-ui', 'sans-serif'],
        script: ['"Dancing Script"', 'cursive'],
      },
      maxWidth: { site: '76rem' },
    },
  },
  plugins: [],
};
