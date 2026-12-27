'use strict';
// Личный чат: шапка с собеседником (как в Telegram) и личные обои.
function setupPeerChat(box, peer) {
  const title = $('.top h1'), phone = box.querySelector('#phone');
  const bar = title.parentElement;
  bar.classList.add('peerbar');
  bar.innerHTML = `<a class="back" href="#/chat" aria-label="Все чаты">‹</a>
    <button type="button" class="peer"><span class="pic"></span><span class="grow"><b class="one"></b><small>Информация</small></span></button>
    <button type="button" class="mini" id="dots" aria-label="Настройки чата" aria-expanded="false">⋮</button>
    <div class="menu" hidden><button type="button" id="wallset">🖼 Настроить обои чата</button></div>`;
  if (phone) bar.querySelector('.peer').after(phone);
  box.querySelector('.chathead')?.remove(); // стрелка «назад» теперь в шапке

  const menu = bar.querySelector('.menu'), dots = bar.querySelector('#dots');
  const toggle = (open) => { menu.hidden = !open; dots.setAttribute('aria-expanded', open); };
  dots.onclick = () => toggle(menu.hidden);
  box.addEventListener('pointerdown', () => toggle(false));

  let person = null, shown = '', wallPath = null;
  const wall = document.createElement('div');
  wall.id = 'wall';

  async function refresh() {
    const [member, paper] = await Promise.all([
      request(db.from('members').select('role,profile:profiles!members_user_id_fkey(first_name,last_name,avatar_path,bio,birth_date)').eq('user_id', peer).maybeSingle()),
      db.from('chat_wallpapers').select('path').eq('peer_id', peer).maybeSingle() // ошибка = ещё не выполнен supabase-6.sql
    ]);
    if (!member || !bar.isConnected) return;
    person = { ...member.profile, role: member.role };
    await signUrls('avatars', [person.avatar_path]);
    const next = JSON.stringify([person, urlOf('avatars', person.avatar_path)]);
    if (next !== shown) {
      shown = next;
      bar.querySelector('.pic').innerHTML = face(person);
      bar.querySelector('.peer b').textContent = fullName(person);
    }
    const path = paper.data?.path || null;
    if (path !== wallPath) {
      if (path) await signUrls('wallpapers', [path]);
      if (!bar.isConnected) return;
      wallPath = path;
      showWall(path && urlOf('wallpapers', path));
    }
  }
  function showWall(url) {
    if (!url) return wall.remove();
    wall.style.backgroundImage = `linear-gradient(#0b0a1099,#0b0a1099), url("${url}")`;
    document.querySelector('.shell').append(wall);
  }

  bar.querySelector('.peer').onclick = () => {
    if (!person) return;
    const d = sheet(`${face(person, 'big')}<h2>${esc(fullName(person))}</h2><p class="note">${ROLES[person.role]}</p>
      ${person.birth_date ? `<p>🎂 ${day(person.birth_date)}</p>` : ''}${person.bio ? `<p class="text">${esc(person.bio)}</p>` : ''}
      <button type="button" class="btn ghost wide" data-close>Закрыть</button>`);
    d.querySelector('.sheet').classList.add('center');
  };

  bar.querySelector('#wallset').onclick = () => {
    toggle(false);
    const d = sheet(`<h2>Обои чата</h2><div class="preview"><div class="bubble">Привет! Так будут выглядеть сообщения</div><div class="bubble mine">Отличные обои 👍</div></div>
      <p class="note">Обои видите только вы и только в этом чате.</p>
      <label class="btn ghost wide">Выбрать фото<input type="file" accept="image/*" hidden></label>
      <button type="button" class="btn wide" data-save disabled>Установить обои</button>
      ${wallPath ? '<button type="button" class="btn ghost wide" data-remove>Удалить обои</button>' : ''}
      <button type="button" class="btn ghost wide" data-close>Отмена</button>`);
    const input = d.querySelector('input'), save = d.querySelector('[data-save]'), remove = d.querySelector('[data-remove]');
    const preview = d.querySelector('.preview');
    const paint = (url) => (preview.style.backgroundImage = url ? `linear-gradient(#0b0a1099,#0b0a1099), url("${url}")` : '');
    if (wallPath) paint(urlOf('wallpapers', wallPath));
    let blob = null, local = '';
    d.cleanup = () => local && URL.revokeObjectURL(local);
    input.onchange = () => busy(input, async () => {
      if (!input.files[0]) return;
      blob = await shrink(input.files[0], 1600);
      d.cleanup();
      paint((local = URL.createObjectURL(blob)));
      save.disabled = false;
    });
    save.onclick = () => busy(save, async () => {
      const old = wallPath, path = `${user.id}/${crypto.randomUUID()}.jpg`;
      await request(db.storage.from('wallpapers').upload(path, blob, { contentType: 'image/jpeg' }));
      const { error } = await db.from('chat_wallpapers').upsert({ peer_id: peer, path }, { onConflict: 'user_id,peer_id' });
      if (error) { await db.storage.from('wallpapers').remove([path]); throw error; }
      if (old) await db.storage.from('wallpapers').remove([old]);
      d.close();
      toast('Обои установлены');
      await refresh();
    });
    if (remove) remove.onclick = () => busy(remove, async () => {
      const old = wallPath;
      await request(db.from('chat_wallpapers').delete().eq('peer_id', peer));
      await db.storage.from('wallpapers').remove([old]);
      d.close();
      await refresh();
    });
  };
  return refresh;
}

// Нижняя панель поверх чата.
function sheet(html) {
  const d = document.createElement('div');
  d.className = 'overlay';
  d.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  d.close = () => { d.cleanup?.(); d.remove(); window.removeEventListener('hashchange', d.close); };
  d.onclick = (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); };
  window.addEventListener('hashchange', d.close);
  document.body.append(d);
  return d;
}
