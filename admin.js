'use strict';
// Панель создателя семьи: хранилище, файлы, публикации. Права проверяет база, а не эта страница.
const mb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' МБ' : Math.ceil(n / 1024) + ' КБ');
const BUCKETS = { media: 'Лента', chat: 'Чаты', stories: 'История', avatars: 'Фото профиля', wallpapers: 'Обои чата', capsules: 'Старые файлы' };
const fileType = (f) => (f.bucket === 'stories' ? 'story' : f.bucket === 'avatars' || f.bucket === 'wallpapers' || f.bucket === 'capsules' ? 'other'
  : f.mime.startsWith('video') || /\.(mp4|mov)$/i.test(f.path) || (f.bucket === 'media' && f.path.endsWith('.webm')) ? 'video'
    : f.mime.startsWith('audio') || /\.(webm|ogg)$/i.test(f.path) ? 'audio' : 'photo');
const TYPES = { photo: 'Фото', video: 'Видео', audio: 'Голосовые', story: 'Истории', other: 'Прочее' };

async function viewAdmin(box) {
  if (me.role !== 'owner') { box.innerHTML = '<div class="card empty"><h2>Нет доступа</h2><p>Панель открыта только создателю семьи.</p></div>'; return; }
  box.innerHTML = `<div class="card" id="usage"><p class="note">Загрузка…</p></div>
    <div class="row chips" role="tablist">${[['all', 'Все'], ...Object.entries(TYPES), ['posts', 'Публикации']].map(([k, v]) => `<button type="button" class="mini" data-tab="${k}">${v}</button>`).join('')}</div>
    <input type="search" id="find" placeholder="Поиск: имя, раздел, дата" aria-label="Поиск">
    <div class="row"><button type="button" class="mini" id="delsel" hidden></button><button type="button" class="mini" id="clean">🧹 Очистка</button></div>
    <div id="files"></div><button class="btn ghost wide" id="more" hidden>Показать ещё</button>`;
  const q = (s) => box.querySelector(s);
  let files = [], posts = [], tab = 'all', shown = 40, ticket = 0;
  const picked = new Set(), key = (f) => f.bucket + '/' + f.path;
  const date = (d) => new Date(d).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' });
  const status = (f) => {
    if (f.bucket === 'stories' && f.expires) {
      const h = (new Date(f.expires) - Date.now()) / 3600e3;
      return h <= 0 ? ' · истекла, скоро удалится' : h < 3 ? ` · скоро удалится (меньше ${Math.ceil(h)} ч)` : ` · удалится через ${Math.floor(h)} ч`;
    }
    return f.used ? '' : ' · не используется';
  };
  const label = (f) => `${BUCKETS[f.bucket]} · ${f.author || 'неизвестно'} · ${date(f.created_at)}`;
  const garbage = () => files.filter((f) => (f.expires && new Date(f.expires) <= Date.now()) || (!f.used && Date.now() - new Date(f.created_at) > 3600e3));
  const found = () => {
    const s = q('#find').value.trim().toLowerCase();
    if (tab === 'posts') return posts.filter((p) => !s || `${fullName(p.author)} ${p.body} ${date(p.created_at)}`.toLowerCase().includes(s));
    return files.filter((f) => (tab === 'all' || fileType(f) === tab) && (!s || `${label(f)} ${TYPES[fileType(f)]} ${status(f)}`.toLowerCase().includes(s)));
  };

  async function draw() {
    const n = ++ticket, list = found(), page = list.slice(0, shown);
    // Превью только для того, что и так видит вся семья; чужие переписки не открываются.
    const canSee = (f) => f.bucket === 'media' || f.bucket === 'avatars' || (f.bucket === 'stories' && f.expires && new Date(f.expires) > Date.now());
    if (tab !== 'posts') for (const b of ['media', 'avatars', 'stories']) await signUrls(b, page.filter((f) => f.bucket === b && canSee(f)).map((f) => f.path));
    if (n !== ticket || !box.isConnected) return;
    box.querySelectorAll('[data-tab]').forEach((b) => { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
    q('#files').innerHTML = (tab === 'posts' ? page.map((p) => `<div class="card file"><span class="thumb">📝</span><span class="grow"><b>${esc(fullName(p.author))}</b><small>${date(p.created_at)}${p.media_path ? ' · с файлом' : ''}</small><small class="one">${esc(p.body || 'Без текста')}</small></span>
        <button type="button" class="mini" data-post="${p.id}" aria-label="Удалить публикацию">🗑</button></div>`)
      : page.map((f) => {
        const url = canSee(f) ? urlOf(f.bucket, f.path) : '', type = fileType(f), video = /\.(mp4|mov|webm)$/i.test(f.path);
        const thumb = !url ? `<span class="thumb">${{ photo: '🖼', video: '🎬', audio: '🎤', story: '⏳', other: '📎' }[type]}</span>`
          : `<a class="thumb" href="${esc(url)}" target="_blank" rel="noopener">${video ? `<video src="${esc(url)}#t=0.1" preload="metadata" muted playsinline></video>` : `<img src="${esc(url)}" alt="" loading="lazy">`}</a>`;
        return `<div class="card file"><input type="checkbox" data-pick="${esc(key(f))}" ${picked.has(key(f)) ? 'checked' : ''} aria-label="Выбрать">${thumb}<span class="grow"><b>${TYPES[type]} · ${mb(f.size)}</b><small>${esc(label(f))}${status(f)}</small></span>
          <button type="button" class="mini" data-del="${esc(key(f))}" aria-label="Удалить файл">🗑</button></div>`;
      })).join('') || '<p class="note">Ничего нет.</p>';
    q('#more').hidden = list.length <= shown;
    const sel = files.filter((f) => picked.has(key(f)));
    q('#delsel').hidden = !sel.length || tab === 'posts';
    q('#delsel').textContent = `🗑 Удалить выбранные: ${sel.length} (${mb(sel.reduce((s, f) => s + f.size, 0))})`;
  }

  async function load() {
    const [data, total, list] = await Promise.all([
      request(db.rpc('admin_overview')), request(db.rpc('storage_used')),
      request(db.from('posts').select('id,body,media_path,created_at,author:profiles!posts_author_id_fkey(first_name,last_name)').order('created_at', { ascending: false }).limit(500))
    ]);
    files = data.files; posts = list;
    for (const k of picked) if (!files.some((f) => key(f) === k)) picked.delete(k);
    if (!box.isConnected) return;
    const used = Number(total), part = Math.min(100, (used / STORAGE_LIMIT) * 100);
    const rows = Object.entries(TYPES).map(([k, v]) => {
      const list = files.filter((f) => fileType(f) === k);
      return `<div class="row"><span class="grow">${v}: ${list.length}</span><b>${mb(list.reduce((s, f) => s + f.size, 0))}</b></div>`;
    }).join('');
    q('#usage').innerHTML = `<h2>Управление памятью</h2><p>Занято <b>${mb(used)}</b> из 1000 МБ · свободно ${mb(Math.max(0, STORAGE_LIMIT - used))}</p>
      <div class="meter"><i style="width:${part}%"></i></div>${rows}<p class="note">База данных: ${mb(Number(data.db))} из 500 МБ. Лимиты указаны для бесплатного тарифа Supabase.</p>`;
    await draw();
  }

  // Удаляет файлы из хранилища и затем ссылки на них.
  async function removeFiles(list) {
    let done = 0;
    for (const bucket of new Set(list.map((f) => f.bucket))) {
      const paths = list.filter((f) => f.bucket === bucket).map((f) => f.path);
      for (let i = 0; i < paths.length; i += 100) {
        const part = paths.slice(i, i + 100);
        await request(db.storage.from(bucket).remove(part));
        done += Number(await request(db.rpc('admin_forget', { p_bucket: bucket, p_paths: part })));
      }
    }
    toast(done === list.length ? `Удалено файлов: ${done}` : `Удалено ${done} из ${list.length}. Остальные удалить не удалось`);
  }
  function ask(button, list, text) {
    const size = mb(list.reduce((s, f) => s + f.size, 0));
    if (!confirm(`${text}\nФайлов: ${list.length}, ${size}. Восстановить их будет нельзя.`)) return;
    busy(button, async () => { try { await removeFiles(list); } finally { await load(); } });
  }

  box.querySelector('.chips').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; shown = 40; draw(); } };
  q('#find').oninput = () => { shown = 40; draw(); };
  q('#more').onclick = () => { shown += 40; draw(); };
  q('#files').onchange = (e) => { const c = e.target.closest('[data-pick]'); if (c) { c.checked ? picked.add(c.dataset.pick) : picked.delete(c.dataset.pick); draw(); } };
  q('#files').onclick = (e) => {
    const del = e.target.closest('[data-del]'), post = e.target.closest('[data-post]');
    if (del) ask(del, files.filter((f) => key(f) === del.dataset.del), 'Удалить этот файл?');
    if (post && confirm('Удалить публикацию вместе с файлом и комментариями?')) {
      const p = posts.find((x) => x.id === post.dataset.post);
      busy(post, async () => {
        if (p.media_path) await request(db.storage.from('media').remove([p.media_path]));
        await request(db.from('posts').delete().eq('id', p.id));
        toast('Публикация удалена');
        await load();
      });
    }
  };
  q('#delsel').onclick = () => ask(q('#delsel'), files.filter((f) => picked.has(key(f))), 'Удалить выбранное?');
  q('#clean').onclick = () => {
    const list = garbage();
    if (!list.length) return toast('Мусора нет: все файлы используются');
    ask(q('#clean'), list, 'Удалить неиспользуемые файлы и истёкшие истории?');
  };
  await load();
}
