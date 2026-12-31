'use strict';
// Ответы на сообщения и реакции: долгое нажатие — меню, свайп вправо — ответить.
const REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🔥'];
let reactChannel = null;

function msgActions({ box, list, form, who, nodes, older, reload, loadMore }) {
  let ready = false, reply = null, reactions = [], timer = 0;
  const known = new Map(); // сообщения по id: загруженные и те, на которые отвечали
  const input = form.elements.text;

  const author = (m) => (m.sender_id === user.id ? 'Вы' : fullName(who.get(m.sender_id)));
  const summary = (m) => (!m || m.deleted_at ? 'Сообщение удалено' : m.body || KIND[m.media_type] || '');

  const bar = document.createElement('div');
  bar.className = 'replybar';
  bar.hidden = true;
  bar.innerHTML = '<button type="button" class="go"><b></b><span class="one"></span></button><button type="button" class="x" aria-label="Отменить ответ">✕</button>';
  form.prepend(bar);
  bar.querySelector('.go').onclick = () => jump(reply);
  bar.querySelector('.x').onclick = () => setReply(null);

  function setReply(id) {
    const m = id && known.get(id);
    reply = m && !m.deleted_at ? id : null;
    bar.hidden = !reply;
    form.classList.toggle('replying', !!reply);
    if (!reply) return;
    bar.querySelector('b').textContent = m.sender_id === user.id ? 'Ответ на своё сообщение' : 'Ответ: ' + author(m);
    bar.querySelector('span').textContent = summary(m);
  }
  function startReply(id) {
    setReply(id);
    input.focus({ preventScroll: true });
  }

  async function jump(id) {
    for (let i = 0; !nodes.get(id) && !older.hidden && i < 20; i++) await loadMore();
    const el = nodes.get(id);
    if (!el?.isConnected) return toast('Сообщение не найдено');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth; // перезапуск подсветки
    el.classList.add('flash');
  }

  function paint(id) {
    const el = nodes.get(id), m = known.get(id);
    if (!el || !m) return;
    let quote = el.querySelector(':scope > .quote');
    if (m.reply_to && !m.deleted_at) {
      if (!quote) {
        quote = document.createElement('button');
        quote.type = 'button';
        quote.className = 'quote';
        const name = el.querySelector(':scope > b');
        if (name) name.after(quote); else el.prepend(quote);
      }
      const o = known.get(m.reply_to);
      quote.dataset.to = m.reply_to;
      setHtml(quote, `<b>${esc(o ? author(o) : 'Сообщение')}</b><span>${esc(summary(o))}</span>`);
    } else quote?.remove();

    const mine = reactions.find((r) => r.message_id === id && r.user_id === user.id)?.emoji;
    const all = m.deleted_at ? [] : reactions.filter((r) => r.message_id === id);
    let chips = el.querySelector(':scope > .reacts');
    el.classList.toggle('reacted', !!all.length);
    if (!all.length) return chips?.remove();
    if (!chips) {
      chips = document.createElement('div');
      chips.className = 'reacts';
      el.append(chips);
    }
    setHtml(chips, REACTIONS.map((e) => {
      const n = all.filter((r) => r.emoji === e).length;
      return n ? `<button type="button" data-react="${e}" class="${mine === e ? 'on' : ''}" aria-pressed="${mine === e}">${e}${n > 1 ? `<i>${n}</i>` : ''}</button>` : '';
    }).join(''));
  }

  async function react(id, emoji) {
    const mine = reactions.find((r) => r.message_id === id && r.user_id === user.id)?.emoji;
    const next = mine === emoji ? null : emoji;
    reactions = reactions.filter((r) => !(r.message_id === id && r.user_id === user.id));
    if (next) reactions.push({ message_id: id, user_id: user.id, emoji: next });
    paint(id); // сразу, не дожидаясь сервера
    try { await request(db.rpc('react_message', { p_message: id, p_emoji: next })); }
    catch (e) { toast(appError(e)); }
    await reload();
  }

  async function decorate(data) {
    let rows;
    try { rows = await request(db.from('message_reactions').select('message_id,user_id,emoji').in('message_id', data.map((m) => m.id))); }
    catch { return; } // ещё не выполнен supabase-17.sql — чат работает как раньше
    if (!box.isConnected) return;
    reactions = rows;
    data.forEach((m) => known.set(m.id, m));
    const loaded = new Set(data.map((m) => m.id));
    const missing = [...new Set(data.map((m) => m.reply_to).filter((id) => id && !loaded.has(id)))];
    if (missing.length) {
      try { (await request(db.from('messages').select('id,sender_id,body,media_type,deleted_at').in('id', missing))).forEach((m) => known.set(m.id, m)); }
      catch { /* покажем «Сообщение» без текста */ }
    }
    data.forEach((m) => paint(m.id));
    if (reply) setReply(reply); // оригинал могли удалить
    if (!ready) {
      ready = true;
      list.classList.add('acts');
      subscribe();
    }
  }

  // Чужие реакции приходят без перезагрузки. Отдельный канал, чтобы не трогать общий.
  function subscribe() {
    if (reactChannel) db.removeChannel(reactChannel);
    const ch = (reactChannel = db.channel('nk-react-' + user.id + '-' + Date.now()));
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (box.isConnected) reload(); }, 300);
    }).subscribe();
    window.addEventListener('hashchange', () => {
      db.removeChannel(ch);
      if (reactChannel === ch) reactChannel = null;
    }, { once: true });
  }

  /* ---------- Меню по долгому нажатию ---------- */
  function openMenu(el) {
    const id = el.dataset.id, m = known.get(id);
    if (!m || m.deleted_at || document.querySelector('.msgmenu')) return;
    navigator.vibrate?.(10);
    const all = reactions.filter((r) => r.message_id === id), mine = all.find((r) => r.user_id === user.id)?.emoji;
    const d = document.createElement('div');
    d.className = 'msgmenu' + (m.sender_id === user.id ? ' mine' : '');
    d.innerHTML = `<div class="bar" role="group" aria-label="Реакции">${REACTIONS.map((e) => `<button type="button" data-react="${e}" class="${mine === e ? 'on' : ''}" aria-pressed="${mine === e}">${e}</button>`).join('')}</div>
      <div class="bubble${m.sender_id === user.id ? ' mine' : ''}"><p>${esc(summary(m).slice(0, 300))}</p></div>
      <div class="list">${all.length ? `<div class="who">${all.map((r) => `${r.emoji} ${esc(r.user_id === user.id ? 'Вы' : fullName(who.get(r.user_id)))}`).join(' · ')}</div>` : ''}
        <button type="button" data-do="reply">↩ Ответить</button>
        ${m.body ? '<button type="button" data-do="copy">⧉ Копировать</button>' : ''}
        ${el.classList.contains('can') ? '<button type="button" data-do="del" class="danger">🗑 Удалить у всех</button>' : ''}</div>`;
    const opened = Date.now();
    const close = () => { d.remove(); window.removeEventListener('hashchange', close); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    d.onclick = (e) => {
      if (Date.now() - opened < 350) return; // отпускание пальца после долгого нажатия
      const button = e.target.closest('button');
      if (!button) { if (!e.target.closest('.bar,.list')) close(); return; }
      close();
      if (button.dataset.react) react(id, button.dataset.react);
      else if (button.dataset.do === 'reply') startReply(id);
      else if (button.dataset.do === 'copy') navigator.clipboard?.writeText(m.body).then(() => toast('Скопировано'), () => toast('Не удалось скопировать'));
      else { // прежнее удаление из chat.js
        swallowUntil = 0; // иначе наш же перехват проглотит это нажатие
        const bubble = nodes.get(id);
        if (!bubble) return;
        if (!bubble.querySelector('.del')) bubble.click();
        bubble.querySelector('.del')?.click();
      }
    };
    d.oncontextmenu = (e) => e.preventDefault();
    window.addEventListener('hashchange', close);
    document.addEventListener('keydown', onKey);
    document.body.append(d);
  }

  /* ---------- Жесты ---------- */
  let press = null, swallowUntil = 0;
  const bubbleOf = (target) => (ready && !target.closest('.poll button,.poll details,.del,.reacts') ? target.closest('.bubble:not(.gone)') : null);
  const stop = () => {
    if (!press) return;
    clearTimeout(press.timer);
    press.el.style.transform = '';
    press.el.classList.remove('swiping', 'armed', 'holding');
    press = null;
  };

  list.addEventListener('pointerdown', (e) => {
    stop();
    swallowUntil = 0;
    const el = e.button === 0 && e.isPrimary && bubbleOf(e.target);
    if (!el) return;
    press = { el, id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, swipe: false, canSwipe: e.pointerType !== 'mouse' && !e.target.closest('audio,video') };
    press.timer = setTimeout(() => {
      stop();
      swallowUntil = Date.now() + 1500;
      openMenu(el);
    }, 450);
    el.classList.add('holding');
  });
  list.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (!press.swipe) {
      if (Math.hypot(dx, dy) < 10) return;
      if (!press.canSwipe || dx < 0 || dx < Math.abs(dy) * 1.5) return stop();
      clearTimeout(press.timer);
      press.swipe = true;
      press.el.classList.remove('holding');
      press.el.classList.add('swiping');
    }
    press.dx = Math.max(0, Math.min(dx, 72));
    press.el.style.transform = `translateX(${press.dx}px)`;
    press.el.classList.toggle('armed', press.dx >= 48);
  });
  list.addEventListener('pointerup', (e) => {
    if (!press || e.pointerId !== press.id) return;
    const { el, swipe, dx } = press;
    stop();
    if (!swipe) return;
    swallowUntil = Date.now() + 500;
    if (dx >= 48) startReply(el.dataset.id);
  });
  list.addEventListener('pointercancel', stop);
  window.addEventListener('scroll', function onScroll() {
    if (!list.isConnected) return window.removeEventListener('scroll', onScroll);
    if (press && !press.swipe) stop();
  }, { passive: true });
  list.addEventListener('contextmenu', (e) => { // долгое нажатие на Android и правая кнопка мыши
    const el = bubbleOf(e.target);
    if (!el) return;
    e.preventDefault();
    stop();
    swallowUntil = Date.now() + 1500;
    openMenu(el);
  });
  // Перехват раньше обработчика chat.js: после жеста, на цитате и на реакции кнопка удаления не появляется.
  box.addEventListener('click', (e) => {
    if (!list.contains(e.target)) return;
    const quote = e.target.closest('.quote'), chip = e.target.closest('.reacts [data-react]');
    if (Date.now() >= swallowUntil && !quote && !chip && !e.target.closest('.reacts')) return;
    e.preventDefault();
    e.stopPropagation();
    if (Date.now() < swallowUntil) { swallowUntil = 0; return; }
    if (quote) jump(quote.dataset.to);
    else if (chip) react(chip.closest('.bubble').dataset.id, chip.dataset.react);
  }, true);

  return {
    decorate,
    extra: () => (reply ? { reply_to: reply } : {}),
    sent: (id) => { if (id && id === reply) setReply(null); }
  };
}
