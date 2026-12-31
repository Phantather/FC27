/**
 * FC27 TOURNAMENT — вся серверная часть (Google Apps Script).
 *
 * Установка: вставьте файл в Code.gs, запустите setup(), задайте пароль в меню
 * таблицы FC27, затем опубликуйте как веб-приложение (подробно — в README.md).
 *
 * Содержание:
 *   1. Настройки и список клубов
 *   2. API, блокировка, пароль и сессии администратора
 *   3. Таблицы: первичная настройка, чтение и запись
 *   4. Участники
 *   5. Клубы и выдача команд
 *   6. Турнир: расписание, запуск, сброс, состояние для сайта
 *   7. Матчи и турнирная таблица
 *   8. Лига чемпионов: группа с ответными матчами и плей-офф
 *
 * Запрос:  POST, тело — JSON { action, token?, ...параметры }
 *          Content-Type: text/plain, чтобы браузер не отправлял CORS preflight,
 *          на который Apps Script отвечать не умеет.
 * Ответ:   { ok: true, data } либо { ok: false, error: { code, message, details } }
 */

/* ==================================================================== */
/* 1. Настройки и список клубов                                         */
/* ==================================================================== */

const TOURNAMENT_NAME = 'FC27 TOURNAMENT';

const LIMITS = {
  NAME_MIN: 2,
  NAME_MAX: 24,
  MAX_GOALS: 99,
  MIN_PLAYERS: 3,
  MAX_PLAYERS: 30, // уже 435 матчей «каждый с каждым»
  MAX_CUP_PLAYERS: 20, // в два круга это уже 380 матчей группы
  CLUBS_PER_LEAGUE: 5,
  PASSWORD_MIN: 8,
  SESSION_HOURS: 12,
  LOGIN_ATTEMPTS: 10,
  LOGIN_LOCK_SECONDS: 600,
  LOCK_WAIT_MS: 25000,
  STATE_CACHE_SECONDS: 5
};

/** key — колонка, без которой строка считается пустой. */
const TABLES = {
  PARTICIPANTS: {
    name: 'Участники',
    key: 'ID',
    headers: ['ID', 'Имя', 'Команда', 'Лига', 'Название в FC 27', 'Регистрация', 'Навык', 'Сила команды'],
    numbers: ['Навык', 'Сила команды'],
    dates: ['Регистрация']
  },
  TEAMS: {
    name: 'Команды',
    key: 'Команда',
    headers: ['Лига', 'Команда', 'Название в FC 27', 'Участвует', 'Сила (1–10)', 'Рейтинг FC 27', 'Логотип'],
    numbers: ['Сила (1–10)', 'Рейтинг FC 27'],
    booleans: ['Участвует']
  },
  MATCHES: {
    name: 'Матчи',
    key: 'Код',
    headers: ['№', 'Тур', 'Игрок 1', 'Команда 1', 'Счёт 1', 'Счёт 2', 'Команда 2', 'Игрок 2', 'Код', 'ID 1', 'ID 2', 'Сыгран'],
    numbers: ['№', 'Тур', 'Счёт 1', 'Счёт 2'],
    dates: ['Сыгран'],
    optional: ['Сыгран'] // в таблицах прошлой версии колонки нет, её добавит setup()
  },
  RESULTS: {
    name: 'Итоги',
    key: 'Игрок',
    headers: ['Место', 'Игрок', 'Команда', 'Игры', 'Победы', 'Ничьи', 'Поражения', 'Забито', 'Пропущено', 'Разница', 'Очки'],
    numbers: ['Место', 'Игры', 'Победы', 'Ничьи', 'Поражения', 'Забито', 'Пропущено', 'Разница', 'Очки']
  }
};

/**
 * Лига чемпионов живёт на своих листах рядом с лигой. Их создаёт её запуск,
 * поэтому setup() о них не знает и заново его выполнять не нужно.
 */
const CUP_TABLES = {
  MATCHES: {
    name: 'ЛЧ Матчи',
    key: 'Код',
    headers: TABLES.MATCHES.headers.concat(['Пенальти 1', 'Пенальти 2']),
    numbers: TABLES.MATCHES.numbers.concat(['Пенальти 1', 'Пенальти 2']),
    dates: ['Сыгран']
  },
  RESULTS: {
    name: 'ЛЧ Группа',
    key: 'Игрок',
    headers: TABLES.RESULTS.headers,
    numbers: TABLES.RESULTS.numbers
  }
};

/** Колонки листа «Участники», которые заполняются при запуске турнира. */
const TEAM_COLUMNS = ['Команда', 'Лига', 'Название в FC 27', 'Сила команды'];

/**
 * Сезон 2026/27: [клуб, лига, рейтинг FC 27, номер логотипа], от сильных к слабым.
 * При равном рейтинге сила одинаковая, а порядок строк решает, кого взять в
 * «N сильнейших» лиги. После setup() рейтинг и состав
 * правятся на листе «Команды».
 */
const CLUBS = [
  ['Paris Saint-Germain', 'Лига 1', 85, 160],
  ['Real Madrid', 'Ла Лига', 85, 86],
  ['Barcelona', 'Ла Лига', 85, 83],
  ['Arsenal', 'АПЛ', 85, 359],
  ['Bayern München', 'Бундеслига', 84, 132],
  ['Manchester City', 'АПЛ', 84, 382],
  ['Liverpool', 'АПЛ', 83, 364],
  ['Atlético Madrid', 'Ла Лига', 83, 1068],
  ['Inter', 'Серия А', 82, 110],
  ['Manchester United', 'АПЛ', 82, 360],
  ['Borussia Dortmund', 'Бундеслига', 81, 124],
  ['Chelsea', 'АПЛ', 81, 363],
  ['Napoli', 'Серия А', 81, 114],
  ['Tottenham Hotspur', 'АПЛ', 81, 367],
  ['Roma', 'Серия А', 80, 104],
  ['Milan', 'Серия А', 80, 103],
  ['Juventus', 'Серия А', 80, 111],
  ['Bayer Leverkusen', 'Бундеслига', 79, 131],
  ['Newcastle United', 'АПЛ', 79, 361],
  ['Athletic Club', 'Ла Лига', 79, 93],
  ['Real Betis', 'Ла Лига', 79, 244],
  ['Villarreal', 'Ла Лига', 79, 102],
  ['Aston Villa', 'АПЛ', 79, 362],
  ['Crystal Palace', 'АПЛ', 79, 384],
  ['Nottingham Forest', 'АПЛ', 79, 393],
  ['RB Leipzig', 'Бундеслига', 79, 11420],
  ['Sunderland', 'АПЛ', 79, 366],
  ['Atalanta', 'Серия А', 79, 105],
  ['Brentford', 'АПЛ', 78, 337],
  ['Real Sociedad', 'Ла Лига', 78, 89],
  ['Como', 'Серия А', 78, 2572],
  ['Bournemouth', 'АПЛ', 78, 349],
  ['Stuttgart', 'Бундеслига', 78, 134],
  ['Everton', 'АПЛ', 78, 368],
  ['Brighton', 'АПЛ', 78, 331],
  ['Celta', 'Ла Лига', 77, 85],
  ['Rennes', 'Лига 1', 77, 169],
  ['Leeds United', 'АПЛ', 77, 357],
  ['Hoffenheim', 'Бундеслига', 77, 7911],
  ['Osasuna', 'Ла Лига', 77, 97],
  ['Rayo Vallecano', 'Ла Лига', 77, 101],
  ['Fulham', 'АПЛ', 77, 370],
  ['Lazio', 'Серия А', 77, 112],
  ['Lyon', 'Лига 1', 77, 167],
  ['Monaco', 'Лига 1', 77, 174],
  ['Lille', 'Лига 1', 76, 166],
  ['Lens', 'Лига 1', 76, 175],
  ['Marseille', 'Лига 1', 76, 176],
  ['Bologna', 'Серия А', 76, 107],
  ['Freiburg', 'Бундеслига', 76, 126],
  ['Valencia', 'Ла Лига', 76, 94],
  ['Alavés', 'Ла Лига', 76, 96],
  ['Ipswich Town', 'АПЛ', 76, 373],
  ['Mainz 05', 'Бундеслига', 76, 2950],
  ['Fiorentina', 'Серия А', 76, 109],
  ['Eintracht Frankfurt', 'Бундеслига', 75, 125],
  ['Deportivo La Coruña', 'Ла Лига', 75, 90],
  ['Paris FC', 'Лига 1', 75, 6851],
  ['Sevilla', 'Ла Лига', 75, 243],
  ['Getafe', 'Ла Лига', 75, 2922],
  ['Torino', 'Серия А', 75, 239],
  ['Borussia Mönchengladbach', 'Бундеслига', 75, 268],
  ['Espanyol', 'Ла Лига', 75, 88],
  ['Nice', 'Лига 1', 75, 2502],
  ['Sassuolo', 'Серия А', 75, 3997],
  ['Augsburg', 'Бундеслига', 74, 3841],
  ['Levante', 'Ла Лига', 74, 1538],
  ['Coventry City', 'АПЛ', 74, 388],
  ['Köln', 'Бундеслига', 74, 122],
  ['Hull City', 'АПЛ', 74, 306],
  ['Werder Bremen', 'Бундеслига', 74, 137],
  ['Union Berlin', 'Бундеслига', 74, 598],
  ['Hamburger SV', 'Бундеслига', 74, 127],
  ['Venezia', 'Серия А', 74, 17530],
  ['Strasbourg', 'Лига 1', 74, 180],
  ['Udinese', 'Серия А', 73, 118],
  ['Genoa', 'Серия А', 73, 3263],
  ['Elche', 'Ла Лига', 73, 3751],
  ['Parma', 'Серия А', 73, 115],
  ['Schalke 04', 'Бундеслига', 73, 133],
  ['Racing Santander', 'Ла Лига', 73, 87],
  ['Cagliari', 'Серия А', 73, 2925],
  ['Monza', 'Серия А', 73, 4007],
  ['Brest', 'Лига 1', 72, 6997],
  ['Málaga', 'Ла Лига', 72, 99],
  ['Angers', 'Лига 1', 72, 7868],
  ['Auxerre', 'Лига 1', 72, 172],
  ['Lorient', 'Лига 1', 72, 273],
  ['Toulouse', 'Лига 1', 72, 179],
  ['Lecce', 'Серия А', 72, 113],
  ['Frosinone', 'Серия А', 71, 4057],
  ['Le Havre', 'Лига 1', 71, 3236],
  ['Elversberg', 'Бундеслига', 70, 10388],
  ['Troyes', 'Лига 1', 70, 170],
  ['Le Mans', 'Лига 1', 70, 2697],
  ['Paderborn', 'Бундеслига', 69, 3307]
];

/** Клубы без лицензии называются в игре иначе. */
const NAMES_IN_GAME = {
  'Atalanta': 'Bergamo Calcio',
  'Inter': 'Lombardia FC',
  'Milan': 'Milano FC'
};

function seedLogoUrl_(logoId) {
  return 'https://a.espncdn.com/combiner/i?img=/i/teamlogos/soccer/500/' + logoId + '.png&w=200&h=200';
}

/* ==================================================================== */
/* 2. API, блокировка, пароль и сессии                                  */
/* ==================================================================== */

/** admin — нужен токен администратора; write — выполняется под LockService и меняет данные. */
function routes_() {
  return {
    'state': { run: getPublicState_ },
    'register': { run: registerParticipant_, write: true },

    'admin.login': { run: adminLogin_ },
    'admin.state': { run: buildAdminState_, admin: true },
    'admin.addParticipant': { run: addParticipant_, admin: true, write: true },
    'admin.renameParticipant': { run: renameParticipant_, admin: true, write: true },
    'admin.setSkill': { run: setSkill_, admin: true, write: true },
    'admin.deleteParticipant': { run: deleteParticipant_, admin: true, write: true },
    'admin.setCounts': { run: setCounts_, admin: true, write: true },
    'admin.setClubs': { run: setClubs_, admin: true, write: true },
    'admin.changeTeam': { run: changeTeam_, admin: true, write: true },
    'admin.startTournament': { run: startTournament_, admin: true, write: true },
    'admin.saveResult': { run: saveResult_, admin: true, write: true },
    'admin.clearResult': { run: clearResult_, admin: true, write: true },
    'admin.startCup': { run: startCup_, admin: true, write: true },
    'admin.saveCupResult': { run: saveCupResult_, admin: true, write: true },
    'admin.clearCupResult': { run: clearCupResult_, admin: true, write: true },
    'admin.resetCup': { run: resetCup_, admin: true, write: true },
    'admin.resetMatches': { run: resetMatches_, admin: true, write: true },
    'admin.newTournament': { run: newTournament_, admin: true, write: true }
  };
}

/** GET отдаёт только публичное состояние — удобно проверить развёртывание в браузере. */
function doGet() {
  return json_(dispatch_({ action: 'state' }));
}

function doPost(e) {
  let request = null;
  try {
    request = JSON.parse(e.postData.contents);
  } catch (err) {
    // request останется null
  }
  return json_(dispatch_(request));
}

function dispatch_(request) {
  try {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw apiError_('BAD_REQUEST', 'Некорректный запрос.');
    }
    const routes = routes_();
    const action = String(request.action);
    if (!Object.prototype.hasOwnProperty.call(routes, action)) {
      throw apiError_('UNKNOWN_ACTION', 'Неизвестное действие.');
    }
    const route = routes[action];
    if (route.admin) requireAdmin_(request.token);
    if (!route.write) return { ok: true, data: route.run(request) };

    // Состояние для ответа собирается под той же блокировкой, что и запись.
    return withLock_(function () {
      const data = route.run(request) || {};
      SpreadsheetApp.flush();
      bumpStateVersion_();
      data.state = route.admin ? buildAdminState_() : buildState_();
      return { ok: true, data: data };
    });
  } catch (err) {
    if (err && err.isApiError) {
      return { ok: false, error: { code: err.code, message: err.message, details: err.details || null } };
    }
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, error: { code: 'INTERNAL', message: 'Внутренняя ошибка сервера. Попробуйте ещё раз.', details: null } };
  }
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function apiError_(code, message, details) {
  const error = new Error(message);
  error.isApiError = true;
  error.code = code;
  error.details = details;
  return error;
}

/** Все операции записи идут строго по одной: чтение, проверка и запись не перемежаются. */
function withLock_(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LIMITS.LOCK_WAIT_MS)) {
    throw apiError_('BUSY', 'Сервер занят, слишком много запросов. Попробуйте через несколько секунд.');
  }
  try {
    return callback();
  } finally {
    SpreadsheetApp.flush(); // данные должны попасть в таблицу до снятия блокировки
    lock.releaseLock();
  }
}

/**
 * Правки прямо в таблице: счёт на листе «Матчи» пересчитывает «Итоги»,
 * отметки и рейтинг на листе «Команды» — силу клубов.
 */
function onEdit(e) {
  const name = e.range.getSheet().getName();
  const recalculate = { 'Матчи': writeResults_, 'ЛЧ Матчи': recalculateCup_, 'Команды': writeStrengths_ }[name];
  if (!recalculate) return;
  withLock_(function () {
    if (name === TABLES.MATCHES.name) stampEditedMatches_(e, readMatches_());
    if (name === CUP_TABLES.MATCHES.name) stampEditedMatches_(e, readCupMatches_());
    recalculate();
    SpreadsheetApp.flush();
    bumpStateVersion_();
  });
}

/* ------------------------------------------------------------------ */
/* Кэш публичного состояния                                            */
/* ------------------------------------------------------------------ */

/**
 * Версия входит в ключ кэша. Если чтение началось до записи, а закончилось после,
 * устаревшие данные попадут под старый ключ и никому не будут показаны.
 */
function bumpStateVersion_() {
  CacheService.getScriptCache().put('state_version', Utilities.getUuid(), 21600);
}

function getPublicState_() {
  if (!isSetUp_()) return { title: TOURNAMENT_NAME, phase: 'setup' };
  const cache = CacheService.getScriptCache();
  let version = cache.get('state_version');
  if (!version) {
    bumpStateVersion_();
    version = cache.get('state_version');
  }
  const key = 'state_' + version;
  const cached = cache.get(key);
  if (cached) return JSON.parse(cached);

  const state = buildState_();
  try {
    cache.put(key, JSON.stringify(state), LIMITS.STATE_CACHE_SECONDS);
  } catch (e) {
    // Больше 100 КБ в кэш не помещается — отдаём без него.
  }
  return state;
}

/* ------------------------------------------------------------------ */
/* Пароль и сессии администратора                                      */
/* ------------------------------------------------------------------ */

/** Пункт меню «Задать пароль администратора». */
function promptAdminPassword() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.prompt('Пароль администратора',
    'Не короче ' + LIMITS.PASSWORD_MIN + ' символов. Старый пароль и открытые сессии перестанут действовать.',
    ui.ButtonSet.OK_CANCEL);
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  try {
    storeAdminPassword_(answer.getResponseText());
    ui.alert('Пароль сохранён.');
  } catch (e) {
    ui.alert(e.message);
  }
}

/** Хранится только хеш с солью; смена секрета отзывает все выданные токены. */
function storeAdminPassword_(password) {
  if (String(password).length < LIMITS.PASSWORD_MIN) {
    throw apiError_('WEAK_PASSWORD', 'Пароль администратора должен быть не короче ' + LIMITS.PASSWORD_MIN + ' символов.');
  }
  const salt = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperties({
    ADMIN_PASSWORD_SALT: salt,
    ADMIN_PASSWORD_HASH: hmac_(String(password), salt),
    ADMIN_SESSION_SECRET: Utilities.getUuid() + Utilities.getUuid()
  });
  CacheService.getScriptCache().remove('login_failures');
}

/** Если пароль задан свойством скрипта ADMIN_PASSWORD, заменяет его хешем. */
function importPlainPassword_() {
  const properties = PropertiesService.getScriptProperties();
  const plain = properties.getProperty('ADMIN_PASSWORD');
  if (!plain) return;
  storeAdminPassword_(plain);
  properties.deleteProperty('ADMIN_PASSWORD');
}

function adminLogin_(request) {
  importPlainPassword_();
  const properties = PropertiesService.getScriptProperties();
  const hash = properties.getProperty('ADMIN_PASSWORD_HASH');
  if (!hash) {
    throw apiError_('NOT_CONFIGURED', 'Пароль администратора ещё не задан. Откройте таблицу: меню FC27 → «Задать пароль администратора».');
  }

  const cache = CacheService.getScriptCache();
  const failures = Number(cache.get('login_failures')) || 0;
  if (failures >= LIMITS.LOGIN_ATTEMPTS) {
    throw apiError_('LOCKED', 'Слишком много неверных попыток. Вход закрыт на 10 минут.');
  }
  const password = typeof request.password === 'string' ? request.password : '';
  if (hmac_(password, properties.getProperty('ADMIN_PASSWORD_SALT')) !== hash) {
    cache.put('login_failures', String(failures + 1), LIMITS.LOGIN_LOCK_SECONDS);
    Utilities.sleep(1500); // замедляет подбор
    throw apiError_('WRONG_PASSWORD', 'Неверный пароль.');
  }

  cache.remove('login_failures');
  const expires = Date.now() + LIMITS.SESSION_HOURS * 3600 * 1000;
  const payload = expires + '.' + Utilities.getUuid();
  return {
    token: payload + '.' + hmac_(payload, properties.getProperty('ADMIN_SESSION_SECRET')),
    state: buildAdminState_()
  };
}

function requireAdmin_(token) {
  const secret = PropertiesService.getScriptProperties().getProperty('ADMIN_SESSION_SECRET');
  const parts = typeof token === 'string' ? token.split('.') : [];
  const valid = secret && parts.length === 3 &&
    hmac_(parts[0] + '.' + parts[1], secret) === parts[2] &&
    Number(parts[0]) > Date.now();
  if (!valid) throw apiError_('UNAUTHORIZED', 'Войдите в панель администратора.');
}

function hmac_(value, key) {
  return toHex_(Utilities.computeHmacSha256Signature(value, key, Utilities.Charset.UTF_8));
}

function sha256_(value) {
  return toHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8));
}

function toHex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/* ==================================================================== */
/* 3. Таблицы                                                           */
/* ==================================================================== */

/* ------------------------------------------------------------------ */
/* Первичная настройка                                                 */
/* ------------------------------------------------------------------ */

/** Меню «FC27» в таблице. */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('FC27')
    .addItem('1. Настроить таблицы', 'setup')
    .addItem('2. Задать пароль администратора', 'promptAdminPassword')
    .addSeparator()
    .addItem('Играть топ-5 клубами каждой лиги', 'useTopClubs')
    .addItem('Играть всеми клубами', 'useAllClubs')
    .addToUi();
}

/**
 * Создаёт недостающие листы и колонки, заполняет лист «Команды».
 * Безопасно запускать повторно: участники, матчи и отметки клубов не меняются.
 */
function setup() {
  return withLock_(function () {
    const spreadsheet = getSpreadsheet_();
    PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', spreadsheet.getId());

    Object.keys(TABLES).forEach(function (key) {
      ensureSheet_(spreadsheet, TABLES[key]);
    });
    SpreadsheetApp.flush();

    const teams = readTable_(TABLES.TEAMS);
    if (teams.rows.length === 0) {
      appendRows_(teams, CLUBS.map(function (club) {
        return {
          'Лига': club[1],
          'Команда': club[0],
          'Название в FC 27': NAMES_IN_GAME[club[0]] || '',
          'Участвует': false,
          'Сила (1–10)': '',
          'Рейтинг FC 27': club[2],
          'Логотип': seedLogoUrl_(club[3])
        };
      }));
      teams.sheet.getRange(2, teams.columns['Участвует'], CLUBS.length, 1).insertCheckboxes();
      SpreadsheetApp.flush();
      selectTopClubs_(function () { return LIMITS.CLUBS_PER_LEAGUE; });
    } else {
      // Таблица прошлой версии: логотипов в ней ещё нет.
      updateAllRows_(teams, ['Логотип'], function (row) {
        const known = CLUBS.filter(function (c) { return c[0] === row['Команда'] && c[1] === row['Лига']; })[0];
        return { 'Логотип': row['Логотип'] || (known ? seedLogoUrl_(known[3]) : '') };
      });
      SpreadsheetApp.flush();
      writeStrengths_();
    }

    SpreadsheetApp.flush();
    bumpStateVersion_();
    const message = 'Листы «Участники», «Команды», «Матчи» и «Итоги» настроены.';
    console.log(message);
    spreadsheet.toast(message, 'FC27');
  });
}

function ensureSheet_(spreadsheet, def) {
  const sheet = spreadsheet.getSheetByName(def.name) || spreadsheet.insertSheet(def.name);
  const width = sheet.getLastColumn();
  const existing = width
    ? sheet.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); })
    : [];
  const missing = def.headers.filter(function (h) { return existing.indexOf(h) === -1; });

  if (missing.length) {
    const needed = width + missing.length;
    if (sheet.getMaxColumns() < needed) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), needed - sheet.getMaxColumns());
    }
    sheet.getRange(1, width + 1, 1, missing.length).setValues([missing]);
  }
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, width + missing.length)
    .setFontWeight('bold').setBackground('#14181b').setFontColor('#ecf02b');

  const columns = readTable_(def).columns;
  def.headers.forEach(function (h) {
    sheet.getRange(2, columns[h], sheet.getMaxRows() - 1, 1).setNumberFormat(columnFormat_(def, h));
  });
}

/** Текстовый формат не даёт Sheets превратить ник «007» в число, а «1-2» — в дату. */
function columnFormat_(def, header) {
  if ((def.dates || []).indexOf(header) !== -1) return 'yyyy-mm-dd hh:mm:ss';
  if ((def.numbers || []).indexOf(header) !== -1) return '0';
  if ((def.booleans || []).indexOf(header) !== -1) return 'General';
  return '@';
}

/* ------------------------------------------------------------------ */
/* Доступ к таблицам                                                   */
/* ------------------------------------------------------------------ */

function getSpreadsheet_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw apiError_('NOT_CONFIGURED', 'Таблица не подключена. Запустите функцию setup().');
  return SpreadsheetApp.openById(id);
}

/** Читает лист в объекты. Колонки ищутся по заголовкам, поэтому их порядок не важен. */
function readTable_(def) {
  const sheet = getSpreadsheet_().getSheetByName(def.name);
  if (!sheet) throw apiError_('NOT_CONFIGURED', 'Нет листа «' + def.name + '». Запустите функцию setup().');

  const values = sheet.getDataRange().getValues();
  const headerRow = values[0].map(function (h) { return String(h).trim(); });
  const columns = {};
  def.headers.forEach(function (h) {
    const index = headerRow.indexOf(h);
    if (index === -1 && (def.optional || []).indexOf(h) !== -1) return;
    if (index === -1) {
      throw apiError_('NOT_CONFIGURED', 'В листе «' + def.name + '» нет колонки ' + h + '. Запустите функцию setup().');
    }
    columns[h] = index + 1;
  });

  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const row = { _row: i + 1 };
    let empty = true;
    def.headers.forEach(function (h) {
      const value = columns[h] ? values[i][columns[h] - 1] : '';
      row[h] = typeof value === 'string' ? value.trim() : value;
      if (row[h] !== '' && row[h] !== false) empty = false;
    });
    const hasKey = def.key ? row[def.key] !== '' : !empty;
    if (hasKey) rows.push(row);
  }
  return { def: def, sheet: sheet, columns: columns, rows: rows };
}

function ensureRows_(sheet, lastRow) {
  const max = sheet.getMaxRows();
  if (max < lastRow) sheet.insertRowsAfter(max, lastRow - max);
}

function appendRows_(table, objects) {
  if (!objects.length) return;
  const sheet = table.sheet;
  const start = sheet.getLastRow() + 1;
  ensureRows_(sheet, start + objects.length - 1);
  table.def.headers.forEach(function (h) {
    if (!table.columns[h]) return;
    sheet.getRange(start, table.columns[h], objects.length, 1)
      .setNumberFormat(columnFormat_(table.def, h))
      .setValues(objects.map(function (o) { return [o[h]]; }));
  });
}

function updateRow_(table, row, patch) {
  Object.keys(patch).forEach(function (h) {
    table.sheet.getRange(row._row, table.columns[h]).setValue(patch[h]);
    row[h] = patch[h];
  });
}

/** Меняет колонки headers сразу во всех строках: одна запись на колонку вместо записи на ячейку. */
function updateAllRows_(table, headers, patchFor) {
  if (!table.rows.length) return;
  const last = table.rows[table.rows.length - 1]._row;
  const patches = table.rows.map(patchFor);
  headers.forEach(function (h) {
    const range = table.sheet.getRange(2, table.columns[h], last - 1, 1);
    const values = range.getValues();
    table.rows.forEach(function (row, index) {
      row[h] = patches[index][h];
      values[row._row - 2][0] = row[h];
    });
    range.setValues(values);
  });
}

function deleteRow_(table, row) {
  // Sheets не позволяет удалить последнюю незакреплённую строку.
  if (table.sheet.getMaxRows() <= 2) table.sheet.insertRowsAfter(table.sheet.getMaxRows(), 1);
  table.sheet.deleteRow(row._row);
}

function clearTable_(table) {
  const last = table.sheet.getLastRow();
  if (last > 1) table.sheet.getRange(2, 1, last - 1, table.sheet.getLastColumn()).clearContent();
}

/* ------------------------------------------------------------------ */
/* Мелкие помощники                                                    */
/* ------------------------------------------------------------------ */

function isTrue_(value) {
  return value === true || /^(true|истина|да|1)$/i.test(String(value).trim());
}

/** Целое число от 1 до 10 (навык, сила) или null. */
function toLevel_(value) {
  const n = value === '' || typeof value === 'boolean' ? NaN : Number(value);
  return n % 1 === 0 && n >= 1 && n <= 10 ? n : null;
}

function toIso_(value) {
  if (value instanceof Date) return isNaN(value) ? '' : value.toISOString();
  return value ? String(value) : '';
}

function shuffle_(list) {
  const result = list.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

/* ==================================================================== */
/* 4. Участники                                                         */
/* ==================================================================== */

/**
 * Регистрация с сайта: имя и навык. Команды выпадут всем сразу при запуске турнира.
 *
 * clientToken — случайный секрет, который браузер хранит у себя. ID участника
 * вычисляется из него, поэтому повторная отправка (двойной клик, обрыв сети)
 * не создаёт вторую запись.
 *
 * status: created — записан; mine — этот браузер уже записан;
 *         name_taken — имя занято, сайт спросит «Это вы?». Навык при этом не меняется.
 */
function registerParticipant_(request) {
  if (typeof request.clientToken !== 'string' || !/^[A-Za-z0-9-]{20,64}$/.test(request.clientToken)) {
    throw apiError_('BAD_REQUEST', 'Некорректный запрос регистрации. Обновите страницу.');
  }
  const id = 'p' + sha256_(request.clientToken).slice(0, 12);
  const participants = readTable_(TABLES.PARTICIPANTS);
  const mine = participants.rows.filter(function (p) { return p.ID === id; })[0];
  if (mine) return registration_('mine', mine);

  const name = validateName_(request.name);
  const skill = validateSkill_(request.skill);
  const same = findByName_(participants, name);
  if (same) return registration_('name_taken', same);
  return registration_('created', insertParticipant_(participants, id, name, skill));
}

function registration_(status, row) {
  return { status: status, participant: { id: String(row.ID), name: String(row['Имя']), skill: toLevel_(row['Навык']) } };
}

/** Администратор добавляет игрока сам, например когда у того нет телефона под рукой. */
function addParticipant_(request) {
  const name = validateName_(request.name);
  const skill = validateSkill_(request.skill);
  const participants = readTable_(TABLES.PARTICIPANTS);
  requireUniqueName_(participants, name, null);
  const id = 'p' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  return registration_('created', insertParticipant_(participants, id, name, skill));
}

function insertParticipant_(participants, id, name, skill) {
  requireNotStarted_();
  const places = Math.min(LIMITS.MAX_PLAYERS, readClubsInDraw_().length);
  if (participants.rows.length >= places) {
    throw apiError_('NO_PLACES', 'Мест больше нет: участников уже ' + participants.rows.length + '.');
  }
  const row = {
    'ID': id,
    'Имя': name,
    'Команда': '',
    'Лига': '',
    'Название в FC 27': '',
    'Регистрация': new Date(),
    'Навык': skill,
    'Сила команды': ''
  };
  appendRows_(participants, [row]);
  return row;
}

function renameParticipant_(request) {
  const participants = readTable_(TABLES.PARTICIPANTS);
  const participant = findParticipant_(participants, request.id);
  const name = validateName_(request.name);
  requireUniqueName_(participants, name, participant.ID);
  updateRow_(participants, participant, { 'Имя': name });

  // Имя продублировано в расписании и итогах — обновляем и там.
  const matches = readMatches_();
  if (!matches.rows.length) return;
  const cup = readCupMatches_();
  [matches, cup].forEach(function (table) {
    if (!table) return;
    updateAllRows_(table, ['Игрок 1', 'Игрок 2'], function (match) {
      return {
        'Игрок 1': match['ID 1'] === participant.ID ? name : match['Игрок 1'],
        'Игрок 2': match['ID 2'] === participant.ID ? name : match['Игрок 2']
      };
    });
  });
  writeResults_();
  writeCupResults_();
}

function setSkill_(request) {
  requireNotStarted_();
  const participants = readTable_(TABLES.PARTICIPANTS);
  updateRow_(participants, findParticipant_(participants, request.id), { 'Навык': validateSkill_(request.skill) });
}

function deleteParticipant_(request) {
  requireNotStarted_();
  const participants = readTable_(TABLES.PARTICIPANTS);
  deleteRow_(participants, findParticipant_(participants, request.id));
}

/* ---------- Проверки ---------- */

function findParticipant_(participants, id) {
  const found = participants.rows.filter(function (p) { return p.ID === id; })[0];
  if (!found) throw apiError_('NOT_FOUND', 'Участник не найден. Обновите страницу.');
  return found;
}

/**
 * Первый символ — буква или цифра, поэтому имя не может стать формулой
 * в таблице (=, +, -, @).
 */
function validateName_(value) {
  const name = typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/g, ' ').trim() : '';
  const length = Array.from(name).length;
  if (length < LIMITS.NAME_MIN || length > LIMITS.NAME_MAX) {
    throw apiError_('INVALID_NAME', 'Имя должно содержать от ' + LIMITS.NAME_MIN + ' до ' + LIMITS.NAME_MAX + ' символов.');
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'\-]*$/u.test(name)) {
    throw apiError_('INVALID_NAME', 'Имя начинается с буквы или цифры и может содержать буквы, цифры, пробел, точку, дефис, апостроф и подчёркивание.');
  }
  return name;
}

function validateSkill_(value) {
  const skill = typeof value === 'number' ? toLevel_(value) : null;
  if (!skill) throw apiError_('INVALID_SKILL', 'Выберите навык от 1 до 10.');
  return skill;
}

function findByName_(participants, name) {
  const wanted = name.toLowerCase();
  return participants.rows.filter(function (p) { return String(p['Имя']).toLowerCase() === wanted; })[0] || null;
}

function requireUniqueName_(participants, name, exceptId) {
  const same = findByName_(participants, name);
  if (same && same.ID !== exceptId) {
    throw apiError_('NAME_TAKEN', 'Участник с именем «' + name + '» уже зарегистрирован.');
  }
}

/* ==================================================================== */
/* 5. Клубы и выдача команд                                             */
/* ==================================================================== */

function clubKey_(league, name) {
  return league + '|' + name;
}

/**
 * Все клубы листа «Команды» от сильных к слабым, без дублей.
 * Сила считается при чтении по рейтингу FC 27: у лучшего клуба в розыгрыше 10,
 * каждый пункт рейтинга ниже отнимает 1, меньше 1 не бывает.
 */
function readClubs_() {
  const knownOrder = {};
  CLUBS.forEach(function (club, index) { knownOrder[clubKey_(club[1], club[0])] = index; });

  const table = readTable_(TABLES.TEAMS);
  const seen = {};
  const clubs = [];
  table.rows.forEach(function (row, index) {
    const league = String(row['Лига']);
    const name = String(row['Команда']);
    const key = clubKey_(league, name);
    if (!league || seen[key]) return;
    seen[key] = true;
    clubs.push({
      key: key,
      league: league,
      name: name,
      inGame: String(row['Название в FC 27']),
      logo: String(row['Логотип']),
      rating: Number(row['Рейтинг FC 27']) || 0,
      order: key in knownOrder ? knownOrder[key] : CLUBS.length + index,
      inDraw: isTrue_(row['Участвует']),
      strength: null
    });
  });
  clubs.sort(function (a, b) { return b.rating - a.rating || a.order - b.order; });
  applyStrength_(clubs);
  return { table: table, clubs: clubs };
}

function applyStrength_(clubs) {
  const inDraw = clubs.filter(function (club) { return club.inDraw; });
  const top = Math.max.apply(null, inDraw.map(function (club) { return club.rating; }));
  clubs.forEach(function (club) {
    club.strength = club.inDraw ? Math.max(1, 10 - Math.round(top - club.rating)) : null;
  });
}

function readClubsInDraw_() {
  return readClubs_().clubs.filter(function (club) { return club.inDraw; });
}

/** Лиги с числом клубов: всего и в розыгрыше. */
function countLeagues_(clubs) {
  const byName = {};
  const leagues = [];
  clubs.slice().sort(function (a, b) { return a.order - b.order; }).forEach(function (club) {
    if (!byName[club.league]) {
      byName[club.league] = { league: club.league, total: 0, count: 0 };
      leagues.push(byName[club.league]);
    }
    byName[club.league].total += 1;
    if (club.inDraw) byName[club.league].count += 1;
  });
  return leagues;
}

/** Отмечает в каждой лиге countFor(лига) сильнейших клубов и пересчитывает силу. */
function selectTopClubs_(countFor) {
  const data = readClubs_();
  const used = {};
  data.clubs.forEach(function (club) {
    used[club.league] = (used[club.league] || 0) + 1;
    club.inDraw = used[club.league] <= countFor(club.league);
  });
  applyStrength_(data.clubs);
  writeSelection_(data, ['Участвует', 'Сила (1–10)']);
}

/** Обновляет колонку силы после ручной правки листа «Команды». */
function writeStrengths_() {
  writeSelection_(readClubs_(), ['Сила (1–10)']);
}

function writeSelection_(data, headers) {
  const byKey = {};
  data.clubs.forEach(function (club) { byKey[club.key] = club; });
  updateAllRows_(data.table, headers, function (row) {
    const club = byKey[clubKey_(String(row['Лига']), String(row['Команда']))];
    return { 'Участвует': Boolean(club && club.inDraw), 'Сила (1–10)': (club && club.strength) || '' };
  });
}

/** counts: { 'АПЛ': 5, … } — сколько сильнейших клубов взять из каждой лиги. */
function setCounts_(request) {
  requireNotStarted_();
  const counts = request.counts && typeof request.counts === 'object' ? request.counts : {};
  let total = 0;
  countLeagues_(readClubs_().clubs).forEach(function (item) {
    const count = Object.prototype.hasOwnProperty.call(counts, item.league) ? counts[item.league] : null;
    if (typeof count !== 'number' || count % 1 !== 0 || count < 0 || count > item.total) {
      throw apiError_('INVALID_COUNT', item.league + ': укажите число от 0 до ' + item.total + '.');
    }
    total += count;
  });
  const needed = Math.max(LIMITS.MIN_PLAYERS, readTable_(TABLES.PARTICIPANTS).rows.length);
  if (total < needed) {
    throw apiError_('NOT_ENOUGH_CLUBS', 'Команд выбрано ' + total + ', а нужно не меньше ' + needed + '.');
  }
  selectTopClubs_(function (league) { return counts[league]; });
}

/** clubs: [{ league, name }] — точный список клубов в розыгрыше. */
function setClubs_(request) {
  requireNotStarted_();
  const wanted = {};
  (Array.isArray(request.clubs) ? request.clubs : []).forEach(function (club) {
    if (club) wanted[clubKey_(club.league, club.name)] = true;
  });
  const data = readClubs_();
  data.clubs.forEach(function (club) {
    club.inDraw = Object.prototype.hasOwnProperty.call(wanted, club.key);
  });
  const total = data.clubs.filter(function (club) { return club.inDraw; }).length;
  if (total !== Object.keys(wanted).length) {
    throw apiError_('STALE', 'Список клубов в таблице изменился. Обновите данные и выберите клубы заново.');
  }
  const needed = Math.max(LIMITS.MIN_PLAYERS, readTable_(TABLES.PARTICIPANTS).rows.length);
  if (total < needed) {
    throw apiError_('NOT_ENOUGH_CLUBS', 'Команд выбрано ' + total + ', а нужно не меньше ' + needed + '.');
  }
  applyStrength_(data.clubs);
  writeSelection_(data, ['Участвует', 'Сила (1–10)']);
}

/**
 * Смена команды после запуска. Если клуб занят, участники обмениваются клубами;
 * swapWith — владелец, которого видел администратор: если за это время клуб
 * перешёл к другому, случайного обмена не будет.
 */
function changeTeam_(request) {
  const matches = readMatches_();
  if (!matches.rows.length) {
    throw apiError_('NOT_STARTED', 'Команды выдаются при запуске турнира, менять пока нечего.');
  }
  const participants = readTable_(TABLES.PARTICIPANTS);
  const participant = findParticipant_(participants, request.id);
  const key = clubKey_(request.league, request.name);
  const club = readClubsInDraw_().filter(function (c) { return c.key === key; })[0];
  if (!club) throw apiError_('STALE', 'Такого клуба нет в розыгрыше. Обновите данные.');

  const owner = participants.rows.filter(function (p) { return clubKey_(p['Лига'], p['Команда']) === key; })[0];
  if (owner && owner.ID === participant.ID) throw apiError_('SAME_TEAM', 'У участника уже эта команда.');
  if ((owner ? owner.ID : null) !== (request.swapWith || null)) {
    throw apiError_('STALE', 'Клуб ' + club.name + ' уже перешёл к другому участнику. Выберите ещё раз.');
  }

  const changes = {};
  if (owner) changes[owner.ID] = pick_(participant, TEAM_COLUMNS);
  changes[participant.ID] = teamColumns_(club);
  updateAllRows_(participants, TEAM_COLUMNS, function (p) { return changes[p.ID] || pick_(p, TEAM_COLUMNS); });

  // В лиге и Лиге чемпионов участник играет одной и той же командой.
  [matches, readCupMatches_()].forEach(function (table) {
    if (!table) return;
    updateAllRows_(table, ['Команда 1', 'Команда 2'], function (match) {
      const first = changes[match['ID 1']];
      const second = changes[match['ID 2']];
      return {
        'Команда 1': first ? first['Команда'] : match['Команда 1'],
        'Команда 2': second ? second['Команда'] : match['Команда 2']
      };
    });
  });
  writeResults_();
  writeCupResults_();
}

function teamColumns_(club) {
  return { 'Команда': club.name, 'Лига': club.league, 'Название в FC 27': club.inGame, 'Сила команды': club.strength };
}

function pick_(row, headers) {
  const result = {};
  headers.forEach(function (h) { result[h] = row[h]; });
  return result;
}

/* ---------- Пункты меню таблицы ---------- */

function useTopClubs() {
  selectFromMenu_(LIMITS.CLUBS_PER_LEAGUE);
}

function useAllClubs() {
  selectFromMenu_(Infinity);
}

function selectFromMenu_(perLeague) {
  const ui = SpreadsheetApp.getUi();
  try {
    withLock_(function () {
      const counts = {};
      countLeagues_(readClubs_().clubs).forEach(function (item) { counts[item.league] = Math.min(perLeague, item.total); });
      setCounts_({ counts: counts });
      SpreadsheetApp.flush();
      bumpStateVersion_();
    });
    ui.alert('Готово. Набор клубов обновлён.');
  } catch (e) {
    ui.alert(e.message);
  }
}

/* ---------- Выдача команд ---------- */

/**
 * Уравнивает игроков по сумме «навык + сила клуба».
 *
 * Для каждого потолка суммы от 20 вниз игроки по очереди, начиная с самого слабого,
 * берут сильнейший свободный клуб, с которым сумма не превышает потолок.
 * Выбирается раздача, где самая низкая сумма как можно выше, а среди таких —
 * с наименьшим разрывом между лучшей и худшей суммой. Поэтому клубы берутся
 * с верха списка, и слабые не выдаются ради чуть меньшего разрыва.
 * Затем клубы перемешиваются в пределах ±1 очка, чтобы выпадали разные.
 *
 * Участник с меньшим навыком никогда не получит клуб слабее, чем участник с большим.
 * Порядок регистрации не важен: при равном навыке и равной силе решает случай.
 *
 * players: [{ id, skill }], clubs — клубы в розыгрыше. Возвращает { id: club }.
 */
function drawTeams_(players, clubs) {
  const ranked = shuffle_(players).sort(function (a, b) { return a.skill - b.skill; });
  const strongest = shuffle_(clubs).sort(function (a, b) {
    return b.strength - a.strength || b.rating - a.rating || 0;
  });

  let best = null;
  for (let cap = 20; cap >= 2; cap--) {
    const option = drawWithCap_(ranked, strongest, cap);
    if (option && (!best || option.low > best.low || (option.low === best.low && option.gap < best.gap))) {
      best = option;
    }
  }

  const drawn = shuffleDraw_(ranked, strongest, best);
  const result = {};
  ranked.forEach(function (player, index) { result[player.id] = drawn[index]; });
  return result;
}

/**
 * Случайно меняет клубы в готовой раздаче, не выпуская суммы из допустимых границ:
 * если у всех поровну — на 1 очко вниз и вверх, если разрыв 1 — ещё на 1 вверх,
 * если разрыв уже 2 и больше — границы не расширяются.
 */
function shuffleDraw_(ranked, clubs, best) {
  const low = best.gap === 0 ? best.low - 1 : best.low;
  const high = low + Math.max(2, best.gap);
  // Сила ниже 1 не опускается, поэтому совсем слабые клубы отсекаются по рейтингу.
  const minRating = Math.min.apply(null, best.clubs.map(function (club) { return club.rating; })) - 1;
  const pool = clubs.filter(function (club) {
    return best.clubs.indexOf(club) !== -1 || !(club.rating < minRating);
  });
  const fits = function (player, club) {
    const total = player.skill + club.strength;
    return total >= low && total <= high;
  };

  const picked = best.clubs.slice();
  for (let step = 0; step < ranked.length * 200; step++) {
    const i = Math.floor(Math.random() * ranked.length);
    const club = pool[Math.floor(Math.random() * pool.length)];
    const owner = picked.indexOf(club);
    if (!fits(ranked[i], club) || (owner !== -1 && !fits(ranked[owner], picked[i]))) continue;
    if (owner !== -1) picked[owner] = picked[i];
    picked[i] = club;
  }
  // Сильнейший клуб — слабейшему игроку. Такая перестановка не выводит суммы за границы.
  return picked.sort(function (a, b) { return b.strength - a.strength || b.rating - a.rating || 0; });
}

/** Раздача, в которой сумма каждого не больше cap, или null, если клубов не хватает. */
function drawWithCap_(ranked, strongest, cap) {
  const picked = [];
  let next = 0;
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < ranked.length; i++) {
    // Клуб, слишком сильный для этого игрока, не подойдёт и следующим: их навык не ниже.
    while (next < strongest.length && ranked[i].skill + strongest[next].strength > cap) next++;
    if (next === strongest.length) return null;
    const total = ranked[i].skill + strongest[next].strength;
    low = Math.min(low, total);
    high = Math.max(high, total);
    picked.push(strongest[next++]);
  }
  return { clubs: picked, low: low, gap: high - low };
}

/* ==================================================================== */
/* 6. Турнир                                                            */
/* ==================================================================== */

function requireNotStarted_() {
  if (readMatches_().rows.length) {
    throw apiError_('TOURNAMENT_ACTIVE', 'Турнир уже запущен. Чтобы менять состав и клубы, сначала сбросьте матчи.');
  }
}

/**
 * Круговой метод: первый игрок стоит на месте, остальные сдвигаются по кругу.
 * Каждая пара встречается ровно один раз. При нечётном числе добавляется
 * пустое место (null) — соперник пустого места пропускает тур.
 */
function buildRoundRobin_(ids) {
  const seats = ids.slice();
  if (seats.length % 2) seats.push(null);
  const size = seats.length;
  const rounds = [];
  for (let round = 0; round < size - 1; round++) {
    const pairs = [];
    for (let i = 0; i < size / 2; i++) {
      const a = seats[i];
      const b = seats[size - 1 - i];
      if (a === null || b === null) continue;
      // Чередуем стороны, чтобы один и тот же игрок не был всегда первым.
      const swap = i === 0 ? round % 2 === 1 : i % 2 === 1;
      pairs.push(swap ? [b, a] : [a, b]);
    }
    rounds.push(pairs);
    seats.splice(1, 0, seats.pop());
  }
  return rounds;
}

/** Одной операцией: команды по навыку, расписание и таблица очков с нулями. */
function startTournament_() {
  requireNotStarted_();
  const participants = readTable_(TABLES.PARTICIPANTS);
  const rows = participants.rows;
  if (rows.length < LIMITS.MIN_PLAYERS) {
    throw apiError_('NOT_ENOUGH_PLAYERS', 'Для турнира нужно минимум ' + LIMITS.MIN_PLAYERS + ' участника.');
  }
  if (rows.length > LIMITS.MAX_PLAYERS) {
    throw apiError_('TOO_MANY_PLAYERS', 'Участников больше ' + LIMITS.MAX_PLAYERS + '.');
  }
  const withoutSkill = rows.filter(function (p) { return !toLevel_(p['Навык']); });
  if (withoutSkill.length) {
    throw apiError_('MISSING_SKILL', 'Не указан навык: ' +
      withoutSkill.map(function (p) { return p['Имя']; }).join(', ') + '.');
  }
  const byId = {};
  rows.forEach(function (p) {
    // Возможно только после ручной правки таблицы.
    if (byId[p.ID]) throw apiError_('DUPLICATE_ID', 'На листе «Участники» повторяется ID ' + p.ID + '.');
    byId[p.ID] = p;
  });
  const clubs = readClubsInDraw_();
  if (clubs.length < rows.length) {
    throw apiError_('NOT_ENOUGH_CLUBS', 'Команд в розыгрыше ' + clubs.length + ', а участников ' + rows.length + '.');
  }

  const teams = drawTeams_(rows.map(function (p) { return { id: p.ID, skill: toLevel_(p['Навык']) }; }), clubs);
  updateAllRows_(participants, TEAM_COLUMNS, function (p) {
    return teamColumns_(teams[p.ID]);
  });

  const schedule = [];
  buildRoundRobin_(shuffle_(Object.keys(byId))).forEach(function (pairs, index) {
    pairs.forEach(function (pair) {
      const number = schedule.length + 1;
      schedule.push({
        '№': number,
        'Тур': index + 1,
        'Игрок 1': byId[pair[0]]['Имя'],
        'Команда 1': teams[pair[0]].name,
        'Счёт 1': '',
        'Счёт 2': '',
        'Команда 2': teams[pair[1]].name,
        'Игрок 2': byId[pair[1]]['Имя'],
        'Код': 'L' + number,
        'ID 1': pair[0],
        'ID 2': pair[1],
        'Сыгран': ''
      });
    });
  });
  const matches = readMatches_();
  clearTable_(matches);
  SpreadsheetApp.flush();
  appendRows_(matches, schedule);
  writeResults_();
}

/** Стирает расписание, счёт, итоги и команды, а с ними и Лигу чемпионов. Участники и навыки остаются. */
function resetMatches_() {
  resetCup_();
  clearTable_(readTable_(TABLES.MATCHES));
  clearTable_(readTable_(TABLES.RESULTS));
  updateAllRows_(readTable_(TABLES.PARTICIPANTS), TEAM_COLUMNS, function () {
    return { 'Команда': '', 'Лига': '', 'Название в FC 27': '', 'Сила команды': '' };
  });
}

/** Стирает участников, матчи и итоги обоих турниров. Набор клубов остаётся. */
function newTournament_() {
  resetCup_();
  clearTable_(readTable_(TABLES.MATCHES));
  clearTable_(readTable_(TABLES.RESULTS));
  clearTable_(readTable_(TABLES.PARTICIPANTS));
}

/* ------------------------------------------------------------------ */
/* Состояние для сайта                                                 */
/* ------------------------------------------------------------------ */

function isSetUp_() {
  const spreadsheet = getSpreadsheet_();
  return Object.keys(TABLES).every(function (key) { return spreadsheet.getSheetByName(TABLES[key].name); });
}

/** Администратору дополнительно нужны все клубы, в том числе вне розыгрыша. */
function buildAdminState_() {
  const state = buildState_();
  state.allClubs = readClubs_().clubs.map(function (club) {
    return { name: club.name, league: club.league, inGame: club.inGame, logo: club.logo, rating: club.rating, inDraw: club.inDraw };
  });
  return state;
}

/** Всё, что видит сайт, каждый раз собирается из таблиц. */
function buildState_() {
  const matchRows = readMatches_().rows;
  const allClubs = readClubs_().clubs;
  const clubs = allClubs.filter(function (club) { return club.inDraw; });
  const started = matchRows.length > 0;

  const logos = {};
  allClubs.forEach(function (club) { logos[club.key] = club.logo; });

  const participants = readTable_(TABLES.PARTICIPANTS).rows.map(function (p) {
    // До запуска команд нет ни у кого, даже если в таблице остались старые.
    const team = started && p['Команда'] ? {
      name: String(p['Команда']),
      league: String(p['Лига']),
      inGame: String(p['Название в FC 27']),
      strength: toLevel_(p['Сила команды']),
      logo: logos[clubKey_(p['Лига'], p['Команда'])] || ''
    } : null;
    return {
      id: String(p.ID),
      name: String(p['Имя']),
      skill: toLevel_(p['Навык']),
      registeredAt: toIso_(p['Регистрация']),
      team: team
    };
  });

  return {
    title: TOURNAMENT_NAME,
    phase: !started ? 'registration' : matchRows.every(isPlayed_) ? 'finished' : 'playing',
    minPlayers: LIMITS.MIN_PLAYERS,
    places: Math.max(0, Math.min(LIMITS.MAX_PLAYERS, clubs.length) - participants.length),
    participants: participants,
    clubs: clubs.map(function (club) {
      return { name: club.name, league: club.league, inGame: club.inGame, logo: club.logo, strength: club.strength };
    }),
    leagues: countLeagues_(allClubs),
    matches: matchRows.map(matchState_),
    standings: computeStandings_(participants, matchRows),
    maxCupPlayers: LIMITS.MAX_CUP_PLAYERS,
    cup: buildCupState_(participants)
  };
}

function matchState_(m) {
  const played = isPlayed_(m);
  return {
    id: String(m['Код']),
    round: Number(m['Тур']),
    p1: String(m['ID 1']),
    p2: String(m['ID 2']),
    goals1: played ? m['Счёт 1'] : null,
    goals2: played ? m['Счёт 2'] : null,
    played: played,
    playedAt: played ? toIso_(m['Сыгран']) : ''
  };
}

/* ==================================================================== */
/* 7. Матчи и турнирная таблица                                         */
/* ==================================================================== */

/** Матчи лиги. Строки сетки на вылет из старых версий таблицы пропускаются. */
function readMatches_() {
  const table = readTable_(TABLES.MATCHES);
  table.rows = table.rows.filter(function (m) { return /^L\d+$/.test(m['Код']); });
  return table;
}

function isGoals_(value) {
  return typeof value === 'number' && value % 1 === 0 && value >= 0 && value <= LIMITS.MAX_GOALS;
}

function hasScore_(match) {
  return isGoals_(match['Счёт 1']) && isGoals_(match['Счёт 2']);
}

/** Матч сыгран, когда заполнены оба числа, а в плей-офф ещё и известен победитель. */
function isPlayed_(match) {
  return hasScore_(match) && (!cupPosition_(match) || cupWinner_(match) !== '');
}

function saveResult_(request) {
  if (!isGoals_(request.goals1) || !isGoals_(request.goals2)) {
    throw apiError_('INVALID_SCORE', 'Счёт — целые числа от 0 до ' + LIMITS.MAX_GOALS + '.');
  }
  writeScore_(request, request.goals1, request.goals2);
}

function clearResult_(request) {
  writeScore_(request, '', '');
}

/**
 * Коды матчей повторяются в каждом турнире, поэтому сверяются и игроки: вкладка,
 * открытая до перезапуска, не запишет счёт в чужой матч.
 */
function writeScore_(request, goals1, goals2) {
  const matches = readMatches_();
  const match = matches.rows.filter(function (m) {
    return m['Код'] === request.matchId && m['ID 1'] === request.p1 && m['ID 2'] === request.p2;
  })[0];
  if (!match) throw apiError_('NOT_FOUND', 'Матч не найден: расписание изменилось. Обновите страницу.');
  const wasPlayed = isPlayed_(match);
  updateRow_(matches, match, { 'Счёт 1': goals1, 'Счёт 2': goals2 });
  stampMatch_(matches, match, wasPlayed);
  writeResults_();
}

/**
 * Запоминает, когда матч стал сыгранным: по этому времени сайт находит последний матч.
 * Исправление уже введённого счёта время не меняет, стирание счёта — убирает.
 */
function stampMatch_(matches, match, wasPlayed) {
  if (!matches.columns['Сыгран']) return;
  const played = isPlayed_(match);
  if (played && !wasPlayed) updateRow_(matches, match, { 'Сыгран': new Date() });
  else if (!played && match['Сыгран'] !== '') updateRow_(matches, match, { 'Сыгран': '' });
}

/** То же для счёта, вписанного прямо в таблицу. matches — лист, на котором его вписали. */
function stampEditedMatches_(e, matches) {
  if (!matches) return;
  const range = e.range;
  const scoreEdited = ['Счёт 1', 'Счёт 2', 'Пенальти 1', 'Пенальти 2'].some(function (h) {
    return matches.columns[h] >= range.getColumn() && matches.columns[h] <= range.getLastColumn();
  });
  if (!scoreEdited) return;
  matches.rows.forEach(function (match) {
    if (match._row < range.getRow() || match._row > range.getLastRow()) return;
    // oldValue есть, только когда в одной ячейке заменили прежнее число.
    const wasPlayed = match['Сыгран'] !== '' || (e.oldValue !== undefined && e.oldValue !== '');
    stampMatch_(matches, match, wasPlayed);
  });
}

/** Пересчитывает лист «Итоги». */
function writeResults_() {
  SpreadsheetApp.flush();
  writeStandings_(TABLES.RESULTS, buildState_().standings);
}

function writeStandings_(def, standings) {
  const results = readTable_(def);
  clearTable_(results);
  SpreadsheetApp.flush();
  appendRows_(results, standings.map(function (row) {
    return {
      'Место': row.place,
      'Игрок': row.name,
      'Команда': row.team ? row.team.name : '',
      'Игры': row.played,
      'Победы': row.won,
      'Ничьи': row.drawn,
      'Поражения': row.lost,
      'Забито': row.goalsFor,
      'Пропущено': row.goalsAgainst,
      'Разница': row.goalDiff,
      'Очки': row.points
    };
  }));
}

/* ------------------------------------------------------------------ */
/* Турнирная таблица                                                   */
/* ------------------------------------------------------------------ */

function emptyStats_(id) {
  return { id: id, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDiff: 0, points: 0 };
}

/** Победа — 3 очка, ничья — 1, поражение — 0. */
function addResult_(stats, scored, conceded) {
  stats.played += 1;
  stats.goalsFor += scored;
  stats.goalsAgainst += conceded;
  stats.goalDiff = stats.goalsFor - stats.goalsAgainst;
  if (scored > conceded) {
    stats.won += 1;
    stats.points += 3;
  } else if (scored === conceded) {
    stats.drawn += 1;
    stats.points += 1;
  } else {
    stats.lost += 1;
  }
}

/** Очки → разница мячей → забитые мячи. */
function compareStats_(a, b) {
  return b.points - a.points || b.goalDiff - a.goalDiff || b.goalsFor - a.goalsFor;
}

/**
 * При равенстве трёх показателей решают очки в личных встречах между равными.
 * Если равно всё, после последнего матча участники делят место (1, 1, 3);
 * пока турнир идёт, места показываются подряд.
 * strict — делить места нельзя (от них зависит выход в плей-офф): решает жребий,
 * то есть порядок случайных ID. Он не меняется от пересчёта к пересчёту.
 */
function computeStandings_(participants, matchRows, strict) {
  const stats = {};
  const rows = [];
  function add(id, name, team) {
    if (stats[id]) return;
    stats[id] = emptyStats_(id);
    stats[id].name = name;
    stats[id].team = team;
    rows.push(stats[id]);
  }
  const inSchedule = {};
  matchRows.forEach(function (m) { inSchedule[m['ID 1']] = inSchedule[m['ID 2']] = true; });
  participants.forEach(function (p) { if (inSchedule[p.id]) add(p.id, p.name, p.team); });
  // Участник, строку которого удалили из таблицы вручную, остаётся в турнире.
  matchRows.forEach(function (m) {
    add(m['ID 1'], String(m['Игрок 1']), null);
    add(m['ID 2'], String(m['Игрок 2']), null);
  });

  const played = matchRows.filter(isPlayed_);
  played.forEach(function (m) {
    addResult_(stats[m['ID 1']], m['Счёт 1'], m['Счёт 2']);
    addResult_(stats[m['ID 2']], m['Счёт 2'], m['Счёт 1']);
  });

  const duel = {};
  rows.forEach(function (row) { duel[row.id] = 0; });
  played.forEach(function (m) {
    const first = m['ID 1'];
    const second = m['ID 2'];
    if (compareStats_(stats[first], stats[second]) !== 0) return;
    if (m['Счёт 1'] === m['Счёт 2']) {
      duel[first] += 1;
      duel[second] += 1;
    } else {
      duel[m['Счёт 1'] > m['Счёт 2'] ? first : second] += 3;
    }
  });
  function compare(a, b) {
    return compareStats_(a, b) || duel[b.id] - duel[a.id] || (strict ? (a.id < b.id ? -1 : 1) : 0);
  }

  rows.sort(compare);
  const finished = matchRows.length > 0 && played.length === matchRows.length;
  rows.forEach(function (row, index) {
    const shared = finished && index > 0 && compare(rows[index - 1], row) === 0;
    row.place = shared ? rows[index - 1].place : index + 1;
  });
  return rows;
}

/* ==================================================================== */
/* 8. Лига чемпионов                                                    */
/* ==================================================================== */

/**
 * Отдельный турнир теми же игроками и командами, лигу он не меняет.
 * Группа — матчи G1, G2 …, плей-офф — CUP-<игроков в стадии>-<номер матча>:
 * CUP-4-1 и CUP-4-2 — полуфиналы, CUP-2-1 — финал. Строки плей-офф создаются
 * сразу при запуске, игроки в них появляются по ходу турнира.
 */
const CUP_SIZES = [2, 4, 8, 16];
const CUP_WINNER_OF = { 16: '1/8 финала', 8: 'четвертьфинала', 4: 'полуфинала' };

/** Матчи Лиги чемпионов или null, если её ни разу не запускали. */
function readCupMatches_() {
  return getSpreadsheet_().getSheetByName(CUP_TABLES.MATCHES.name) ? readTable_(CUP_TABLES.MATCHES) : null;
}

/** playoffSize — сколько лучших выходит из группы: 2, 4, 8 или 16. */
function startCup_(request) {
  if (!readMatches_().rows.length) {
    throw apiError_('NOT_STARTED', 'Сначала создайте турнир-лигу: Лига чемпионов играется теми же командами.');
  }
  const existing = readCupMatches_();
  if (existing && existing.rows.length) throw apiError_('STALE', 'Лига чемпионов уже создана.');

  const byId = {};
  readTable_(TABLES.PARTICIPANTS).rows.forEach(function (p) {
    if (byId[p.ID]) throw apiError_('DUPLICATE_ID', 'На листе «Участники» повторяется ID ' + p.ID + '.');
    if (!p['Команда']) throw apiError_('NO_TEAM', 'У участника ' + p['Имя'] + ' нет команды.');
    byId[p.ID] = p;
  });
  const ids = Object.keys(byId);
  const size = request.playoffSize;
  if (ids.length < LIMITS.MIN_PLAYERS || ids.length > LIMITS.MAX_CUP_PLAYERS) {
    throw apiError_('BAD_REQUEST', 'Для Лиги чемпионов нужно от ' + LIMITS.MIN_PLAYERS + ' до ' + LIMITS.MAX_CUP_PLAYERS + ' участников.');
  }
  if (CUP_SIZES.indexOf(size) === -1 || size >= ids.length) {
    throw apiError_('BAD_REQUEST', 'В плей-офф может выйти 2, 4, 8 или 16 игроков, но меньше, чем участников.');
  }

  const firstLeg = buildRoundRobin_(shuffle_(ids));
  // Ответный круг: те же пары, но стороны поменялись.
  const rounds = firstLeg.concat(firstLeg.map(function (pairs) {
    return pairs.map(function (pair) { return [pair[1], pair[0]]; });
  }));
  const schedule = [];
  rounds.forEach(function (pairs, index) {
    pairs.forEach(function (pair) {
      const number = schedule.length + 1;
      schedule.push({
        '№': number, 'Тур': index + 1, 'Код': 'G' + number,
        'Игрок 1': byId[pair[0]]['Имя'], 'Команда 1': byId[pair[0]]['Команда'], 'Счёт 1': '',
        'Счёт 2': '', 'Команда 2': byId[pair[1]]['Команда'], 'Игрок 2': byId[pair[1]]['Имя'],
        'ID 1': pair[0], 'ID 2': pair[1], 'Сыгран': '', 'Пенальти 1': '', 'Пенальти 2': ''
      });
    });
  });

  ensureSheet_(getSpreadsheet_(), CUP_TABLES.MATCHES);
  ensureSheet_(getSpreadsheet_(), CUP_TABLES.RESULTS);
  SpreadsheetApp.flush();
  appendRows_(readCupMatches_(), schedule.concat(buildPlayoff_(size, rounds.length, schedule.length)));
  writeCupResults_();
}

/** Стирает только Лигу чемпионов: лига, участники и команды остаются. */
function resetCup_() {
  const spreadsheet = getSpreadsheet_();
  Object.keys(CUP_TABLES).forEach(function (key) {
    if (spreadsheet.getSheetByName(CUP_TABLES[key].name)) clearTable_(readTable_(CUP_TABLES[key]));
  });
}

function saveCupResult_(request) {
  if (!isGoals_(request.goals1) || !isGoals_(request.goals2)) {
    throw apiError_('INVALID_SCORE', 'Счёт — целые числа от 0 до ' + LIMITS.MAX_GOALS + '.');
  }
  const penalties = /^CUP-/.test(request.matchId) && request.goals1 === request.goals2;
  if (penalties && (!isGoals_(request.pens1) || !isGoals_(request.pens2) || request.pens1 === request.pens2)) {
    throw apiError_('INVALID_SCORE', 'В плей-офф нужен победитель: при ничьей укажите счёт серии пенальти.');
  }
  writeCupScore_(request, {
    'Счёт 1': request.goals1,
    'Счёт 2': request.goals2,
    'Пенальти 1': penalties ? request.pens1 : '',
    'Пенальти 2': penalties ? request.pens2 : ''
  });
}

function clearCupResult_(request) {
  writeCupScore_(request, { 'Счёт 1': '', 'Счёт 2': '', 'Пенальти 1': '', 'Пенальти 2': '' });
}

/**
 * Коды матчей повторяются в каждом турнире, поэтому сверяются и игроки: вкладка,
 * открытая до перезапуска, не запишет счёт в чужой матч.
 */
function writeCupScore_(request, score) {
  const matches = readCupMatches_();
  const match = (matches ? matches.rows : []).filter(function (m) {
    return m['Код'] === request.matchId && m['ID 1'] === request.p1 && m['ID 2'] === request.p2;
  })[0];
  if (!match) throw apiError_('NOT_FOUND', 'Матч не найден: расписание изменилось. Обновите страницу.');
  const position = cupPosition_(match);
  if (position && (!match['ID 1'] || !match['ID 2'])) {
    throw apiError_('NOT_READY', 'Соперники в этом матче ещё не определились.');
  }
  const wasPlayed = isPlayed_(match);
  // Пока меняем только в памяти: если правка ломает сыгранный плей-офф, в таблицу ничего не попадёт.
  Object.keys(score).forEach(function (h) { match[h] = score[h]; });
  const plan = planPlayoff_(matches.rows);
  requireNoConflict_(matches.rows, position, plan);

  updateRow_(matches, match, score);
  stampMatch_(matches, match, wasPlayed);
  applyPlayoff_(matches, plan);
  writeCupResults_();
}

/** После правки прямо на листе «ЛЧ Матчи»: пары плей-офф и таблица группы. */
function recalculateCup_() {
  const matches = readCupMatches_();
  if (!matches) return;
  const plan = planPlayoff_(matches.rows);
  applyPlayoff_(matches, plan);
  if (plan.some(function (change) { return change.frozen; })) {
    getSpreadsheet_().toast('Правка меняет состав уже сыгранных матчей плей-офф. Их пары оставлены прежними.', 'FC27');
  }
  writeCupResults_();
}

/** Пересчитывает лист «ЛЧ Группа». */
function writeCupResults_() {
  SpreadsheetApp.flush();
  const cup = buildState_().cup;
  if (cup) writeStandings_(CUP_TABLES.RESULTS, cup.standings);
}

/** Состояние Лиги чемпионов для сайта или null, если она не запущена. */
function buildCupState_(participants) {
  const table = readCupMatches_();
  if (!table || !table.rows.length) return null;
  const rows = table.rows;
  const finished = rows.every(isPlayed_);
  const standings = computeStandings_(participants, rows.filter(function (m) { return !cupPosition_(m); }), true);
  return {
    format: 'cup',
    phase: finished ? 'finished' : 'playing',
    playoffSize: playoffSize_(rows),
    podium: finished ? cupPodium_(rows, standings) : null,
    matches: rows.map(function (m) {
      const match = matchState_(m);
      const position = cupPosition_(m);
      if (!position) return match;
      const penalties = match.played && match.goals1 === match.goals2;
      match.stage = position.stage; // сколько игроков в стадии: 4 — полуфинал
      match.slot1 = slotLabel_(rows, position, 0); // кого ждёт пустое место
      match.slot2 = slotLabel_(rows, position, 1);
      match.pens1 = penalties ? m['Пенальти 1'] : null;
      match.pens2 = penalties ? m['Пенальти 2'] : null;
      return match;
    }),
    standings: standings
  };
}

/** { stage, index } для матча плей-офф, null для остальных. */
function cupPosition_(match) {
  const parts = /^CUP-(2|4|8|16)-(\d+)$/.exec(match['Код']);
  return parts ? { stage: Number(parts[1]), index: Number(parts[2]) - 1 } : null;
}

/** Сколько игроков выходит из группы; 0, если плей-офф нет. */
function playoffSize_(rows) {
  return rows.reduce(function (size, m) {
    const position = cupPosition_(m);
    return position ? Math.max(size, position.stage) : size;
  }, 0);
}

/** Места группы в порядке сетки: 4 → [1, 4, 2, 3]. Первые два встретятся только в финале. */
function bracketSeeds_(size) {
  let seeds = [1];
  while (seeds.length < size) {
    const sum = seeds.length * 2 + 1;
    seeds = seeds.reduce(function (list, seed) { return list.concat(seed, sum - seed); }, []);
  }
  return seeds;
}

/** Чего ждёт пустое место в сетке: «2 место» или «Победитель полуфинала 1». */
function slotLabel_(rows, position, side) {
  const size = playoffSize_(rows);
  const slot = position.index * 2 + side;
  return position.stage === size
    ? bracketSeeds_(size)[slot] + ' место'
    : 'Победитель ' + CUP_WINNER_OF[position.stage * 2] + ' ' + (slot + 1);
}

/** Пустые строки плей-офф для расписания: от первой стадии до финала. */
function buildPlayoff_(size, lastRound, lastNumber) {
  const rows = [];
  for (let stage = size, round = lastRound + 1; stage >= 2; stage /= 2, round++) {
    for (let i = 1; i <= stage / 2; i++) {
      rows.push({
        '№': lastNumber + rows.length + 1, 'Тур': round, 'Код': 'CUP-' + stage + '-' + i,
        'Игрок 1': '', 'Команда 1': '', 'Счёт 1': '', 'Счёт 2': '', 'Команда 2': '', 'Игрок 2': '',
        'ID 1': '', 'ID 2': '', 'Сыгран': '', 'Пенальти 1': '', 'Пенальти 2': ''
      });
    }
  }
  rows.forEach(function (m) {
    m['Игрок 1'] = slotLabel_(rows, cupPosition_(m), 0);
    m['Игрок 2'] = slotLabel_(rows, cupPosition_(m), 1);
  });
  return rows;
}

/** ID победителя матча плей-офф: по голам, при ничьей по пенальти. '' — ещё неизвестен. */
function cupWinner_(match) {
  if (!match['ID 1'] || !match['ID 2'] || !hasScore_(match)) return '';
  let diff = match['Счёт 1'] - match['Счёт 2'];
  if (diff === 0 && isGoals_(match['Пенальти 1']) && isGoals_(match['Пенальти 2'])) {
    diff = match['Пенальти 1'] - match['Пенальти 2'];
  }
  return diff > 0 ? match['ID 1'] : diff < 0 ? match['ID 2'] : '';
}

/**
 * Какие пары плей-офф должны измениться при текущих результатах: [{ match, ids, frozen }].
 * frozen — замена затронула бы уже введённый счёт, поэтому пара остаётся прежней.
 * Посев замораживается целиком с первым счётом плей-офф, иначе один игрок мог бы
 * оказаться в двух парах.
 */
function planPlayoff_(rows) {
  const size = playoffSize_(rows);
  if (!size) return [];
  const group = rows.filter(function (m) { return !cupPosition_(m); });
  const cup = rows.filter(cupPosition_);
  const isBusy = function (m) { return Boolean(m['ID 1'] && m['ID 2']) && hasScore_(m); };
  const seeded = group.every(isPlayed_) ? computeStandings_([], group, true) : null;
  const seeds = bracketSeeds_(size);
  const seedingFrozen = cup.some(isBusy);

  const byCode = {};
  cup.forEach(function (m) { byCode[m['Код']] = m; });
  const occupant = function (position, side) {
    const slot = position.index * 2 + side;
    if (position.stage === size) return seeded ? seeded[seeds[slot] - 1].id : '';
    const previous = byCode['CUP-' + position.stage * 2 + '-' + (slot + 1)];
    return previous ? cupWinner_(previous) : '';
  };

  return cup.map(function (m) {
    const position = cupPosition_(m);
    return {
      match: m,
      ids: [occupant(position, 0), occupant(position, 1)],
      frozen: position.stage === size ? seedingFrozen : isBusy(m)
    };
  }).filter(function (change) {
    return change.ids[0] !== change.match['ID 1'] || change.ids[1] !== change.match['ID 2'];
  });
}

/** Правка из админ-панели не должна менять пары, в которых уже есть счёт. */
function requireNoConflict_(rows, edited, plan) {
  const size = playoffSize_(rows);
  const conflict = plan.some(function (change) {
    if (!change.frozen) return false;
    const position = cupPosition_(change.match);
    if (!edited) return position.stage === size;
    return position.stage * 2 === edited.stage && position.index === Math.floor(edited.index / 2);
  });
  if (!conflict) return;
  throw apiError_('PLAYOFF_STARTED', edited
    ? 'Следующий матч плей-офф уже сыгран, а правка меняет его участника. Сначала сбросьте результат следующего матча.'
    : 'Плей-офф уже начался, а правка меняет его пары. Сначала сбросьте результаты плей-офф, начиная с последних.');
}

function applyPlayoff_(matches, plan) {
  const people = {};
  matches.rows.forEach(function (m) {
    if (cupPosition_(m)) return;
    people[m['ID 1']] = { name: m['Игрок 1'], team: m['Команда 1'] };
    people[m['ID 2']] = { name: m['Игрок 2'], team: m['Команда 2'] };
  });
  plan.forEach(function (change) {
    if (change.frozen) return;
    const position = cupPosition_(change.match);
    const patch = {};
    change.ids.forEach(function (id, side) {
      const person = people[id];
      patch['ID ' + (side + 1)] = id;
      patch['Игрок ' + (side + 1)] = person ? person.name : slotLabel_(matches.rows, position, side);
      patch['Команда ' + (side + 1)] = person ? person.team : '';
    });
    updateRow_(matches, change.match, patch);
  });
}

/**
 * Призёры: победитель и проигравший финала, третье место делят проигравшие в
 * полуфиналах. Если из группы выходили двое, третий — игрок с третьим местом в группе.
 */
function cupPodium_(rows, standings) {
  const loser = function (m) { return cupWinner_(m) === m['ID 1'] ? m['ID 2'] : m['ID 1']; };
  const stage = function (n) {
    return rows.filter(function (m) { const p = cupPosition_(m); return p && p.stage === n; });
  };
  const final = stage(2)[0];
  const third = playoffSize_(rows) === 2 ? [standings[2].id] : stage(4).map(loser);
  return [{ id: cupWinner_(final), place: 1 }, { id: loser(final), place: 2 }]
    .concat(third.map(function (id) { return { id: id, place: 3 }; }));
}
