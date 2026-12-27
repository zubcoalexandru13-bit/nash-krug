'use strict';
// Уведомления: счётчик непрочитанных, баннер внутри приложения, push.
const VAPID_KEY = 'BEBZncJLSGwjyjvmzwg_1hHfJuYzDdPA9o4gjxyQpEdM4mhuzRMe2j3RwBHRtXyBbqmKDmMXh6TenFGnkwJibWQ';

async function updateBadge() {
  if (!me) return;
  const { data, error } = await db.rpc('chat_list');
  if (error) return;
  const n = data.reduce((sum, c) => sum + Number(c.unread), 0);
  document.querySelectorAll('a[href="#/chat"]').forEach((a) => {
    a.querySelector('.badge')?.remove();
    if (n) a.insertAdjacentHTML('beforeend', `<i class="badge" aria-label="Непрочитанных: ${n}">${n > 99 ? '99+' : n}</i>`);
  });
  try { n ? await navigator.setAppBadge?.(n) : await navigator.clearAppBadge?.(); } catch { /* не поддерживается */ }
}

function banner(title, text, hash) {
  $('#banner')?.remove();
  const a = document.createElement('a');
  a.id = 'banner';
  a.href = hash;
  a.innerHTML = `<b>${esc(title)}</b><span class="one">${esc(text)}</span>`;
  a.onclick = () => a.remove();
  document.body.append(a);
  setTimeout(() => a.remove(), 6000);
}

async function onMessage(m) {
  if (!me || m.sender_id === user.id || document.hidden) return;
  const chat = m.recipient_id ? m.sender_id : 'all';
  if (location.hash === '#/chat/' + chat) return;
  const { data } = await db.from('profiles').select('first_name,last_name').eq('id', m.sender_id).maybeSingle();
  banner(fullName(data) + (m.recipient_id ? '' : ' · Семейный чат'), m.body || KIND[m.media_type] || '', '#/chat/' + chat);
}

// Напоминание внутри приложения: сегодня и завтра, один раз за запуск.
let remindedFor = '';
async function remindEvents() {
  if (!me || remindedFor === user.id) return;
  try {
    const prefs = await request(db.from('notify_prefs').select('events').maybeSingle());
    remindedFor = user.id;
    if (prefs && !prefs.events) return;
    const now = new Date(), today = iso(now), tomorrow = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const soon = (await loadEvents()).map((e) => [nextDate(e), e]).filter(([d]) => d === today || d === tomorrow).sort((a, b) => a[0].localeCompare(b[0]));
    if (soon.length) banner(soon[0][0] === today ? 'Сегодня' : 'Завтра', soon.map(([, e]) => e.title).join(', ') + ' · ' + day(soon[0][0]), '#/calendar');
  } catch { /* supabase-4.sql ещё не выполнен */ }
}

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const keyBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration(); // .ready может не завершиться
  return reg ? reg.pushManager.getSubscription() : null;
}
const storeSub = async (sub) => { const j = sub.toJSON(); await request(db.rpc('save_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth })); };
// Ни один шаг включения не должен ждать бесконечно: иначе кнопка так и останется бледной.
const within = (promise, step) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(step + ': телефон не ответил')), 15000))]);
async function swReady() {
  const reg = await within(navigator.serviceWorker.register('service-worker.js'), 'Подготовка приложения');
  return reg.active ? reg : within(navigator.serviceWorker.ready, 'Подготовка приложения');
}
async function dropPush() { try { await (await currentSub())?.unsubscribe(); } catch { /* уже отключено */ } }

async function notifySettings(box) {
  const card = document.createElement('div');
  card.className = 'card';
  box.querySelector('#logout').before(card);
  try {
    const prefs = (await request(db.from('notify_prefs').select('messages,events').maybeSingle())) || { messages: true, events: true };
    let sub = await currentSub();
    card.innerHTML = `<h2>Уведомления</h2>
      <label class="check"><input type="checkbox" name="messages" ${prefs.messages ? 'checked' : ''}> О новых сообщениях</label>
      <label class="check"><input type="checkbox" name="events" ${prefs.events ? 'checked' : ''}> О праздниках (за день и в этот день)</label>
      <p class="note"></p><button class="btn ghost wide" id="push" hidden></button>`;
    const note = card.querySelector('.note'), btn = card.querySelector('#push');
    const state = () => {
      if (!pushSupported()) { note.textContent = 'Чтобы получать уведомления на iPhone, добавьте приложение на экран «Домой» и откройте оттуда.'; return; }
      btn.hidden = false;
      btn.textContent = sub ? 'Отключить на этом устройстве' : 'Включить на этом устройстве';
      note.textContent = Notification.permission === 'denied' ? 'Уведомления запрещены в настройках телефона или браузера.' : sub ? 'Это устройство получает уведомления.' : 'На этом устройстве уведомления выключены.';
    };
    state();
    card.querySelectorAll('input').forEach((i) => (i.onchange = () => busy(i, async () => {
      prefs[i.name] = i.checked;
      const { error } = await db.from('notify_prefs').upsert({ messages: prefs.messages, events: prefs.events });
      if (error) { i.checked = prefs[i.name] = !i.checked; throw error; }
    })));
    btn.onclick = () => busy(btn, async () => {
      try {
        if (sub) { await sub.unsubscribe(); sub = null; return state(); }
        // Разрешение запрашивается только по нажатию (требование iPhone).
        note.textContent = 'Ждём разрешения…';
        if ((await Notification.requestPermission()) !== 'granted') {
          state();
          return toast(Notification.permission === 'denied' ? 'Телефон запретил уведомления. Разрешите их в настройках.' : 'Вы не дали разрешение. Нажмите ещё раз и выберите «Разрешить».');
        }
        note.textContent = 'Подключаем…';
        const reg = await swReady();
        const fresh = await within(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_KEY) }), 'Подписка');
        try { await storeSub(fresh); } catch (e) { await fresh.unsubscribe(); throw e; }
        sub = fresh;
        state();
      } catch (e) { note.textContent = 'Не удалось: ' + (e.message || e.name); }
    });
    if (sub) await storeSub(sub);
  } catch (e) { card.innerHTML = `<h2>Уведомления</h2><p>${esc(appError(e))}</p>`; }
}

navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.open) location.hash = e.data.open; });

/* ---------- Новые истории ---------- */
const announced = new Set();
// Баннер внутри приложения, когда оно открыто.
async function onStory(s) {
  if (!me || s.author_id === user.id || document.hidden || announced.has(s.id)) return;
  announced.add(s.id);
  const { data } = await db.from('profiles').select('first_name').eq('id', s.author_id).maybeSingle();
  banner(await request(db.rpc('story_title', { p_name: data?.first_name || '' })), 'Нажмите, чтобы посмотреть', '#/story/' + s.id);
}
// Нажатие на уведомление (#/story/номер) открывает истории автора.
async function openStory() {
  const id = location.hash.match(/^#\/story\/([\w-]+)$/)?.[1];
  if (!id) return;
  if (!me) return void setTimeout(openStory, 300); // приложение ещё запускается
  history.replaceState(null, '', location.pathname + location.search + '#/feed');
  try {
    const [members, items] = await Promise.all([people(), request(db.rpc('story_list'))]);
    const at = performance.now();
    await Promise.all([signUrls('avatars', members.map((m) => m.profile?.avatar_path)), signUrls('stories', items.map((s) => s.media_path))]);
    [storyMembers, storyItems, storiesAt] = [members, items, at];
    const groups = storyGroups().filter((g) => g.items.length);
    const i = groups.findIndex((g) => g.items.some((s) => s.id === id));
    if (i < 0) return toast('Эта история уже недоступна');
    $('#banner')?.remove();
    watchStories(groups, i);
  } catch (e) { toast(appError(e)); }
}
window.addEventListener('hashchange', openStory);
document.addEventListener('DOMContentLoaded', openStory);
