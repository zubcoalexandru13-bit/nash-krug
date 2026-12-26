'use strict';
// Раздел «Игры». Приложения живут в отдельных репозиториях и грузятся только по нажатию кнопки.

const COVER = `<svg class="cover" viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1a1233"/><stop offset="1" stop-color="#7c3f6b"/></linearGradient></defs>
  <rect width="320" height="160" fill="url(#sky)"/><circle cx="252" cy="42" r="22" fill="#e9e3f7"/>
  <path d="M0 112L40 96 70 108 120 84 170 110 220 92 270 106 320 90V160H0z" fill="#1d1730"/>
  <path d="M0 128Q90 116 170 128T320 122V160H0z" fill="#0b0a10"/>
  <g fill="#9b7bea"><path d="M62 112l14-20h40l18 18 26 4v18H58v-16z"/></g>
  <path d="M80 97h15v13H72zM100 97h14l13 13h-27z" fill="#1a1233"/>
  <g fill="#0b0a10" stroke="#c9cbd6" stroke-width="4"><circle cx="82" cy="132" r="11"/><circle cx="142" cy="132" r="11"/></g>
  <g stroke="#8fdcb4" stroke-width="5" stroke-linecap="round" fill="none"><path d="M236 108v18l-8 16M236 126l9 16M236 112l-20 3M236 116l-18 8"/><path d="M282 104v18l-7 16M282 122l8 16M282 108l-18 2"/></g>
  <g fill="#8fdcb4"><circle cx="237" cy="100" r="8"/><circle cx="283" cy="96" r="7"/></g></svg>`;

const ENGLISH_COVER = `<svg class="cover" viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect width="320" height="160" fill="#2a8f6a"/><circle cx="276" cy="24" r="62" fill="#4fb63f"/><circle cx="30" cy="150" r="54" fill="#3f9e32"/>
  <path d="M70 34h116a18 18 0 0 1 18 18v36a18 18 0 0 1-18 18h-70l-30 24 6-24H70a18 18 0 0 1-18-18V52a18 18 0 0 1 18-18z" fill="#fff"/>
  <path d="M190 66h66a16 16 0 0 1 16 16v26a16 16 0 0 1-16 16h-6l6 18-24-18h-42a16 16 0 0 1-16-16V82a16 16 0 0 1 16-16z" fill="#ffd84d"/>
  <g font-family="sans-serif" font-weight="800" text-anchor="middle" fill="#1f4d17"><text x="128" y="82" font-size="32">Hello!</text><text x="223" y="104" font-size="24">ABC</text></g></svg>`;

const APPS = [
  { id: 'survivor', title: 'Выживший', about: 'Зомби, машины, гонки и выживание.', button: 'Играть', cover: COVER,
    url: 'https://zubcoalexandru13-bit.github.io/vyzhivshiy-online/' },
  { id: 'english', title: 'Изучаем английский вместе с Алексом', about: 'Уроки, игры и повторение слов.', button: 'Учиться', cover: ENGLISH_COVER,
    url: 'https://zubcoalexandru13-bit.github.io/alex-english/' }
];

async function viewGames(box) {
  box.innerHTML = APPS.map((g) => `<article class="card gamecard">${g.cover}<div class="gameinfo"><h2>${g.title}</h2>
    <p>${g.about}</p><button class="btn wide" data-app="${g.id}">${g.button}</button></div></article>`).join('');
  box.querySelectorAll('[data-app]').forEach((b) => (b.onclick = () => openGame(APPS.find((g) => g.id === b.dataset.app))));
}

function openGame(app) {
  if ($('#game')) return;
  const d = document.createElement('div');
  d.id = 'game';
  d.setAttribute('role', 'dialog');
  d.setAttribute('aria-label', app.title);
  d.innerHTML = `<div class="gamebar"><button class="mini" data-g="close">✕ Закрыть</button><b class="one grow">${app.title}</b>
      <button class="mini" data-g="full" aria-label="Полный экран">⛶</button></div>
    <div class="gamebody"><div class="gamemsg"></div></div>`;
  const body = d.querySelector('.gamebody'), msg = d.querySelector('.gamemsg'), full = d.querySelector('[data-g="full"]');
  // iPhone не даёт включить полный экран для страниц — там кнопку скрываем.
  full.hidden = !(d.requestFullscreen && document.fullscreenEnabled);
  let timer = 0, attempt = 0;

  const fail = () => {
    clearTimeout(timer);
    d.querySelector('iframe')?.remove();
    msg.innerHTML = '<p>Не удалось загрузить приложение. Проверьте интернет.</p><button class="btn" data-g="retry">Загрузить ещё раз</button>';
    msg.hidden = false;
  };
  async function load() {
    const n = ++attempt;
    clearTimeout(timer);
    d.querySelector('iframe')?.remove();
    msg.hidden = false;
    msg.innerHTML = '<div class="splash-logo logo"></div><p>Загрузка…</p>';
    timer = setTimeout(fail, 30000);
    try {
      // iframe не сообщает об ошибках, поэтому сначала проверяем, что страница отвечает.
      const res = await fetch(app.url, { method: 'HEAD', cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
    } catch { if (n === attempt && d.isConnected) fail(); return; }
    if (n !== attempt || !d.isConnected) return;
    const frame = document.createElement('iframe');
    frame.title = app.title;
    frame.allow = 'fullscreen; autoplay; gamepad; clipboard-write; web-share; screen-wake-lock; microphone';
    frame.onload = () => { clearTimeout(timer); msg.hidden = true; frame.focus(); };
    frame.src = app.url;
    body.append(frame);
  }
  const close = () => {
    attempt++;
    clearTimeout(timer);
    // Удаление iframe полностью останавливает игру: графику, звук и соединения.
    d.remove();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    document.documentElement.classList.remove('gaming');
    window.removeEventListener('hashchange', close);
  };
  d.onclick = (e) => {
    const action = e.target.closest('[data-g]')?.dataset.g;
    if (action === 'close') close();
    else if (action === 'retry') load();
    else if (action === 'full') (document.fullscreenElement ? document.exitFullscreen() : d.requestFullscreen()).catch(() => toast('Полный экран недоступен'));
  };
  window.addEventListener('hashchange', close);
  document.documentElement.classList.add('gaming');
  document.body.append(d);
  load();
}
