'use strict';
// Мессенджер: общий и личные чаты, фото, видео, голосовые.
async function pack(file) {
  if (!file.type.startsWith('video/')) return { blob: await shrink(file, 1600), type: 'image', ext: 'jpg', mime: 'image/jpeg' };
  if (file.size > 50 * 1024 * 1024) throw new Error('Видео больше 50 МБ. Выберите покороче');
  return { blob: file, type: 'video', ext: { 'video/webm': 'webm', 'video/quicktime': 'mov' }[file.type] || 'mp4', mime: file.type };
}
const people = async () => request(db.from('members').select('user_id,profile:profiles!members_user_id_fkey(first_name,last_name,avatar_path)'));
const clock = (d) => new Date(d).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
const KIND = { image: '📷 Фото', video: '🎬 Видео', audio: '🎤 Голосовое' };

async function viewChat(box, arg) {
  if (arg) return viewThread(box, arg);
  async function load() {
    const [members, chats] = await Promise.all([people(), request(db.rpc('chat_list'))]);
    await signUrls('avatars', members.map((m) => m.profile?.avatar_path));
    if (!box.isConnected) return;
    const last = new Map(chats.map((c) => [c.chat, c]));
    const rows = [{ id: 'all', key: me.family_id, name: 'Семейный чат', pic: '<span class="avatar">👨‍👩‍👧</span>' },
      ...members.filter((m) => m.user_id !== user.id).map((m) => ({ id: m.user_id, key: m.user_id, name: fullName(m.profile), pic: face(m.profile) }))];
    rows.sort((a, b) => (b.id === 'all') - (a.id === 'all') || (last.get(b.key)?.created_at || '').localeCompare(last.get(a.key)?.created_at || ''));
    box.innerHTML = rows.map((r) => {
      const c = last.get(r.key);
      return `<a class="card dialog" href="#/chat/${r.id}">${r.pic}<span class="grow"><b>${esc(r.name)}</b><small class="one">${esc(c ? c.body || KIND[c.media_type] : 'Напишите первым')}</small></span>
        <span class="meta">${c ? `<small>${new Date(c.created_at).toLocaleDateString('ru', { day: 'numeric', month: 'short' })}</small>` : ''}${Number(c?.unread) ? `<i class="badge">${Number(c.unread)}</i>` : ''}</span></a>`;
    }).join('');
    window.radioList?.(box); // кнопки рации (radio.js)
  }
  feedReload = load;
  await load();
}

async function viewThread(box, arg) {
  const peer = arg === 'all' ? null : arg;
  const members = await people();
  const who = new Map(members.map((m) => [m.user_id, m.profile]));
  if (peer && !who.has(peer)) { box.innerHTML = '<div class="card empty"><h2>Чат недоступен</h2><a href="#/chat">К списку чатов</a></div>'; return; }
  if (!box.isConnected) return;
  document.querySelector('.shell').classList.add('inchat');
  $('.top h1').textContent = peer ? fullName(who.get(peer)) : 'Семейный чат';
  box.innerHTML = `<div class="chathead"><a href="#/chat">‹ Все чаты</a>${peer ? `<button class="mini" id="phone" aria-label="Аудиозвонок">${PHONE}</button>` : ''}</div><button class="mini" id="older" hidden>Раньше</button><div id="msgs"></div>
    <form id="send">
      <div class="plus-wrap"><button type="button" class="plus" id="plus" aria-label="Вложения" aria-expanded="false">+</button>
        <div class="attach" id="attach" hidden><label class="mini">🖼 Фото или видео<input type="file" name="file" accept="image/*,video/mp4,video/quicktime,video/webm" hidden></label>
        <button type="button" class="mini" id="newpoll">📊 Опрос</button></div></div>
      <input name="text" maxlength="4000" placeholder="Сообщение" aria-label="Сообщение" autocomplete="off">
      <button type="button" class="mini" id="drop" hidden aria-label="Отменить запись">✕</button>
      <button type="button" class="mini" id="mic" aria-label="Записать голосовое">🎤</button>
      <button class="mini" aria-label="Отправить">➤</button></form>`;
  const list = box.querySelector('#msgs'), form = box.querySelector('#send'), older = box.querySelector('#older');
  const mic = box.querySelector('#mic'), drop = box.querySelector('#drop');
  const phone = box.querySelector('#phone');
  if (phone) {
    phone.onclick = () => busy(phone, () => startCall(peer));
  }
  const refreshPeer = peer ? setupPeerChat(box, peer) : null;
  if (peer) window.radioHead?.(peer);
  if (peer) window.videoHead?.(peer); // встаёт между звонком и рацией
  if (peer) window.presenceHead?.(peer);
  const nodes = new Map();
  let limit = 50, marked = '';

  async function send(extra, packed) {
    const row = { recipient_id: peer, ...acts?.extra(), ...extra };
    if (packed) {
      row.media_type = packed.type;
      row.media_path = `${user.id}/${crypto.randomUUID()}.${packed.ext}`;
      toast('Отправляю…');
      await request(db.storage.from('chat').upload(row.media_path, packed.blob, { contentType: packed.mime }));
    }
    await request(db.from('messages').insert(row));
    acts?.sent(row.reply_to);
    await load(true);
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    const input = form.elements.text, text = input.value.trim();
    if (!text) return;
    busy(form.querySelector('button:not([type])'), async () => { await send({ body: text }); input.value = ''; });
  };
  form.elements.file.onchange = () => {
    const file = form.elements.file.files[0];
    if (file) busy(form.elements.file, async () => { try { await send({}, await pack(file)); } finally { form.elements.file.value = ''; } });
  };

  setupAttach(form, peer, (bottom) => load(bottom));
  // Ответы и реакции (msgactions.js).
  const acts = window.msgActions?.({ box, list, form, who, nodes, older, reload: () => load(), loadMore: async () => { limit += 50; await load(); } });

  let rec = null, cancelled = false, stopTimer = 0;
  const stopRec = (cancel) => { if (rec?.state === 'recording') { cancelled = cancel; rec.stop(); } };
  mic.onclick = async () => {
    if (rec?.state === 'recording') return stopRec(false);
    if (!window.MediaRecorder || !navigator.mediaDevices) return toast('Этот браузер не умеет записывать звук');
    mic.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!box.isConnected) return stream.getTracks().forEach((t) => t.stop());
      const type = ['audio/mp4', 'audio/webm', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t));
      const chunks = [];
      rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      cancelled = false;
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        clearTimeout(stopTimer);
        stream.getTracks().forEach((t) => t.stop());
        mic.textContent = '🎤'; drop.hidden = true;
        if (cancelled || !box.isConnected) return;
        const mime = (rec.mimeType || type || 'audio/webm').split(';')[0];
        busy(mic, () => send({}, { blob: new Blob(chunks, { type: mime }), type: 'audio', ext: mime.split('/')[1], mime }));
      };
      rec.start();
      mic.textContent = '⏹'; drop.hidden = false;
      stopTimer = setTimeout(() => stopRec(false), 300000);
      toast('Идёт запись. ⏹ — отправить, ✕ — отменить');
    } catch { toast('Нет доступа к микрофону. Разрешите его в настройках браузера'); }
    finally { mic.disabled = false; }
  };
  drop.onclick = () => stopRec(true);
  window.addEventListener('hashchange', () => stopRec(true), { once: true });

  async function load(toBottom) {
    await refreshPeer?.().catch(() => {});
    let q = db.from('messages').select('*,sender:profiles!messages_sender_id_fkey(first_name,last_name)');
    q = peer ? q.or(`and(sender_id.eq.${user.id},recipient_id.eq.${peer}),and(sender_id.eq.${peer},recipient_id.eq.${user.id})`) : q.is('recipient_id', null);
    const [data, read] = await Promise.all([
      request(q.order('created_at', { ascending: false }).limit(limit)),
      peer ? request(db.from('reads').select('read_at').eq('user_id', peer).eq('chat', user.id).maybeSingle()) : null
    ]);
    await signUrls('chat', data.map((m) => m.media_path));
    if (!box.isConnected) return;
    const nearBottom = innerHeight + scrollY > document.body.scrollHeight - 160;
    let added = false;
    [...data].reverse().forEach((m, i) => {
      let el = nodes.get(m.id);
      if (el && m.deleted_at && !el.classList.contains('gone')) { el.remove(); el = null; }
      if (!el) {
        const mine = m.sender_id === user.id, url = m.media_path ? esc(urlOf('chat', m.media_path)) : '';
        const media = !url ? '' : m.media_type === 'image' ? `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="Фото"></a>`
          : m.media_type === 'video' ? `<video src="${url}" controls playsinline preload="metadata"></video>` : `<audio src="${url}" controls preload="metadata"></audio>`;
        el = document.createElement('div');
        el.className = 'bubble' + (mine ? ' mine' : '') + (m.deleted_at ? ' gone' : '');
        el.dataset.id = m.id;
        el.innerHTML = `${!peer && !mine ? `<b>${esc(fullName(m.sender))}</b>` : ''}${media}${m.deleted_at ? '<p>🚫 Сообщение удалено</p>' : m.body ? `<p>${esc(m.body)}</p>` : ''}<small>${new Date(m.created_at).toLocaleDateString('ru', { day: 'numeric', month: 'short' })}, ${clock(m.created_at)} <span></span></small>`;
        el.querySelector('img')?.addEventListener('load', () => { if (nearBottom) scrollTo(0, document.body.scrollHeight); });
        if (!m.deleted_at && (mine || (!peer && me.role !== 'member'))) el.dataset.path = m.media_path || '', el.classList.add('can');
        nodes.set(m.id, el);
        added = true;
      }
      if (peer && m.sender_id === user.id && !m.deleted_at) el.querySelector('small span').textContent = read && new Date(read.read_at) >= new Date(m.created_at) ? '✓✓' : '✓';
      if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
    });
    if (!data.length) list.innerHTML = '<p class="note">Сообщений пока нет.</p>';
    else list.querySelector(':scope > .note')?.remove();
    older.hidden = data.length < limit;
    await decoratePolls(nodes, data, who, () => load());
    await acts?.decorate(data);
    if (toBottom || (added && nearBottom)) scrollTo(0, document.body.scrollHeight);
    const incoming = data.find((m) => m.sender_id !== user.id);
    if (incoming && incoming.id !== marked && !document.hidden) {
      marked = incoming.id;
      await db.rpc('mark_read', { p_chat: peer || me.family_id });
      await updateBadge();
    }
  }
  // Нажатие на сообщение показывает кнопку удаления.
  list.onclick = (e) => {
    const bubble = e.target.closest('.bubble.can');
    if (!bubble || e.target.closest('video,audio,img,.poll button,.poll details')) return;
    const button = e.target.closest('.del');
    if (!button) {
      const had = bubble.querySelector('.del');
      list.querySelector('.del')?.remove();
      if (!had) bubble.insertAdjacentHTML('beforeend', '<button class="mini del">🗑 Удалить у всех</button>');
      return;
    }
    if (!confirm('Удалить сообщение у всех участников?')) return;
    busy(button, async () => {
      if (bubble.dataset.path) await request(db.storage.from('chat').remove([bubble.dataset.path]));
      await request(db.rpc('delete_message', { p_id: bubble.dataset.id }));
      await load();
    });
  };
  older.onclick = () => busy(older, async () => { limit += 50; await load(); });
  feedReload = () => load();
  await load(true);
}
