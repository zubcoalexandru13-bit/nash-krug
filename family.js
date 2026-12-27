'use strict';
// Семья, приглашения, профиль и общие помощники этапа 2.
const signed = new Map();
async function signUrls(bucket, paths) {
  const need = [...new Set(paths.filter(Boolean))].filter((p) => !(signed.get(bucket + p)?.until > Date.now()));
  if (!need.length) return;
  const { data } = await db.storage.from(bucket).createSignedUrls(need, 3600);
  (data || []).forEach((r) => r.signedUrl && signed.set(bucket + r.path, { url: r.signedUrl, until: Date.now() + 3000e3 }));
}
const urlOf = (bucket, path) => signed.get(bucket + path)?.url || '';
const fullName = (p) => [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Без имени';
function face(p, cls = '') {
  const url = p?.avatar_path && urlOf('avatars', p.avatar_path);
  const letters = ((p?.first_name?.[0] || '') + (p?.last_name?.[0] || '') || '?').toUpperCase();
  return url ? `<img class="avatar ${cls}" src="${esc(url)}" alt="">` : `<span class="avatar ${cls}">${esc(letters)}</span>`;
}
const appError = (e) => (/[а-яё]/i.test(e?.message || '') ? e.message : errorText(e));
async function request(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}
async function busy(el, fn) {
  el.disabled = true;
  try { await fn(); } catch (e) { toast(appError(e)); }
  el.disabled = false;
}

// Фото уменьшается перед загрузкой: хранилище всего 1 ГБ.
async function shrink(file, max) {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Не удалось обработать фото'))), 'image/jpeg', 0.82));
  } catch { throw new Error('Не удалось прочитать фото. Выберите JPEG или PNG'); }
  finally { URL.revokeObjectURL(src); }
}

const savedInvite = () => { try { return localStorage.getItem('nk_invite') || ''; } catch { return ''; } };
const saveInvite = (v) => { try { v ? localStorage.setItem('nk_invite', v) : localStorage.removeItem('nk_invite'); } catch { /* нет хранилища */ } };
const fromLink = new URLSearchParams(location.search).get('invite');
if (fromLink) saveInvite(fromLink);

/* ---------- Вход в семью ---------- */
function renderJoin() {
  const body = pending
    ? '<div class="card"><h2>Заявка отправлена</h2><p>Дождитесь, пока создатель семьи или администратор примет её.</p></div><button class="btn" id="check">Проверить</button>'
    : `<div class="card"><h2>У меня есть приглашение</h2><form id="join"><label>Код приглашения
         <input name="code" required maxlength="20" autocapitalize="characters" value="${esc(savedInvite())}"></label><button class="btn">Отправить заявку</button></form></div>
       <div class="card"><h2>Создать семью</h2><p>Это делает один раз тот, кто заводит круг.</p><form id="create"><label>Название семьи
         <input name="name" required maxlength="60"></label><button class="btn ghost">Создать</button></form></div>`;
  screen(body + '<div class="links"><a href="#" id="exit">Выйти из аккаунта</a></div>');
  $('#exit').onclick = (e) => { e.preventDefault(); db.auth.signOut({ scope: 'local' }); };
  const submit = (id, fn) => { const f = $(id); if (f) f.onsubmit = (e) => { e.preventDefault(); busy(f.querySelector('button'), async () => { await fn(f); await refresh(); }); }; };
  submit('#join', async (f) => { await request(db.rpc('request_join', { p_code: f.code.value })); saveInvite(''); });
  submit('#create', async (f) => { await request(db.rpc('create_family', { p_name: f.elements.name.value })); saveInvite(''); });
  const check = $('#check');
  if (check) check.onclick = () => busy(check, async () => { await refresh(); if (pending) toast('Заявка ещё не принята'); });
}

/* ---------- Профиль ---------- */
async function viewProfile(box) {
  await signUrls('avatars', [profile?.avatar_path]);
  const p = profile || {};
  box.innerHTML = `<div class="card">${face(p, 'big')}
    <form id="pf">
      <label>Фото профиля<input type="file" name="photo" accept="image/*"></label>
      <label>Имя<input name="first_name" required maxlength="50" value="${esc(p.first_name)}"></label>
      <label>Фамилия<input name="last_name" maxlength="50" value="${esc(p.last_name)}"></label>
      <label>О себе<textarea name="bio" rows="3" maxlength="500">${esc(p.bio)}</textarea></label>
      <label>Дата рождения<input type="date" name="birth_date" value="${esc(p.birth_date)}"></label>
      <button class="btn">Сохранить</button>
    </form><p class="note">${esc(user.email)}</p></div>
    <a class="btn ghost wide" href="#/family">Семья и участники</a>
    ${me.role === 'owner' ? '<a class="btn ghost wide" href="#/admin">🛠 Панель создателя</a>' : ''}
    <button class="btn ghost wide" id="logout">Выйти</button>`;
  const form = box.querySelector('#pf');
  form.onsubmit = (e) => {
    e.preventDefault();
    busy(form.querySelector('button'), async () => {
      const patch = {
        first_name: form.first_name.value.trim(), last_name: form.last_name.value.trim(),
        bio: form.bio.value.trim(), birth_date: form.birth_date.value || null
      };
      const file = form.photo.files[0], old = profile.avatar_path;
      if (file) {
        patch.avatar_path = `${user.id}/${crypto.randomUUID()}.jpg`;
        await request(db.storage.from('avatars').upload(patch.avatar_path, await shrink(file, 512), { contentType: 'image/jpeg' }));
      }
      await request(db.from('profiles').update(patch).eq('id', user.id));
      if (file && old) await db.storage.from('avatars').remove([old]);
      await loadProfile();
      await signUrls('avatars', [profile.avatar_path]);
      toast('Профиль сохранён');
      route();
    });
  };
  notifySettings(box);
  const out = box.querySelector('#logout');
  out.onclick = () => busy(out, async () => { await dropPush(); const { error } = await db.auth.signOut({ scope: 'local' }); if (error) throw error; });
}

/* ---------- Участники ---------- */
const ROLES = { owner: 'Создатель семьи', admin: 'Администратор', member: 'Участник' };
async function viewFamily(box) {
  const boss = me.role !== 'member';
  const cols = 'first_name,last_name,avatar_path,bio,birth_date';
  const [family, members, requests] = await Promise.all([
    request(db.from('families').select('name').maybeSingle()),
    request(db.from('members').select(`user_id,role,profile:profiles!members_user_id_fkey(${cols})`).order('joined_at')),
    boss ? request(db.from('join_requests').select(`user_id,profile:profiles!join_requests_user_id_fkey(${cols})`).eq('family_id', me.family_id)) : []
  ]);
  await signUrls('avatars', [...members, ...requests].map((m) => m.profile?.avatar_path));
  if (!box.isConnected) return;
  const btn = (act, id, text) => `<button class="mini" data-act="${act}" data-id="${id}">${text}</button>`;
  const person = (m, sub, actions) => `<div class="person">${face(m.profile)}<div class="grow"><b>${esc(fullName(m.profile))}</b><small>${sub}</small><div class="row">${actions}</div></div></div>`;
  box.innerHTML = `<div class="card"><h2>${esc(family?.name)}</h2>
      ${boss ? '<button class="btn wide" id="inv">Создать приглашение</button><div id="code"></div>' : '<p>Приглашения создают администраторы.</p>'}</div>
    ${requests.length ? `<div class="card"><h2>Заявки</h2>${requests.map((r) => person(r, 'Хочет присоединиться', btn('yes', r.user_id, 'Принять') + btn('no', r.user_id, 'Отклонить'))).join('')}</div>` : ''}
    <div class="card"><h2>Место</h2><meter min="0" max="1" high="0.8" value="${usedShare.toFixed(3)}"></meter>
      <p class="note">Занято ${Math.round(usedShare * 1000)} МБ из 1000. Видео старше 90 дней, фото и голосовые из чатов старше года удаляются автоматически. Истории удаляются через 24 часа.</p></div>
    <div class="card"><h2>Участники: ${members.length}</h2>${members.map((m) => {
      const other = m.user_id !== user.id && m.role !== 'owner';
      let a = '';
      if (other && me.role === 'owner') a += btn(m.role === 'admin' ? 'demote' : 'promote', m.user_id, m.role === 'admin' ? 'Снять админа' : 'Сделать админом');
      if (other && (me.role === 'owner' || (me.role === 'admin' && m.role === 'member'))) a += btn('remove', m.user_id, 'Удалить');
      const extra = [m.profile?.birth_date && new Date(m.profile.birth_date + 'T00:00').toLocaleDateString('ru'), m.profile?.bio].filter(Boolean).map(esc).join(' · ');
      return person(m, ROLES[m.role] + (extra ? ' · ' + extra : ''), a);
    }).join('')}</div>`;
  const inv = box.querySelector('#inv');
  if (inv) inv.onclick = () => busy(inv, async () => {
    const code = await request(db.rpc('create_invite'));
    const link = `${HOME}?invite=${code}`;
    box.querySelector('#code').innerHTML = `<p class="note">Код (на 7 дней, для одного человека):</p><code class="bigcode">${esc(code)}</code><button class="btn ghost wide" id="share">Отправить ссылку</button>`;
    box.querySelector('#share').onclick = async () => {
      const text = `Присоединяйся к нашему семейному кругу! Код: ${code}`;
      try {
        if (navigator.share) await navigator.share({ text, url: link });
        else { await navigator.clipboard.writeText(`${text}\n${link}`); toast('Скопировано'); }
      } catch { /* пользователь закрыл окно */ }
    };
  });
  box.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => {
    const { act, id } = b.dataset;
    if (act === 'remove' && !confirm('Удалить участника из семьи?')) return;
    busy(b, async () => {
      if (act === 'yes' || act === 'no') await request(db.rpc('decide_request', { p_user: id, p_accept: act === 'yes' }));
      else if (act === 'remove') await request(db.rpc('remove_member', { p_user: id }));
      else await request(db.rpc('set_role', { p_user: id, p_role: act === 'promote' ? 'admin' : 'member' }));
      await viewFamily(box);
    });
  }));
}

/* ---------- Место в хранилище ---------- */
const STORAGE_LIMIT = 1e9;
let usedShare = 0, cleaning = false;

function storageBanner() {
  const box = $('main');
  if (!box || usedShare < 0.8 || $('#full')) return;
  box.insertAdjacentHTML('beforebegin', `<div class="msg error" id="full" role="alert">Хранилище заполнено на ${Math.round(usedShare * 100)}%. Скачайте важные фото и видео: при 95% самые старые файлы чатов и ленты удаляются. Фото профилей не удаляются.</div>`);
}

async function checkStorage() {
  if (!me || cleaning) return;
  cleaning = true;
  try {
    // Удаляет только приложение создателя семьи.
    for (let round = 0; me.role === 'owner' && round < 5; round++) {
      const list = await request(db.rpc('cleanup_list'));
      if (!list.length) break;
      let removed = 0;
      for (const bucket of ['chat', 'media']) {
        const paths = list.filter((f) => f.bucket === bucket).map((f) => f.path);
        if (paths.length) removed += (await request(db.storage.from(bucket).remove(paths))).length;
      }
      if (!removed) break;
      await request(db.rpc('cleanup_mark'));
    }
    usedShare = Number(await request(db.rpc('storage_used'))) / STORAGE_LIMIT;
    storageBanner();
  } catch { /* supabase-cleanup.sql ещё не выполнен или нет сети */ }
  cleaning = false;
}
