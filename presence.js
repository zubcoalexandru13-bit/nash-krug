'use strict';
// «В сети» и «Был(а) в сети»: каждое открытое устройство отмечается раз в 25 секунд.
const presenceId = crypto.randomUUID();
let presenceActive = false, presenceToken = '', seen = null;

async function presenceBeat() {
  if (!db || !me || document.hidden || !navigator.onLine) return;
  presenceToken = (await db.auth.getSession()).data.session?.access_token || '';
  const { error } = await db.rpc('presence_ping', { p_device: presenceId, p_active: true });
  if (!error) presenceActive = true;
}
// Свернули или закрыли: keepalive успевает отправиться даже при закрытии страницы.
function presenceLeave() {
  if (!presenceActive) return;
  presenceActive = false;
  const { SUPABASE_URL: url, SUPABASE_KEY: key } = window.APP_CONFIG || {};
  if (url) fetch(`${url}/rest/v1/rpc/presence_ping`, { method: 'POST', keepalive: true,
    headers: { apikey: key, Authorization: `Bearer ${presenceToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_device: presenceId, p_active: false }) }).catch(() => {});
}

/* ---------- Текст статуса ---------- */
const plural = (n, one, few, many) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;
function presenceText({ online, ago, at }) {
  if (online) return 'В сети';
  const min = Math.floor(ago / 60), hours = Math.floor(min / 60), days = Math.floor(hours / 24);
  const when = min < 1 ? 'только что'
    : min < 60 ? `${plural(min, 'минуту', 'минуты', 'минут')} назад`
    : hours < 24 ? `${plural(hours, 'час', 'часа', 'часов')} назад`
    : days < 2 ? 'вчера'
    : days < 7 ? `${plural(days, 'день', 'дня', 'дней')} назад`
    : new Date(at).toLocaleDateString('ru', { day: 'numeric', month: 'long', ...(days > 300 && { year: 'numeric' }) });
  return `Был(а) в сети ${when}`;
}

/* ---------- Под именем в шапке чата ---------- */
function paintPresence(w, text, online) {
  w.el.textContent = text;
  w.el.title = text;
  w.el.classList.add('presence');
  w.el.classList.toggle('online', online);
}
async function presenceShow() {
  const w = seen;
  if (!w) return;
  if (!w.el.isConnected) { if (w.channel) db.removeChannel(w.channel); seen = null; return; } // чат закрыт
  if (document.hidden) return;
  if (!navigator.onLine) return paintPresence(w, 'Ожидание сети…', false);
  const ask = (w.ask = (w.ask || 0) + 1);
  const { data, error } = await db.rpc('presence_get', { p_user: w.peer });
  if (seen !== w || w.ask !== ask) return;
  // Ошибка связи: не оставляем устаревшее «В сети».
  if (error) { if (w.el.classList.contains('online')) paintPresence(w, 'Ожидание сети…', false); return; }
  if (data && data.ago !== null) paintPresence(w, presenceText(data), data.online);
}
function presenceHead(peer) {
  const el = document.querySelector('.top.peerbar .peer small');
  if (!el) return;
  if (seen?.channel) db.removeChannel(seen.channel);
  seen = { peer, el };
  seen.channel = db.channel('presence-' + peer)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'presence', filter: 'user_id=eq.' + peer }, () => presenceShow())
    .subscribe();
  presenceShow().catch(() => {});
}

const presenceRefresh = () => presenceBeat().catch(() => {}).then(presenceShow).catch(() => {});
const presenceBoot = setInterval(() => { if (db && me) { clearInterval(presenceBoot); presenceRefresh(); } }, 500);
setInterval(() => presenceBeat().catch(() => {}), 25000);
setInterval(() => presenceShow().catch(() => {}), 15000); // тайм-аут событий не присылает
document.addEventListener('visibilitychange', () => (document.hidden ? presenceLeave() : presenceRefresh()));
window.addEventListener('pagehide', presenceLeave);
window.addEventListener('pageshow', presenceRefresh);
window.addEventListener('online', presenceRefresh);
window.addEventListener('offline', () => presenceShow().catch(() => {}));
