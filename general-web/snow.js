(() => {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;';
  document.body.appendChild(canvas);
  const rules = {
    'KOutNet — Kommunication Out Network': '.frow,.news-item',
    'registration.html': '.page-wrap,.card',
    'Загрузка — KOutNet': '.folder,.folder-panel',
    'ShitPosting': 'main,#loginBox.panel',
    'markdown': '.help,#panel',
    'KoutNet Задачи': 'article.card,.toolbar',
    'Вход в SP': '.box',
    'Жалобы': 'button,.card',
    'ограничения': '.help,#panel'
  };

  let cls = 'img, input';
  for (const [path, extra] of Object.entries(rules)) {
    if ((location.pathname + document.title).includes(path)) cls += ',' + extra;
  }

  document.head.insertAdjacentHTML('beforeend', `<style>${cls}{position:relative!important;z-index:10!important}</style>`);

  const ctx = canvas.getContext('2d');
  let w, h, flakes = [];

  function init() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
    flakes = Array.from({ length: 90 }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 1.1 + Math.random() * 2.5,
      vy: 0.7 + Math.random() * 1.5,
      vx: (Math.random() - 0.5) * 0.5
    }));
  }

  function draw() {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    for (const f of flakes) {
      f.y += f.vy;
      f.x += f.vx;
      if (f.y > h) { f.y = -5; f.x = Math.random() * w; }
      if (f.x > w) f.x = 0;
      if (f.x < 0) f.x = w;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(draw);
  }

  window.addEventListener('resize', init);
  init();
  draw();
})();
