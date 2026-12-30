'use strict';
// НАШ КРУГ — этапы 1–4: запуск, авторизация, навигация.
const app = document.getElementById('app');
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Адрес приложения без #…: сюда Supabase возвращает из писем.
const HOME = location.origin + location.pathname;
const startHash = new URLSearchParams(location.hash.slice(1));

const ICONS = {
  feed: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.6L3 21l1.9-5.6A8.5 8.5 0 1 1 21 11.5z"/>',
  games: '<rect x="2" y="7" width="20" height="11" rx="5"/><path d="M7 11v3M5.5 12.5h3M15.5 12h.01M18 13.5h.01"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>'
};
const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;

const PAGES = {
  feed: { title: 'Лента' },
  chat: { title: 'Чаты' },
  games: { title: 'Игры' },
  calendar: { title: 'Календарь' },
  profile: { title: 'Профиль' },
  family: { title: 'Семья' },
  admin: { title: 'Управление' },
  fit: { title: 'NEXORA FIT' }
};
const TABS = ['feed', 'chat', 'add', 'games', 'calendar'];

let db = null, user = null, profile = null, recovery = false, notice = null;
let me = null, pending = false, channel = null;

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3500);
}

function errorText(e) {
  const m = e?.message || '';
  if (/invalid login/i.test(m)) return 'Неверная почта или пароль.';
  if (/not confirmed/i.test(m)) return 'Почта ещё не подтверждена. Откройте письмо со ссылкой.';
  if (/already registered/i.test(m)) return 'Такая почта уже зарегистрирована.';
  if (/not authorized/i.test(m)) return 'Supabase не может отправить письмо на этот адрес: настройте SMTP (см. README).';
  if (/rate limit|security purposes/i.test(m)) return 'Слишком много попыток. Подождите и повторите.';
  if (/different from the old/i.test(m)) return 'Новый пароль должен отличаться от старого.';
  if (/password/i.test(m)) return 'Пароль слишком простой или короткий (минимум 8 символов).';
  if (/fetch|network/i.test(m)) return 'Нет связи с сервером. Проверьте интернет и настройки Supabase.';
  return 'Ошибка: ' + (m || 'неизвестная');
}

const brand = '<div class="brand"><div class="logo"></div><h1>НАШ КРУГ</h1><p>Мы далеко друг от друга, но всегда вместе</p></div>';
const screen = (inner) => { app.innerHTML = `<div class="auth"><div class="auth-box">${brand}${inner}</div></div>`; };

/* ---------- Авторизация ---------- */
const field = (label, name, type, auto, extra = '') =>
  `<label>${label}<input name="${name}" type="${type}" autocomplete="${auto}" required ${extra}></label>`;
const email = field('Электронная почта', 'email', 'email', 'email');

const AUTH = {
  login: {
    title: 'Вход', button: 'Войти',
    fields: email + field('Пароль', 'password', 'password', 'current-password'),
    links: '<a href="#/register">Создать аккаунт</a><a href="#/forgot">Забыли пароль?</a>',
    async run(f) {
      const { error } = await db.auth.signInWithPassword({ email: f.email, password: f.password });
      if (error) throw error;
    }
  },
  register: {
    title: 'Регистрация', button: 'Зарегистрироваться',
    fields: field('Имя', 'first_name', 'text', 'given-name', 'maxlength="50"') +
      field('Фамилия', 'last_name', 'text', 'family-name', 'maxlength="50"') +
      email + field('Пароль (минимум 8 символов)', 'password', 'password', 'new-password', 'minlength="8"'),
    links: '<a href="#/login">У меня уже есть аккаунт</a>',
    async run(f) {
      const { data, error } = await db.auth.signUp({
        email: f.email, password: f.password,
        options: { emailRedirectTo: HOME, data: { first_name: f.first_name.trim(), last_name: f.last_name.trim() } }
      });
      if (error) throw error;
      if (!data.session) return 'Проверьте почту и перейдите по ссылке из письма.';
    }
  },
  forgot: {
    title: 'Восстановление пароля', button: 'Отправить ссылку',
    fields: email,
    links: '<a href="#/login">Вернуться ко входу</a>',
    async run(f) {
      const { error } = await db.auth.resetPasswordForEmail(f.email, { redirectTo: HOME });
      if (error) throw error;
      return 'Если такой аккаунт есть, письмо со ссылкой уже отправлено.';
    }
  },
  reset: {
    title: 'Новый пароль', button: 'Сохранить пароль',
    fields: field('Новый пароль', 'password', 'password', 'new-password', 'minlength="8"'),
    links: '',
    async run(f) {
      const { error } = await db.auth.updateUser({ password: f.password });
      if (error) throw error;
      recovery = false;
      toast('Пароль изменён');
      go('feed');
    }
  }
};

function renderAuth(name) {
  const a = AUTH[name];
  screen(`<div class="card"><h2>${a.title}</h2><div id="msg" class="msg" role="alert"></div>
    <form>${a.fields}<button class="btn">${a.button}</button></form></div><div class="links">${a.links}</div>`);
  const msg = $('#msg');
  const show = (text, kind) => { msg.textContent = text; msg.className = 'msg ' + kind; };
  if (notice) { show(notice, 'error'); notice = null; }
  $('form').onsubmit = async (ev) => {
    ev.preventDefault();
    const form = ev.target, btn = form.querySelector('button');
    const values = Object.fromEntries(new FormData(form));
    btn.disabled = true; show('', '');
    try {
      const ok = await a.run(values);
      if (ok) show(ok, 'ok');
    } catch (e) { show(errorText(e), 'error'); }
    btn.disabled = false;
  };
}

/* ---------- Основной интерфейс ---------- */
const link = (id, current) => id === 'add'
  ? '<button type="button" class="addstory" aria-label="Новая история"><i>+</i><span>Новая история</span></button>'
  : `<a href="#/${id}" class="${id === current ? 'on' : ''}" ${id === current ? 'aria-current="page"' : ''}>${icon(id)}<span>${PAGES[id].title}</span></a>`;
const VIEWS = { games: (b) => viewGames(b), calendar: (b) => viewCalendar(b), chat: (b, arg) => viewChat(b, arg), feed: (b) => viewFeed(b), profile: (b) => viewProfile(b), family: (b) => viewFamily(b), admin: (b) => viewAdmin(b), fit: async (b) => viewFit(b) };

function renderShell(id, arg) {
  const page = PAGES[id];
  app.innerHTML = `<div class="shell">
    <nav class="side" aria-label="Разделы"><strong>НАШ КРУГ</strong>${[...TABS, 'profile'].map((t) => link(t, id)).join('')}</nav>
    <div><header class="top"><h1>${page.title}</h1>
      <a href="#/profile" aria-label="Профиль">${face(profile)}</a></header>
      <main></main></div>
    <nav class="nav" aria-label="Разделы">${TABS.map((t) => link(t, id)).join('')}</nav></div>`;
  const box = $('main');
  feedReload = null;
  if (!VIEWS[id]) {
    box.innerHTML = `<div class="card empty">${icon(id)}<h2>Раздел пока не готов</h2><p>${page.text} Появится на этапе ${page.stage}.</p></div>`;
    return;
  }
  storageBanner();
  updateBadge();
  VIEWS[id](box, arg).catch((e) => (box.innerHTML = `<div class="msg error">${esc(appError(e))}</div>`));
}

/* ---------- Маршрутизация и запуск ---------- */
function go(id) {
  if (location.hash === '#/' + id) route();
  else location.hash = '#/' + id;
}

function route() {
  const [id, arg] = location.hash.startsWith('#/') ? location.hash.slice(2).split('/') : [''];
  if (recovery && user) return renderAuth('reset');
  if (!user) return renderAuth(id !== 'reset' && Object.hasOwn(AUTH, id) ? id : 'login');
  if (!me) return renderJoin();
  renderShell(Object.hasOwn(PAGES, id) ? id : 'feed', arg);
}

async function loadProfile() {
  const { data, error } = await db.from('profiles').select('*').eq('id', user.id).maybeSingle();
  profile = error ? null : data;
}

async function loadMember() {
  const m = await db.from('members').select('family_id,role').eq('user_id', user.id).maybeSingle();
  if (m.error) throw new Error('База не готова: выполните supabase-2.sql в Supabase.');
  me = m.data;
  pending = false;
  if (!me) {
    const r = await db.from('join_requests').select('user_id').eq('user_id', user.id).maybeSingle();
    pending = !!r.data;
  }
}

async function loadAll() {
  await loadProfile();
  await loadMember();
  await signUrls('avatars', [profile?.avatar_path]);
}

// Перечитать членство и перерисовать, только если что-то изменилось.
async function refresh() {
  if (!user) return;
  const before = JSON.stringify([me, pending]);
  await loadMember();
  if (before !== JSON.stringify([me, pending])) route();
}

let timer = 0;
function watch() {
  if (channel) db.removeChannel(channel);
  channel = null;
  if (!user) return;
  channel = db.channel('nk-' + user.id);
  for (const table of ['posts', 'reactions', 'comments', 'members', 'join_requests', 'messages', 'reads', 'stories', 'events', 'profiles', 'polls', 'poll_votes']) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, (change) => {
      if (table === 'messages' && change.eventType === 'INSERT') onMessage(change.new).catch(() => {});
      if (table === 'stories' && change.eventType === 'INSERT') onStory(change.new).catch(() => {});
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          await refresh();
          if (feedReload) await feedReload();
          else if (me && location.hash === '#/family') route();
          await updateBadge();
        } catch { /* повторим при следующем событии */ }
      }, 400);
    });
  }
  channel.subscribe();
}

function isSecretKey(key) {
  if (key.startsWith('sb_secret_')) return true;
  try { return JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role'; }
  catch { return false; }
}

async function start() {
  const { SUPABASE_URL: url, SUPABASE_KEY: key } = window.APP_CONFIG || {};
  if (!url || !key) return screen('<div class="card"><h2>Нужно подключить Supabase</h2><ol><li>Создайте бесплатный проект на supabase.com.</li><li>Выполните <code>supabase.sql</code> в SQL Editor.</li><li>Впишите адрес и публичный ключ в <code>config.js</code>.</li></ol><p>Подробности — в README.md.</p></div>');
  if (isSecretKey(key)) return screen('<div class="card"><h2>Опасный ключ</h2><p>В config.js указан секретный ключ. Замените его на Publishable или anon и перевыпустите секретный ключ в Supabase.</p></div>');
  if (!window.supabase) return screen('<div class="card"><h2>Нет связи</h2><p>Не удалось загрузить библиотеку Supabase. Проверьте интернет и обновите страницу.</p></div>');

  if (startHash.get('error_description')) {
    notice = 'Ссылка из письма недействительна или устарела. Запросите новую.';
    history.replaceState(null, '', HOME);
  }
  recovery = startHash.get('type') === 'recovery';
  db = window.supabase.createClient(url, key);

  const { data: { session } } = await db.auth.getSession();
  user = session?.user || null;
  if (user) { await loadAll(); watch(); }
  if (location.hash.includes('access_token')) history.replaceState(null, '', HOME);

  db.auth.onAuthStateChange((event, s) => {
    // Внутри колбэка нельзя ждать запросы Supabase, поэтому откладываем.
    setTimeout(async () => {
      const next = s?.user || null;
      if (event === 'PASSWORD_RECOVERY') recovery = true;
      else if (next?.id === user?.id) return;
      const changed = next?.id !== user?.id;
      user = next;
      if (changed) {
        profile = null; me = null; pending = false; signed.clear(); feedLimit = 20;
        try { if (user) await loadAll(); } catch (e) { toast(appError(e)); }
        watch();
        checkStorage();
        remindEvents();
      }
      if (!user) { recovery = false; go('login'); } else route();
    }, 0);
  });
  window.addEventListener('hashchange', route);
  checkStorage();
  remindEvents();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && user) refresh().then(checkStorage).then(() => feedReload?.()).catch(() => {});
  });
  route();
}

start().catch((e) => screen(`<div class="card"><h2>Не удалось запустить</h2><p>${esc(appError(e))}</p></div>`));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(() => {});
