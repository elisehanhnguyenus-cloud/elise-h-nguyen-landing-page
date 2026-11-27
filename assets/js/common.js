// Dùng chung cho mọi trang: năm ở footer + menu mobile.
// Script để ở file riêng (không viết inline trong HTML) vì CSP chỉ cho chạy script từ chính website
// (script-src 'self') — script lạ bị chèn vào trang sẽ không chạy được.
(function () {
  var year = document.getElementById('year');
  if (year) year.textContent = new Date().getFullYear();

  var toggle = document.getElementById('menu-toggle');
  var menu = document.getElementById('mobile-menu');
  var iconMenu = document.getElementById('icon-menu');
  var iconClose = document.getElementById('icon-close');
  if (!toggle || !menu) return;
  function setOpen(open) {
    menu.hidden = !open;
    if (iconMenu) iconMenu.hidden = open;
    if (iconClose) iconClose.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', function () { setOpen(menu.hidden); });
  menu.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () { setOpen(false); });
  });
})();
