'use strict';
const day = (d) => new Date(d + 'T00:00').toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' });
// Календарь: события семьи, ежегодные даты, дни рождения.
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function inYear(e, year) {
  const [y, m, d] = e.on_date.split('-').map(Number);
  if (!e.yearly) return e.on_date;
  if (year < y) return null;
  return iso(new Date(year, m - 1, Math.min(d, new Date(year, m, 0).getDate())));
}
const nextDate = (e) => {
  const now = new Date(), today = iso(now);
  return [inYear(e, now.getFullYear()), inYear(e, now.getFullYear() + 1), e.yearly ? e.on_date : null].filter((d) => d && d >= today).sort()[0];
};

async function loadEvents() {
  const [events, members] = await Promise.all([
    request(db.from('events').select('*,author:profiles!events_author_id_fkey(first_name,last_name)')),
    request(db.from('members').select('user_id,profile:profiles!members_user_id_fkey(first_name,last_name,birth_date)'))
  ]);
  return events.concat(members.filter((m) => m.profile?.birth_date).map((m) =>
    ({ birthday: true, title: '🎂 День рождения: ' + fullName(m.profile), on_date: m.profile.birth_date, yearly: true, description: '' })));
}

async function viewCalendar(box) {
  box.innerHTML = `<div class="card"><div class="cal-head"><button class="mini" data-step="-1" aria-label="Прошлый месяц">‹</button><h2 id="month"></h2><button class="mini" data-step="1" aria-label="Следующий месяц">›</button></div>
      <div class="cal" id="cal"></div></div>
    <div id="dayBox"></div>
    <button class="btn wide" id="add">Добавить событие</button>
    <form class="card" id="ev" hidden>
      <label>Название<input name="title" required maxlength="100"></label>
      <label>Дата<input type="date" name="on_date" required></label>
      <label>Время (необязательно)<input type="time" name="at_time"></label>
      <label>Описание (необязательно)<textarea name="description" rows="3" maxlength="1000"></textarea></label>
      <label class="check"><input type="checkbox" name="yearly"> Повторять каждый год</label>
      <button class="btn">Сохранить</button><button type="button" class="btn ghost" id="cancel">Отмена</button></form>
    <div class="card"><h2>Ближайшие события</h2><div id="soon"></div></div>`;
  const q = (s) => box.querySelector(s), form = q('#ev'), add = q('#add');
  let events = [], shown = new Date(new Date().getFullYear(), new Date().getMonth(), 1), selected = iso(new Date()), editing = null;

  const item = (e, date) => `<div class="comment"><div class="grow"><b>${esc(e.title)}</b><small>${day(date)}${e.at_time ? ', ' + e.at_time.slice(0, 5) : ''}${e.yearly ? ' · ежегодно' : ''}${e.author ? ' · ' + esc(fullName(e.author)) : ''}</small>${e.description ? `<p class="text">${esc(e.description)}</p>` : ''}</div>
    ${!e.birthday && e.author_id === user.id ? `<button class="mini" data-edit="${e.id}" aria-label="Изменить">✏️</button>` : ''}
    ${!e.birthday && (e.author_id === user.id || me.role === 'owner') ? `<button class="mini" data-del="${e.id}" aria-label="Удалить">🗑</button>` : ''}</div>`;
  const onDay = (date) => events.filter((e) => inYear(e, Number(date.slice(0, 4))) === date);

  function draw() {
    const y = shown.getFullYear(), m = shown.getMonth(), today = iso(new Date());
    q('#month').textContent = shown.toLocaleDateString('ru', { month: 'long', year: 'numeric' });
    const lead = (new Date(y, m, 1).getDay() + 6) % 7, count = new Date(y, m + 1, 0).getDate();
    q('#cal').innerHTML = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => `<small>${d}</small>`).join('') + '<span></span>'.repeat(lead) +
      Array.from({ length: count }, (_, i) => {
        const date = iso(new Date(y, m, i + 1)), list = onDay(date);
        return `<button data-date="${date}" class="${date === today ? 'today ' : ''}${date === selected ? 'sel' : ''}" aria-label="${day(date)}${list.length ? ', событий: ' + list.length : ''}">${i + 1}<i>${list.length ? (list.some((e) => e.birthday) ? '🎂' : '●') : ''}</i></button>`;
      }).join('');
    q('#dayBox').innerHTML = `<div class="card"><h2>${day(selected)}</h2>${onDay(selected).map((e) => item(e, selected)).join('') || '<p>Событий нет.</p>'}</div>`;
    q('#soon').innerHTML = events.map((e) => [nextDate(e), e]).filter(([d]) => d).sort((a, b) => a[0].localeCompare(b[0])).slice(0, 10)
      .map(([d, e]) => item(e, d)).join('') || '<p>Пока ничего не запланировано.</p>';
  }
  async function load() { const list = await loadEvents(); if (box.isConnected) { events = list; draw(); } }
  function open(e) {
    editing = e?.id || null;
    form.reset();
    for (const name of ['title', 'on_date', 'at_time', 'description']) form.elements[name].value = e?.[name]?.slice(0, name === 'at_time' ? 5 : undefined) || '';
    if (!e) form.elements.on_date.value = selected;
    form.elements.yearly.checked = !!e?.yearly;
    form.hidden = false; add.hidden = true;
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  const close = () => { form.hidden = true; add.hidden = false; editing = null; };
  add.onclick = () => open();
  q('#cancel').onclick = close;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    const f = form.elements;
    const row = { title: f.title.value.trim(), on_date: f.on_date.value, at_time: f.at_time.value || null, description: f.description.value.trim(), yearly: f.yearly.checked };
    if (!row.title) return toast('Введите название');
    busy(form.querySelector('.btn'), async () => {
      await request(editing ? db.from('events').update(row).eq('id', editing) : db.from('events').insert(row));
      selected = row.on_date;
      const [y, m] = row.on_date.split('-').map(Number);
      shown = new Date(y, m - 1, 1);
      close(); toast('Сохранено'); await load();
    });
  };
  box.onclick = (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const { step, date, edit, del } = b.dataset;
    if (step) { shown = new Date(shown.getFullYear(), shown.getMonth() + Number(step), 1); draw(); }
    else if (date) { selected = date; draw(); }
    else if (edit) open(events.find((e) => e.id === edit));
    else if (del && confirm('Удалить событие для всей семьи?')) busy(b, async () => { await request(db.from('events').delete().eq('id', del)); await load(); });
  };
  feedReload = load;
  await load();
}
