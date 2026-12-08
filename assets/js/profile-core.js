(function attachProfileCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AllStatsProfileCore = api;
}(globalThis, () => {
  'use strict';

  const STORAGE_KEY = 'allstats-local-profile-v1';
  const STORAGE_VERSION = 1;
  const MAX_DOTA_ACCOUNT_ID = 4294967295n;
  const STEAM_ID64_BASE = 76561197960265728n;
  const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
  const DOTA_TOTAL_FIELDS = Object.freeze([
    'ability_uses',
    'ancient_kills',
    'assists',
    'barracks_killed',
    'buyback_count',
    'camps_stacked',
    'courier_kills',
    'deaths',
    'denies',
    'first_blood_claimed',
    'gold',
    'hero_damage',
    'hero_healing',
    'hero_hits',
    'kills',
    'lane_creep_damage',
    'last_hits',
    'level',
    'neutral_kills',
    'observer_wards_placed',
    'roshan_kills',
    'rune_pickups',
    'runes_activated',
    'sentry_wards_placed',
    'stuns',
    'teamfight_participation',
    'tower_damage',
    'tower_kills',
    'wards_placed',
    'xp',
  ]);

  class ProfileValidationError extends Error {
    constructor(code, message) {
      super(message);
      this.name = 'ProfileValidationError';
      this.code = code;
    }
  }

  function invalid(code, message) {
    throw new ProfileValidationError(code, message);
  }

  function cleanInput(value, maxLength = 512) {
    if (typeof value !== 'string') invalid('INVALID_INPUT', 'Введіть коректне значення.');
    const normalized = value.trim().normalize('NFC');
    if (!normalized || normalized.length > maxLength || CONTROL_CHARACTERS.test(normalized)) {
      invalid('INVALID_INPUT', 'Перевірте формат і довжину значення.');
    }
    return normalized;
  }

  function normalizeDisplayName(value) {
    const name = cleanInput(value, 200);
    const length = Array.from(name).length;
    if (length < 2 || length > 50) {
      invalid('INVALID_DISPLAY_NAME', 'Ім’я має містити від 2 до 50 символів.');
    }
    return name;
  }

  function looksLikeUrl(value) {
    return /^[a-z][a-z\d+.-]*:/i.test(value) || /^www\./i.test(value);
  }

  function decodePathSegment(segment) {
    try {
      const decoded = decodeURIComponent(segment);
      if (!decoded || CONTROL_CHARACTERS.test(decoded)) throw new Error('Invalid segment');
      return decoded;
    } catch {
      invalid('INVALID_PROFILE_URL', 'Посилання на профіль має некоректний шлях.');
    }
  }

  function parseProfileUrl(value, allowedHosts) {
    let url;
    try {
      url = new URL(value);
    } catch {
      invalid('INVALID_PROFILE_URL', 'Введіть коректне HTTPS-посилання на профіль.');
    }

    if (
      url.protocol !== 'https:'
      || !allowedHosts.includes(url.hostname.toLowerCase())
      || url.username
      || url.password
      || url.port
      || url.search
      || url.hash
    ) {
      invalid('INVALID_PROFILE_URL', 'Посилання має вести на офіційний HTTPS-домен профілю.');
    }

    const encodedSegments = url.pathname.split('/').slice(1);
    if (encodedSegments[encodedSegments.length - 1] === '') encodedSegments.pop();
    if (!encodedSegments.length || encodedSegments.some((segment) => !segment)) {
      invalid('INVALID_PROFILE_URL', 'Посилання на профіль має некоректний шлях.');
    }
    return encodedSegments.map(decodePathSegment);
  }

  function normalizeFaceitIdentifier(value) {
    const input = cleanInput(value);
    let nickname = input;

    if (looksLikeUrl(input)) {
      const segments = parseProfileUrl(input, ['www.faceit.com', 'faceit.com']);
      let playersIndex = segments.indexOf('players');
      if (playersIndex === 1 && segments.length > 1) {
        if (!/^[a-z\d_-]{2,16}$/i.test(segments[0])) {
          invalid('INVALID_PROFILE_URL', 'Мовний сегмент FACEIT має некоректний формат.');
        }
      } else if (playersIndex !== 0) {
        invalid('INVALID_PROFILE_URL', 'Очікується сторінка гравця FACEIT.');
      }

      const suffix = segments.slice(playersIndex + 2);
      if (suffix.length && !(suffix.length === 2 && suffix[0] === 'stats' && suffix[1] === 'cs2')) {
        invalid('INVALID_PROFILE_URL', 'Для FACEIT підтримується сторінка гравця або статистика CS2.');
      }
      nickname = segments[playersIndex + 1] || '';
    }

    if (!/^[A-Za-z0-9_.-]{2,50}$/.test(nickname) || nickname === '..') {
      invalid('INVALID_FACEIT_NICKNAME', 'Nickname FACEIT має містити 2–50 латинських літер, цифр, крапок, дефісів або підкреслень.');
    }
    return {
      provider: 'faceit',
      account: nickname,
      profileUrl: `https://www.faceit.com/en/players/${encodeURIComponent(nickname)}`,
    };
  }

  function normalizeDotaAccountId(value) {
    if (!/^\d{1,20}$/.test(value)) invalid('INVALID_DOTA_ID', 'Введіть числовий OpenDota ID або SteamID64.');
    let supplied;
    try {
      supplied = BigInt(value);
    } catch {
      invalid('INVALID_DOTA_ID', 'Числовий ідентифікатор має некоректний формат.');
    }

    if (supplied >= 1n && supplied <= MAX_DOTA_ACCOUNT_ID) return supplied.toString();
    const accountId = supplied - STEAM_ID64_BASE;
    if (accountId >= 1n && accountId <= MAX_DOTA_ACCOUNT_ID) return accountId.toString();
    invalid('INVALID_DOTA_ID', 'ID має бути в межах OpenDota або відповідати SteamID64.');
  }

  function normalizeDotaIdentifier(value) {
    const input = cleanInput(value);
    let identifier = input;

    if (looksLikeUrl(input)) {
      const url = parseProfileUrl(input, [
        'opendota.com',
        'www.opendota.com',
        'steamcommunity.com',
        'www.steamcommunity.com',
      ]);
      const host = new URL(input).hostname.toLowerCase();
      if (host === 'opendota.com' || host === 'www.opendota.com') {
        if (url.length !== 2 || url[0] !== 'players') {
          invalid('INVALID_PROFILE_URL', 'Очікується посилання OpenDota на профіль гравця.');
        }
        identifier = url[1];
      } else if (host === 'steamcommunity.com' || host === 'www.steamcommunity.com') {
        if (url.length === 2 && url[0] === 'id') {
          invalid(
            'DOTA_VANITY_UNSUPPORTED',
            'Steam vanity-імена не розв’язуються без API-ключа. Використайте числовий OpenDota ID або SteamID64.',
          );
        }
        if (url.length !== 2 || url[0] !== 'profiles') {
          invalid('INVALID_PROFILE_URL', 'Очікується SteamID64 у посиланні Steam Community.');
        }
        identifier = url[1];
      }
    }

    const account = normalizeDotaAccountId(identifier);
    return {
      provider: 'dota2',
      account,
      profileUrl: `https://www.opendota.com/players/${account}`,
    };
  }

  function normalizeChessIdentifier(provider, value) {
    if (!['chesscom', 'lichess'].includes(provider)) {
      invalid('INVALID_PROVIDER', 'Оберіть Chess.com або Lichess.');
    }
    const input = cleanInput(value);
    let username = input;

    if (looksLikeUrl(input)) {
      if (provider === 'chesscom') {
        const segments = parseProfileUrl(input, ['www.chess.com', 'chess.com']);
        if (segments.length !== 2 || segments[0] !== 'member') {
          invalid('INVALID_PROFILE_URL', 'Очікується профіль Chess.com /member/{username}.');
        }
        username = segments[1];
      } else {
        const segments = parseProfileUrl(input, ['lichess.org']);
        if (segments.length !== 2 || segments[0] !== '@') {
          invalid('INVALID_PROFILE_URL', 'Очікується профіль Lichess /@/{username}.');
        }
        username = segments[1];
      }
    }

    const validUsername = provider === 'chesscom'
      ? /^[A-Za-z0-9_-]{1,30}$/.test(username)
      : /^[A-Za-z0-9_-]{2,30}$/.test(username);
    if (!validUsername) {
      invalid('INVALID_CHESS_USERNAME', 'Username має містити лише латинські літери, цифри, дефіси або підкреслення.');
    }

    const account = username.toLowerCase();
    return {
      provider,
      account,
      profileUrl: provider === 'chesscom'
        ? `https://www.chess.com/member/${encodeURIComponent(account)}`
        : `https://lichess.org/@/${encodeURIComponent(account)}`,
    };
  }

  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function hasOnlyKeys(value, allowed) {
    return isRecord(value) && Object.keys(value).every((key) => allowed.includes(key));
  }

  function dashboardText(value, maxLength = 80) {
    if (typeof value !== 'string') return null;
    const text = value.trim().normalize('NFC');
    return text && text.length <= maxLength && !CONTROL_CHARACTERS.test(text) ? text : null;
  }

  function nullableInteger(value) {
    return value === null || (Number.isSafeInteger(value) && value >= 0);
  }

  function nullableNumber(value, allowNegative = false) {
    return value === null
      || (typeof value === 'number' && Number.isFinite(value) && (allowNegative || value >= 0));
  }

  function sanitizeDashboardMetric(metric) {
    if (!hasOnlyKeys(metric, ['key', 'label', 'value', 'unit'])) return null;
    const key = dashboardText(metric.key);
    const label = dashboardText(metric.label);
    if (
      !key
      || !/^[a-zA-Z0-9 _%-]+$/.test(key)
      || !label
      || !Number.isFinite(metric.value)
      || metric.value < 0
      || !['number', 'percent'].includes(metric.unit)
      || (metric.unit === 'percent' && metric.value > 100)
    ) return null;
    return { key, label, value: metric.value, unit: metric.unit };
  }

  function sanitizeDashboard(dashboard, provider) {
    const game = provider === 'dota2'
      ? 'dota2'
      : provider === 'faceit'
        ? 'cs2'
        : ['chesscom', 'lichess'].includes(provider) ? 'chess' : null;
    if (!game || !isRecord(dashboard) || dashboard.game !== game) return null;

    if (game === 'dota2') {
      const summary = dashboard.summary;
      if (
        !hasOnlyKeys(dashboard, ['game', 'summary', 'heroes', 'recentMatches', 'totals'])
        || !hasOnlyKeys(summary, ['matches', 'wins', 'losses', 'winRate', 'rank', 'rankTier', 'leaderboardRank'])
        || !nullableInteger(summary.matches)
        || !nullableInteger(summary.wins)
        || !nullableInteger(summary.losses)
        || !nullableNumber(summary.winRate)
        || (summary.winRate !== null && summary.winRate > 100)
        || !(summary.rank === null || dashboardText(summary.rank))
        || !(summary.rankTier === null || (Number.isInteger(summary.rankTier) && summary.rankTier >= 0 && summary.rankTier <= 99))
        || !(summary.leaderboardRank === null || (Number.isSafeInteger(summary.leaderboardRank) && summary.leaderboardRank > 0))
        || !Array.isArray(dashboard.heroes)
        || dashboard.heroes.length > 200
        || !Array.isArray(dashboard.recentMatches)
        || dashboard.recentMatches.length > 20
        || !Array.isArray(dashboard.totals)
        || dashboard.totals.length > 50
      ) return null;

      const heroes = [];
      for (const hero of dashboard.heroes) {
        if (
          !hasOnlyKeys(hero, ['heroId', 'games', 'wins', 'losses', 'winRate'])
          || !Number.isSafeInteger(hero.heroId)
          || hero.heroId < 1
          || !Number.isSafeInteger(hero.games)
          || hero.games < 0
          || !Number.isSafeInteger(hero.wins)
          || hero.wins < 0
          || hero.wins > hero.games
          || !Number.isSafeInteger(hero.losses)
          || hero.losses < 0
          || hero.wins + hero.losses !== hero.games
          || !nullableNumber(hero.winRate)
          || (hero.winRate !== null && hero.winRate > 100)
          || (hero.games === 0 && hero.winRate !== null)
          || (hero.games > 0 && hero.winRate === null)
        ) return null;
        heroes.push({
          heroId: hero.heroId,
          games: hero.games,
          wins: hero.wins,
          losses: hero.losses,
          winRate: hero.winRate,
        });
      }

      const recentMatches = [];
      for (const match of dashboard.recentMatches) {
        if (
          !hasOnlyKeys(match, [
            'id', 'heroId', 'result', 'mode', 'startedAt', 'duration',
            'kills', 'deaths', 'assists', 'gpm', 'xpm',
          ])
          || !Number.isSafeInteger(match.id)
          || match.id < 1
          || !(match.heroId === null || (Number.isSafeInteger(match.heroId) && match.heroId > 0))
          || !['win', 'loss', 'unknown'].includes(match.result)
          || !nullableInteger(match.mode)
          || !nullableInteger(match.startedAt)
          || !nullableInteger(match.duration)
          || !nullableInteger(match.kills)
          || !nullableInteger(match.deaths)
          || !nullableInteger(match.assists)
          || !nullableInteger(match.gpm)
          || !nullableInteger(match.xpm)
        ) return null;
        recentMatches.push({
          id: match.id,
          heroId: match.heroId,
          result: match.result,
          mode: match.mode,
          startedAt: match.startedAt,
          duration: match.duration,
          kills: match.kills,
          deaths: match.deaths,
          assists: match.assists,
          gpm: match.gpm,
          xpm: match.xpm,
        });
      }

      const totals = [];
      for (const item of dashboard.totals) {
        const label = isRecord(item) ? dashboardText(item.label) : null;
        if (
          !hasOnlyKeys(item, ['field', 'label', 'count', 'sum', 'average'])
          || !DOTA_TOTAL_FIELDS.includes(item.field)
          || !label
          || !Number.isSafeInteger(item.count)
          || item.count < 1
          || !Number.isFinite(item.sum)
          || item.sum < 0
          || !Number.isFinite(item.average)
          || item.average < 0
        ) return null;
        totals.push({ field: item.field, label, count: item.count, sum: item.sum, average: item.average });
      }

      return {
        game,
        summary: {
          matches: summary.matches,
          wins: summary.wins,
          losses: summary.losses,
          winRate: summary.winRate,
          rank: summary.rank,
          rankTier: summary.rankTier,
          leaderboardRank: summary.leaderboardRank,
        },
        heroes,
        recentMatches,
        totals,
      };
    }

    if (game === 'chess') return sanitizeChessDashboard(dashboard);
    return sanitizeCs2Dashboard(dashboard);
  }

  function sanitizeChessDashboard(dashboard) {
    if (!hasOnlyKeys(dashboard, ['game', 'summary', 'modes', 'puzzles'])) return null;
    const summary = dashboard.summary;
    if (
      !hasOnlyKeys(summary, ['all', 'wins', 'losses', 'draws'])
      || !nullableInteger(summary.all)
      || !nullableInteger(summary.wins)
      || !nullableInteger(summary.losses)
      || !nullableInteger(summary.draws)
      || !Array.isArray(dashboard.modes)
      || dashboard.modes.length > 24
      || !Array.isArray(dashboard.puzzles)
      || dashboard.puzzles.length > 30
    ) return null;

    const modes = [];
    for (const mode of dashboard.modes) {
      const label = isRecord(mode) ? dashboardText(mode.label) : null;
      if (
        !hasOnlyKeys(mode, [
          'code', 'label', 'currentRating', 'bestRating', 'ratingDeviation', 'games',
          'wins', 'losses', 'draws', 'timePerMove', 'progress', 'provisional',
        ])
        || typeof mode.code !== 'string'
        || !/^[a-z0-9_]{1,40}$/i.test(mode.code)
        || !label
        || !nullableNumber(mode.currentRating)
        || !nullableNumber(mode.bestRating)
        || !nullableNumber(mode.ratingDeviation)
        || !nullableInteger(mode.games)
        || !nullableInteger(mode.wins)
        || !nullableInteger(mode.losses)
        || !nullableInteger(mode.draws)
        || !nullableNumber(mode.timePerMove)
        || !nullableNumber(mode.progress, true)
        || !(mode.provisional === null || typeof mode.provisional === 'boolean')
      ) return null;
      modes.push({
        code: mode.code,
        label,
        currentRating: mode.currentRating,
        bestRating: mode.bestRating,
        ratingDeviation: mode.ratingDeviation,
        games: mode.games,
        wins: mode.wins,
        losses: mode.losses,
        draws: mode.draws,
        timePerMove: mode.timePerMove,
        progress: mode.progress,
        provisional: mode.provisional,
      });
    }

    const puzzleCodes = [
      'tactics-highest',
      'tactics-lowest',
      'puzzle-rush-best',
      'puzzle-rush-daily',
      'lichess-rating',
      'lichess-games',
      'lichess-deviation',
    ];
    const puzzles = [];
    for (const puzzle of dashboard.puzzles) {
      const label = isRecord(puzzle) ? dashboardText(puzzle.label) : null;
      if (
        !hasOnlyKeys(puzzle, ['code', 'label', 'value'])
        || !puzzleCodes.includes(puzzle.code)
        || !label
        || !Number.isFinite(puzzle.value)
        || puzzle.value < 0
      ) return null;
      puzzles.push({ code: puzzle.code, label, value: puzzle.value });
    }
    return {
      game: 'chess',
      summary: {
        all: summary.all,
        wins: summary.wins,
        losses: summary.losses,
        draws: summary.draws,
      },
      modes,
      puzzles,
    };
  }

  function sanitizeCs2Dashboard(dashboard) {
    if (!hasOnlyKeys(dashboard, [
      'game', 'faceitElo', 'skillLevel', 'lifetimeMatches', 'lifetimeWins',
      'winRate', 'kd', 'headshotRate', 'lifetime', 'maps', 'history',
    ])) return null;
    if (
      !nullableNumber(dashboard.faceitElo)
      || !nullableInteger(dashboard.skillLevel)
      || (dashboard.skillLevel !== null && dashboard.skillLevel > 10)
      || !nullableInteger(dashboard.lifetimeMatches)
      || !nullableInteger(dashboard.lifetimeWins)
      || !nullableNumber(dashboard.winRate)
      || (dashboard.winRate !== null && dashboard.winRate > 100)
      || !nullableNumber(dashboard.kd)
      || !nullableNumber(dashboard.headshotRate)
      || (dashboard.headshotRate !== null && dashboard.headshotRate > 100)
      || !Array.isArray(dashboard.lifetime)
      || dashboard.lifetime.length > 200
      || !Array.isArray(dashboard.maps)
      || dashboard.maps.length > 32
      || !Array.isArray(dashboard.history)
      || dashboard.history.length > 20
    ) return null;

    const lifetime = dashboard.lifetime.map(sanitizeDashboardMetric);
    if (lifetime.some((metric) => metric === null)) return null;
    const maps = [];
    for (const map of dashboard.maps) {
      const name = isRecord(map) ? dashboardText(map.name) : null;
      if (
        !hasOnlyKeys(map, ['name', 'stats'])
        || !name
        || !Array.isArray(map.stats)
        || map.stats.length > 20
      ) return null;
      const stats = map.stats.map(sanitizeDashboardMetric);
      if (stats.some((metric) => metric === null)) return null;
      maps.push({ name, stats });
    }

    const history = [];
    for (const match of dashboard.history) {
      const mode = isRecord(match) && match.mode !== null ? dashboardText(match.mode) : null;
      const score = isRecord(match) && match.score !== null ? dashboardText(match.score, 20) : null;
      if (
        !hasOnlyKeys(match, ['id', 'result', 'mode', 'startedAt', 'score', 'map', 'kills', 'deaths', 'assists', 'elo', 'kd', 'hltv'])
        || typeof match.id !== 'string'
        || !/^[A-Za-z0-9_-]{1,100}$/.test(match.id)
        || !['win', 'loss', 'unknown'].includes(match.result)
        || !(match.mode === null || mode)
        || !(match.startedAt === null || (Number.isSafeInteger(match.startedAt) && match.startedAt >= 0))
        || !(match.score === null || (score && /^\d{1,3}:\d{1,3}$/.test(score)))
      ) return null;
      const extras = {};
      for (const key of ['kills', 'deaths', 'assists', 'elo', 'kd', 'hltv']) {
        if (match[key] === undefined) continue;
        if (!nullableNumber(match[key]) || (['kills', 'deaths', 'assists', 'elo'].includes(key) && !nullableInteger(match[key]))) return null;
        extras[key] = match[key];
      }
      if (match.map !== undefined) {
        if (match.map !== null && !dashboardText(match.map)) return null;
        extras.map = match.map;
      }
      history.push({
        ...extras,
        id: match.id,
        result: match.result,
        mode,
        startedAt: match.startedAt,
        score,
      });
    }

    return {
      game: 'cs2',
      faceitElo: dashboard.faceitElo,
      skillLevel: dashboard.skillLevel,
      lifetimeMatches: dashboard.lifetimeMatches,
      lifetimeWins: dashboard.lifetimeWins,
      winRate: dashboard.winRate,
      kd: dashboard.kd,
      headshotRate: dashboard.headshotRate,
      lifetime,
      maps,
      history,
    };
  }

  function sanitizeSnapshot(snapshot, provider, account) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
    if (snapshot.provider !== provider || snapshot.account !== account) return null;
    if (typeof snapshot.fetchedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.fetchedAt))) return null;
    if (!Array.isArray(snapshot.metrics) || snapshot.metrics.length > 30) return null;

    const displayName = typeof snapshot.displayName === 'string'
      ? snapshot.displayName.trim().normalize('NFC').slice(0, 100)
      : '';
    if (CONTROL_CHARACTERS.test(displayName)) return null;

    function sanitizeMetric(metric) {
      if (!metric || typeof metric.label !== 'string') return null;
      const label = metric.label.trim().normalize('NFC');
      const value = typeof metric.value === 'number' && Number.isFinite(metric.value)
        ? String(metric.value)
        : typeof metric.value === 'string' ? metric.value.trim().normalize('NFC') : '';
      if (
        !label
        || label.length > 80
        || value.length > 160
        || CONTROL_CHARACTERS.test(label)
        || CONTROL_CHARACTERS.test(value)
      ) return null;
      return { label, value };
    }

    const metrics = snapshot.metrics.map(sanitizeMetric);
    if (metrics.some((metric) => metric === null)) return null;

    const sections = [];
    if (snapshot.sections !== undefined) {
      if (!Array.isArray(snapshot.sections) || snapshot.sections.length > 32) return null;
      let totalSectionMetrics = 0;
      for (const section of snapshot.sections) {
        if (
          !section
          || typeof section.title !== 'string'
          || !Array.isArray(section.metrics)
          || section.metrics.length > 250
        ) return null;
        const title = section.title.trim().normalize('NFC');
        if (!title || title.length > 80 || CONTROL_CHARACTERS.test(title)) return null;
        const sectionMetrics = section.metrics.map(sanitizeMetric);
        if (sectionMetrics.some((metric) => metric === null)) return null;
        totalSectionMetrics += sectionMetrics.length;
        if (totalSectionMetrics > 600) return null;
        sections.push({ title, metrics: sectionMetrics });
      }
    }

    let warnings = [];
    if (snapshot.warnings !== undefined) {
      if (!Array.isArray(snapshot.warnings) || snapshot.warnings.length > 20) return null;
      warnings = snapshot.warnings.map((warning) => (
        typeof warning === 'string' ? warning.trim().normalize('NFC') : ''
      ));
      if (warnings.some((warning) => (
        !warning || warning.length > 240 || CONTROL_CHARACTERS.test(warning)
      ))) return null;
    }

    let dashboard;
    if (snapshot.dashboard !== undefined) {
      dashboard = sanitizeDashboard(snapshot.dashboard, provider);
      if (!dashboard) return null;
    }

    const sanitized = {
      provider,
      account,
      displayName,
      metrics,
      sections,
      warnings,
      fetchedAt: new Date(Date.parse(snapshot.fetchedAt)).toISOString(),
    };
    if (dashboard) sanitized.dashboard = dashboard;
    const snapshotSizeLimit = dashboard ? 200000 : 50000;
    if (JSON.stringify(sanitized).length > snapshotSizeLimit) return null;
    return sanitized;
  }

  function emptyProfileState() {
    return { version: STORAGE_VERSION, active: false, profile: null };
  }

  function sanitizeProfileState(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== STORAGE_VERSION) {
      invalid('INVALID_STORAGE_SCHEMA', 'Збережена версія профілю не підтримується.');
    }
    if (typeof value.active !== 'boolean') invalid('INVALID_STORAGE_SCHEMA', 'Стан профілю пошкоджений.');
    if (value.profile === null) {
      if (value.active) invalid('INVALID_STORAGE_SCHEMA', 'Активна сесія не має профілю.');
      return emptyProfileState();
    }
    if (!value.profile || typeof value.profile !== 'object' || Array.isArray(value.profile)) {
      invalid('INVALID_STORAGE_SCHEMA', 'Дані профілю пошкоджені.');
    }

    const displayName = normalizeDisplayName(value.profile.displayName);
    const storedGames = value.profile.games && typeof value.profile.games === 'object'
      ? value.profile.games
      : {};
    const games = { cs2: null, dota2: null, chess: null };
    const gameEntries = [
      ['cs2', 'faceit', normalizeFaceitIdentifier],
      ['dota2', 'dota2', normalizeDotaIdentifier],
    ];

    for (const [game, provider, normalize] of gameEntries) {
      const binding = storedGames[game];
      if (!binding) continue;
      if (typeof binding.account !== 'string') invalid('INVALID_STORAGE_SCHEMA', 'Ідентифікатор гри пошкоджений.');
      const normalized = normalize(binding.account);
      const snapshot = sanitizeSnapshot(binding.snapshot, provider, normalized.account);
      const status = binding.status === 'pending' ? 'pending' : snapshot ? 'verified' : 'pending';
      games[game] = { provider, account: normalized.account, snapshot, status };
    }

    const chess = storedGames.chess;
    if (chess) {
      if (typeof chess.provider !== 'string' || typeof chess.account !== 'string') {
        invalid('INVALID_STORAGE_SCHEMA', 'Прив’язка шахового профілю пошкоджена.');
      }
      const normalized = normalizeChessIdentifier(chess.provider, chess.account);
      const snapshot = sanitizeSnapshot(chess.snapshot, normalized.provider, normalized.account);
      games.chess = {
        provider: normalized.provider,
        account: normalized.account,
        snapshot,
        status: chess.status === 'pending' ? 'pending' : snapshot ? 'verified' : 'pending',
      };
    }

    const sanitizedState = {
      version: STORAGE_VERSION,
      active: value.active,
      profile: { displayName, games },
    };
    if (JSON.stringify(sanitizedState).length > 610000) {
      invalid('INVALID_STORAGE_SCHEMA', 'Збережений знімок статистики перевищує дозволений розмір.');
    }
    return sanitizedState;
  }

  function readProfileState(storage) {
    if (!storage || typeof storage.getItem !== 'function') {
      return { ok: false, kind: 'unavailable', exists: false, state: emptyProfileState() };
    }
    let raw;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch {
      return { ok: false, kind: 'unavailable', exists: false, state: emptyProfileState() };
    }
    if (raw === null) return { ok: true, kind: 'empty', exists: false, state: emptyProfileState() };
    try {
      return {
        ok: true,
        kind: 'loaded',
        exists: true,
        state: sanitizeProfileState(JSON.parse(raw)),
      };
    } catch {
      return { ok: false, kind: 'corrupt', exists: true, state: emptyProfileState() };
    }
  }

  function writeProfileState(storage, state) {
    if (!storage || typeof storage.setItem !== 'function') {
      return { ok: false, kind: 'unavailable', state };
    }
    try {
      const sanitized = sanitizeProfileState(state);
      storage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
      return { ok: true, state: sanitized };
    } catch {
      return { ok: false, kind: 'write-failed', state };
    }
  }

  return {
    STORAGE_KEY,
    STORAGE_VERSION,
    DOTA_TOTAL_FIELDS,
    ProfileValidationError,
    emptyProfileState,
    normalizeDisplayName,
    normalizeFaceitIdentifier,
    normalizeDotaIdentifier,
    normalizeChessIdentifier,
    sanitizeSnapshot,
    sanitizeProfileState,
    readProfileState,
    writeProfileState,
  };
}));
