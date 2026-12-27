'use strict';
// Лента: публикации, реакции, комментарии.
const EMOJI = ['❤️', '😂', '😮', '😢', '👍'];
let feedLimit = 20, feedReload = null;

const when = (d) => new Date(d).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const setHtml = (el, html) => { if (el._html !== html) { el.innerHTML = html; el._html = html; } };

async function viewFeed(box) {
  box.innerHTML = `<div id="stories" class="stories" aria-label="Истории"></div><form class="card" id="new">
      <textarea name="body" rows="2" maxlength="4000" placeholder="Что у вас нового?" aria-label="Текст публикации"></textarea>
      <div class="row"><label class="mini">📷 Фото или видео<input type="file" name="file" accept="image/*,video/mp4,video/quicktime,video/webm" hidden></label><span class="note grow" id="fname"></span></div>
      <button class="btn">Опубликовать</button></form>
    <div id="posts"><p class="note">Загрузка…</p></div>
    <button class="btn ghost wide" id="more" hidden>Показать ещё</button>`;
  const form = box.querySelector('#new'), list = box.querySelector('#posts'), more = box.querySelector('#more');
  const cards = new Map();

  form.file.onchange = () => (box.querySelector('#fname').textContent = form.file.files[0]?.name || '');
  form.onsubmit = (e) => {
    e.preventDefault();
    const body = form.body.value.trim(), file = form.file.files[0];
    if (!body && !file) return toast('Напишите текст или выберите файл');
    busy(form.querySelector('.btn'), async () => {
      const row = { body };
      if (file) {
        const video = file.type.startsWith('video/');
        if (video && file.size > 50 * 1024 * 1024) throw new Error('Видео больше 50 МБ. Выберите покороче');
        const blob = video ? file : await shrink(file, 1600);
        const ext = video ? { 'video/webm': 'webm', 'video/quicktime': 'mov' }[file.type] || 'mp4' : 'jpg';
        row.media_type = video ? 'video' : 'image';
        row.media_path = `${me.family_id}/${user.id}/${crypto.randomUUID()}.${ext}`;
        toast('Загружаю…');
        await request(db.storage.from('media').upload(row.media_path, blob, { contentType: video ? file.type : 'image/jpeg' }));
      }
      const { error } = await db.from('posts').insert(row);
      if (error) { if (row.media_path) await db.storage.from('media').remove([row.media_path]); throw error; }
      form.reset(); box.querySelector('#fname').textContent = '';
      await load();
    });
  };

  function card(post) {
    const el = document.createElement('article');
    el.className = 'card post';
    el.innerHTML = `<div class="h"></div><div class="t"></div><div class="m"></div><div class="a"></div><div class="c"></div>
      <form class="row"><input name="text" required maxlength="1000" placeholder="Комментарий…" aria-label="Комментарий"><button class="mini">➤</button></form>`;
    if (post.media_path) {
      const url = esc(urlOf('media', post.media_path));
      el.querySelector('.m').innerHTML = post.media_type === 'video' ? `<video src="${url}" controls playsinline preload="metadata"></video>` : `<img src="${url}" alt="Фото к публикации" loading="lazy">`;
    }
    const f = el.querySelector('form');
    f.onsubmit = (e) => { e.preventDefault(); const text = f.elements.text.value.trim(); if (text) busy(f.querySelector('button'), async () => { await request(db.from('comments').insert({ post_id: post.id, body: text })); f.reset(); await load(); }); };
    el.onclick = (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const p = el._post, { act, id } = b.dataset;
      if (act === 'edit') {
        const t = el.querySelector('.t');
        t._html = null;
        t.innerHTML = `<textarea rows="4" maxlength="4000">${esc(p.body)}</textarea><div class="row"><button class="mini" data-act="save">Сохранить</button><button class="mini" data-act="cancel">Отмена</button></div>`;
        return;
      }
      if (act === 'cancel') { el.querySelector('.t')._html = null; return load(); }
      if (act === 'del' && !confirm('Удалить публикацию?')) return;
      if (act === 'delc' && !confirm('Удалить комментарий?')) return;
      busy(b, async () => {
        if (act === 'save') {
          await request(db.from('posts').update({ body: el.querySelector('.t textarea').value.trim() }).eq('id', p.id));
          el.querySelector('.t')._html = null;
        } else if (act === 'del') {
          if (p.media_path) await request(db.storage.from('media').remove([p.media_path]));
          await request(db.from('posts').delete().eq('id', p.id));
        } else if (act === 'delc') await request(db.from('comments').delete().eq('id', id));
        else if (p.reactions.some((r) => r.user_id === user.id && r.emoji === id)) await request(db.from('reactions').delete().eq('post_id', p.id).eq('user_id', user.id));
        else await request(db.from('reactions').upsert({ post_id: p.id, emoji: id }, { onConflict: 'post_id,user_id' }));
        await load();
      });
    };
    return el;
  }

  function fill(el, p) {
    el._post = p;
    const own = p.author_id === user.id;
    setHtml(el.querySelector('.h'), `<div class="person">${face(p.author)}<div class="grow"><b>${esc(fullName(p.author))}</b><small>${when(p.created_at)}${p.edited_at ? ' · изменено' : ''}</small></div>
      ${own ? '<button class="mini" data-act="edit" aria-label="Редактировать">✏️</button>' : ''}${own || me.role === 'owner' ? '<button class="mini" data-act="del" aria-label="Удалить">🗑</button>' : ''}</div>`);
    const t = el.querySelector('.t');
    if (!t.querySelector('textarea')) setHtml(t, p.body ? `<p class="text">${esc(p.body)}</p>` : '');
    setHtml(el.querySelector('.a'), `<div class="row">${EMOJI.map((em) => {
      const n = p.reactions.filter((r) => r.emoji === em).length;
      const mine = p.reactions.some((r) => r.emoji === em && r.user_id === user.id);
      return `<button class="mini ${mine ? 'on' : ''}" data-act="react" data-id="${em}">${em}${n ? ' ' + n : ''}</button>`;
    }).join('')}</div>`);
    setHtml(el.querySelector('.c'), [...p.comments].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((c) =>
      `<div class="comment"><div class="grow"><b>${esc(fullName(c.author))}</b> ${esc(c.body)}<small>${when(c.created_at)}</small></div>${c.author_id === user.id ? `<button class="mini" data-act="delc" data-id="${c.id}" aria-label="Удалить комментарий">✕</button>` : ''}</div>`).join(''));
  }

  async function load() {
    const who = 'first_name,last_name,avatar_path';
    const { data, error } = await db.from('posts')
      .select(`*,author:profiles!posts_author_id_fkey(${who}),reactions(user_id,emoji),comments(id,body,created_at,author_id,author:profiles!comments_author_id_fkey(${who}))`)
      .order('created_at', { ascending: false }).limit(feedLimit);
    if (error) { if (!cards.size) list.innerHTML = `<div class="msg error">${esc(appError(error))}</div>`; return; }
    await Promise.all([
      signUrls('media', data.map((p) => p.media_path)),
      signUrls('avatars', data.flatMap((p) => [p.author?.avatar_path, ...p.comments.map((c) => c.author?.avatar_path)]))
    ]);
    if (!list.isConnected) return;
    list.querySelectorAll(':scope > :not(article)').forEach((n) => n.remove());
    for (const [id, el] of cards) if (!data.some((p) => p.id === id)) { el.remove(); cards.delete(id); }
    data.forEach((p, i) => {
      if (!cards.has(p.id)) cards.set(p.id, card(p));
      const el = cards.get(p.id);
      fill(el, p);
      // Не переставляем без нужды, чтобы не сбивать набор текста и видео.
      if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
    });
    if (!data.length) list.innerHTML = '<div class="card empty"><h2>Пока тихо</h2><p>Напишите первую новость для семьи.</p></div>';
    more.hidden = data.length < feedLimit;
  }

  more.onclick = () => busy(more, async () => { feedLimit += 20; await load(); });
  const bar = box.querySelector('#stories');
  drawStories(bar);
  feedReload = () => Promise.all([load(), drawStories(bar)]);
  await load();
}
