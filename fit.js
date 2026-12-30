'use strict';
// NEXORA FIT: шаги и цель. Пока только ручной ввод: сайт не имеет доступа к Apple Health.
const fitKey = (back = 0) => { const d = new Date(); d.setDate(d.getDate() - back); return d.toLocaleDateString('sv'); };
const fitDate = (key, opts) => new Date(key + 'T12:00').toLocaleDateString('ru', opts);
const fitNum = (n) => Number(n).toLocaleString('ru');
const STEP_M = 0.7; // средняя длина шага, только для пометки «примерно»
const RUNNER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="15" cy="4" r="2"/><path d="M12 8l-4 3m4-3 3 4 4 1m-7-5-1 7 4 3v5m-4-8-3 5H4"/></svg>';

// Карточка в разделе «Игры».
function fitCard(box) {
  box.insertAdjacentHTML('beforeend', `<a class="card fitcard" href="#/fit">${RUNNER}<span class="grow"><b>NEXORA FIT</b><small>Шаги, цель и история активности</small></span><span aria-hidden="true">›</span></a>`);
}

async function viewFit(box) {
  let range = 7, days = new Map(), set = { goal: 8000 }, family = [];
  box.innerHTML = '<div class="fit"><p class="loading">Загрузка…</p></div>';
  const root = box.firstChild;

  async function load() {
    const [a, b, c] = await Promise.all([
      request(db.from('fit_days').select('*').eq('user_id', user.id).gt('day', fitKey(30)).order('day')),
      request(db.from('fit_settings').select('*').eq('user_id', user.id).maybeSingle()),
      request(db.rpc('fit_family', { p_day: fitKey() }))
    ]);
    days = new Map(a.map((d) => [d.day, d]));
    set = b || { goal: 8000 };
    family = c;
  }

  function paint() {
    const today = days.get(fitKey()), steps = today?.steps || 0, part = Math.min(1, steps / set.goal);
    const km = today?.km != null ? `${fitNum(today.km)} км` : steps ? `≈ ${fitNum(Math.round(steps * STEP_M / 100) / 10)} км` : '—';
    const keys = Array.from({ length: range }, (_, i) => fitKey(range - 1 - i));
    const list = keys.map((k) => days.get(k)).filter(Boolean);
    const max = Math.max(set.goal, ...list.map((d) => d.steps));
    const total = list.reduce((s, d) => s + d.steps, 0);
    root.innerHTML = `<a class="fitback" href="#/games">‹ Приложения</a>
      <section class="card fitmain">
        <div class="fitring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/>
          <circle class="val" cx="60" cy="60" r="52" stroke-dasharray="${(part * 326.7).toFixed(1)} 326.7" ${part ? '' : 'visibility="hidden"'}/></svg>
          <div><strong>${fitNum(steps)}</strong><span>шагов сегодня</span><small>${Math.round((steps / set.goal) * 100)}% от ${fitNum(set.goal)}</small></div></div>
        <p class="fitbadge">${today ? '✍️ Введено вручную' : 'За сегодня ещё нет данных'}</p>
        <div class="fitstats">
          <div><b>${km}</b><small>${today?.km != null ? 'расстояние, вручную' : 'расстояние, оценка по шагам'}</small></div>
          <div><b>${today?.kcal != null ? `${fitNum(today.kcal)} ккал` : '—'}</b><small>${today?.kcal != null ? 'активные, вручную' : 'активные калории: нет данных'}</small></div>
        </div>
      </section>
      <section class="card"><h2>Записать вручную</h2>
        <form data-f="day">
          <label>День<input type="date" name="day" min="${fitKey(29)}" max="${fitKey()}" value="${fitKey()}" required></label>
          <label>Шаги<input type="number" name="steps" inputmode="numeric" min="0" max="200000" required></label>
          <div class="fitrow"><label>Км (если знаете)<input type="number" name="km" inputmode="decimal" min="0" max="500" step="0.01"></label>
          <label>Активные ккал<input type="number" name="kcal" inputmode="numeric" min="0" max="20000"></label></div>
          <button class="btn wide">Сохранить</button>
          <button type="button" class="btn ghost wide" data-f="del" hidden>Удалить запись за этот день</button>
        </form></section>
      <section class="card"><div class="fithead"><h2>История</h2><div>
          <button type="button" class="mini ${range === 7 ? 'on' : ''}" data-range="7">Неделя</button>
          <button type="button" class="mini ${range === 30 ? 'on' : ''}" data-range="30">Месяц</button></div></div>
        <div class="fitbars r${range}">${keys.map((k) => {
          const d = days.get(k);
          return `<button type="button" data-day="${k}" aria-label="${fitDate(k, { day: 'numeric', month: 'long' })}: ${d ? fitNum(d.steps) + ' шагов' : 'нет данных'}">
            <i class="${d && d.steps >= set.goal ? 'done' : ''}" style="height:${d ? Math.max(3, (d.steps / max) * 100) : 0}%"></i><small>${range === 7 ? fitDate(k, { weekday: 'short' }) : ''}</small></button>`;
        }).join('')}</div>
        <p class="fitsum">Всего ${fitNum(total)} · в среднем ${fitNum(list.length ? Math.round(total / list.length) : 0)} за день с записью · цель выполнена: ${list.filter((d) => d.steps >= set.goal).length}</p>
        ${[...list].reverse().map((d) => `<div class="fitline"><span>${fitDate(d.day, { day: 'numeric', month: 'long' })}</span><b>${fitNum(d.steps)}</b><small>✍️ вручную</small></div>`).join('')}
      </section>
      <section class="card"><h2>Цель и доступ для семьи</h2>
        <form data-f="set"><label>Дневная цель, шагов<input type="number" name="goal" inputmode="numeric" min="1000" max="100000" step="100" value="${set.goal}" required></label>
          <p>Семья увидит только отмеченное и только за сегодня.</p>
          ${[['steps', 'Шаги'], ['km', 'Расстояние'], ['kcal', 'Калории']].map(([k, t]) => `<label class="fitcheck"><input type="checkbox" name="${k}" ${set['share_' + k] ? 'checked' : ''}> Делиться: ${t}</label>`).join('')}
          <button class="btn wide">Сохранить настройки</button></form></section>
      <section class="card"><h2>Семья сегодня</h2>${family.length ? family.map((f) => `<div class="fitline"><span>${esc(f.name)}</span><b>${[
          f.steps != null && `${fitNum(f.steps)} шагов`, f.km != null && `${fitNum(f.km)} км`, f.kcal != null && `${fitNum(f.kcal)} ккал`].filter(Boolean).join(' · ') || '—'}</b><small>✍️ вручную</small></div>`).join('')
          : '<p>Пока никто не поделился результатами за сегодня.</p>'}</section>
      <p class="fitnote">Apple Health не подключён. Сайт не может читать его данные, для этого нужно отдельное приложение для iPhone.</p>`;
    wire();
  }

  function wire() {
    const form = root.querySelector('[data-f="day"]'), del = root.querySelector('[data-f="del"]');
    const fill = () => {
      const d = days.get(form.day.value);
      for (const k of ['steps', 'km', 'kcal']) form[k].value = d?.[k] ?? '';
      del.hidden = !d;
    };
    fill();
    form.day.onchange = fill;
    const submit = (el, job, done) => busy(el, async () => { await job(); toast(done); await load(); paint(); });
    form.onsubmit = (e) => {
      e.preventDefault();
      const opt = (v) => (v === '' ? null : Number(v));
      submit(form.querySelector('.btn'), () => request(db.rpc('fit_save', { p_day: form.day.value, p_steps: Number(form.steps.value), p_km: opt(form.km.value), p_kcal: opt(form.kcal.value) })), 'Записано');
    };
    del.onclick = () => confirm('Удалить запись за этот день?') && submit(del, () => request(db.rpc('fit_delete', { p_day: form.day.value })), 'Удалено');
    const s = root.querySelector('[data-f="set"]');
    s.onsubmit = (e) => {
      e.preventDefault();
      submit(s.querySelector('.btn'), () => request(db.rpc('fit_set', { p_goal: Number(s.goal.value), p_steps: s.steps.checked, p_km: s.km.checked, p_kcal: s.kcal.checked })), 'Настройки сохранены');
    };
    root.querySelectorAll('[data-range]').forEach((b) => (b.onclick = () => { range = Number(b.dataset.range); paint(); }));
    root.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => { form.day.value = b.dataset.day; fill(); form.scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
  }

  await load();
  if (root.isConnected) paint();
}
