'use strict';
// Видеозвонки. Вызов, принятие, занятость и завершение — общие с аудиозвонками (calls.js),
// здесь только камера, экран видео и кнопки. Видео идёт по WebRTC и нигде не записывается.
const CAM = '<svg class="vi" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zm12 4.500L22 7v10l-6-3.500"/></svg>';
const FLIP = '<svg class="vi" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14-4L4 9m0-5v5h5M4 13a8 8 0 0 0 14 4l2-2m0 5v-5h-5"/></svg>';

/* ---------- Кнопка в шапке чата ---------- */
function videoHead(peer) {
  const phone = document.querySelector('.top.peerbar #phone');
  if (!phone) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mini';
  b.id = 'videocall';
  b.title = 'Видеозвонок';
  b.setAttribute('aria-label', 'Видеозвонок');
  b.innerHTML = CAM;
  b.onclick = () => busy(b, () => startCall(peer, true));
  phone.after(b);
}

/* ---------- Камера и микрофон ---------- */
const camera = (facing, exact) => navigator.mediaDevices.getUserMedia({
  video: { facingMode: exact ? { exact: facing } : facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } }
});

// Микрофон обязателен; если камера недоступна, звонок идёт без своего видео.
async function videoMedia() {
  const stream = await microphone();
  try { stream.addTrack((await camera('user')).getVideoTracks()[0]); }
  catch { toast('Нет доступа к камере. Разрешите его в настройках или говорите без видео'); }
  return stream;
}

/* ---------- Экран ---------- */
const videoPart = (c, q) => c.el.querySelector(q);

function videoUI(c) {
  c.facing = 'user';
  c.peerCam = false;
  c.peerMic = true;
  c.el.classList.add('video');
  c.el.insertAdjacentHTML('afterbegin', `<video class="remote" autoplay playsinline muted></video>
    <div class="pip" hidden><video autoplay playsinline muted></video><span class="avatar">?</span><i hidden>🔇</i></div>
    <div class="vnote" aria-live="polite" hidden></div>`);
  videoPart(c, '.callbtns').insertAdjacentHTML('afterbegin',
    `<button data-c="cam" hidden>${CAM}<small>Камера</small></button><button data-c="flip" hidden>${FLIP}<small>Повернуть</small></button>`);
  videoPart(c, '[data-c="cam"]').onclick = () => toggleCam(c);
  videoPart(c, '[data-c="flip"]').onclick = () => flipCam(c);
  c.onmedia = () => { sendState(c); paintVideo(c); };
  videoPart(c, 'video.remote').addEventListener('playing', () => paintVideo(c));
  drag(videoPart(c, '.pip'), c.el);
  myAvatar(c).catch(() => {});
  paintVideo(c);
}

async function myAvatar(c) {
  const { data } = await db.from('profiles').select('first_name,last_name,avatar_path').eq('id', user.id).maybeSingle();
  await signUrls('avatars', [data?.avatar_path]);
  if (data && call === c) videoPart(c, '.pip .avatar').outerHTML = face(data);
}

const myTrack = (c) => c.stream?.getVideoTracks().find((t) => t.readyState === 'live');

function paintVideo(c) {
  if (call !== c) return;
  const cam = !!myTrack(c), mic = c.stream?.getAudioTracks()[0]?.enabled !== false;
  const pip = videoPart(c, '.pip'), local = pip.querySelector('video');
  pip.hidden = !c.stream;
  pip.classList.toggle('nocam', !cam);
  pip.classList.toggle('mirror', c.facing === 'user');
  pip.querySelector('i').hidden = mic;
  if (cam && local.srcObject?.getVideoTracks()[0] !== myTrack(c)) {
    local.srcObject = new MediaStream([myTrack(c)]);
    local.play().catch(() => {});
  }
  const remote = videoPart(c, 'video.remote');
  c.el.classList.toggle('hasremote', c.peerCam && remote.readyState > 0);
  const notes = [];
  if (c.state !== 'ringing' && c.pc?.connectionState === 'connected') {
    if (!c.peerCam) notes.push('Камера собеседника выключена');
    if (!c.peerMic) notes.push('🔇 Микрофон собеседника выключен');
  }
  videoPart(c, '.vnote').textContent = notes.join(' · ');
  videoPart(c, '.vnote').hidden = !notes.length;
  const btn = videoPart(c, '[data-c="cam"]');
  btn.hidden = !c.stream || c.state === 'ringing' && !c.out;
  btn.classList.toggle('off', !cam);
  btn.querySelector('small').textContent = cam ? 'Камера' : 'Выключена';
  videoPart(c, '[data-c="flip"]').hidden = btn.hidden || !cam || !(c.cameras > 1);
}

// Свой предпросмотр и число камер (их видно только после разрешения).
async function videoPreview(c) {
  if (call !== c) return;
  paintVideo(c);
  const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  c.cameras = list.filter((d) => d.kind === 'videoinput').length;
  paintVideo(c);
}

/* ---------- Соединение ---------- */
function videoPeer(c) {
  // Канал «камера и микрофон включены?» одинаково с обеих сторон.
  c.dc = c.pc.createDataChannel('media', { negotiated: true, id: 0 });
  c.dc.onopen = () => sendState(c);
  c.dc.onmessage = (e) => {
    const s = JSON.parse(e.data);
    c.peerCam = !!s.cam;
    c.peerMic = !!s.mic;
    paintVideo(c);
  };
  // Камеры нет: всё равно резервируем место, чтобы видеть собеседника и включить свою позже.
  if (c.out && !myTrack(c)) c.videoSender = c.pc.addTransceiver('video', { direction: 'sendrecv' }).sender;
  videoPreview(c);
}

// Отвечающая сторона перед ответом разрешает видео в обе стороны.
function videoDirections(c) {
  for (const t of c.pc.getTransceivers()) if (t.receiver.track.kind === 'video') { t.direction = 'sendrecv'; c.videoSender = t.sender; }
}

function videoTrack(c, e) {
  if (call !== c) return;
  c.remote = c.remote || new MediaStream();
  c.remote.addTrack(e.track);
  const audio = c.el.querySelector('audio'), video = videoPart(c, 'video.remote');
  // Видео и звук приходят по очереди: повторно назначать поток нельзя, это прерывает play().
  if (video.srcObject !== c.remote) { audio.srcObject = c.remote; video.srcObject = c.remote; }
  video.play().catch(() => {});
  // Кнопка нужна, только если телефон запретил звук без касания.
  audio.play().then(() => call === c && (part('sound').hidden = true))
    .catch((err) => err.name === 'NotAllowedError' && call === c && (part('sound').hidden = false));
}

function sendState(c) {
  if (c.dc?.readyState === 'open') c.dc.send(JSON.stringify({ cam: !!myTrack(c), mic: c.stream?.getAudioTracks()[0]?.enabled !== false }));
}

const videoSender = (c) => c.videoSender || c.pc?.getSenders().find((s) => s.track?.kind === 'video');

/* ---------- Камера: выключить, включить, повернуть ---------- */
function stopCam(c) {
  const sender = videoSender(c);
  if (sender) c.videoSender = sender;
  c.stream?.getVideoTracks().forEach((t) => { t.stop(); c.stream.removeTrack(t); }); // лампочка камеры гаснет
}

async function useCam(c, facing, exact) {
  const track = (await camera(facing, exact)).getVideoTracks()[0];
  if (call !== c) return track.stop();
  c.stream.addTrack(track);
  c.facing = facing;
  await videoSender(c)?.replaceTrack(track);
}

async function camJob(c, job) {
  if (call !== c || !c.stream || c.switching) return;
  c.switching = true;
  try { await job(); }
  catch { toast('Не удалось включить камеру'); }
  c.switching = false;
  if (call !== c) return;
  if (!myTrack(c)) await videoSender(c)?.replaceTrack(null).catch(() => {});
  sendState(c);
  videoPreview(c);
}

function toggleCam(c) {
  return camJob(c, async () => {
    c.camOff = !!myTrack(c);
    if (c.camOff) stopCam(c);
    else await useCam(c, c.facing);
  });
}

function flipCam(c) {
  return camJob(c, async () => {
    const old = c.facing, next = old === 'user' ? 'environment' : 'user';
    stopCam(c); // iPhone не открывает вторую камеру, пока занята первая
    try { await useCam(c, next, true); }
    catch (e) { await useCam(c, old); throw e; }
  });
}

// Свернули приложение — iPhone отключает камеру; после возврата включаем снова.
document.addEventListener('visibilitychange', () => {
  const c = call;
  if (document.hidden || !c?.video || !c.stream || c.camOff || myTrack(c)) return;
  camJob(c, async () => { stopCam(c); await useCam(c, c.facing); });
});

/* ---------- Маленькое окно можно передвигать ---------- */
function drag(box, area) {
  let start = null;
  box.addEventListener('pointerdown', (e) => {
    start = { x: e.clientX - box.offsetLeft, y: e.clientY - box.offsetTop };
    try { box.setPointerCapture(e.pointerId); } catch { /* не поддерживается */ }
    e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (!start) return;
    const clamp = (v, max) => Math.max(8, Math.min(v, max - 8));
    box.style.left = clamp(e.clientX - start.x, area.clientWidth - box.offsetWidth) + 'px';
    box.style.top = clamp(e.clientY - start.y, area.clientHeight - box.offsetHeight) + 'px';
    box.style.right = 'auto';
  });
  ['pointerup', 'pointercancel'].forEach((n) => box.addEventListener(n, () => (start = null)));
}
