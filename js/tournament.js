/**
 * tournament.js — отображение турнира: таблица, расписание, призёры.
 * Используется и на сайте, и в админ-панели. Очки и места считает сервер (Code.gs).
 */
window.FC27 = window.FC27 || {};

FC27.tournament = (() => {
  const { esc, plural, crest } = FC27.utils;

  const leagueTag = (team) => `<span class="league" data-league="${esc(team.league)}">${esc(team.league)}</span>`;

  /** «Inter (в игре: Lombardia FC)» — для клубов без лицензии. */
  const clubText = (team) => team ? team.name + (team.inGame ? ` (в игре: ${team.inGame})` : '') : '';

  const isStarted = (state) => state.matches.length > 0;

  /** id → { name, team }. Строки таблицы добавлены на случай удалённых вручную участников. */
  function playerMap(state) {
    const map = new Map(state.standings.map((row) => [row.id, row]));
    state.participants.forEach((p) => map.set(p.id, p));
    return map;
  }

  function rounds(state) {
    const byRound = new Map();
    state.matches.forEach((match) => {
      if (!byRound.has(match.round)) byRound.set(match.round, []);
      byRound.get(match.round).push(match);
    });
    return [...byRound].sort((a, b) => a[0] - b[0]).map(([number, matches]) => {
      const busy = new Set(matches.flatMap((m) => [m.p1, m.p2]));
      const bye = state.standings.filter((row) => !busy.has(row.id));
      return { number, matches, bye, played: matches.filter((m) => m.played).length };
    });
  }

  /**
   * Матч, счёт которого появился последним, или null.
   * У результатов, введённых до появления колонки «Сыгран», времени нет:
   * они уступают остальным, а между собой сравниваются по порядку в расписании.
   */
  function latestMatch(state) {
    const time = (match) => Date.parse(match.playedAt) || 0;
    return state.matches.filter((m) => m.played)
      .reduce((last, m) => (!last || time(m) >= time(last) ? m : last), null);
  }

  /* ---------- Таблица ---------- */

  const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

  function standingsTable(state, meId = null) {
    if (!isStarted(state)) {
      return emptyState('Таблица появится после запуска турнира', 'Администратор запустит турнир, когда соберутся все участники.');
    }
    const finished = state.phase === 'finished';
    const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
    const rows = state.standings.map((row) => `
      <tr class="${row.id === meId ? 'is-me' : ''} ${finished && row.place <= 3 ? `is-medal is-medal--${row.place}` : ''}">
        <td class="num place">${finished && medals[row.place] ? `<span aria-hidden="true">${medals[row.place]}</span><span class="sr-only">${row.place}</span>` : row.place}</td>
        <th scope="row"><span class="who">${crest(row.team, 's')}<span class="who__text"><b>${esc(row.name)}</b><small>${esc(row.team?.name || '')}</small></span></span></th>
        <td class="num">${row.played}</td>
        <td class="num opt">${row.won}</td>
        <td class="num opt">${row.drawn}</td>
        <td class="num opt">${row.lost}</td>
        <td class="num opt">${row.goalsFor}</td>
        <td class="num opt">${row.goalsAgainst}</td>
        <td class="num">${signed(row.goalDiff)}</td>
        <td class="num pts">${row.points}</td>
      </tr>`).join('');
    const left = state.matches.filter((m) => !m.played).length;
    const note = finished ? 'Итоговая таблица'
      : `Предварительные места. ${plural(left, 'Остался', 'Осталось', 'Осталось')} ${left} ${plural(left, 'матч', 'матча', 'матчей')}`;
    return `
      <p class="note">${note}</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Турнирная таблица">
        <table class="table standings">
          <thead><tr>
            <th scope="col" class="num">#</th><th scope="col">Игрок</th>
            <th scope="col" class="num"><abbr title="Игры">И</abbr></th>
            <th scope="col" class="num opt"><abbr title="Победы">В</abbr></th>
            <th scope="col" class="num opt"><abbr title="Ничьи">Н</abbr></th>
            <th scope="col" class="num opt"><abbr title="Поражения">П</abbr></th>
            <th scope="col" class="num opt"><abbr title="Забитые голы">ЗГ</abbr></th>
            <th scope="col" class="num opt"><abbr title="Пропущенные голы">ПГ</abbr></th>
            <th scope="col" class="num"><abbr title="Разница голов">РГ</abbr></th>
            <th scope="col" class="num"><abbr title="Очки">О</abbr></th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="note note--small">Победа — 3 очка, ничья — 1. При равенстве очков: разница мячей, забитые мячи, затем личные встречи. Если равно всё, место делится.</p>`;
  }

  /* ---------- Расписание ---------- */

  function side(player, position, winner) {
    return `<div class="side side--${position} ${winner ? 'is-winner' : ''}">
      <span class="side__text"><b>${esc(player?.name)}</b><small>${esc(player?.team?.name || '')}</small></span>
      ${crest(player?.team, 's')}
    </div>`;
  }

  function fixture(match, players, { center = null, actions = '', meId = null } = {}) {
    const mine = meId && (match.p1 === meId || match.p2 === meId);
    const score = center ?? (match.played
      ? `<div class="score">${match.goals1}<i>:</i>${match.goals2}</div>`
      : '<div class="score score--pending">VS</div>');
    return `<div class="fixture ${mine ? 'is-me' : ''}">
      ${side(players.get(match.p1), 'left', match.played && match.goals1 > match.goals2)}
      ${score}
      ${side(players.get(match.p2), 'right', match.played && match.goals2 > match.goals1)}
      ${actions}
    </div>`;
  }

  /**
   * playerId — показать только матчи игрока; onlyOpen — только несыгранные;
   * row(match, players) — своя разметка строки (для админки).
   */
  function schedule(state, { meId = null, playerId = '', onlyOpen = false, row = null } = {}) {
    if (!isStarted(state)) {
      return emptyState('Расписания пока нет', 'Оно появится, как только администратор запустит турнир.');
    }
    const players = playerMap(state);
    const draw = row || ((match) => fixture(match, players, { meId }));
    const html = rounds(state).map((round) => {
      const matches = round.matches.filter((m) =>
        (!playerId || m.p1 === playerId || m.p2 === playerId) && (!onlyOpen || !m.played));
      const bye = round.bye.filter((p) => !onlyOpen && (!playerId || p.id === playerId));
      if (!matches.length && !bye.length) return '';
      return `<section class="round">
        <h3>Тур ${round.number}<span>${round.played} / ${round.matches.length}</span></h3>
        ${matches.map((m) => draw(m, players)).join('')}
        ${bye.map((p) => `<p class="bye"><b>BYE</b> ${esc(p.name)} пропускает тур</p>`).join('')}
      </section>`;
    }).join('');
    return html ? `<div class="rounds">${html}</div>` : emptyState('Все матчи сыграны', 'Несыгранных матчей не осталось.');
  }

  /* ---------- Призёры ---------- */

  /** Все, у кого место 1, 2 или 3. При дележе места призёров может быть не трое. */
  function podium(state) {
    if (state.phase !== 'finished') return '';
    const steps = {
      1: { medal: '🥇', title: 'Чемпион' },
      2: { medal: '🥈', title: 'Серебряный призёр' },
      3: { medal: '🥉', title: 'Бронзовый призёр' }
    };
    const winners = state.standings.filter((row) => row.place <= 3);
    const classic = winners.map((row) => row.place).join() === '1,2,3';
    const items = winners.map((row) => {
      const { medal, title } = steps[row.place];
      return `<li class="podium__step podium__step--${row.place}">
        <span class="podium__medal" aria-hidden="true">${medal}</span>
        ${crest(row.team, classic && row.place === 1 ? 'xl' : 'l')}
        <span class="podium__title">${row.place} место. ${title}</span>
        <b class="podium__name">${esc(row.name)}</b>
        <span class="podium__team">${esc(row.team?.name || '')}</span>
        <span class="podium__points">${row.points} ${plural(row.points, 'очко', 'очка', 'очков')}, мячи ${row.goalsFor}:${row.goalsAgainst}</span>
      </li>`;
    }).join('');
    return `<ol class="podium ${classic ? '' : 'podium--shared'}">${items}</ol>`;
  }

  const emptyState = (title, text) => `<div class="empty"><b>${esc(title)}</b><p>${esc(text)}</p></div>`;

  return { leagueTag, clubText, isStarted, playerMap, rounds, latestMatch, standingsTable, fixture, schedule, podium, emptyState };
})();
