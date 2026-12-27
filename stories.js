'use strict';
// Истории: живут 24 часа. Срок и возраст считает сервер, а не часы телефона.
const STORY_LIFE = 86400, PHOTO_SECONDS = 5;
let storyMembers = [], storyItems = [], storiesAt = 0, storiesEl = null;
const storyAge = (s) => s.age + (performance.now() - storiesAt) / 1000;
const ago = (sec) => (sec < 60 ? 'только что' : sec < 3600 ? `${Math.floor(sec / 60)} мин назад` : `${Math.floor(sec / 3600)} ч назад`);

// Сначала я, потом те, у кого есть свежие истории, потом остальные.
function storyGroups() {
  const list = storyMembers.map((m) => ({
    id: m.user_id, profile: m.profile,
    items: storyItems.filter((s) => s.author_id === m.user_id && storyAge(s) < STORY_LIFE)
  }));
  const rank = (g) => (g.id === user.id ? -1 : g.items.length ? storyAge(g.items[g.items.length - 1]) : Infinity);
  return list.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) < rank(b) ? -1 : 1));
}

async function drawStories(el = storiesEl) {
  if (!el) return;
  storiesEl = el;
  try {
    const [members, items] = await Promise.all([people(), request(db.rpc('story_list'))]);
    const at = performance.now();
    await Promise.all([signUrls('avatars', members.map((m) => m.profile?.avatar_path)), signUrls('stories', items.map((s) => s.media_path))]);
    [storyMembers, storyItems, storiesAt] = [members, items, at];
  } catch {
    if (el.isConnected && !storyMembers.length) el.innerHTML = '<p class="note">Истории пока недоступны. Проверьте интернет и выполните supabase-7.sql.</p>';
    return;
  }
  if (!el.isConnected) return;
  const html = storyGroups().map((g) => {
    const mine = g.id === user.id, name = mine ? 'Вы' : g.profile?.first_name || 'Без имени';
    return `<div class="story ${g.items.length ? 'live' : ''}"><button type="button" class="ring" data-story="${g.id}" aria-label="${g.items.length ? 'Смотреть историю: ' : ''}${esc(name)}">${face(g.profile)}</button>${mine ? '<button type="button" class="story-plus addstory" aria-label="Добавить историю">+</button>' : ''}<small>${esc(name)}</small></div>`;
  }).join('');
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
  el.onclick = (e) => {
    const b = e.target.closest('[data-story]');
    if (!b) return;
    const groups = storyGroups().filter((g) => g.items.length);
    const i = groups.findIndex((g) => g.id === b.dataset.story);
    if (i >= 0) watchStories(groups, i);
    else if (b.dataset.story === user.id) pickStory();
    else toast('Пока нет историй');
  };
}
setInterval(() => { if (storiesEl?.isConnected && !document.hidden && me) drawStories(); }, 60000);

// Полноэкранное окно; возвращает функцию закрытия.
function overlay(html, onClose) {
  const d = document.createElement('div');
  d.className = 'story-view';
  d.setAttribute('role', 'dialog');
  d.setAttribute('aria-modal', 'true');
  d.innerHTML = `<div class="story-stage">${html}</div>`;
  const close = () => {
    if (d.classList.contains('out')) return;
    d.classList.add('out');
    d.querySelectorAll('video').forEach((v) => v.pause());
    window.removeEventListener('hashchange', close);
    onClose?.();
    setTimeout(() => d.remove(), 200);
  };
  window.addEventListener('hashchange', close);
  document.body.append(d);
  return { d, close };
}

/* ---------- Новая история ---------- */
function pickStory() {
  if (!me) return;
  $('#storyfile')?.remove();
  const input = document.createElement('input');
  Object.assign(input, { type: 'file', id: 'storyfile', hidden: true, accept: 'image/*,video/mp4,video/quicktime,video/webm' });
  input.onchange = async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    try { previewStory(await pack(file)); } catch (e) { toast(appError(e)); }
  };
  document.body.append(input);
  input.click();
}

function previewStory(p) {
  const url = URL.createObjectURL(p.blob);
  const { d, close } = overlay(`${p.type === 'video' ? `<video src="${url}" playsinline autoplay loop controls></video>` : `<img src="${url}" alt="Предпросмотр">`}
    <div class="story-actions"><button type="button" class="btn ghost" data-no>Отмена</button><button type="button" class="btn" data-yes>Опубликовать</button></div>`,
  () => URL.revokeObjectURL(url));
  d.querySelector('[data-no]').onclick = close;
  const yes = d.querySelector('[data-yes]');
  yes.onclick = () => busy(yes, async () => {
    const path = `${user.id}/${crypto.randomUUID()}.${p.ext}`;
    yes.textContent = 'Загружаю…';
    try {
      await request(db.storage.from('stories').upload(path, p.blob, { contentType: p.mime }));
      const { error } = await db.from('stories').insert({ media_path: path, media_type: p.type });
      if (error) { await db.storage.from('stories').remove([path]); throw error; }
    } catch (e) { yes.textContent = 'Опубликовать'; throw e; }
    close();
    toast('История опубликована на 24 часа');
    if (storiesEl?.isConnected) drawStories(); else go('feed');
  });
}

/* ---------- Просмотр ---------- */
function watchStories(groups, gi) {
  let ii = 0, elapsed = 0, last = performance.now(), held = false, asking = false, video = null, frame = 0;
  const { d, close } = overlay('<div class="story-media"></div><div class="story-top"><div class="story-bars"></div><div class="story-head"></div></div>', () => {
    cancelAnimationFrame(frame);
    document.removeEventListener('keydown', onKey);
    if (storiesEl?.isConnected) drawStories();
  });
  const media = d.querySelector('.story-media'), bars = d.querySelector('.story-bars'), head = d.querySelector('.story-head');
  const stage = d.querySelector('.story-stage');

  function show() {
    const g = groups[gi], s = g.items[ii];
    if (storyAge(s) >= STORY_LIFE) return step(1);
    elapsed = 0;
    bars.innerHTML = g.items.map((_, i) => `<i><b style="width:${i < ii ? 100 : 0}%"></b></i>`).join('');
    head.innerHTML = `${face(g.profile)}<div class="grow"><b>${esc(fullName(g.profile))}</b><small>${ago(storyAge(s))}</small></div>
      <button type="button" data-do="sound" aria-label="Включить звук" hidden>🔇</button>${g.id === user.id ? '<button type="button" data-do="del" aria-label="Удалить историю">🗑</button>' : ''}<button type="button" data-do="close" aria-label="Закрыть">✕</button>`;
    const url = esc(urlOf('stories', s.media_path));
    media.innerHTML = s.media_type === 'video' ? `<video src="${url}" playsinline preload="auto"></video>` : `<img src="${url}" alt="">`;
    video = media.querySelector('video');
    if (video) {
      const v = video;
      v.onended = () => v === video && step(1);
      v.onerror = () => { if (v === video) { video = null; media.innerHTML = '<p class="story-error">Это видео не воспроизводится на этом устройстве</p>'; } };
      v.play().catch(() => {
        // Браузер не разрешил звук без нажатия: играем беззвучно.
        if (v !== video) return;
        v.muted = true;
        const b = head.querySelector('[data-do="sound"]');
        b.hidden = false;
        v.play().catch(() => {});
      });
    }
  }
  function step(n) {
    ii += n;
    if (ii >= groups[gi].items.length) return turn(1);
    if (ii < 0) { if (gi === 0) { ii = 0; return show(); } return turn(-1); }
    show();
  }
  function turn(n) {
    if (gi + n < 0) return;
    if (gi + n >= groups.length) return close();
    gi += n; ii = 0; show();
  }
  function tick(now) {
    const stop = held || asking || document.hidden || !!$('#call');
    if (video) {
      if (stop && !video.paused) video.pause();
      else if (!stop && video.paused && !video.ended && video.readyState > 2) video.play().catch(() => {});
    }
    if (!stop) elapsed += Math.min(now - last, 100) / 1000;
    last = now;
    const part = video ? (video.duration ? video.currentTime / video.duration : 0) : elapsed / PHOTO_SECONDS;
    const img = media.querySelector('img');
    if (img && !img.complete) elapsed = 0;
    const bar = bars.children[ii]?.firstChild;
    if (bar) bar.style.width = Math.min(100, part * 100) + '%';
    if (!video && part >= 1) step(1);
    if (!d.classList.contains('out')) frame = requestAnimationFrame(tick);
  }

  head.onclick = async (e) => {
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (act === 'close') close();
    if (act === 'sound' && video) { video.muted = false; e.target.closest('button').hidden = true; }
    if (act !== 'del') return;
    asking = true;
    const g = groups[gi], s = g.items[ii];
    if (confirm('Удалить эту историю?')) {
      try {
        await request(db.storage.from('stories').remove([s.media_path]));
        await request(db.from('stories').delete().eq('id', s.id));
        g.items.splice(ii, 1);
        storyItems = storyItems.filter((x) => x.id !== s.id);
        toast('История удалена');
        if (!g.items.length) { groups.splice(gi, 1); if (gi >= groups.length) close(); else { ii = 0; show(); } }
        else { ii = Math.min(ii, g.items.length - 1); show(); }
      } catch (err) { toast(appError(err)); }
    }
    asking = false;
  };

  // Касание: слева назад, справа дальше; удержание ставит паузу; свайпы меняют человека или закрывают.
  let from = null;
  stage.onpointerdown = (e) => {
    if (e.target.closest('button')) return;
    from = { x: e.clientX, y: e.clientY, t: performance.now() };
    stage.setPointerCapture(e.pointerId);
    held = true;
  };
  stage.onpointercancel = () => { from = null; held = false; };
  stage.onpointerup = (e) => {
    if (!from) return;
    const dx = e.clientX - from.x, dy = e.clientY - from.y, long = performance.now() - from.t > 300;
    from = null; held = false;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) turn(dx < 0 ? 1 : -1);
    else if (dy > 90) close();
    else if (!long && Math.abs(dy) < 20) step(e.clientX - stage.getBoundingClientRect().left < stage.clientWidth / 3 ? -1 : 1);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
  };
  document.addEventListener('keydown', onKey);
  show();
  frame = requestAnimationFrame(tick);
}

document.addEventListener('click', (e) => { if (e.target.closest('.addstory')) pickStory(); });
