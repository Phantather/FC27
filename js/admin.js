/**
 * admin.js — админ-панель. Здесь только интерфейс: пароль и каждое действие
 * проверяет Google Apps Script (requireAdmin_ в Code.gs).
 */
(() => {
  const { $, $$, esc, plural, crest, toast, dialog, withBusy, session, render } = FC27.utils;
  const { leagueTag, clubText, isStarted, playerMap, standingsTable, fixture, schedule, podium, emptyState } = FC27.tournament;

  const POLL_MS = 20000;
  const KEY_TOKEN = 'fc27.adminToken';

  let state = null;
  let requestSeq = 0;         // номер последнего запроса: опоздавшие ответы не затирают новые
  const drafts = new Map();   // ключ матча → [голы1, голы2], введённые, но не сохранённые

  // Коды матчей (L1, L2 …) повторяются в новом турнире, поэтому в ключ входят и игроки.
  const matchKey = (m) => `${m.id}|${m.p1}|${m.p2}`;

  /* ---------- Сессия и запросы ---------- */

  function showLogin(message = '') {
    session.remove(KEY_TOKEN);
    requestSeq++; // ответы, которые ещё в пути, не должны снова открыть панель
    state = null;
    $('#dashboard').hidden = true;
    $('#logout').hidden = true;
    $('#login').hidden = false;
    $('#login-error').textContent = message;
    $('#password').focus();
  }

  function openDashboard(next) {
    $('#login').hidden = true;
    $('#dashboard').hidden = false;
    $('#logout').hidden = false;
    setState(next);
  }

  function setState(next) {
    state = next;
    renderAll();
  }

  /** Запрос к серверу. Возвращает данные или бросает ApiError; при истёкшей сессии открывает вход. */
  async function request(action, payload) {
    const seq = ++requestSeq;
    try {
      const data = await FC27.api.admin(action, session.get(KEY_TOKEN), payload);
      const next = action === 'state' ? data : data.state;
      if (seq === requestSeq) openDashboard(next);
      return data;
    } catch (error) {
      if (error.code === 'UNAUTHORIZED') showLogin('Сессия закончилась. Войдите снова.');
      throw error;
    }
  }

  /** Действие по кнопке: блокировка кнопки, уведомление об успехе или ошибке. */
  async function act(button, action, payload, successText) {
    try {
      const data = await withBusy(button, () => request(action, payload));
      if (data && successText) toast(successText, 'ok');
      return data;
    } catch (error) {
      if (error.code !== 'UNAUTHORIZED') toast(error.message, 'error');
      if (['STALE', 'NOT_FOUND', 'TOURNAMENT_ACTIVE'].includes(error.code)) request('state').catch(() => {});
      return null;
    }
  }

  /* ---------- Отрисовка ---------- */

  function renderAll() {
    const { phase, participants, matches, clubs, places } = state;
    const played = matches.filter((m) => m.played).length;
    const stage = { registration: 'Идёт регистрация', playing: `Идёт турнир, сыграно ${played} из ${matches.length}`, finished: 'Турнир завершён' }[phase];
    $('#summary').textContent = `${stage}. ${participants.length} ${plural(participants.length, 'участник', 'участника', 'участников')}, ` +
      `${clubs.length} ${plural(clubs.length, 'клуб', 'клуба', 'клубов')} в розыгрыше` +
      (phase === 'registration' ? `, свободных мест: ${places}.` : '.');

    renderPlayers();
    renderTournament(played);
    renderClubs();
    renderResults();
    render($('#standings'), standingsTable(state));
  }

  function setOptions(select, options) {
    const current = select.value;
    if (render(select, options.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join(''))) {
      select.value = options.some(([value]) => value === current) ? current : '';
    }
  }

  function renderPlayers() {
    const started = isStarted(state);
    setOptions($('#league'), [['', 'Все лиги'], ...state.leagues.filter((l) => l.count).map((l) => [l.league, l.league])]);
    // До запуска команд нет, фильтровать по лиге нечего.
    $('#league').closest('label').hidden = !started;
    if (!started) $('#league').value = '';
    $('#add-form').hidden = started;

    const query = $('#search').value.trim().toLowerCase();
    const league = $('#league').value;
    const list = state.participants.filter((p) =>
      p.name.toLowerCase().includes(query) && (!league || p.team?.league === league));

    if (!list.length) {
      render($('#players'), state.participants.length
        ? emptyState('Никого не нашли', 'Измените поиск или фильтр по лиге.')
        : emptyState('Участников пока нет', 'Отправьте игрокам ссылку на сайт или добавьте их сами.'));
      return;
    }
    const rows = list.map((p) => `
      <tr data-id="${esc(p.id)}">
        <th scope="row"><b>${esc(p.name)}</b></th>
        <td>${p.skill ? `Навык ${p.skill}` : 'Навык не указан'}</td>
        ${started ? `<td><span class="who">${crest(p.team, 's')}<span class="who__text">${esc(clubText(p.team) || 'Нет команды')}
          ${p.team ? `<small>Сила ${p.team.strength}, вместе с навыком ${p.skill + p.team.strength}</small>` : ''}</span></span></td>
        <td>${p.team ? leagueTag(p.team) : ''}</td>` : ''}
        <td><time datetime="${esc(p.registeredAt)}">${esc(formatDate(p.registeredAt))}</time></td>
        <td><div class="actions">
          ${started ? '' : '<button class="btn btn--ghost btn--small" data-do="skill">Изменить навык</button>'}
          ${started && p.team ? '<button class="btn btn--ghost btn--small" data-do="team">Сменить команду</button>' : ''}
          <button class="btn btn--ghost btn--small" data-do="rename">Изменить имя</button>
          ${started ? '' : '<button class="btn btn--text btn--small" data-do="delete">Удалить</button>'}
        </div></td>
      </tr>`).join('');
    render($('#players'), `<div class="table-wrap"><table class="table manage">
      <thead><tr><th scope="col">Игрок</th><th scope="col">Навык</th>
        ${started ? '<th scope="col">Команда</th><th scope="col">Лига</th>' : ''}
        <th scope="col">Регистрация</th><th scope="col"><span class="sr-only">Действия</span></th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      ${started ? '<p class="note note--small">После запуска состав и навыки закреплены. Команду и имя участника изменить можно.</p>' : ''}`);
  }

  function formatDate(iso) {
    const date = new Date(iso);
    return iso && !Number.isNaN(date.getTime())
      ? date.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : iso;
  }

  function renderTournament(played) {
    const { phase, participants, matches, minPlayers } = state;
    const n = participants.length;
    const total = (n * (n - 1)) / 2;
    const rounds = n % 2 ? n : n - 1;
    const erase = n ? '<button class="btn btn--text btn--small" data-do="new">Новый турнир</button>' : '';
    let intro;

    if (!isStarted(state)) {
      const text = n < minPlayers ? `Чтобы запустить турнир, нужно ещё участников: ${minPlayers - n}.`
        : `${n} ${plural(n, 'участник', 'участника', 'участников')}, ${total} ${plural(total, 'матч', 'матча', 'матчей')}, ` +
          `${rounds} ${plural(rounds, 'тур', 'тура', 'туров')}. Команды выпадут в момент запуска так, чтобы сумма навыка и силы клуба у всех была близкой и как можно выше.` +
          (n % 2 ? ' В каждом туре один игрок отдыхает.' : '');
      intro = `<div class="launch"><div><h2>Турнир не создан</h2><p>${text}</p></div>
        <div class="launch__actions"><button class="btn btn--primary" data-do="start" ${n < minPlayers ? 'disabled' : ''}>СОЗДАТЬ ТУРНИР</button>${erase}</div></div>`;
    } else {
      intro = `<div class="launch"><div><h2>${phase === 'finished' ? 'Турнир завершён' : 'Турнир идёт'}</h2>
        <p>Сыграно ${played} из ${matches.length} матчей.${phase === 'finished' ? ' Счёт ещё можно исправить на вкладке «Результаты».' : ''}</p></div>
        <div class="launch__actions"><button class="btn btn--ghost btn--small" data-do="reset">Сбросить матчи</button>${erase}</div></div>`;
    }
    render($('#launch'), intro + podium(state));
    render($('#admin-schedule'), isStarted(state) ? schedule(state) : '');
  }

  /* ---------- Клубы в розыгрыше ---------- */

  function renderClubs() {
    $('#clubs').hidden = isStarted(state);
    render($('#clubs-fields'), state.leagues.map(({ league, total }) => `
      <fieldset class="picker" data-league="${esc(league)}">
        <legend>${esc(league)}</legend>
        <label class="picker__top">Выбрано
          <input type="number" inputmode="numeric" min="0" max="${total}" step="1" data-top aria-label="${esc(league)}: сколько сильнейших клубов взять">
          из ${total}</label>
        <div class="picker__clubs">${state.allClubs.filter((c) => c.league === league).map((c) => `
          <label class="pick"><input type="checkbox" value="${esc(c.name)}" ${c.inDraw ? 'checked' : ''}>
            ${crest(c, 's')}<span>${esc(c.name)}</span><b title="Рейтинг FC 27: ${c.rating || 'не указан'}"></b></label>`).join('')}</div>
      </fieldset>`).join(''));
    renderClubsTotal();
  }

  const pickedClubs = () => $$('#clubs-fields .pick input:checked').map((box) =>
    ({ league: box.closest('fieldset').dataset.league, name: box.value }));

  /**
   * Сила от 1 до 10 для текущих галочек, ещё до сохранения. Формула та же, что
   * в applyStrength_ (Code.gs): важно, у скольких отмеченных рейтинг выше.
   * У неотмеченного клуба показана сила, которую он получит, если его добавить.
   */
  function renderStrengths() {
    const picks = new Map($$('#clubs-fields .pick').map((label) =>
      [`${label.closest('fieldset').dataset.league}|${$('input', label).value}`, label]));
    const labelOf = (club) => picks.get(`${club.league}|${club.name}`);
    const isPicked = (club) => $('input', labelOf(club)).checked;
    const picked = state.allClubs.filter(isPicked);
    state.allClubs.forEach((club) => {
      const stronger = picked.filter((other) => other.rating > club.rating).length;
      const total = isPicked(club) ? picked.length : picked.length + 1;
      $('b', labelOf(club)).textContent = 10 - Math.floor(stronger * 10 / total);
    });
  }

  function renderClubsTotal() {
    renderStrengths();
    $$('#clubs-fields fieldset').forEach((group) => {
      const field = $('[data-top]', group);
      if (field !== document.activeElement) field.value = $$('.pick input:checked', group).length;
    });
    const total = pickedClubs().length;
    const needed = Math.max(state.minPlayers, state.participants.length);
    $('#clubs-total').textContent = `Выбрано клубов: ${total}. ` + (total < needed
      ? `Нужно не меньше ${needed}.` : `Участников сейчас: ${state.participants.length}.`);
    $('#clubs [type="submit"]').disabled = total < needed;
  }

  $('#clubs').addEventListener('input', (event) => {
    // Число отмечает столько же сильнейших клубов: они идут первыми.
    if (event.target.matches('[data-top]')) {
      const count = Number(event.target.value);
      $$('.pick input', event.target.closest('fieldset')).forEach((box, index) => { box.checked = index < count; });
    }
    renderClubsTotal();
  });
  $('#clubs').addEventListener('focusout', () => state && setTimeout(() => state && renderClubsTotal()));
  $('#clubs').addEventListener('submit', (event) => {
    event.preventDefault();
    act($('[type="submit"]', event.target), 'setClubs', { clubs: pickedClubs() }, 'Клубы сохранены, сила пересчитана');
  });

  /* ---------- Результаты ---------- */

  function resultRow(match, players) {
    const draft = drafts.get(matchKey(match));
    const [g1, g2] = draft || [match.goals1 ?? '', match.goals2 ?? ''];
    const p1 = players.get(match.p1);
    const p2 = players.get(match.p2);
    const input = (value, player) => `<input type="number" inputmode="numeric" min="0" max="99" step="1" required
      value="${esc(value)}" aria-label="Голы: ${esc(player?.name)}">`;
    return `<form class="result ${match.played ? 'is-played' : ''} ${draft ? 'is-dirty' : ''}" data-match="${esc(matchKey(match))}" novalidate>
      ${fixture(match, players, {
        center: `<div class="score-input">${input(g1, p1)}<span>:</span>${input(g2, p2)}</div>`,
        actions: `<div class="result__actions">
          <button class="btn ${match.played ? 'btn--ghost' : 'btn--primary'} btn--small" type="submit">Сохранить результат</button>
          ${match.played ? '<button class="btn btn--text btn--small" type="button" data-do="clear">Сбросить</button>' : ''}
        </div>`
      })}
    </form>`;
  }

  function renderResults() {
    const players = [...state.standings].sort((a, b) => a.name.localeCompare(b.name)).map((p) => [p.id, p.name]);
    setOptions($('#result-player'), [['', 'Все игроки'], ...players]);
    const known = new Set(state.matches.map(matchKey));
    [...drafts.keys()].forEach((id) => { if (!known.has(id)) drafts.delete(id); });

    const focused = focusedInput();
    const map = playerMap(state);
    const changed = render($('#results'), schedule(state, {
      playerId: $('#result-player').value,
      onlyOpen: $('#only-open').checked,
      row: (match) => resultRow(match, map)
    }));
    if (changed && focused) focusScore(focused.id, focused.index);
  }

  function focusedInput() {
    const form = document.activeElement?.closest?.('#results form');
    return form ? { id: form.dataset.match, index: $$('input', form).indexOf(document.activeElement) } : null;
  }

  function focusScore(matchId, index = 0) {
    const form = $$('#results form').find((f) => f.dataset.match === matchId);
    $$('input', form || document.createElement('div'))[Math.max(index, 0)]?.focus();
  }

  const findMatch = (key) => state.matches.find((m) => matchKey(m) === key);

  async function saveScore(form) {
    const inputs = $$('input', form);
    const invalid = inputs.find((i) => !/^\d{1,2}$/.test(i.value.trim()));
    if (invalid) {
      toast('Введите голы обоих игроков: целые числа от 0 до 99.', 'error');
      invalid.focus();
      return;
    }
    const id = form.dataset.match;
    const match = findMatch(id);
    const forms = $$('#results form');
    const next = forms.slice(forms.indexOf(form) + 1).find((f) => !f.classList.contains('is-played'))?.dataset.match;
    const values = inputs.map((i) => i.value);
    const [goals1, goals2] = values.map(Number);

    const data = await act($('button[type="submit"]', form), 'saveResult',
      { matchId: match.id, p1: match.p1, p2: match.p2, goals1, goals2 }, 'Результат сохранён');
    if (!data) return;
    // Если счёт успели изменить во время запроса, черновик остаётся.
    const draft = drafts.get(id);
    if (!draft || draft.join() === values.join()) drafts.delete(id);
    if (state) renderResults();
    // Переходим к следующему матчу, если пользователь за время запроса не ушёл в другое поле.
    const focused = focusedInput();
    if (next && (focused ? focused.id === id : document.activeElement === document.body)) focusScore(next);
  }

  /* ---------- Участники: действия ---------- */

  $('#players').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-do]');
    if (!button) return;
    const player = state.participants.find((p) => p.id === button.closest('tr').dataset.id);
    const { id, name, skill } = player;

    switch (button.dataset.do) {
      case 'rename': {
        const next = await dialog({ title: 'Изменить имя', confirmText: 'Сохранить', input: { label: 'Игровое имя', value: name, maxLength: 24 } });
        if (next && next !== name) act(button, 'renameParticipant', { id, name: next }, 'Имя изменено');
        break;
      }
      case 'skill': {
        const next = await dialog({ title: name, confirmText: 'Сохранить навык', input: { label: 'Навык от 1 до 10', value: skill ?? '', type: 'number', min: 1, max: 10 } });
        if (next && Number(next) !== skill) act(button, 'setSkill', { id, skill: Number(next) }, 'Навык изменён');
        break;
      }
      case 'team':
        changeTeam(button, player);
        break;
      case 'delete':
        if (await dialog({ title: 'Удалить участника?', text: `${name} исчезнет из списка и сможет записаться заново.`, confirmText: 'Удалить', danger: true })) {
          act(button, 'deleteParticipant', { id }, 'Участник удалён');
        }
        break;
    }
  });

  /** Свободный клуб просто выдаётся, занятый — обмен с его владельцем. */
  async function changeTeam(button, player) {
    const keyOf = (club) => `${club.league}|${club.name}`;
    const owners = new Map(state.participants.filter((p) => p.team).map((p) => [keyOf(p.team), p]));
    const options = state.clubs.filter((club) => keyOf(club) !== keyOf(player.team)).map((club) => ({
      club,
      owner: owners.get(keyOf(club)),
      label: `${clubText(club)}, сила ${club.strength}, сумма ${player.skill + club.strength}`
    }));
    const toOptions = (list) => list.map((o) =>
      [keyOf(o.club), o.owner ? `${o.label}. Сейчас у ${o.owner.name}` : o.label]);
    const groups = [
      { label: 'Свободные клубы', options: toOptions(options.filter((o) => !o.owner)) },
      { label: 'Обменяться с участником', options: toOptions(options.filter((o) => o.owner)) }
    ].filter((group) => group.options.length);

    const hasPlayed = state.matches.some((m) => m.played && [m.p1, m.p2].includes(player.id));
    const key = await dialog({
      title: `Сменить команду: ${player.name}`,
      text: `Сейчас: ${clubText(player.team)}, сумма ${player.skill + player.team.strength}. Чем ближе сумма к остальным, тем честнее матчи.` +
        (hasPlayed ? ' Сыгранные матчи сохранят счёт, но в них будет показан новый клуб.' : ''),
      confirmText: 'Сменить команду',
      input: { label: 'Новая команда', groups }
    });
    if (!key) return;
    const { club, owner } = options.find((o) => keyOf(o.club) === key);
    act(button, 'changeTeam', { id: player.id, league: club.league, name: club.name, swapWith: owner?.id ?? null },
      owner ? `${player.name} и ${owner.name} обменялись клубами` : `${player.name}: ${club.name}`);
  }

  $('#add-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('#add-name');
    const data = await act($('button', event.target), 'addParticipant',
      { name: input.value.trim(), skill: Number($('#add-skill').value) }, 'Участник добавлен');
    if (!data) return;
    event.target.reset();
    input.focus();
  });

  /* ---------- Турнир: действия ---------- */

  $('#launch').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-do]');
    if (!button) return;
    const n = state.participants.length;
    const played = state.matches.filter((m) => m.played).length;

    switch (button.dataset.do) {
      case 'start':
        if (await dialog({ title: 'Создать турнир?', text: `Участников: ${n}, матчей: ${(n * (n - 1)) / 2}. Регистрация закроется, и каждому выпадет команда по навыку.`, confirmText: 'Создать турнир' })) {
          act(button, 'startTournament', {}, 'Турнир создан, команды выданы');
        }
        break;
      case 'reset':
        if (await dialog({ title: 'Сбросить матчи?', text: `Сотрутся расписание, результаты (${played}) и выпавшие команды. Участники и навыки останутся, регистрация снова откроется.`, confirmText: 'Сбросить', danger: true })) {
          act(button, 'resetMatches', {}, 'Матчи сброшены, регистрация открыта');
        }
        break;
      case 'new':
        if (await dialog({ title: 'Начать новый турнир?', text: 'Сотрутся все участники, матчи и результаты. Набор клубов останется.', confirmText: 'Стереть и начать', danger: true })) {
          act(button, 'newTournament', {}, 'Можно собирать новый турнир');
        }
        break;
    }
  });

  /* ---------- Результаты: события ---------- */

  $('#results').addEventListener('input', (event) => {
    const form = event.target.closest('form');
    drafts.set(form.dataset.match, $$('input', form).map((i) => i.value));
    form.classList.add('is-dirty');
  });
  $('#results').addEventListener('submit', (event) => {
    event.preventDefault();
    saveScore(event.target);
  });
  $('#results').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-do="clear"]');
    if (!button) return;
    const key = button.closest('form').dataset.match;
    const { id, p1, p2 } = findMatch(key);
    if (await dialog({ title: 'Сбросить результат?', text: 'Матч снова станет несыгранным, таблица пересчитается.', confirmText: 'Сбросить', danger: true })) {
      drafts.delete(key);
      act(button, 'clearResult', { matchId: id, p1, p2 }, 'Результат сброшен');
    }
  });
  $('#result-player').addEventListener('change', () => state && renderResults());
  $('#only-open').addEventListener('change', () => state && renderResults());

  /* ---------- Вкладки, поиск, вход ---------- */

  const tabs = $$('[role="tab"]');
  function selectTab(tab) {
    tabs.forEach((t) => {
      const active = t === tab;
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
      $(`#${t.getAttribute('aria-controls')}`).hidden = !active;
    });
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      const next = tabs[(index + step + tabs.length) % tabs.length];
      selectTab(next);
      next.focus();
    });
  });

  $('#search').addEventListener('input', () => state && renderPlayers());
  $('#league').addEventListener('change', () => state && renderPlayers());
  $('#refresh').addEventListener('click', (event) => act(event.currentTarget, 'state', {}, 'Данные обновлены'));
  $('#logout').addEventListener('click', () => showLogin());

  $('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('#login-error').textContent = '';
    try {
      const data = await withBusy($('button', event.target), () => FC27.api.login($('#password').value));
      if (!data) return;
      session.set(KEY_TOKEN, data.token);
      $('#password').value = '';
      openDashboard(data.state);
    } catch (error) {
      $('#login-error').textContent = error.message;
    }
  });

  // Фоновое обновление: новые участники появляются сами, введённый счёт сохраняется в черновиках.
  setInterval(() => {
    if (!document.hidden && state && !$('dialog[open]') && !$('.is-busy')) request('state').catch(() => {});
  }, POLL_MS);

  if (session.get(KEY_TOKEN)) {
    request('state').catch((error) => { if (error.code !== 'UNAUTHORIZED') showLogin(error.message); });
  }
})();
