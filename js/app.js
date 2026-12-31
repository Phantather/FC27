/**
 * app.js — публичный сайт: регистрация, жеребьёвка, участники, таблица, расписание, Лига чемпионов.
 */
(() => {
  const { $, $$, esc, plural, crest, toast, dialog, withBusy, local, randomToken, reducedMotion, render } = FC27.utils;
  const { leagueTag, clubText, isStarted, stageTitle, cupOf, playerMap, latestMatch, standingsTable, overview, schedule, fixture, podium, emptyState } = FC27.tournament;

  const POLL_MS = 15000;
  const KEY_TOKEN = 'fc27.clientToken';
  const KEY_ID = 'fc27.participantId';

  let state = null;
  let requestSeq = 0; // ответ, начатый до регистрации, не должен затереть её результат
  let busy = false; // идёт регистрация или показ жеребьёвки: фоновые ответы не перерисовывают страницу
  const filters = { league: 'all', cup: 'all' };
  let celebrated = 0; // сколько пьедесталов уже показано

  /* ---------- Данные ---------- */

  function setState(next) {
    state = next;
    renderAll();
  }

  /** Если турнир запустили, пока страница открыта, сначала показываем, как выпадает команда. */
  async function receive(next) {
    const player = next.participants?.find((p) => p.id === local.get(KEY_ID));
    const justStarted = state?.phase === 'registration' && next.phase !== 'registration';
    if (justStarted && player?.team) {
      busy = true;
      try {
        await playDraw(player, next.clubs);
      } finally {
        busy = false;
      }
    }
    setState(next);
  }

  async function refresh() {
    if (busy) return;
    const seq = ++requestSeq;
    try {
      const next = await FC27.api.getState();
      if (!busy && seq === requestSeq) await receive(next);
      showNotice('');
    } catch (error) {
      showNotice(error.message);
      if (!state) {
        render($('#panel'), `<div class="panel"><h2>Нет данных</h2><p>${esc(error.message)}</p>
          <button class="btn btn--primary" data-action="retry">Повторить</button></div>`);
      }
    }
  }

  function showNotice(text) {
    const box = $('#notice');
    box.hidden = !text || !state;
    box.textContent = text;
  }

  const me = () => state?.participants?.find((p) => p.id === local.get(KEY_ID)) || null;

  /* ---------- Главная ---------- */

  function renderAll() {
    document.title = state.title;
    render($('#title'), state.title.split(/\s+/).map((w) => `<span>${esc(w)}</span>`).join(' '));
    if (state.phase === 'setup') {
      render($('#panel'), `<div class="panel"><h2>Таблица не настроена</h2>
        <p>Администратору нужно открыть Google Таблицу и выбрать в меню FC27 пункт «Настроить таблицы».</p></div>`);
      return;
    }

    const { participants, places, phase } = state;
    const count = participants.length;
    $('#count-players').textContent = count;
    $('#count-players-label').textContent = plural(count, 'участник', 'участника', 'участников');
    const left = [...state.matches, ...(state.cup?.matches || [])].filter((m) => !m.played).length;
    const second = isStarted(state) ? left : places;
    $('#count-second').textContent = second;
    $('#count-second-label').textContent = isStarted(state)
      ? `${plural(second, 'матч', 'матча', 'матчей')} осталось`
      : plural(second, 'свободное место', 'свободных места', 'свободных мест');

    renderLatest();
    renderPanel();
    renderPots();
    renderWinners();
    renderPlayers();
    renderMatches('league');
    render($('#standings'), standingsTable(state, me()?.id));
    renderCup();
    $('[data-nav="register"]').textContent = !me() ? 'Регистрация' : phase === 'registration' ? 'Моя заявка' : 'Моя команда';
  }

  function renderLatest() {
    const cup = cupOf(state);
    const cupMatch = cup && latestMatch(cup);
    const leagueMatch = latestMatch(state);
    // Показываем тот из двух турниров, где счёт ввели позже.
    const isCup = Boolean(cupMatch) && (Date.parse(cupMatch.playedAt) || 0) >= (Date.parse(leagueMatch?.playedAt) || 0);
    const match = isCup ? cupMatch : leagueMatch;
    const box = $('#latest');
    box.hidden = !match;
    render(box, match ? `<h2>Последний матч${isCup ? ' Лиги чемпионов' : ''}, ${esc(stageTitle(match).toLowerCase())}</h2>${fixture(match, playerMap(state), { meId: me()?.id })}` : '');
  }

  function renderPanel() {
    const player = me();
    const { phase, places } = state;
    let html;

    if (player?.team) {
      html = playerCard(player) + nextMatch(player) + nextCupMatch(player);
    } else if (player) {
      html = `<div class="panel"><h2>${esc(player.name)}, вы в списке</h2>
        <p>${player.skill ? `Ваш навык: ${player.skill}. ` : ''}Команда выпадет здесь, когда администратор запустит турнир.
          Страницу можно закрыть и открыть позже.</p></div>`;
    } else if (phase !== 'registration') {
      html = `<div class="panel"><h2>${phase === 'finished' ? 'Турнир завершён' : 'Турнир уже идёт'}</h2>
        <p>Регистрация закрыта. Результаты смотрите в таблице и расписании.</p>
        <div class="row"><a class="btn btn--primary" href="#table">Таблица</a><a class="btn btn--ghost" href="#matches">Матчи</a></div></div>`;
    } else if (!places) {
      html = '<div class="panel"><h2>Мест больше нет</h2><p>Место появится, если администратор добавит клубы или кто-то откажется от участия.</p></div>';
    } else {
      html = `<form class="panel" id="register-form">
        <h2>Регистрация</h2>
        <p>Честно оцените свой навык: его увидят все. При запуске турнира клубы уравняют силы: чем ниже навык, тем сильнее клуб.</p>
        <label class="field"><span>Игровое имя</span>
          <input id="name" name="name" minlength="2" maxlength="24" autocomplete="nickname" placeholder="Например, Akula_77" required aria-describedby="form-error"></label>
        <fieldset class="skill">
          <legend>Ваш навык</legend>
          <div class="skill__levels">${Array.from({ length: 10 }, (_, i) =>
            `<label><input type="radio" name="skill" value="${i + 1}" required><span>${i + 1}</span></label>`).join('')}</div>
          <div class="skill__ends"><span>1, новичок</span><span>10, профи</span></div>
        </fieldset>
        <p class="field-error" id="form-error" role="alert"></p>
        <button class="btn btn--primary btn--wide" type="submit">Участвовать</button>
      </form>`;
    }
    render($('#panel'), html);
  }

  const playerCard = ({ name, skill, team }) => `
    <article class="card" data-league="${esc(team.league)}">
      <div class="card__crest">${crest(team, 'xl')}</div>
      <div class="card__body">
        <p class="card__league">${esc(team.league)}</p>
        <h2 class="card__team">${esc(team.name)}</h2>
        ${team.inGame ? `<p>В FC 27 клуб называется ${esc(team.inGame)}</p>` : ''}
        <p class="card__name">${esc(name)}</p>
        <p>Навык ${skill} + сила клуба ${team.strength} = ${skill + team.strength}</p>
      </div>
    </article>`;

  function nextMatch(player) {
    const left = state.matches
      .filter((m) => !m.played && (m.p1 === player.id || m.p2 === player.id))
      .sort((a, b) => a.round - b.round);
    if (!left.length) return `<p class="note">${state.cup ? 'Лига: все' : 'Все'} ваши матчи сыграны.</p>`;
    const [match] = left;
    const players = playerMap(state);
    const rival = players.get(match.p1 === player.id ? match.p2 : match.p1);
    return `<div class="next"><h3>Следующий матч, тур ${match.round}</h3>${fixture(match, players)}
      <p class="note">Соперник: ${esc(rival.name)}, ${esc(clubText(rival.team))}. Осталось сыграть: ${left.length}.</p></div>`;
  }

  function nextCupMatch(player) {
    const cup = cupOf(state);
    if (!cup) return '';
    const left = cup.matches
      .filter((m) => !m.played && (m.p1 === player.id || m.p2 === player.id))
      .sort((a, b) => a.round - b.round);
    if (!left.length) {
      const waiting = cup.matches.some((m) => !m.stage && !m.played);
      return `<p class="note">Лига чемпионов: ${waiting ? 'ваши матчи в группе сыграны, ждём остальных.' : 'все ваши матчи сыграны.'}</p>`;
    }
    const [match] = left;
    const players = playerMap(cup);
    const rival = players.get(match.p1 === player.id ? match.p2 : match.p1);
    return `<div class="next"><h3>Лига чемпионов, ${esc(stageTitle(match).toLowerCase())}</h3>${fixture(match, players)}
      <p class="note">${rival ? `Соперник: ${esc(rival.name)}, ${esc(clubText(rival.team))}.` : 'Соперник ещё не определился.'}</p></div>`;
  }

  /** После запуска яркими остаются только клубы, доставшиеся участникам. */
  function renderPots() {
    const { clubs, leagues, participants } = state;
    const started = isStarted(state);
    const owned = new Set(participants.filter((p) => p.team).map((p) => `${p.team.league}|${p.team.name}`));
    const isDim = (c) => started && !owned.has(`${c.league}|${c.name}`);

    $('#pots-note').textContent = started
      ? 'Яркие клубы достались участникам, тусклые никому не выпали.'
      : 'Число под эмблемой показывает силу клуба: чем больше, тем сильнее, максимум 10.';
    render($('#pots'), leagues.filter((l) => l.count).map(({ league }) => {
      const list = clubs.filter((c) => c.league === league);
      return `<div class="pot" data-league="${esc(league)}">
        <h3>${esc(league)}<span>${list.length} ${plural(list.length, 'клуб', 'клуба', 'клубов')}</span></h3>
        <ul>${list.map((c) => `<li class="${isDim(c) ? 'is-dim' : ''}" title="${esc(clubText(c))}, сила ${c.strength}">
          ${crest(c, 'm')}<span class="sr-only">${esc(c.name)}, сила </span><b>${c.strength}</b></li>`).join('')}</ul>
      </div>`;
    }).join(''));
  }

  function renderWinners() {
    const box = $('#winners');
    const cup = cupOf(state);
    const cupHtml = cup ? podium(cup) : '';
    const leagueHtml = podium(state);
    const html = [
      cupHtml && `<h2 class="winners__title">Победители Лиги чемпионов</h2>${cupHtml}`,
      leagueHtml && `<h2 class="winners__title">Победители ${cup ? 'лиги' : 'турнира'}</h2>${leagueHtml}`
    ].filter(Boolean).join('');
    const shown = Number(Boolean(cupHtml)) + Number(Boolean(leagueHtml));
    box.hidden = !html;
    $('#hero').classList.toggle('hero--after', Boolean(html));
    render(box, html);
    if (shown > celebrated) confetti(box);
    celebrated = shown;
  }

  /** Короткий залп конфетти в цветах медалей. */
  function confetti(host) {
    if (reducedMotion()) return;
    const colors = ['#ecf02b', '#ffc93c', '#f3f5f1', '#5ab6ff', '#ff5d6c'];
    const layer = document.createElement('div');
    layer.className = 'confetti';
    layer.setAttribute('aria-hidden', 'true');
    host.append(layer);
    const animations = Array.from({ length: 90 }, (_, i) => {
      const piece = document.createElement('i');
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      layer.append(piece);
      return piece.animate([
        { transform: 'translateY(-20px) rotate(0)', opacity: 1 },
        { transform: `translate(${Math.random() * 160 - 80}px, 680px) rotate(${Math.random() * 1080}deg)`, opacity: 0 }
      ], { duration: 2400 + Math.random() * 2200, delay: Math.random() * 900, easing: 'cubic-bezier(.2,.5,.6,1)', fill: 'both' }).finished;
    });
    Promise.allSettled(animations).then(() => layer.remove());
  }

  /* ---------- Участники и матчи ---------- */

  function renderPlayers() {
    const query = $('#player-search').value.trim().toLowerCase();
    const list = state.participants.filter((p) =>
      `${p.name} ${p.team?.name || ''}`.toLowerCase().includes(query));
    let html;
    if (!state.participants.length) html = emptyState('Пока никто не зарегистрировался', 'Станьте первым участником турнира.');
    else if (!list.length) html = emptyState('Никого не нашли', 'Попробуйте другое имя или название клуба.');
    else {
      html = `<ul class="players">${list.map((p) => `
        <li class="player ${p.id === me()?.id ? 'is-me' : ''}" data-league="${esc(p.team?.league || '')}">
          ${p.team ? crest(p.team, 'm') : `<span class="level" aria-hidden="true">${p.skill ?? '?'}</span>`}
          <span class="player__text"><b>${esc(p.name)}</b><span>${p.team ? esc(clubText(p.team)) : ''}</span>
            <span>${p.team ? `Навык ${p.skill} + сила ${p.team.strength} = ${p.skill + p.team.strength}`
              : p.skill ? `Навык ${p.skill}` : 'Навык не указан'}</span></span>
          ${p.team ? leagueTag(p.team) : ''}
        </li>`).join('')}</ul>`;
    }
    render($('#players'), html);
  }

  /** kind: league — раздел «Матчи», cup — матчи в разделе «Лига чемпионов». */
  function renderMatches(kind) {
    const data = kind === 'cup' ? cupOf(state) : state;
    const mine = me();
    const box = $(kind === 'cup' ? '#cup-filter' : '#match-filter');
    $('[data-filter="mine"]', box).hidden = !mine;
    if (filters[kind] === 'mine' && !mine) filters[kind] = 'all';
    box.hidden = !isStarted(data);
    $$('button', box).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === filters[kind])));
    render($(kind === 'cup' ? '#cup-schedule' : '#schedule'), schedule(data, {
      meId: mine?.id,
      playerId: filters[kind] === 'mine' ? mine.id : '',
      onlyOpen: filters[kind] === 'open'
    }));
  }

  function renderCup() {
    const cup = cupOf(state);
    $('[data-nav="cup"]').hidden = !cup;
    $('#cup-matches').hidden = !cup;
    render($('#cup-overview'), cup ? overview(cup, me()?.id)
      : emptyState('Лига чемпионов ещё не началась', 'Она появится, когда администратор её запустит.'));
    if (cup) renderMatches('cup');
  }

  /* ---------- Регистрация и жеребьёвка ---------- */

  function clientToken() {
    let token = local.get(KEY_TOKEN);
    if (!token) {
      token = randomToken();
      local.set(KEY_TOKEN, token); // сохраняем до запроса: повтор после обрыва не создаст вторую запись
    }
    return token;
  }

  async function register(form) {
    if (busy) return;
    busy = true;
    const error = $('#form-error');
    error.textContent = '';
    try {
      const { name, skill } = Object.fromEntries(new FormData(form));
      const result = await withBusy($('button', form), () => FC27.api.register(name.trim(), Number(skill), clientToken()));
      const { status, participant } = result;
      if (status === 'name_taken') {
        const isMe = await dialog({
          title: `Имя ${participant.name} уже в списке`,
          text: `${participant.skill ? `Навык этого участника: ${participant.skill}. ` : ''}Если это не вы, вернитесь и добавьте к имени фамилию.`,
          confirmText: 'Это я',
          cancelText: 'Это не я'
        });
        if (!isMe) return;
      }
      if (status === 'mine') toast('Вы уже записаны с этого устройства.');
      local.set(KEY_ID, participant.id);
      requestSeq++;
      setState(result.state);
    } catch (problem) {
      error.textContent = problem.message;
      if (['NO_PLACES', 'TOURNAMENT_ACTIVE'].includes(problem.code)) {
        toast(problem.message, 'error');
        FC27.api.getState().then(setState, () => {});
      }
    } finally {
      busy = false;
    }
  }

  /** Лента клубов прокручивается и останавливается на том, который уже назначил сервер. */
  async function playDraw(player, clubs) {
    const box = $('#draw');
    const { team } = player;
    const result = `<div class="draw__result" data-league="${esc(team.league)}">
        ${playerCard(player)}
        <button class="btn btn--primary btn--wide" data-close>Отлично, играем</button>
      </div>`;

    const closed = new Promise((resolve) => box.addEventListener('close', resolve, { once: true }));
    const showResult = () => {
      box.innerHTML = result;
      $('[data-close]', box).addEventListener('click', () => box.close());
      $('[data-close]', box).focus();
    };

    if (reducedMotion() || !clubs.length) {
      showResult();
      box.showModal();
      return closed;
    }

    const TARGET = 34;
    const strip = Array.from({ length: TARGET + 6 }, (_, i) =>
      i === TARGET ? team : clubs[Math.floor(Math.random() * clubs.length)]);
    box.innerHTML = `<div class="draw__stage">
        <p class="draw__title" role="status">Выбираем клуб для игрока ${esc(player.name)}</p>
        <div class="reel"><div class="reel__track">${strip.map((c) =>
          `<div class="reel__item" data-league="${esc(c.league)}">${crest(c, 'l')}</div>`).join('')}</div></div>
        <button class="btn btn--ghost" data-skip>Пропустить</button>
      </div>`;
    $$('img', box).forEach((img) => { img.loading = 'eager'; });
    box.showModal();

    const track = $('.reel__track', box);
    const target = track.children[TARGET];
    const offset = target.offsetLeft + target.offsetWidth / 2 - $('.reel', box).clientWidth / 2;
    const spin = track.animate(
      [{ transform: 'translateX(0)' }, { transform: `translateX(${-offset}px)` }],
      { duration: 4600, easing: 'cubic-bezier(.12,.72,.08,1)', fill: 'forwards' });
    $('[data-skip]', box).addEventListener('click', () => spin.finish());
    box.addEventListener('close', () => spin.cancel(), { once: true });

    try {
      await spin.finished;
      target.classList.add('is-picked');
      await new Promise((resolve) => setTimeout(resolve, 650));
      if (box.open) showResult();
    } catch {
      // Диалог закрыли клавишей Esc во время анимации — карточка останется на главной.
    }
    return closed;
  }

  /* ---------- Навигация и события ---------- */

  function route() {
    const hash = location.hash.slice(1);
    const known = ['home', 'register', 'players', 'table', 'matches', 'cup'];
    const target = known.includes(hash) ? hash : 'home';
    const view = target === 'register' ? 'home' : target;
    $$('[data-view]').forEach((section) => { section.hidden = section.dataset.view !== view; });
    $$('[data-nav]').forEach((link) => {
      if (link.dataset.nav === target) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (target === 'register') {
      $('#panel').scrollIntoView({ block: 'center' });
      $('#name')?.focus({ preventScroll: true });
    } else {
      window.scrollTo(0, 0);
    }
  }

  window.addEventListener('hashchange', route);
  $('.skip').addEventListener('click', (event) => {
    event.preventDefault();
    $('#main').focus();
  });
  $('#player-search').addEventListener('input', () => state?.participants && renderPlayers());
  [['#match-filter', 'league'], ['#cup-filter', 'cup']].forEach(([selector, kind]) => {
    $(selector).addEventListener('click', (event) => {
      const button = event.target.closest('[data-filter]');
      if (!button || !state?.participants) return;
      filters[kind] = button.dataset.filter;
      renderMatches(kind);
    });
  });

  $('#panel').addEventListener('submit', (event) => {
    event.preventDefault();
    register(event.target);
  });
  $('#panel').addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="retry"]');
    if (button) withBusy(button, refresh);
  });

  setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  route();
  refresh();
})();
