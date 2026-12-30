'use strict';
// Раздел «Игры». Приложения живут в отдельных репозиториях и грузятся только по нажатию кнопки.

// Обложки игр: квадратные картинки из файлов сайта, показываются целиком.
const photoCover = (file, name) => `<img class="photocover" src="${file}" alt="Обложка игры «${name}»" width="1254" height="1254" decoding="async">`;

const APPS = [
  { id: 'survivor', title: 'Выживший', about: 'Зомби, машины, гонки и выживание.', button: 'Играть', cover: photoCover('cover-survivor.jpg', 'Выживший'),
    url: 'https://zubcoalexandru13-bit.github.io/vyzhivshiy-online/' },
  { id: 'english', title: 'Изучаем английский вместе с Алексом', about: 'Уроки, игры и повторение слов.', button: 'Учиться', cover: photoCover('cover-english.jpg', 'Изучаем английский вместе с Алексом'),
    url: 'https://zubcoalexandru13-bit.github.io/alex-english/' }
];

async function viewGames(box) {
  box.innerHTML = APPS.map((g) => `<article class="card gamecard">${g.cover}<div class="gameinfo"><h2>${g.title}</h2>
    <p>${g.about}</p><button class="btn wide" data-app="${g.id}">${g.button}</button></div></article>`).join('');
  window.fitCard?.(box); // NEXORA FIT (fit.js)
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
