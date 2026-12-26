'use strict';
// Воспоминания: альбом, «Фото из прошлого», капсула времени.
const day = (d) => new Date(d + 'T00:00').toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' });
const localDate = (shift = 0) => { const d = new Date(Date.now() + shift * 864e5); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

function viewer(m) {
  const url = esc(urlOf('media', m.media_path));
  const d = document.createElement('div');
  d.className = 'viewer';
  d.setAttribute('role', 'dialog');
  d.innerHTML = `<button class="mini" aria-label="Закрыть">✕</button>${m.media_type === 'video' ? `<video src="${url}" controls playsinline autoplay></video>` : `<img src="${url}" alt="">`}
    <p>${esc(m.caption)}<small>${day(m.taken_on)} · ${esc(fullName(m.author))}</small></p>`;
  const close = () => { d.remove(); window.removeEventListener('hashchange', close); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => e.key === 'Escape' && close();
  d.querySelector('button').onclick = close;
  window.addEventListener('hashchange', close);
  document.addEventListener('keydown', onKey);
  document.body.append(d);
}

async function viewMemories(box) {
  box.innerHTML = `<div id="past"></div>
    <details class="card"><summary>➕ Добавить в альбом</summary><form id="add">
      <label>Фото или видео<input type="file" name="file" required accept="image/*,video/mp4,video/quicktime,video/webm"></label>
      <label>Подпись<input name="caption" maxlength="500"></label>
      <label>Дата снимка<input type="date" name="taken_on" required value="${localDate()}" max="${localDate()}"></label>
      <button class="btn">Добавить</button></form></details>
    <details class="card"><summary>⏳ Капсула времени</summary><form id="cap">
      <label>Послание<textarea name="body" rows="3" maxlength="4000"></textarea></label>
      <label>Фото (по желанию)<input type="file" name="file" accept="image/*"></label>
      <label>Открыть<input type="date" name="open_at" required min="${localDate(1)}"></label>
      <button class="btn">Запечатать</button></form><div id="caps"></div></details>
    <input id="find" type="search" placeholder="Поиск: подпись, автор, год" aria-label="Поиск воспоминаний">
    <div id="grid" class="grid"></div><button class="btn ghost wide" id="more" hidden>Показать ещё</button>`;
  const grid = box.querySelector('#grid'), find = box.querySelector('#find'), more = box.querySelector('#more'), past = box.querySelector('#past');
  let all = [], caps = [], shown = 30, pick = null, ticket = 0;
  const author = 'author:profiles!';

  async function draw() {
    const n = ++ticket, q = find.value.trim().toLowerCase();
    const found = all.filter((m) => !q || `${m.caption} ${fullName(m.author)} ${day(m.taken_on)}`.toLowerCase().includes(q));
    const page = found.slice(0, shown);
    await signUrls('media', page.map((m) => m.media_path));
    if (n !== ticket) return;
    grid.innerHTML = page.map((m) => `<figure data-id="${m.id}">${m.media_type === 'video' ? `<video src="${esc(urlOf('media', m.media_path))}#t=0.1" preload="metadata" muted playsinline></video><i>▶</i>` : `<img src="${esc(urlOf('media', m.media_path))}" alt="${esc(m.caption)}" loading="lazy">`}
      <figcaption>${esc(m.caption || day(m.taken_on))}</figcaption>${m.author_id === user.id || me.role === 'owner' ? '<button class="mini" aria-label="Удалить">🗑</button>' : ''}</figure>`).join('')
      || `<p class="note">${q ? 'Ничего не найдено.' : 'Альбом пока пуст.'}</p>`;
    more.hidden = found.length <= shown;
  }
  async function random() {
    const photos = all.filter((m) => m.media_type === 'image');
    if (!photos.length) { past.innerHTML = ''; return; }
    const others = photos.filter((m) => m.id !== pick?.id);
    pick = others.length ? others[Math.floor(Math.random() * others.length)] : photos[0];
    await signUrls('media', [pick.media_path]);
    past.innerHTML = `<div class="card post"><h2>Фото из прошлого</h2><div class="m"><img src="${esc(urlOf('media', pick.media_path))}" alt=""></div><p class="note">${esc(pick.caption)} · ${day(pick.taken_on)}</p><button class="mini">Другое фото</button></div>`;
    past.querySelector('img').onclick = () => viewer(pick);
    past.querySelector('button').onclick = random;
  }
  async function load() {
    const names = '(first_name,last_name)';
    let sealed;
    [all, caps, sealed] = await Promise.all([
      request(db.from('memories').select(`*,${author}memories_author_id_fkey${names}`).order('taken_on', { ascending: false }).limit(1000)),
      request(db.from('capsules').select(`*,${author}capsules_author_id_fkey${names}`).order('open_at')),
      request(db.rpc('sealed_capsules'))
    ]);
    await signUrls('capsules', caps.map((c) => c.media_path));
    if (!box.isConnected) return;
    box.querySelector('#caps').innerHTML = [
      ...caps.map((c) => `<div class="comment"><div class="grow"><b>${esc(fullName(c.author))}</b><small>${c.open_at > localDate() ? '🔒 откроется ' : 'открыта '}${day(c.open_at)}</small><p class="text">${esc(c.body)}</p>${c.media_path ? `<img class="capimg" src="${esc(urlOf('capsules', c.media_path))}" alt="">` : ''}</div>
        ${c.author_id === user.id ? `<button class="mini" data-cap="${c.id}" aria-label="Удалить капсулу">🗑</button>` : ''}</div>`),
      ...sealed.map((c) => `<div class="comment">🔒 ${esc(c.author)} — откроется ${day(c.open_at)}</div>`)
    ].join('');
    if (!pick || !all.some((m) => m.id === pick.id)) { pick = null; await random(); }
    await draw();
  }

  const submit = (sel, bucket, folder, table, build) => {
    const f = box.querySelector(sel);
    f.onsubmit = (e) => {
      e.preventDefault();
      busy(f.querySelector('button'), async () => {
        const row = build(f), file = f.elements.file.files[0];
        if (!file && !row.body && table === 'capsules') throw new Error('Напишите послание или добавьте фото');
        if (file) {
          const p = await pack(file);
          if (table === 'capsules' && p.type !== 'image') throw new Error('В капсулу можно положить только фото');
          row.media_path = `${folder()}/${crypto.randomUUID()}.${p.ext}`;
          if (table === 'memories') row.media_type = p.type;
          toast('Загружаю…');
          await request(db.storage.from(bucket).upload(row.media_path, p.blob, { contentType: p.mime }));
        }
        const { error } = await db.from(table).insert(row);
        if (error) { if (row.media_path) await db.storage.from(bucket).remove([row.media_path]); throw error; }
        f.reset();
        f.closest('details').open = table === 'capsules';
        toast(table === 'capsules' ? 'Капсула запечатана' : 'Добавлено');
        await load();
      });
    };
  };
  submit('#add', 'media', () => `${me.family_id}/${user.id}`, 'memories', (f) => ({ caption: f.elements.caption.value.trim(), taken_on: f.elements.taken_on.value }));
  submit('#cap', 'capsules', () => user.id, 'capsules', (f) => ({ body: f.elements.body.value.trim(), open_at: f.elements.open_at.value }));

  async function remove(button, table, bucket, item) {
    if (!confirm('Удалить безвозвратно?')) return;
    await busy(button, async () => {
      if (item.media_path) await request(db.storage.from(bucket).remove([item.media_path]));
      await request(db.from(table).delete().eq('id', item.id));
      await load();
    });
  }
  grid.onclick = (e) => {
    const fig = e.target.closest('figure');
    if (!fig) return;
    const m = all.find((x) => x.id === fig.dataset.id), b = e.target.closest('button');
    if (b) remove(b, 'memories', 'media', m); else viewer(m);
  };
  box.querySelector('#caps').onclick = (e) => {
    const b = e.target.closest('[data-cap]');
    if (b) remove(b, 'capsules', 'capsules', caps.find((c) => c.id === b.dataset.cap));
  };
  find.oninput = () => { shown = 30; draw(); };
  more.onclick = () => { shown += 30; draw(); };
  feedReload = load;
  await load();
}
