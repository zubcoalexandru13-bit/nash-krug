'use strict';
// Личные аудиозвонки: WebRTC (звук напрямую или через TURN), сигналы через Supabase.
const PHONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h4l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/></svg>';
let call = null, callChannel = null, callUser = null, callToken = '', audioCtx = null;

/* ---------- Слабая сеть ---------- */
const DEFAULT_ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const CONNECT_LIMIT = 45000;
const clog = (c, text) => window.callLog?.(c, text); // журнал: callnet.js
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
// Запрос при плохой связи может висеть бесконечно, поэтому ждём не дольше ms.
const limit = (promise, ms = 8000) => Promise.race([promise, pause(ms).then(() => { throw new Error('нет ответа сети'); })]);

/* ---------- Звуки ---------- */
// Браузер разрешает звук только после касания экрана.
document.addEventListener('pointerdown', () => {
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch { /* без звука */ }
});
function beep() {
  navigator.vibrate?.(200);
  if (audioCtx?.state !== 'running') return;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.frequency.value = call?.out ? 425 : 660;
  g.gain.value = 0.08;
  o.connect(g).connect(audioCtx.destination);
  o.start(); o.stop(audioCtx.currentTime + 0.8);
}

/* ---------- Экран звонка ---------- */
function callScreen() {
  const d = document.createElement('div');
  d.id = 'call';
  d.setAttribute('role', 'dialog');
  d.innerHTML = `<div class="who"><div class="ring"><span class="avatar">?</span></div><h2></h2><p aria-live="polite"></p></div>
    <button class="btn ghost" data-c="sound" hidden>Включить звук</button>
    <div class="callbtns">
      <button data-c="mute" hidden><span>🎙</span><small>Микрофон</small></button>
      <button data-c="no" class="red">${PHONE}<small>Отклонить</small></button>
      <button data-c="yes" class="green" hidden>${PHONE}<small>Принять</small></button>
      <button data-c="end" class="red" hidden>${PHONE}<small>Завершить</small></button>
    </div><audio autoplay playsinline></audio>`;
  document.body.append(d);
  return d;
}
const part = (name) => call.el.querySelector(`[data-c="${name}"]`);
const status = (text) => { if (call) call.el.querySelector('p').textContent = text; };

async function openCall(id, peerId, out, video) {
  const el = callScreen();
  const mine = (call = { id, peer: peerId, out, el, state: 'ringing', last: 0, queue: Promise.resolve(), started: Date.now() });
  el.querySelector('[data-c="no"]').hidden = out;
  part('yes').hidden = out;
  part('end').hidden = !out;
  mine.video = !!video && !!window.videoUI; // экран видеозвонка: video.js
  status(out ? 'Вызываем…' : mine.video ? 'Входящий видеозвонок' : 'Входящий аудиозвонок');
  if (mine.video) videoUI(mine);
  el.onclick = (e) => {
    const action = e.target.closest('[data-c]')?.dataset.c;
    if (action === 'yes') accept(mine);
    else if (action === 'no' || action === 'end') hangUp();
    else if (action === 'sound') el.querySelector('audio').play().then(() => (part('sound').hidden = true)).catch(() => {});
    else if (action === 'mute') {
      const track = mine.stream?.getAudioTracks()[0];
      if (!track) return;
      track.enabled = !track.enabled;
      part('mute').classList.toggle('off', !track.enabled);
      part('mute').querySelector('small').textContent = track.enabled ? 'Микрофон' : 'Выключен';
      mine.onmedia?.();
    }
  };
  mine.tick = setInterval(() => tick(mine), 1000);
  beep();
  const { data } = await db.from('profiles').select('first_name,last_name,avatar_path').eq('id', peerId).maybeSingle();
  await signUrls('avatars', [data?.avatar_path]);
  if (call !== mine) return;
  el.querySelector('h2').textContent = fullName(data);
  el.querySelector('.ring').innerHTML = face(data, 'big');
}

function closeCall(text) {
  const c = call;
  if (!c) return;
  call = null;
  clearInterval(c.tick);
  clearTimeout(c.restartTimer);
  window.callDone?.(c, text);
  c.pc?.close();
  c.stream?.getTracks().forEach((t) => t.stop());
  c.lock?.release().catch(() => {});
  c.el.querySelector('p').textContent = text;
  c.el.classList.add('done');
  setTimeout(() => c.el.remove(), 1600);
}

async function hangUp() {
  if (!call) return;
  const { id } = call;
  closeCall('Звонок завершён');
  for (let n = 1; n <= 3; n++) {
    try { return void (await limit(request(db.rpc('end_call', { p_call: id })))); }
    catch (e) { if (n === 3) toast(appError(e)); else await pause(2000); }
  }
}

const microphone = async () => {
  if (!navigator.mediaDevices || !window.RTCPeerConnection) throw new Error('Этот браузер не поддерживает звонки');
  try { return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { throw new Error('Нет доступа к микрофону. Разрешите его в настройках'); }
};
// Запускаем <audio> прямо из нажатия: так требует iPhone.
const unlockAudio = () => call?.el.querySelector('audio').play().catch(() => {});

async function startCall(peerId, video) {
  if (call) return;
  let stream;
  try {
    stream = await (video ? videoMedia() : microphone());
    const id = await request(db.rpc(video ? 'start_video_call' : 'start_call', { p_callee: peerId }));
    openCall(id, peerId, true, video).catch(() => {});
    call.stream = stream;
    unlockAudio();
    if (video) videoPreview(call);
  } catch (e) {
    stream?.getTracks().forEach((t) => t.stop());
    toast(appError(e));
    checkCalls();
  }
}

async function accept(c) {
  unlockAudio();
  part('yes').disabled = true;
  status('Соединение…');
  try {
    c.stream = await (c.video ? videoMedia() : microphone());
    if (call !== c) return c.stream.getTracks().forEach((t) => t.stop());
    c.answering = true;
    await answerCall(c);
    c.mine = true;
    await connected(c);
  } catch (e) {
    toast(appError(e));
    // Если принять не вышло (например, уже приняли на другом устройстве), чужой разговор не обрываем.
    if (call === c) c.mine ? hangUp() : closeCall('Звонок завершён');
  }
}

// Ответ на вызов: если связь моргнула, повторяем.
async function answerCall(c) {
  for (let n = 1; ; n++) {
    try { return await limit(request(db.rpc('answer_call', { p_call: c.id, p_accept: true }))); }
    catch (e) {
      clog(c, `ответ на вызов: ошибка (попытка ${n}) ${e.message}`);
      // Запрос мог дойти, а ответ потеряться.
      const state = await limit(request(db.rpc('ping_call', { p_call: c.id }))).catch(() => null);
      if (state === 'accepted') return;
      if (n >= 3 || call !== c || (state && state !== 'ringing')) throw e;
      await pause(1500);
    }
  }
}

async function iceServers(c) {
  for (let n = 1; n <= 3 && call === c; n++) {
    try { return await limit(request(db.rpc('ice_servers')), 6000); }
    catch (e) { clog(c, `список STUN/TURN: ошибка (попытка ${n}) ${e.message}`); await pause(1000); }
  }
  return DEFAULT_ICE;
}

// Служебный сигнал повторяем, пока не дойдёт: без него соединение невозможно.
async function sendSignal(c, kind, sdp) {
  for (let n = 1; n <= 6 && call === c; n++) {
    try {
      await limit(request(db.from('call_signals').insert({ call_id: c.id, kind, ...(sdp && { sdp }) })));
      return clog(c, `сигнал ${kind} отправлен`);
    } catch (e) { clog(c, `сигнал ${kind}: ошибка (попытка ${n}) ${e.message}`); await pause(Math.min(n * 1000, 4000)); }
  }
}

// Звонок принят: создаём WebRTC-соединение.
async function connected(c) {
  if (c.state !== 'ringing') return;
  c.state = 'connecting';
  c.since = Date.now();
  status('Соединение…');
  part('yes').hidden = true; part('no').hidden = true;
  part('end').hidden = false; part('mute').hidden = false;
  try { c.lock = await navigator.wakeLock?.request('screen'); } catch { /* экран может погаснуть */ }
  const ice = await iceServers(c);
  if (call !== c) return;
  c.turn = ice.some((s) => [s.urls].flat().some((u) => u.startsWith('turn')));
  let pc;
  try { pc = new RTCPeerConnection({ iceServers: ice }); }
  catch (e) { clog(c, `неверные настройки TURN: ${e.message}`); c.turn = false; pc = new RTCPeerConnection({ iceServers: DEFAULT_ICE }); }
  c.pc = pc;
  window.callWatch?.(c);
  clog(c, `TURN в настройках: ${c.turn ? 'есть' : 'нет'}`);
  c.stream.getTracks().forEach((t) => pc.addTrack(t, c.stream));
  if (c.video) videoPeer(c);
  pc.ontrack = c.video ? (e) => videoTrack(c, e) : (e) => {
    const audio = c.el.querySelector('audio');
    audio.srcObject = e.streams[0];
    audio.play().catch(() => call === c && (part('sound').hidden = false));
  };
  pc.onconnectionstatechange = () => {
    if (call !== c) return;
    if (pc.connectionState === 'connected') {
      c.state = 'talking';
      c.since = c.since2 = c.since2 || Date.now();
      c.lost = 0;
      clearTimeout(c.restartTimer);
    } else if (['disconnected', 'failed'].includes(pc.connectionState)) {
      c.lost = c.lost || Date.now();
      status('Восстановление связи…');
      clearTimeout(c.restartTimer);
      c.restartTimer = setTimeout(() => restart(c), 3000);
    }
  };
  if (c.out) await describe(c, 'offer');
  sync(c);
}

// Отправляем описание соединения целиком, когда собраны все адреса.
async function describe(c, kind, options) {
  const pc = c.pc;
  if (c.video && kind === 'answer') videoDirections(c);
  await pc.setLocalDescription(kind === 'offer' ? await pc.createOffer(options) : await pc.createAnswer());
  await gathered(c);
  if (call !== c) return;
  // В ответе помечаем, на какое предложение он отвечает: после повторной попытки старый ответ не применится.
  const tag = kind === 'answer' ? `a=x-offer:${ufrag(pc.remoteDescription.sdp)}\r\n` : '';
  await sendSignal(c, kind, pc.localDescription.sdp + tag);
}
const ufrag = (sdp) => /a=ice-ufrag:(\S+)/.exec(sdp)?.[1] || '';

// Ждём адреса: обычно доли секунды, в плохой сети TURN отвечает дольше (не более 10 с).
async function gathered(c) {
  const pc = c.pc, from = Date.now();
  while (call === c && pc.iceGatheringState !== 'complete' && Date.now() - from < 10000) {
    const sdp = pc.localDescription.sdp;
    if (Date.now() - from > 2500 && sdp.includes(c.turn ? ' typ relay' : ' typ srflx')) break;
    await pause(200);
  }
  clog(c, `адреса в описании: host ${pc.localDescription.sdp.split(' typ host').length - 1}, srflx ${pc.localDescription.sdp.split(' typ srflx').length - 1}, relay ${pc.localDescription.sdp.split(' typ relay').length - 1}`);
}

function restart(c) {
  if (call !== c || !c.pc || c.pc.connectionState === 'connected') return;
  const job = c.out ? () => describe(c, 'offer', { iceRestart: true })
    : () => sendSignal(c, 'restart');
  clog(c, 'повторная попытка соединения');
  c.queue = c.queue.then(job).catch((e) => clog(c, `повтор: ${e.message}`));
}
window.addEventListener('online', () => { if (call?.pc) restart(call); });

// Забирает статус звонка и новые сигналы. Вызывается по событию Realtime и раз в 2 секунды.
function sync(c) {
  if (c.busy) { c.again = true; return; }
  c.busy = true;
  c.queue = c.queue.then(async () => {
    if (call !== c) return;
    const state = await limit(request(db.rpc('ping_call', { p_call: c.id })));
    if (call !== c) return;
    if (state === 'declined') return closeCall(c.out ? 'Вызов отклонён' : 'Отклонён');
    if (state === 'missed') { closeCall(c.out ? 'Нет ответа' : 'Пропущенный звонок'); if (!c.out) await checkMissed(); return; }
    if (state !== 'ringing' && state !== 'accepted') return closeCall('Звонок завершён');
    if (state === 'accepted' && c.state === 'ringing') {
      if (c.out) { c.queue = c.queue.then(() => connected(c)); return; }
      if (!c.mine && !c.answering) return closeCall('Принят на другом устройстве');
    }
    if (!c.pc) return;
    const rows = await limit(request(db.from('call_signals').select('*').eq('call_id', c.id).gt('id', c.last).order('id')));
    for (const s of rows) {
      if (call !== c) return;
      // Отмечаем сигнал обработанным только после успеха, иначе он пропадёт.
      try {
        if (s.sender_id !== user.id) await handleSignal(c, s);
      } catch (e) {
        clog(c, `сигнал ${s.kind}: не обработан, ${e.message}`);
        c.failed = c.failed === s.id ? c.failed : ((c.tries = 0), s.id);
        if (++c.tries < 3) throw e;
      }
      c.last = s.id;
    }
  }).catch(() => { /* нет сети: повторим */ }).finally(() => {
    c.busy = false;
    if (c.again && call === c) { c.again = false; sync(c); }
  });
}

async function handleSignal(c, s) {
  if (s.kind === 'restart' && c.out) await describe(c, 'offer', { iceRestart: true });
  else if (s.kind === 'offer' && !c.out) {
    clog(c, 'получено предложение (offer)');
    await c.pc.setRemoteDescription({ type: 'offer', sdp: s.sdp });
    await describe(c, 'answer');
  } else if (s.kind === 'answer' && c.out && c.pc.signalingState === 'have-local-offer') {
    const tag = /a=x-offer:(\S+)\r?\n/.exec(s.sdp);
    if (tag && tag[1] !== ufrag(c.pc.localDescription.sdp)) return clog(c, 'получен устаревший ответ, пропущен');
    clog(c, 'получен ответ (answer)');
    await c.pc.setRemoteDescription({ type: 'answer', sdp: s.sdp.replace(/a=x-offer:\S+\r?\n/, '') });
  }
}

function tick(c) {
  if (call !== c) return;
  const sec = Math.floor((Date.now() - (c.since || c.started)) / 1000);
  if (c.state === 'ringing') {
    if (sec % 2 === 0) beep();
    if (sec >= 46) return c.out ? (hangUp(), toast('Нет ответа')) : (closeCall('Пропущенный звонок'), setTimeout(checkMissed, 6000));
  } else if (c.state === 'talking' && !c.lost) {
    window.callQuality?.(c)?.catch(() => {});
    status(`${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`);
  } else if (Date.now() - (c.lost || c.since) > CONNECT_LIMIT) {
    return giveUp(c);
  } else if (c.lost && sec % 8 === 0) restart(c);
  // Долго «Соединение…»: ещё две попытки до отказа.
  else if (!c.lost && c.state === 'connecting' && (sec === 14 || sec === 28)) restart(c);
  c.n = (c.n || 0) + 1;
  if (c.n % 2 === 0) sync(c);
}

function giveUp(c) {
  const why = !c.pc?.remoteDescription ? 'Слабая связь: данные соединения не дошли. Попробуйте ещё раз'
    : c.turn ? 'Не удалось соединиться через эти сети. Попробуйте другую сеть'
    : 'Эти сети не соединяются напрямую. Нужен TURN-сервер';
  clog(c, `отказ по времени: ${why}`);
  toast(why);
  return hangUp();
}

/* ---------- Входящие и пропущенные ---------- */
async function checkCalls() {
  if (!me || call || document.hidden) return;
  const since = new Date(Date.now() - 45000).toISOString();
  const { data } = await db.from('calls').select('*').eq('callee_id', user.id).eq('status', 'ringing').gt('created_at', since).limit(1);
  if (data?.[0] && !call) {
    await openCall(data[0].id, data[0].caller_id, false, data[0].video);
    if (call) sync(call);
  }
}
async function checkMissed() {
  if (!me || document.hidden) return;
  const { data } = await db.from('calls').select('*,caller:profiles!calls_caller_id_fkey(first_name,last_name)')
    .eq('callee_id', user.id).eq('status', 'missed').eq('missed_read', false).order('created_at', { ascending: false }).limit(1);
  if (!data?.[0]) return;
  banner(data[0].video ? 'Пропущенный видеозвонок' : 'Пропущенный звонок', `${fullName(data[0].caller)} · ${new Date(data[0].created_at).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, '#/chat/' + data[0].caller_id);
  await db.rpc('seen_missed');
}

// Подписка на звонки; следит за входом и выходом из аккаунта.
async function watchCalls() {
  const id = me ? user?.id : null;
  if (id === callUser) return checkCalls();
  if (callChannel) db.removeChannel(callChannel);
  callChannel = null;
  if (!id) { closeCall('Звонок завершён'); callUser = null; return; }
  callUser = id;
  callChannel = db.channel('calls-' + id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, () => (call ? sync(call) : checkCalls().then(checkMissed)))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'call_signals' }, () => call && sync(call))
    .subscribe();
  await checkCalls();
  await checkMissed();
}

setInterval(async () => {
  if (!db) return;
  callToken = (await db.auth.getSession()).data.session?.access_token || '';
  watchCalls().catch(() => {});
}, 4000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) { if (call) sync(call); else checkCalls().then(checkMissed).catch(() => {}); } });
// Страницу закрыли или обновили во время звонка.
window.addEventListener('pagehide', () => {
  if (!call || (!call.out && !call.mine)) return;
  const { SUPABASE_URL: url, SUPABASE_KEY: key } = window.APP_CONFIG;
  fetch(`${url}/rest/v1/rpc/end_call`, { method: 'POST', keepalive: true,
    headers: { apikey: key, Authorization: `Bearer ${callToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_call: call.id }) }).catch(() => {});
  closeCall('Звонок завершён');
});
