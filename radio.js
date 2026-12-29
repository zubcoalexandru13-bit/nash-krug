'use strict';
// Рация (Push-to-Talk): голос идёт напрямую по WebRTC только пока кнопка удерживается.
// Ничего не записывается. Обычные звонки (calls.js) не меняются и имеют приоритет.
const RADIO = '<svg class="ri" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 8V2M8 8h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zm1 4h6m-6 3h6m-3 3.500v.010"/></svg>';
const MIC_ICON = '<svg class="ri" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8"/></svg>';
let radio = null, radioUser = null, radioChannel = null, radioToken = '';

/* ---------- Кнопки в списке сообщений и в шапке чата ---------- */
function radioButton(peer) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mini radiobtn';
  b.setAttribute('aria-label', 'Рация');
  b.title = 'Рация';
  b.innerHTML = RADIO;
  b.onclick = () => openRadio(peer);
  return b;
}
function radioList(box) {
  box.querySelectorAll('a.dialog').forEach((a) => {
    const id = a.getAttribute('href').split('/').pop();
    if (id === 'all') return;
    const row = document.createElement('div');
    row.className = 'dialogrow';
    a.before(row);
    row.append(a, radioButton(id));
  });
}
function radioHead(peer) {
  const phone = document.querySelector('.top.peerbar #phone');
  if (phone) phone.after(radioButton(peer));
}

/* ---------- Короткие сигналы начала и конца передачи ---------- */
function tone(...freqs) {
  navigator.vibrate?.(40);
  if (audioCtx?.state !== 'running') return;
  freqs.forEach((f, i) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain(), at = audioCtx.currentTime + i * 0.09;
    o.frequency.value = f;
    g.gain.value = 0.07;
    o.connect(g).connect(audioCtx.destination);
    o.start(at); o.stop(at + 0.08);
  });
}

/* ---------- Экран рации ---------- */
const piece = (r, name) => r.el.querySelector(`[data-r="${name}"]`);

function radioScreen(id, peer, incoming) {
  const el = document.createElement('div');
  el.id = 'radio';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Рация');
  el.innerHTML = `<div class="who"><small class="title">${RADIO} Рация</small><div class="ring"><span class="avatar">?</span></div><h2></h2><p data-r="status" aria-live="polite"></p></div>
    <div class="ptt-area">
      <button type="button" data-r="talk" class="ptt" disabled hidden>${MIC_ICON}</button>
      <p data-r="hint" aria-live="polite"></p>
      <button type="button" data-r="sound" class="btn ghost" hidden>Включить звук</button>
    </div>
    <div class="radio-actions">
      <button type="button" data-r="yes" class="btn" hidden>Подключиться</button>
      <button type="button" data-r="end" class="btn ghost">Завершить соединение</button>
    </div><audio autoplay playsinline></audio>`;
  document.body.append(el);
  const r = { id, peer, incoming, el, state: incoming ? 'invite' : 'calling', name: 'Собеседник', last: 0, press: 0, queue: Promise.resolve(), started: Date.now(), n: 0 };
  radio = r;
  const talk = piece(r, 'talk');
  talk.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    try { talk.setPointerCapture(e.pointerId); } catch { /* не поддерживается */ }
    pttDown(r);
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((n) => talk.addEventListener(n, () => pttUp(r)));
  talk.addEventListener('contextmenu', (e) => e.preventDefault());
  piece(r, 'end').onclick = () => endRadio(incoming && r.state === 'invite' ? 'Отклонено' : 'Соединение завершено');
  piece(r, 'yes').onclick = () => joinRadio(r);
  piece(r, 'sound').onclick = () => el.querySelector('audio').play().then(() => (piece(r, 'sound').hidden = true)).catch(() => {});
  r.tick = setInterval(() => radioTick(r), 500);
  paintRadio(r);
  showPeer(r).catch(() => {});
  return r;
}

async function showPeer(r) {
  const { data } = await db.from('profiles').select('first_name,last_name,avatar_path').eq('id', r.peer).maybeSingle();
  await signUrls('avatars', [data?.avatar_path]);
  if (radio !== r || !data) return;
  r.name = fullName(data);
  r.el.querySelector('h2').textContent = r.name;
  r.el.querySelector('.ring').innerHTML = face(data, 'big');
  paintRadio(r);
}

function paintRadio(r) {
  if (radio !== r) return;
  const live = r.state === 'live';
  const text = { invite: 'Вызывает вас по рации', calling: 'Ждём, пока собеседник подключится…', connecting: 'Соединение…', lost: 'Восстановление связи…', live: 'Подключено' }[r.state];
  piece(r, 'status').textContent = text;
  const talk = piece(r, 'talk');
  talk.hidden = r.state === 'invite';
  talk.disabled = !live || r.remote;
  talk.classList.toggle('talking', !!r.talking);
  talk.classList.toggle('waiting', !!r.pressing && !r.talking);
  talk.setAttribute('aria-label', 'Удерживай, чтобы говорить');
  r.el.classList.toggle('hearing', !!r.remote);
  r.el.classList.toggle('sending', !!r.talking);
  piece(r, 'hint').textContent = !live ? (r.state === 'invite' ? 'Микрофон выключен. Он включится, только когда вы нажмёте кнопку рации' : '')
    : r.talking ? 'Говорите…' : r.remote ? `Говорит ${r.name}…` : r.pressing ? 'Включаем микрофон…' : 'Удерживай, чтобы говорить';
  piece(r, 'yes').hidden = r.state !== 'invite';
  piece(r, 'end').textContent = r.state === 'invite' ? 'Отклонить' : 'Завершить соединение';
}

/* ---------- Открыть, принять, закрыть ---------- */
// Звук разрешаем прямо из нажатия: так требует iPhone.
const unlockRadio = (r) => r.el.querySelector('audio').play().catch(() => {});
const radioSupported = () => navigator.mediaDevices && window.RTCPeerConnection;

async function openRadio(peer) {
  if (radio) return;
  if (call) return toast('Сначала завершите звонок');
  if (!radioSupported()) return toast('Этот браузер не поддерживает рацию');
  if (!navigator.onLine) return toast('Нет подключения к интернету');
  const r = radioScreen(null, peer, false);
  unlockRadio(r);
  try {
    const res = await request(db.rpc('radio_start', { p_peer: peer }));
    if (radio !== r) return void db.rpc('radio_end', { p_radio: res.id }).then(() => {});
    r.id = res.id;
    r.incoming = res.incoming;
    if (res.incoming) await connectRadio(r);
  } catch (e) {
    if (radio !== r) return;
    closeRadio('Не удалось включить рацию');
    toast(appError(e));
  }
}

async function joinRadio(r) {
  if (radio !== r || r.state !== 'invite') return;
  unlockRadio(r);
  r.state = 'connecting';
  paintRadio(r);
  try {
    if (!radioSupported()) throw new Error('Этот браузер не поддерживает рацию');
    await request(db.rpc('radio_answer', { p_radio: r.id, p_accept: true }));
    r.joined = true;
    await connectRadio(r);
  } catch (e) {
    if (radio !== r) return;
    toast(appError(e));
    closeRadio('Соединение завершено');
  }
}

function closeRadio(text) {
  const r = radio;
  if (!r) return;
  pttUp(r);
  radio = null;
  clearInterval(r.tick);
  clearTimeout(r.restartTimer);
  r.dc?.close();
  r.pc?.close();
  releaseMic(r);
  r.lock?.release().catch(() => {});
  piece(r, 'status').textContent = text;
  r.el.classList.add('done');
  setTimeout(() => r.el.remove(), 1400);
}

async function endRadio(text) {
  const r = radio;
  if (!r) return;
  closeRadio(text);
  if (!r.id) return;
  const { error } = await db.rpc('radio_end', { p_radio: r.id });
  if (error) toast(appError(error));
}

/* ---------- Соединение ---------- */
async function connectRadio(r) {
  r.state = 'connecting';
  r.since = Date.now();
  paintRadio(r);
  try { r.lock = await navigator.wakeLock?.request('screen'); } catch { /* экран может погаснуть */ }
  const ice = await request(db.rpc('ice_servers'));
  if (radio !== r) return;
  const pc = (r.pc = new RTCPeerConnection({ iceServers: ice }));
  // Канал «кто говорит»: создаётся одинаково с обеих сторон.
  const dc = (r.dc = pc.createDataChannel('ptt', { negotiated: true, id: 0 }));
  dc.onopen = () => ready(r);
  dc.onmessage = (e) => {
    if (radio !== r) return;
    const on = e.data === '1';
    // Нажали одновременно: уступает тот, кто подключился вторым.
    if (on && r.pressing) { if (!r.incoming) return; pttUp(r); }
    if (on !== !!r.remote) on ? tone(520, 780) : tone(440);
    r.remote = on;
    paintRadio(r);
  };
  // Дорожка пустая: микрофон подключается к ней только на время нажатия.
  if (!r.incoming) r.sender = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
  pc.ontrack = (e) => {
    const audio = r.el.querySelector('audio');
    audio.srcObject = new MediaStream([e.track]);
    audio.play().catch(() => radio === r && (piece(r, 'sound').hidden = false));
  };
  pc.onconnectionstatechange = () => {
    if (radio !== r) return;
    if (pc.connectionState === 'connected') { clearTimeout(r.restartTimer); ready(r); }
    else if (['disconnected', 'failed'].includes(pc.connectionState)) {
      pttUp(r);
      r.remote = false;
      r.state = 'lost';
      r.lost = r.lost || Date.now();
      paintRadio(r);
      clearTimeout(r.restartTimer);
      r.restartTimer = setTimeout(() => restartRadio(r), 3000);
    }
  };
  if (!r.incoming) await offerRadio(r, 'offer');
  syncRadio(r);
}

function ready(r) {
  if (radio !== r || r.pc.connectionState !== 'connected' || r.dc.readyState !== 'open') return;
  const first = r.state === 'connecting';
  r.state = 'live';
  r.lost = 0;
  paintRadio(r);
  if (first) tone(660, 880);
}

async function offerRadio(r, kind, options) {
  const pc = r.pc;
  await pc.setLocalDescription(kind === 'offer' ? await pc.createOffer(options) : await pc.createAnswer());
  await new Promise((done) => {
    if (pc.iceGatheringState === 'complete') return done();
    pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done());
    setTimeout(done, 3000);
  });
  if (radio === r) await request(db.from('radio_signals').insert({ radio_id: r.id, kind, sdp: pc.localDescription.sdp }));
}

function restartRadio(r) {
  if (radio !== r || !r.pc || r.pc.connectionState === 'connected') return;
  const job = r.incoming ? () => request(db.from('radio_signals').insert({ radio_id: r.id, kind: 'restart' }))
    : () => offerRadio(r, 'offer', { iceRestart: true });
  r.queue = r.queue.then(job).catch(() => {});
}
window.addEventListener('online', () => { if (radio?.pc) restartRadio(radio); });
window.addEventListener('offline', () => { if (radio) { const r = radio; pttUp(r); toast('Нет интернета. Передача остановлена'); } });

// Статус подключения и новые сигналы.
function syncRadio(r) {
  if (!r.id) return;
  if (r.busy) { r.again = true; return; }
  r.busy = true;
  r.queue = r.queue.then(async () => {
    if (radio !== r) return;
    const state = await request(db.rpc('radio_ping', { p_radio: r.id }));
    if (radio !== r) return;
    if (state === 'declined') return closeRadio('Собеседник отклонил рацию');
    if (state === 'missed') return closeRadio(r.incoming ? 'Вызов по рации пропущен' : 'Не отвечает. Возможно, приложение у собеседника закрыто');
    if (state !== 'ringing' && state !== 'accepted') return closeRadio('Соединение завершено');
    if (state === 'accepted' && r.state === 'calling') { r.queue = r.queue.then(() => connectRadio(r)).catch(() => {}); r.state = 'connecting'; paintRadio(r); return; }
    // Кнопку «Подключиться» нажали на другом устройстве.
    if (state === 'accepted' && r.state === 'invite') return closeRadio('Подключено на другом устройстве');
    if (!r.pc) return;
    const rows = await request(db.from('radio_signals').select('*').eq('radio_id', r.id).gt('id', r.last).order('id'));
    for (const s of rows) {
      if (radio !== r) return;
      r.last = s.id;
      if (s.sender_id === user.id) continue;
      if (s.kind === 'restart' && !r.incoming) await offerRadio(r, 'offer', { iceRestart: true });
      else if (s.kind === 'offer' && r.incoming) {
        await r.pc.setRemoteDescription({ type: 'offer', sdp: s.sdp });
        const t = r.pc.getTransceivers()[0];
        t.direction = 'sendrecv';
        r.sender = t.sender;
        await offerRadio(r, 'answer');
      } else if (s.kind === 'answer' && !r.incoming && r.pc.signalingState === 'have-local-offer') await r.pc.setRemoteDescription({ type: 'answer', sdp: s.sdp });
    }
  }).catch(() => { /* нет сети: повторим */ }).finally(() => {
    r.busy = false;
    if (r.again && radio === r) { r.again = false; syncRadio(r); }
  });
}

function radioTick(r) {
  if (radio !== r) return;
  if (call) return endRadio('Идёт обычный звонок'); // звонки важнее рации
  r.n += 1;
  const waited = Date.now() - r.started;
  if ((r.state === 'invite' || r.state === 'calling') && waited > 46000) return endRadio(r.incoming ? 'Вызов по рации пропущен' : 'Не отвечает. Возможно, приложение у собеседника закрыто');
  if (r.state === 'invite' && r.n % 6 === 0) tone(740, 988);
  if ((r.state === 'connecting' || r.state === 'lost') && Date.now() - (r.lost || r.since) > 30000) {
    toast('Не удалось соединиться. Возможно, нужен TURN-сервер');
    return endRadio('Связь потеряна');
  }
  if (r.state === 'lost' && r.n % 16 === 0) restartRadio(r);
  // Кнопка не может «залипнуть» дольше минуты.
  if (r.talking && Date.now() - r.talking > 60000) pttUp(r);
  if (r.n % (r.state === 'live' ? 6 : 3) === 0) syncRadio(r);
}

/* ---------- Нажал — говорю, отпустил — тишина ---------- */
async function pttDown(r) {
  if (radio !== r || r.state !== 'live' || r.remote || r.pressing) return;
  const press = ++r.press;
  r.pressing = true;
  paintRadio(r);
  const held = () => radio === r && r.pressing && r.press === press && r.state === 'live' && !r.remote;
  try {
    if (r.stream?.getAudioTracks()[0]?.readyState !== 'live') {
      r.asking = r.asking || microphone();
      const stream = await r.asking;
      r.asking = null;
      if (radio !== r) return stream.getTracks().forEach((t) => t.stop());
      r.stream = stream;
      r.stream.getAudioTracks()[0].enabled = false;
      unlockRadio(r);
    }
    if (!held()) return;
    const track = r.stream.getAudioTracks()[0];
    await r.sender.replaceTrack(track);
    if (!held()) { if (!r.pressing) r.sender.replaceTrack(null).catch(() => {}); return; }
    track.enabled = true;
    r.talking = Date.now();
    r.dc.send('1');
    tone(880, 1175);
    paintRadio(r);
  } catch (e) {
    r.asking = null;
    r.pressing = false;
    paintRadio(r);
    toast(appError(e));
  }
}

function pttUp(r) {
  if (!r.pressing && !r.talking) return;
  const was = r.talking;
  r.pressing = false;
  r.talking = 0;
  r.press += 1;
  r.stream?.getAudioTracks().forEach((t) => (t.enabled = false));
  r.sender?.replaceTrack(null).catch(() => {});
  if (was) {
    if (r.dc?.readyState === 'open') r.dc.send('0');
    tone(587, 392);
  }
  paintRadio(r);
}

function releaseMic(r) {
  r.stream?.getTracks().forEach((t) => t.stop());
  r.stream = null;
}

// Клавиатура: пробел (или Enter на кнопке) — то же самое, что удержание.
const pttKey = (e) => radio && radio.state !== 'invite' && (e.code === 'Space' || (e.key === 'Enter' && e.target === piece(radio, 'talk')));
document.addEventListener('keydown', (e) => { if (!pttKey(e)) return; e.preventDefault(); if (!e.repeat) pttDown(radio); });
document.addEventListener('keyup', (e) => { if (!pttKey(e)) return; e.preventDefault(); pttUp(radio); });
window.addEventListener('blur', () => { if (radio) pttUp(radio); });
// Приложение свернули: передача прекращается, микрофон освобождается.
document.addEventListener('visibilitychange', () => {
  if (!radio) { if (!document.hidden) checkRadio().catch(() => {}); return; }
  if (document.hidden) { pttUp(radio); releaseMic(radio); } else syncRadio(radio);
});
window.addEventListener('pagehide', () => {
  if (!radio?.id || (radio.incoming && radio.state === 'invite')) return;
  const { SUPABASE_URL: url, SUPABASE_KEY: key } = window.APP_CONFIG;
  fetch(`${url}/rest/v1/rpc/radio_end`, { method: 'POST', keepalive: true,
    headers: { apikey: key, Authorization: `Bearer ${radioToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_radio: radio.id }) }).catch(() => {});
  closeRadio('Соединение завершено');
});

/* ---------- Входящий вызов по рации ---------- */
async function checkRadio() {
  if (!me || radio || call || document.hidden) return;
  const since = new Date(Date.now() - 45000).toISOString();
  const { data } = await db.from('radio_sessions').select('id,caller_id').eq('callee_id', user.id).eq('status', 'ringing').gt('created_at', since).limit(1);
  if (data?.[0] && !radio && !call) {
    const r = radioScreen(data[0].id, data[0].caller_id, true);
    tone(740, 988);
    syncRadio(r);
  }
}
async function watchRadio() {
  const id = me ? user?.id : null;
  if (id === radioUser) return checkRadio();
  if (radioChannel) db.removeChannel(radioChannel);
  radioChannel = null;
  radioUser = id;
  if (!id) return closeRadio('Соединение завершено');
  radioChannel = db.channel('radio-' + id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'radio_sessions' }, () => (radio ? syncRadio(radio) : checkRadio()))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'radio_signals' }, () => radio && syncRadio(radio))
    .subscribe();
  await checkRadio();
}
// Открыли приложение из уведомления: проверяем вызов сразу, не дожидаясь таймера.
const radioBoot = setInterval(() => {
  if (!db || !me) return;
  clearInterval(radioBoot);
  watchRadio().catch(() => {});
}, 300);
setInterval(async () => {
  if (!db) return;
  radioToken = (await db.auth.getSession()).data.session?.access_token || '';
  watchRadio().catch(() => {}); // до выполнения supabase-11.sql просто ничего не происходит
}, 5000);
