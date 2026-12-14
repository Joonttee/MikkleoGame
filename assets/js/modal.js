/**
 * Модальное окно игры.
 * Зрители видят карточку. Владелец получает форму редактирования (и добавление новой игры).
 */
import { STATUS_MAP } from './config.js';
import { esc, copyText } from './utils.js';

const $ = id => document.getElementById(id);
let current = null;
let handlers = {};

export function initModal(hooks) {
  handlers = hooks; // { isOwner(), onSave(game), toast(msg) }
  $('modalClose')?.addEventListener('click', closeModal);
  $('modalBack')?.addEventListener('click', e => { if (e.target.id === 'modalBack') closeModal(); });
}

export function closeModal() {
  $('modalBack')?.classList.remove('open');
  $('modalBack')?.setAttribute('aria-hidden', 'true');
  current = null;
  if (location.hash.startsWith('#game-')) history.replaceState(null, '', location.pathname + location.search);
}

function setHeader(game) {
  const title = game ? game.title : 'Новая игра';
  $('modalTitle').textContent = title;
  $('modalAltTitle').textContent = game?.altTitle ? 'Альтернативное название: ' + game.altTitle : '';
  const initials = (title || 'Game').slice(0, 2).toUpperCase();
  $('modalInitials').textContent = initials;
  const main = $('modalImgMain');
  if (game?.image) {
    main.src = game.image;
    main.alt = title;
    main.style.display = '';
    $('modalImgBg').src = game.image;
    $('modalImgBg').style.display = '';
  } else {
    main.style.display = 'none';
    $('modalImgBg').style.display = 'none';
  }
}

function viewBody(game) {
  const st = STATUS_MAP[game.status] || STATUS_MAP.none;
  const badges = [
    `<span class="status-tag ${st.class}">${st.emoji} ${st.label}</span>`,
    game.year ? `<span class="meta-tag">${esc(game.year)}</span>` : '',
    game.genre ? `<span class="meta-tag accent">${esc(game.genre)}</span>` : '',
    game.platform ? `<span class="meta-tag">${esc(game.platform)}</span>` : '',
    game.isMultiplayer ? '<span class="meta-tag">🕹️ Мультиплеер</span>' : '',
    game.isCoop ? '<span class="meta-tag">🤝 Кооператив</span>' : ''
  ].join(' ');
  const desc = game.desc ? `<p class="modal-desc">${esc(game.desc)}</p>` : '';
  const yt = `https://www.youtube.com/results?search_query=${encodeURIComponent((game.title || '') + ' прохождение')}`;
  $('modalBadges').innerHTML = badges;
  $('modalBody').innerHTML = `${desc}
    <div class="modal-links">
      <a href="${yt}" target="_blank" rel="noopener" class="btn-action">🎬 Искать прохождение на YouTube</a>
      <button id="modalShareBtn" class="btn-action" style="background:rgba(107,231,255,0.15); color:var(--accent);">🔗 Поделиться ссылкой</button>
    </div>`;
  $('modalShareBtn')?.addEventListener('click', async () => {
    const url = location.origin + location.pathname + '#game-' + encodeURIComponent(game.id);
    const ok = await copyText(url);
    handlers.toast?.(ok ? 'Ссылка скопирована в буфер обмена!' : 'Не удалось скопировать ссылку');
  });
}

function option(value, label, selected) {
  return `<option value="${value}" ${selected ? 'selected' : ''}>${label}</option>`;
}

function formBody(game) {
  const g = game || {};
  const statusOpts = Object.entries(STATUS_MAP)
    .map(([k, v]) => option(k, `${v.emoji} ${v.label}`, (g.status || 'none') === k)).join('');
  $('modalBadges').innerHTML = '';
  $('modalBody').innerHTML = `
    <form id="gameForm" class="owner-form" autocomplete="off">
      <label>Название<input name="title" required maxlength="200" value="${esc(g.title)}"></label>
      <div class="owner-row">
        <label>Жанр<input name="genre" maxlength="200" value="${esc(g.genre)}" placeholder="Экшены, Инди"></label>
        <label>Год<input name="year" type="number" min="1950" max="2100" value="${esc(g.year ?? '')}"></label>
      </div>
      <div class="owner-row">
        <label>Платформа<input name="platform" maxlength="100" value="${esc(g.platform)}" placeholder="Steam"></label>
        <label>Статус<select name="status">${statusOpts}</select></label>
      </div>
      <label>Описание<textarea name="desc" rows="3" maxlength="2000">${esc(g.desc)}</textarea></label>
      <div class="owner-checks">
        <label><input type="checkbox" name="isMultiplayer" ${g.isMultiplayer ? 'checked' : ''}> 🕹️ Мультиплеер</label>
        <label><input type="checkbox" name="isCoop" ${g.isCoop ? 'checked' : ''}> 🤝 Кооператив</label>
        <label><input type="checkbox" name="hidden" ${g.hidden ? 'checked' : ''}> 🙈 Скрыть от зрителей</label>
      </div>
      <p id="gameFormError" class="owner-error" role="alert"></p>
      <div class="owner-actions">
        <button type="submit" class="btn-action owner-primary">💾 Сохранить</button>
        <button type="button" id="gameFormCancel" class="btn-action">Отмена</button>
      </div>
    </form>`;
  const form = $('gameForm');
  $('gameFormCancel').addEventListener('click', closeModal);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const payload = {
      id: g.id || undefined,
      title: fd.get('title'),
      genre: fd.get('genre'),
      platform: fd.get('platform'),
      year: fd.get('year') || null,
      status: fd.get('status'),
      desc: fd.get('desc'),
      isMultiplayer: fd.get('isMultiplayer') === 'on',
      isCoop: fd.get('isCoop') === 'on',
      hidden: fd.get('hidden') === 'on'
    };
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const saved = await handlers.onSave(payload);
      if (saved) openModal(saved);
    } catch (err) {
      $('gameFormError').textContent = err.message || 'Не удалось сохранить';
    } finally {
      btn.disabled = false;
    }
  });
}

/** Открывает карточку. Для владельца — сразу форму редактирования. */
export function openModal(game, { edit = false } = {}) {
  current = game;
  if (game?.id) history.replaceState(null, '', '#game-' + encodeURIComponent(game.id));
  setHeader(game);
  document.querySelector('.modal-body').scrollTop = 0;
  if (handlers.isOwner?.() && (edit || !game)) {
    $('modalTitle').textContent = game ? 'Редактирование' : 'Новая игра';
    $('modalAltTitle').textContent = '';
    formBody(game);
  } else {
    viewBody(game);
    if (handlers.isOwner?.()) {
      const btn = document.createElement('button');
      btn.className = 'btn-action owner-primary';
      btn.textContent = '✏️ Редактировать';
      btn.addEventListener('click', () => openModal(current, { edit: true }));
      $('modalBody').prepend(btn);
    }
  }
  $('modalBack').classList.add('open');
  $('modalBack').setAttribute('aria-hidden', 'false');
}

export function isModalOpen() {
  return $('modalBack')?.classList.contains('open') ?? false;
}
