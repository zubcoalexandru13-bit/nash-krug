'use strict';
// Слабая сеть: журнал звонка и подстройка видео. Сами звонки — в calls.js.
// В журнал не попадают IP-адреса, пароли и содержимое разговора.

/* ---------- Журнал ---------- */
function callLog(c, text) {
  c.log = c.log || [`устройство: ${navigator.userAgent.slice(0, 160)}`];
  const line = `+${((Date.now() - c.started) / 1000).toFixed(1)}с ${text}`;
  if (c.log.length < 150) c.log.push(line);
  console.info('[звонок]', line);
}
function callWatch(c) {
  const pc = c.pc, n = navigator.connection;
  callLog(c, `${c.out ? 'звоню' : 'отвечаю'}, ${c.video ? 'видео' : 'аудио'}${n?.effectiveType ? ', сеть ' + n.effectiveType : ''}`);
  pc.addEventListener('icegatheringstatechange', () => callLog(c, `сбор адресов: ${pc.iceGatheringState}`));
  pc.addEventListener('iceconnectionstatechange', () => callLog(c, `ICE: ${pc.iceConnectionState}`));
  pc.addEventListener('connectionstatechange', () => callLog(c, `соединение: ${pc.connectionState}`));
  pc.addEventListener('signalingstatechange', () => callLog(c, `SDP: ${pc.signalingState}`));
  pc.addEventListener('icecandidate', (e) => e.candidate && callLog(c, `адрес: ${e.candidate.type || '?'} ${e.candidate.protocol || ''}`));
  pc.addEventListener('icecandidateerror', (e) => callLog(c, `ошибка STUN/TURN ${e.errorCode} ${String(e.url || '').split('?')[0]} ${e.errorText || ''}`));
}

const REPORTS = 'nk-call-reports';
const readReports = () => { try { return JSON.parse(localStorage.getItem(REPORTS)) || []; } catch { return []; } };
const writeReports = (list) => { try { localStorage.setItem(REPORTS, JSON.stringify(list.slice(-5))); } catch { /* без журнала */ } };
function callDone(c, result) {
  if (!c.log) return; // соединение не начиналось
  callLog(c, `итог: ${result}; маршрут: ${c.route || 'не найден'}`);
  writeReports([...readReports(), { id: c.id, log: c.log.join('\n') }]);
  sendReports();
}
// Если сети нет, отчёт уйдёт позже.
let sendingReports = false;
async function sendReports() {
  if (sendingReports || !db || !me || !navigator.onLine) return;
  sendingReports = true;
  for (const r of readReports()) {
    const { error } = await db.rpc('call_report', { p_call: r.id, p_log: r.log });
    if (error) break;
    writeReports(readReports().filter((x) => x.id !== r.id));
  }
  sendingReports = false;
}
setInterval(() => sendReports().catch(() => { sendingReports = false; }), 20000);

/* ---------- Качество под скорость сети ---------- */
const LEVELS = [
  { video: 700000, scale: 1, fps: 30, low: 250000 },
  { video: 250000, scale: 2, fps: 20, low: 120000 },
  { video: 100000, scale: 4, fps: 12, low: 60000, audio: 24000 }
];

async function readNet(c) {
  const stats = await c.pc.getStats(), net = { loss: 0, rtt: 0, free: 0 };
  let pair;
  stats.forEach((s) => {
    if (s.type === 'remote-inbound-rtp') { net.loss = Math.max(net.loss, s.fractionLost || 0); net.rtt = Math.max(net.rtt, s.roundTripTime || 0); }
    if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected || !pair)) pair = s;
  });
  if (pair) {
    net.free = pair.availableOutgoingBitrate || 0;
    net.rtt = Math.max(net.rtt, pair.currentRoundTripTime || 0);
    const type = (id) => stats.get(id)?.candidateType || '?';
    net.route = `${type(pair.localCandidateId)} → ${type(pair.remoteCandidateId)}`;
  }
  return net;
}

async function setSender(sender, values) {
  try {
    const p = sender.getParameters();
    if (!p.encodings?.length) return;
    Object.entries(values).forEach(([k, v]) => (v === undefined ? delete p.encodings[0][k] : (p.encodings[0][k] = v)));
    await sender.setParameters(p);
  } catch { /* браузер не поддерживает: остаётся автоматическая подстройка WebRTC */ }
}
async function applyLevel(c) {
  const l = LEVELS[c.level || 0];
  for (const s of c.pc.getSenders()) {
    if (s.track?.kind === 'video') await setSender(s, { maxBitrate: l.video, scaleResolutionDownBy: l.scale, maxFramerate: l.fps });
    if (s.track?.kind === 'audio') await setSender(s, { maxBitrate: l.audio });
  }
}

// Вызывается раз в секунду во время разговора.
async function callQuality(c) {
  c.q = (c.q || 0) + 1;
  if (c.q % 3 || c.measuring) return;
  c.measuring = true;
  try {
    const net = await readNet(c);
    if (call !== c) return;
    if (net.route && net.route !== c.route) { c.route = net.route; callLog(c, `маршрут: ${net.route}`); }
    const level = c.level || 0;
    const bad = c.q > 6 && (net.loss > 0.08 || net.rtt > 0.8 || (c.video && net.free && net.free < LEVELS[level].low));
    c.bad = bad ? (c.bad || 0) + 1 : 0;
    c.good = !bad && net.loss < 0.03 && net.rtt < 0.4 ? (c.good || 0) + 1 : 0;
    if (c.bad >= 2 && level < 2) { c.level = level + 1; c.bad = 0; }
    else if (c.good >= 6 && level > 0) { c.level = level - 1; c.good = 0; }
    else if (c.bad >= 4 && level === 2 && c.video && myTrack(c)) {
      // Видео не тянет даже в самом низком качестве: оставляем голос.
      c.bad = 0;
      c.camOff = true;
      callLog(c, 'слабая сеть: камера выключена, только голос');
      toast('Слабая связь: камера выключена, разговор продолжается голосом');
      await camJob(c, async () => stopCam(c));
    }
    if ((c.level || 0) !== level) callLog(c, `качество ${c.level} (потери ${Math.round(net.loss * 100)}%, задержка ${Math.round(net.rtt * 1000)} мс)`);
    await applyLevel(c);
  } finally { c.measuring = false; }
}
