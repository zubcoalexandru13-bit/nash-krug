'use strict';
// Меню «+» в чате и опросы.
function setupAttach(form, peer, reload) {
  const plus = form.querySelector('#plus'), menu = form.querySelector('#attach');
  const show = (open) => { menu.hidden = !open; plus.classList.toggle('open', open); plus.setAttribute('aria-expanded', open); };
  const outside = (e) => {
    if (!form.isConnected) return document.removeEventListener('click', outside);
    if (!e.target.closest('.plus-wrap')) show(false);
  };
  document.addEventListener('click', outside);
  plus.onclick = () => show(menu.hidden);
  form.querySelector('[name=file]').addEventListener('change', () => show(false));
  form.querySelector('#newpoll').onclick = () => { show(false); pollForm(peer, reload); };
}

function pollForm(peer, reload) {
  const row = () => '<div class="row opt"><input maxlength="100" placeholder="Вариант ответа" aria-label="Вариант ответа"><button type="button" class="mini" data-del aria-label="Убрать вариант">✕</button></div>';
  const d = sheet(`<h2>Новый опрос</h2><form><label>Вопрос<input name="question" required maxlength="300" autocomplete="off"></label>
    <div class="opts">${row()}${row()}</div><button type="button" class="btn ghost wide" data-add>+ Добавить вариант</button>
    <button class="btn">Отправить</button><button type="button" class="btn ghost wide" data-close>Отмена</button></form>`);
  const form = d.querySelector('form'), opts = d.querySelector('.opts'), add = d.querySelector('[data-add]');
  const count = () => { add.hidden = opts.children.length >= 12; };
  add.onclick = () => { opts.insertAdjacentHTML('beforeend', row()); opts.lastElementChild.querySelector('input').focus(); count(); };
  opts.onclick = (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    if (opts.children.length > 2) b.closest('.opt').remove(); else b.previousElementSibling.value = '';
    count();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const question = form.elements.question.value.trim();
    const options = [...new Set([...opts.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean))];
    if (!question || options.length < 2) return toast('Введите вопрос и хотя бы два разных варианта');
    busy(form.querySelector('button.btn:not([type])'), async () => {
      await request(db.rpc('create_poll', { p_recipient: peer, p_question: question, p_options: options }));
      d.close();
      await reload(true);
    });
  };
}

// Превращает сообщения-опросы в карточки и обновляет результаты.
async function decoratePolls(nodes, messages, who, reload) {
  const ids = messages.filter((m) => !m.deleted_at && m.body?.startsWith('📊 ')).map((m) => m.id);
  if (!ids.length) return;
  let polls, votes;
  try {
    [polls, votes] = await Promise.all([
      request(db.from('polls').select('message_id,question,options,closed_at').in('message_id', ids)),
      request(db.from('poll_votes').select('message_id,user_id,option').in('message_id', ids))
    ]);
  } catch { return; }
  for (const p of polls) {
    const el = nodes.get(p.message_id), msg = messages.find((m) => m.id === p.message_id);
    if (!el) continue;
    let card = el.querySelector('.poll');
    if (!card) {
      el.querySelector(':scope > p')?.remove();
      el.classList.add('haspoll');
      el.querySelector(':scope > small').insertAdjacentHTML('beforebegin', '<div class="poll"></div>');
      card = el.querySelector('.poll');
    }
    const all = votes.filter((v) => v.message_id === p.message_id), mine = all.find((v) => v.user_id === user.id)?.option;
    const open = card.querySelector('details')?.open;
    const html = `<strong>📊 ${esc(p.question)}</strong>${p.options.map((o, i) => {
      const n = all.filter((v) => v.option === i).length, part = all.length ? Math.round((n / all.length) * 100) : 0;
      return `<button type="button" data-opt="${i}" class="${mine === i ? 'on' : ''}" aria-pressed="${mine === i}" ${p.closed_at ? 'disabled' : ''}><i style="width:${part}%"></i><span>${mine === i ? '✓ ' : ''}${esc(o)}</span><em>${n} · ${part}%</em></button>`;
    }).join('')}
      <div class="poll-foot">${p.closed_at ? '🔒 Опрос закрыт · ' : ''}Голосов: ${all.length}</div>
      ${all.length ? `<details ${open ? 'open' : ''}><summary>Кто голосовал</summary>${p.options.map((o, i) => {
        const names = all.filter((v) => v.option === i).map((v) => esc(fullName(who.get(v.user_id))));
        return names.length ? `<div><b>${esc(o)}:</b> ${names.join(', ')}</div>` : '';
      }).join('')}</details>` : ''}
      ${!p.closed_at && msg.sender_id === user.id ? '<button type="button" class="mini" data-closepoll>Закрыть опрос</button>' : ''}`;
    setHtml(card, html);
    card.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.opt !== undefined) {
        const i = Number(b.dataset.opt);
        busy(b, async () => { await request(db.rpc('vote_poll', { p_message: p.message_id, p_option: mine === i ? null : i })); await reload(); });
      } else if (confirm('Закрыть опрос? Голосовать больше будет нельзя.')) {
        busy(b, async () => { await request(db.rpc('close_poll', { p_message: p.message_id })); await reload(); });
      }
    };
  }
}
