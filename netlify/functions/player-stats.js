'use strict';

const ProfileCore = require('../../assets/js/profile-core.js');

class PublicError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function jsonResponse(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  };
}

function failure(statusCode, code, message) {
  throw new PublicError(statusCode, code, message);
}

function requestParameters(event) {
  const params = event.queryStringParameters || {};
  return {
    provider: typeof params.provider === 'string' ? params.provider : '',
    account: typeof params.account === 'string' ? params.account : '',
  };
}

function normalizeAccount(provider, account) {
  try {
    if (provider === 'faceit') return ProfileCore.normalizeFaceitIdentifier(account);
    if (provider === 'dota2') return ProfileCore.normalizeDotaIdentifier(account);
    if (provider === 'chesscom' || provider === 'lichess') {
      return ProfileCore.normalizeChessIdentifier(provider, account);
    }
  } catch (error) {
    if (error instanceof ProfileCore.ProfileValidationError) {
      failure(400, error.code, error.message);
    }
    throw error;
  }
  failure(400, 'INVALID_PROVIDER', 'Непідтримуване джерело статистики.');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function nonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function positiveApiInteger(value) {
  if (Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value !== 'string' || !/^\d{1,16}$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function textMetric(label, value) {
  return { label, value: String(value) };
}

function displayText(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim().normalize('NFC');
  if (!cleaned || cleaned.length > 100 || /[\u0000-\u001f\u007f-\u009f]/.test(cleaned)) return fallback;
  return cleaned;
}

function safeMetricLabel(value, fallback = 'Показник') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim().normalize('NFC');
  if (!cleaned || cleaned.length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(cleaned)) return fallback;
  return cleaned;
}

function upstreamStatusError(status) {
  if (status === 404) failure(404, 'PLAYER_NOT_FOUND', 'Профіль не знайдено у вибраному сервісі.');
  if (status === 429) failure(429, 'UPSTREAM_RATE_LIMITED', 'Сервіс обмежив запити. Спробуйте пізніше.');
  if (status >= 500) failure(502, 'UPSTREAM_UNAVAILABLE', 'Сервіс статистики тимчасово недоступний.');
  failure(502, 'UPSTREAM_ERROR', 'Сервіс статистики не зміг обробити запит.');
}

async function fetchJson(fetcher, url, options) {
  let response;
  try {
    response = await fetcher(url, { ...options, redirect: 'error' });
  } catch {
    if (options.signal.aborted) throw new PublicError(504, 'UPSTREAM_TIMEOUT', 'Час очікування статистики вичерпано.');
    throw new PublicError(502, 'UPSTREAM_UNAVAILABLE', 'Не вдалося з’єднатися із сервісом статистики.');
  }
  if (!response || typeof response.ok !== 'boolean') {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'Сервіс статистики повернув некоректну відповідь.');
  }
  if (!response.ok) upstreamStatusError(response.status);
  try {
    return await response.json();
  } catch {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'Сервіс статистики повернув некоректні дані.');
  }
}

async function optionalJson(fetcher, url, options, warnings, warning, timeoutMs = 2000) {
  const parentSignal = options.signal;
  if (parentSignal && parentSignal.aborted) {
    throw new PublicError(504, 'UPSTREAM_TIMEOUT', 'Час очікування статистики вичерпано.');
  }

  const childController = new AbortController();
  let timer;
  let parentAbortListener;
  let childTimedOut = false;
  let parentAborted = false;
  const fetchPromise = fetchJson(fetcher, url, {
    ...options,
    signal: childController.signal,
  }).then(
    (payload) => ({ kind: 'payload', payload }),
    (error) => ({ kind: 'error', error }),
  );
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      childTimedOut = true;
      childController.abort();
      resolve({ kind: 'timeout' });
    }, timeoutMs);
  });
  const parentAbortPromise = new Promise((resolve) => {
    if (!parentSignal) return;
    parentAbortListener = () => {
      parentAborted = true;
      childController.abort();
      resolve({ kind: 'parent-abort' });
    };
    parentSignal.addEventListener('abort', parentAbortListener, { once: true });
  });

  try {
    const result = await Promise.race([fetchPromise, timeoutPromise, parentAbortPromise]);
    if (parentAborted || result.kind === 'parent-abort') {
      throw new PublicError(504, 'UPSTREAM_TIMEOUT', 'Час очікування статистики вичерпано.');
    }
    if (result.kind === 'payload') return result.payload;
    if (result.kind === 'error' && !childTimedOut) {
      warnings.push(warning);
      return null;
    }
    warnings.push(warning);
    return null;
  } finally {
    clearTimeout(timer);
    if (parentSignal && parentAbortListener) {
      parentSignal.removeEventListener('abort', parentAbortListener);
    }
  }
}

function buildResult(provider, account, profileUrl, displayName, metrics, sections = [], warnings = [], dashboard = null) {
  let detailMetricCount = 0;
  let wasTruncated = sections.length > 32 || metrics.length > 30 || warnings.length > 20;
  const boundedSections = [];
  for (const section of sections.slice(0, 32)) {
    if (!section || typeof section.title !== 'string' || !Array.isArray(section.metrics)) continue;
    const remaining = Math.max(0, 600 - detailMetricCount);
    const sectionMetrics = section.metrics.slice(0, Math.min(250, remaining));
    if (sectionMetrics.length < section.metrics.length) wasTruncated = true;
    detailMetricCount += sectionMetrics.length;
    if (sectionMetrics.length) {
      boundedSections.push({ title: section.title.slice(0, 80), metrics: sectionMetrics });
    }
  }
  const result = {
    provider,
    account,
    displayName,
    profileUrl,
    metrics: metrics.slice(0, 30),
    sections: boundedSections,
    warnings: warnings.slice(0, 20),
    fetchedAt: new Date().toISOString(),
  };
  if (dashboard) result.dashboard = dashboard;

  const addTruncationWarning = () => {
    const message = 'Детальну статистику скорочено до підтримуваних меж сховища.';
    if (!result.warnings.includes(message)) {
      if (result.warnings.length >= 20) result.warnings.pop();
      result.warnings.push(message);
    }
  };
  if (wasTruncated) addTruncationWarning();

  if (JSON.stringify(result).length > 200000 && !wasTruncated) {
    wasTruncated = true;
    addTruncationWarning();
  }
  while (JSON.stringify(result).length > 200000) {
    if (!wasTruncated) {
      wasTruncated = true;
      addTruncationWarning();
    }
    let trimmedDashboard = false;
    if (result.dashboard) {
      const collections = result.dashboard.game === 'dota2'
        ? ['recentMatches', 'heroes', 'totals']
        : result.dashboard.game === 'chess'
          ? ['puzzles', 'modes']
          : ['history', 'maps', 'lifetime'];
      for (const key of collections) {
        if (result.dashboard[key] && result.dashboard[key].length) {
          result.dashboard[key].pop();
          trimmedDashboard = true;
          break;
        }
      }
    }
    if (trimmedDashboard) continue;
    if (!result.sections.length) break;
    const lastSection = result.sections[result.sections.length - 1];
    lastSection.metrics.pop();
    if (!lastSection.metrics.length) result.sections.pop();
  }
  if (JSON.stringify(result).length > 200000) {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'Публічні дані перевищили безпечний розмір відповіді.');
  }
  return result;
}

const DOTA_TOTAL_LABELS = Object.freeze({
  ability_uses: 'Застосування здібностей',
  ancient_kills: 'Знищення Ancient',
  assists: 'Допомоги',
  barracks_killed: 'Знищені бараки',
  buyback_count: 'Викуплення',
  camps_stacked: 'Застакані табори',
  courier_kills: 'Вбиті кур’єри',
  deaths: 'Смерті',
  denies: 'Денаї',
  first_blood_claimed: 'First Blood',
  gold: 'Золото',
  hero_damage: 'Шкода героям',
  hero_healing: 'Зцілення героїв',
  hero_hits: 'Влучання по героях',
  kills: 'Вбивства',
  lane_creep_damage: 'Шкода крипам',
  last_hits: 'Добивання',
  level: 'Рівень',
  neutral_kills: 'Нейтральні кріпи',
  observer_wards_placed: 'Observer wards',
  roshan_kills: 'Вбивства Roshan',
  rune_pickups: 'Підібрані руни',
  runes_activated: 'Активовані руни',
  sentry_wards_placed: 'Sentry wards',
  stuns: 'Тривалість оглушення',
  teamfight_participation: 'Участь у командних боях',
  tower_damage: 'Шкода вежам',
  tower_kills: 'Знищення веж',
  wards_placed: 'Поставлені варди',
  xp: 'Досвід',
});

async function dotaStats(fetcher, account, signal, optionalTimeoutMs) {
  const headers = { Accept: 'application/json' };
  const player = await fetchJson(
    fetcher,
    `https://api.opendota.com/api/players/${encodeURIComponent(account)}`,
    { method: 'GET', headers, signal },
  );
  if (!isRecord(player) || !Object.prototype.hasOwnProperty.call(player, 'profile')) {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'OpenDota повернув неповні дані профілю.');
  }
  const profile = isRecord(player.profile) ? player.profile : null;
  if (!profile) failure(404, 'PLAYER_NOT_FOUND', 'OpenDota не підтвердив наявність публічного профілю.');

  const results = await fetchJson(
    fetcher,
    `https://api.opendota.com/api/players/${encodeURIComponent(account)}/wl`,
    { method: 'GET', headers, signal },
  );
  if (!isRecord(results) || !nonNegativeInteger(results.win) || !nonNegativeInteger(results.lose)) {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'OpenDota повернув некоректну статистику матчів.');
  }

  const wins = results.win;
  const losses = results.lose;
  const total = wins + losses;
  if (!Number.isSafeInteger(total)) failure(502, 'UPSTREAM_INVALID_RESPONSE', 'OpenDota повернув некоректну кількість матчів.');
  const winRate = total ? `${((wins / total) * 100).toFixed(1)}%` : 'Немає зіграних матчів';
  const metrics = [
    textMetric('Матчі', total),
    textMetric('Перемоги', wins),
    textMetric('Поразки', losses),
    textMetric('Частка перемог', winRate),
  ];
  const sections = [{
    title: 'Загальна статистика',
    metrics: [
      textMetric('Матчі', total),
      textMetric('Перемоги', wins),
      textMetric('Поразки', losses),
      textMetric('Частка перемог', winRate),
    ],
  }];
  const dashboard = {
    game: 'dota2',
    summary: {
      matches: total,
      wins,
      losses,
      winRate: total ? (wins / total) * 100 : null,
      rank: null,
      rankTier: null,
      leaderboardRank: null,
    },
    heroes: [],
    recentMatches: [],
    totals: [],
  };
  const rankNames = ['Невизначений', 'Herald', 'Guardian', 'Crusader', 'Archon', 'Legend', 'Ancient', 'Divine', 'Immortal', 'Immortal'];
  const rankTier = Number.isInteger(player.rank_tier) && player.rank_tier >= 0 && player.rank_tier <= 99
    ? player.rank_tier
    : null;
  const rankMetrics = [];
  if (rankTier !== null) {
    const medal = Math.floor(rankTier / 10);
    const star = rankTier % 10;
    const rankLabel = medal === 0 ? 'Unranked' : `${rankNames[medal]}${star > 0 ? ` ${star}` : ''}`;
    dashboard.summary.rank = rankLabel;
    dashboard.summary.rankTier = rankTier;
    rankMetrics.push(textMetric('Ранг', `${rankLabel} · код ${rankTier}`));
    metrics.push(textMetric('Ранг', rankLabel));
    metrics.push(textMetric('Rank tier · код', rankTier));
  }
  if (nonNegativeInteger(player.leaderboard_rank) && player.leaderboard_rank > 0) {
    dashboard.summary.leaderboardRank = player.leaderboard_rank;
    rankMetrics.push(textMetric('Місце в таблиці лідерів', player.leaderboard_rank));
  }
  if (
    isRecord(player.mmr_estimate)
    && finiteNonNegative(player.mmr_estimate.estimate)
  ) {
    rankMetrics.push(textMetric('Орієнтовний MMR за оцінкою OpenDota', formatNumber(player.mmr_estimate.estimate)));
  }
  if (rankMetrics.length) sections.push({ title: 'Ранг і рейтинг', metrics: rankMetrics });

  const warnings = [];
  const baseUrl = `https://api.opendota.com/api/players/${encodeURIComponent(account)}`;
  const totals = await optionalJson(fetcher, `${baseUrl}/totals`, {
    method: 'GET', headers, signal,
  }, warnings, 'OpenDota не надав додаткові підсумкові показники.', optionalTimeoutMs);
  if (Array.isArray(totals)) {
    if (totals.length > 50) warnings.push('OpenDota надав понад 50 рядків показників; додаткові рядки не показано.');
    const totalMetrics = [];
    totals.slice(0, 50).forEach((item) => {
      if (!isRecord(item) || typeof item.field !== 'string') return;
      const label = safeMetricLabel(item.field, '');
      if (!label || !finiteNonNegative(item.sum) || !nonNegativeInteger(item.n) || item.n === 0) return;
      totalMetrics.push(textMetric(`${label} · сума`, formatNumber(item.sum)));
      totalMetrics.push(textMetric(`${label} · матчів`, item.n));
      totalMetrics.push(textMetric(`${label} · середнє`, formatNumber(item.sum / item.n)));
      const field = item.field.toLowerCase();
      const dashboardLabel = DOTA_TOTAL_LABELS[field];
      if (
        dashboardLabel
        && ProfileCore.DOTA_TOTAL_FIELDS.includes(field)
        && Number.isFinite(item.sum / item.n)
      ) {
        dashboard.totals.push({
          field,
          label: dashboardLabel,
          count: item.n,
          sum: item.sum,
          average: item.sum / item.n,
        });
      }
    });
    if (totalMetrics.length) sections.push({ title: 'Підсумки OpenDota', metrics: totalMetrics });
  } else if (totals !== null) {
    warnings.push('OpenDota повернув підсумкові показники в неочікуваному форматі.');
  }

  const heroes = await optionalJson(fetcher, `${baseUrl}/heroes`, {
    method: 'GET', headers, signal,
  }, warnings, 'OpenDota не надав статистику за героями.', optionalTimeoutMs);
  if (Array.isArray(heroes)) {
    const heroMetrics = [];
    heroes.slice(0, 200).forEach((hero) => {
      const heroId = isRecord(hero) ? positiveApiInteger(hero.hero_id) : null;
      if (
        !isRecord(hero)
        || heroId === null
        || !nonNegativeInteger(hero.games)
        || !nonNegativeInteger(hero.win)
      ) return;
      const rate = hero.games > 0 ? `${((hero.win / hero.games) * 100).toFixed(1)}%` : 'Немає матчів';
      heroMetrics.push(textMetric(`Hero ID ${heroId}`, `${hero.games} ігор · ${hero.win} перемог · ${rate}`));
      if (hero.win <= hero.games) {
        dashboard.heroes.push({
          heroId,
          games: hero.games,
          wins: hero.win,
          losses: hero.games - hero.win,
          winRate: hero.games ? (hero.win / hero.games) * 100 : null,
        });
      }
    });
    if (heroMetrics.length) sections.push({ title: 'Статистика за героями', metrics: heroMetrics });
  } else if (heroes !== null) {
    warnings.push('OpenDota повернув статистику героїв у неочікуваному форматі.');
  }

  const recent = await optionalJson(fetcher, `${baseUrl}/recentMatches`, {
    method: 'GET', headers, signal,
  }, warnings, 'OpenDota не надав список останніх матчів.', optionalTimeoutMs);
  if (Array.isArray(recent)) {
    if (recent.length > 20) warnings.push('OpenDota надав понад 20 останніх матчів; додаткові матчі не показано.');
    recent.slice(0, 20).forEach((match) => {
      if (!isRecord(match) || !nonNegativeInteger(match.match_id) || match.match_id < 1) return;
      const matchMetrics = [];
      if (Number.isInteger(match.player_slot) && typeof match.radiant_win === 'boolean') {
        const playerRadiant = match.player_slot < 128;
        const won = playerRadiant === match.radiant_win;
        matchMetrics.push(textMetric('Результат', won ? 'Перемога' : 'Поразка'));
      }
      const playerRadiant = Number.isInteger(match.player_slot)
        && match.player_slot >= 0
        && match.player_slot < 128;
      const validSlot = Number.isInteger(match.player_slot) && match.player_slot >= 0 && match.player_slot <= 255;
      const result = validSlot && typeof match.radiant_win === 'boolean'
        ? (playerRadiant === match.radiant_win ? 'win' : 'loss')
        : 'unknown';
      for (const [keys, label] of [
        [['kills'], 'Вбивства'],
        [['deaths'], 'Смерті'],
        [['assists'], 'Допомоги'],
        [['gold_per_min', 'gpm'], 'GPM'],
        [['xp_per_min', 'xpm'], 'XPM'],
      ]) {
        const value = keys.map((key) => match[key]).find(nonNegativeInteger);
        if (value !== undefined) matchMetrics.push(textMetric(label, value));
      }
      if (nonNegativeInteger(match.duration)) {
        const minutes = Math.floor(match.duration / 60);
        const seconds = String(match.duration % 60).padStart(2, '0');
        matchMetrics.push(textMetric('Тривалість', `${minutes}:${seconds}`));
      }
      dashboard.recentMatches.push({
        id: match.match_id,
        heroId: positiveApiInteger(match.hero_id),
        result,
        mode: nonNegativeInteger(match.game_mode) ? match.game_mode : null,
        startedAt: nonNegativeInteger(match.start_time) ? match.start_time : null,
        duration: nonNegativeInteger(match.duration) ? match.duration : null,
        kills: nonNegativeInteger(match.kills) ? match.kills : null,
        deaths: nonNegativeInteger(match.deaths) ? match.deaths : null,
        assists: nonNegativeInteger(match.assists) ? match.assists : null,
        gpm: nonNegativeInteger(match.gold_per_min) ? match.gold_per_min
          : nonNegativeInteger(match.gpm) ? match.gpm : null,
        xpm: nonNegativeInteger(match.xp_per_min) ? match.xp_per_min
          : nonNegativeInteger(match.xpm) ? match.xpm : null,
      });
      sections.push({ title: `Матч #${match.match_id}`, metrics: matchMetrics });
    });
  } else if (recent !== null) {
    warnings.push('OpenDota повернув останні матчі в неочікуваному форматі.');
  }

  const normalized = ProfileCore.normalizeDotaIdentifier(account);
  return buildResult(
    'dota2',
    normalized.account,
    normalized.profileUrl,
    displayText(profile && profile.personaname, `OpenDota · ${normalized.account}`),
    metrics,
    sections,
    warnings,
    dashboard,
  );
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

async function chessComStats(fetcher, account, signal) {
  const normalized = ProfileCore.normalizeChessIdentifier('chesscom', account);
  const profile = await fetchJson(
    fetcher,
    `https://api.chess.com/pub/player/${encodeURIComponent(normalized.account)}`,
    { method: 'GET', headers: { Accept: 'application/json' }, signal },
  );
  if (!isRecord(profile) || typeof profile.username !== 'string') {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'Chess.com повернув неповний публічний профіль.');
  }

  const warnings = [];
  let payload = {};
  try {
    payload = await fetchJson(
      fetcher,
      `https://api.chess.com/pub/player/${encodeURIComponent(normalized.account)}/stats`,
      { method: 'GET', headers: { Accept: 'application/json' }, signal },
    );
    if (!isRecord(payload)) {
      payload = {};
      warnings.push('Chess.com повернув статистику в неочікуваному форматі.');
    }
  } catch (error) {
    if (error instanceof PublicError && error.statusCode === 404) {
      warnings.push('Публічний профіль існує, але Chess.com не повернув статистику для нього.');
    } else {
      throw error;
    }
  }

  const modeNames = {
    chess_rapid: 'Rapid',
    chess_blitz: 'Blitz',
    chess_bullet: 'Bullet',
    chess_daily: 'Daily',
    chess960: 'Chess960',
    chess_960: 'Chess960',
    chess_king_of_the_hill: 'King of the Hill',
    chess_three_check: 'Three-check',
    chess_fog_of_war: 'Fog of War',
  };
  const modeMetrics = [];
  const dashboard = {
    game: 'chess',
    summary: { all: null, wins: null, losses: null, draws: null },
    modes: [],
    puzzles: [],
  };
  let observedModes = 0;
  for (const [key, mode] of Object.entries(payload)) {
    if (!/^chess(?:_|960)/i.test(key) || !isRecord(mode)) continue;
    observedModes += 1;
    const label = modeNames[key] || safeMetricLabel(key.replace(/^chess[_-]?/i, '').replace(/_/g, ' '));
    const last = isRecord(mode.last) ? mode.last : null;
    const best = isRecord(mode.best) ? mode.best : null;
    const record = isRecord(mode.record) ? mode.record : null;
    const wins = record && finiteNonNegative(record.win) ? Math.trunc(record.win) : null;
    const losses = record && finiteNonNegative(record.loss) ? Math.trunc(record.loss) : null;
    const draws = record && finiteNonNegative(record.draw) ? Math.trunc(record.draw) : null;
    const modeCode = key.toLowerCase().replace(/^chess[_-]?/, '');
    if (/^[a-z0-9_]{1,40}$/i.test(modeCode) && dashboard.modes.length < 24) {
      dashboard.modes.push({
        code: modeCode,
        label,
        currentRating: last && finiteNonNegative(last.rating) ? last.rating : null,
        bestRating: best && finiteNonNegative(best.rating) ? best.rating : null,
        ratingDeviation: last && finiteNonNegative(last.rating_deviation)
          ? last.rating_deviation
          : last && finiteNonNegative(last.deviation) ? last.deviation : null,
        games: wins !== null && losses !== null && draws !== null ? wins + losses + draws : null,
        wins,
        losses,
        draws,
        timePerMove: finiteNonNegative(mode.time_per_move)
          ? mode.time_per_move
          : record && finiteNonNegative(record.time_per_move) ? record.time_per_move : null,
        progress: null,
        provisional: null,
      });
    }
    for (const [recordKey, metricLabel] of [['last', 'Поточний рейтинг'], ['best', 'Найкращий рейтинг']]) {
      const rating = isRecord(mode[recordKey]) ? mode[recordKey] : null;
      if (rating && finiteNonNegative(rating.rating)) {
        modeMetrics.push(textMetric(`${label} · ${metricLabel}`, formatNumber(rating.rating)));
      }
      if (rating && finiteNonNegative(rating.rating_deviation)) {
        modeMetrics.push(textMetric(`${label} · відхилення рейтингу`, formatNumber(rating.rating_deviation)));
      } else if (rating && finiteNonNegative(rating.deviation)) {
        modeMetrics.push(textMetric(`${label} · відхилення рейтингу`, formatNumber(rating.deviation)));
      }
      if (rating && nonNegativeInteger(rating.date)) {
        const date = new Date(rating.date * 1000);
        if (Number.isFinite(date.getTime())) {
          modeMetrics.push(textMetric(`${label} · дата ${metricLabel.toLowerCase()}`, date.toISOString()));
        }
      }
    }
    if (record) {
      for (const [keyName, translated] of [
        ['win', 'Перемоги'],
        ['loss', 'Поразки'],
        ['draw', 'Нічиї'],
      ]) {
        if (finiteNonNegative(record[keyName])) {
          modeMetrics.push(textMetric(`${label} · ${translated}`, Math.trunc(record[keyName])));
        }
      }
    }
    if (finiteNonNegative(mode.time_per_move)) {
      modeMetrics.push(textMetric(`${label} · час на хід`, formatNumber(mode.time_per_move)));
    } else if (record && finiteNonNegative(record.time_per_move)) {
      modeMetrics.push(textMetric(`${label} · час на хід`, formatNumber(record.time_per_move)));
    }
  }
  if (observedModes > 24) warnings.push('Chess.com надав понад 24 режими; додаткові режими не показано в кабінеті.');
  const sections = [];
  if (modeMetrics.length) sections.push({ title: 'Рейтингові режими', metrics: modeMetrics.slice(0, 200) });

  const puzzleMetrics = [];
  const tactics = isRecord(payload.tactics) ? payload.tactics : null;
  if (tactics) {
    for (const key of ['highest', 'lowest']) {
      const item = isRecord(tactics[key]) ? tactics[key] : null;
      if (item && finiteNonNegative(item.rating)) {
        puzzleMetrics.push(textMetric(`Тактика · ${key === 'highest' ? 'найкращий' : 'найнижчий'} рейтинг`, formatNumber(item.rating)));
        dashboard.puzzles.push({
          code: key === 'highest' ? 'tactics-highest' : 'tactics-lowest',
          label: `Тактика · ${key === 'highest' ? 'найкращий рейтинг' : 'найнижчий рейтинг'}`,
          value: item.rating,
        });
      }
    }
  }
  const puzzleRush = isRecord(payload.puzzle_rush) ? payload.puzzle_rush : null;
  if (puzzleRush) {
    for (const [key, label] of [['best', 'Рекорд'], ['daily', 'Денний рекорд']]) {
      const item = puzzleRush[key];
      const puzzleValue = finiteNonNegative(item)
        ? item
        : isRecord(item) && finiteNonNegative(item.total) ? item.total : null;
      if (puzzleValue !== null) {
        puzzleMetrics.push(textMetric(`Puzzle Rush · ${label}`, formatNumber(puzzleValue)));
        dashboard.puzzles.push({
          code: key === 'best' ? 'puzzle-rush-best' : 'puzzle-rush-daily',
          label: `Puzzle Rush · ${label}`,
          value: puzzleValue,
        });
      }
    }
  }
  if (puzzleMetrics.length) sections.push({ title: 'Тактика й Puzzle Rush', metrics: puzzleMetrics });

  const metrics = sections.flatMap((section) => section.metrics).slice(0, 8);
  return buildResult(
    'chesscom',
    normalized.account,
    normalized.profileUrl,
    displayText(profile.username, normalized.account),
    metrics,
    sections,
    warnings,
    dashboard,
  );
}

async function lichessStats(fetcher, account, signal) {
  const normalized = ProfileCore.normalizeChessIdentifier('lichess', account);
  const payload = await fetchJson(
    fetcher,
    `https://lichess.org/api/user/${encodeURIComponent(normalized.account)}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AllStats educational prototype (https://advanced-allstats.netlify.app)',
      },
      signal,
    },
  );
  if (!isRecord(payload) || typeof payload.username !== 'string' || !isRecord(payload.perfs)) {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'Lichess повернув неповну структуру профілю.');
  }

  const modeNames = {
    ultraBullet: 'UltraBullet',
    blitz: 'Blitz',
    bullet: 'Bullet',
    rapid: 'Rapid',
    classical: 'Classical',
    chess960: 'Chess960',
    kingOfTheHill: 'King of the Hill',
    threeCheck: 'Three-check',
    antichess: 'Antichess',
    atomic: 'Atomic',
    horde: 'Horde',
    racingKings: 'Racing Kings',
    crazyhouse: 'Crazyhouse',
    puzzle: 'Puzzles',
  };
  const modeMetrics = [];
  const warnings = [];
  const dashboard = {
    game: 'chess',
    summary: { all: null, wins: null, losses: null, draws: null },
    modes: [],
    puzzles: [],
  };
  let observedModes = 0;
  for (const [mode, perf] of Object.entries(payload.perfs)) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(mode) || !isRecord(perf)) continue;
    observedModes += 1;
    const label = modeNames[mode] || safeMetricLabel(mode.replace(/([a-z])([A-Z])/g, '$1 $2'));
    if (dashboard.modes.length < 24) {
      dashboard.modes.push({
        code: mode.toLowerCase().replace(/-/g, '_'),
        label,
        currentRating: finiteNonNegative(perf.rating) ? perf.rating : null,
        bestRating: null,
        ratingDeviation: finiteNonNegative(perf.rd) ? perf.rd : null,
        games: finiteNonNegative(perf.games) ? Math.trunc(perf.games) : null,
        wins: null,
        losses: null,
        draws: null,
        timePerMove: null,
        progress: finiteNumber(perf.prog) ? perf.prog : null,
        provisional: typeof perf.prov === 'boolean' ? perf.prov : null,
      });
    }
    if (mode === 'puzzle') {
      for (const [key, code, labelText] of [
        ['rating', 'lichess-rating', 'Рейтинг задач'],
        ['games', 'lichess-games', 'Розв’язані задачі'],
        ['rd', 'lichess-deviation', 'Відхилення рейтингу задач'],
      ]) {
        if (finiteNonNegative(perf[key])) {
          dashboard.puzzles.push({ code, label: labelText, value: perf[key] });
        }
      }
    }
    for (const [key, metricLabel] of [
      ['rating', 'рейтинг'],
      ['games', 'зіграно ігор'],
      ['rd', 'відхилення рейтингу'],
      ['prog', 'зміна рейтингу'],
      ['rank', 'місце'],
      ['score', 'оцінка'],
    ]) {
      if (finiteNumber(perf[key]) && (key === 'prog' || perf[key] >= 0)) {
        modeMetrics.push(textMetric(`${label} · ${metricLabel}`, formatNumber(perf[key])));
      }
    }
    if (typeof perf.prov === 'boolean') {
      modeMetrics.push(textMetric(`${label} · попередня оцінка`, perf.prov ? 'Так' : 'Ні'));
    }
  }
  const sections = [];
  if (modeMetrics.length) sections.push({ title: 'Усі режими й задачі', metrics: modeMetrics.slice(0, 200) });
  const countMetrics = [];
  if (isRecord(payload.count)) {
    for (const [key, label] of [
      ['all', 'Матчі'],
      ['win', 'Перемоги'],
      ['loss', 'Поразки'],
      ['draw', 'Нічиї'],
    ]) {
      if (finiteNonNegative(payload.count[key])) {
        const value = Math.trunc(payload.count[key]);
        countMetrics.push(textMetric(label, value));
        if (key === 'all') dashboard.summary.all = value;
        if (key === 'win') dashboard.summary.wins = value;
        if (key === 'loss') dashboard.summary.losses = value;
        if (key === 'draw') dashboard.summary.draws = value;
      }
    }
  }
  if (observedModes > 24) warnings.push('Lichess надав понад 24 режими; додаткові режими не показано в кабінеті.');
  if (countMetrics.length) sections.push({ title: 'Кількість ігор', metrics: countMetrics });
  const metrics = [...countMetrics, ...modeMetrics].slice(0, 8);
  const displayName = displayText(payload.username, normalized.account);
  return buildResult('lichess', normalized.account, normalized.profileUrl, displayName, metrics, sections, [], dashboard);
}

function numericFaceitValue(value, percentAllowed = false) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  const pattern = percentAllowed ? /^\d+(?:\.\d+)?%?$/ : /^\d+(?:\.\d+)?$/;
  if (!pattern.test(normalized)) return null;
  const number = Number(normalized.replace(/%$/, ''));
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function faceitLifetimeValue(lifetime, aliases) {
  if (!isRecord(lifetime)) return null;
  const normalizeKey = (key) => key.toLowerCase().replace(/%/g, 'percent').replace(/[^a-z0-9]/g, '');
  const wanted = new Set(aliases.map(normalizeKey));
  const entry = Object.entries(lifetime).find(([key]) => wanted.has(normalizeKey(key)));
  return entry ? entry[1] : null;
}

function faceitPercentValue(value) {
  const number = numericFaceitValue(value, true);
  return number !== null && number <= 100 ? number : null;
}

async function faceitStats(fetcher, account, signal, apiKey, optionalTimeoutMs) {
  const normalized = ProfileCore.normalizeFaceitIdentifier(account);
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  const player = await fetchJson(
    fetcher,
    `https://open.faceit.com/data/v4/players?nickname=${encodeURIComponent(normalized.account)}`,
    { method: 'GET', headers, signal },
  );
  if (!isRecord(player) || typeof player.player_id !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(player.player_id)) {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'FACEIT повернув некоректні дані профілю.');
  }
  const actualNickname = displayText(player.nickname, normalized.account);
  const games = isRecord(player.games) ? player.games : {};
  const cs2 = isRecord(games.cs2) ? games.cs2 : null;
  const sections = [];
  const warnings = [];
  const metrics = [];
  let invalidPercentData = false;
  const dashboard = {
    game: 'cs2',
    faceitElo: null,
    skillLevel: null,
    lifetimeMatches: null,
    lifetimeWins: null,
    winRate: null,
    kd: null,
    headshotRate: null,
    lifetime: [],
    maps: [],
    history: [],
  };
  if (!cs2) {
    metrics.push(textMetric('Статистика CS2', 'Недоступна для цього профілю'));
    warnings.push('FACEIT підтвердив профіль, але статистика CS2 для нього недоступна.');
    return buildResult(
      'faceit',
      normalized.account,
      normalized.profileUrl,
      actualNickname,
      metrics,
      sections,
      warnings,
      dashboard,
    );
  }

  const ratingMetrics = [];
  const elo = numericFaceitValue(cs2.faceit_elo);
  const skillLevel = numericFaceitValue(cs2.skill_level);
  dashboard.faceitElo = elo;
  dashboard.skillLevel = skillLevel !== null && Number.isInteger(skillLevel) ? skillLevel : null;
  if (elo !== null) ratingMetrics.push(textMetric('FACEIT ELO', formatNumber(elo)));
  if (skillLevel !== null && Number.isInteger(skillLevel)) {
    ratingMetrics.push(textMetric('Skill level', formatNumber(skillLevel)));
  }
  if (ratingMetrics.length) {
    sections.push({ title: 'Рейтинг CS2', metrics: ratingMetrics });
    metrics.push(...ratingMetrics);
  }

  const lifetime = await optionalJson(
    fetcher,
    `https://open.faceit.com/data/v4/players/${encodeURIComponent(player.player_id)}/stats/cs2`,
    { method: 'GET', headers, signal },
    warnings,
    'FACEIT не надав lifetime-статистику CS2.',
    optionalTimeoutMs,
  );
  if (isRecord(lifetime)) {
    const lifetimeStats = isRecord(lifetime.lifetime) ? lifetime.lifetime : lifetime;
    const lifetimeMetrics = [];
    const lifetimeEntries = Object.entries(lifetimeStats);
    if (lifetimeEntries.length > 200) {
      warnings.push('FACEIT надав понад 200 lifetime-показників; додаткові поля не показано в кабінеті.');
    }
    for (const [key, value] of lifetimeEntries.slice(0, 200)) {
      const percent = /%|rate|percent|accuracy/i.test(key);
      const number = numericFaceitValue(value, percent);
      const label = safeMetricLabel(key.replace(/[_-]+/g, ' '), '');
      if (number === null || !label) continue;
      if (percent && number > 100) {
        invalidPercentData = true;
        continue;
      }
      const formatted = percent
        ? `${formatNumber(number)}%`
        : formatNumber(number);
      lifetimeMetrics.push(textMetric(label, formatted));
      if (dashboard.lifetime.length < 200) {
        const dashboardKey = key.replace(/[^A-Za-z0-9 _%-]/g, ' ').trim().slice(0, 80);
        if (dashboardKey) {
          dashboard.lifetime.push({
            key: dashboardKey,
            label,
            value: number,
            unit: percent ? 'percent' : 'number',
          });
        }
      }
    }

    const matches = numericFaceitValue(faceitLifetimeValue(lifetimeStats, ['matches', 'lifetimeMatches']));
    const wins = numericFaceitValue(faceitLifetimeValue(lifetimeStats, ['wins', 'lifetimeWins']));
    const winRate = faceitPercentValue(faceitLifetimeValue(lifetimeStats, ['winRate', 'lifetimeWinRate']));
    const kd = numericFaceitValue(faceitLifetimeValue(lifetimeStats, [
      'Average K/D Ratio', 'AverageKDRatio', 'KD Ratio', 'KDRatio',
    ]));
    const headshotRate = faceitPercentValue(faceitLifetimeValue(lifetimeStats, [
      'Average Headshots %', 'Average Headshot %', 'Headshots %', 'HeadshotRate',
    ]));
    dashboard.lifetimeMatches = matches !== null && Number.isSafeInteger(matches) ? matches : null;
    dashboard.lifetimeWins = wins !== null && Number.isSafeInteger(wins) ? wins : null;
    dashboard.winRate = winRate;
    dashboard.kd = kd;
    dashboard.headshotRate = headshotRate;
    if (matches !== null) metrics.push(textMetric('Матчі', formatNumber(matches)));
    if (wins !== null) metrics.push(textMetric('Перемоги', formatNumber(wins)));
    if (winRate !== null) metrics.push(textMetric('Частка перемог', `${formatNumber(winRate)}%`));
    if (lifetimeMetrics.length) sections.push({ title: 'Кар’єрна статистика CS2', metrics: lifetimeMetrics.slice(0, 200) });

    if (Array.isArray(lifetime.segments)) {
      if (lifetime.segments.length > 32) warnings.push('FACEIT надав понад 32 мапи або сегменти; додаткові рядки не показано в кабінеті.');
      lifetime.segments.slice(0, 40).forEach((segment, index) => {
        if (!isRecord(segment) || !isRecord(segment.stats)) return;
        const mapName = safeMetricLabel(segment.label, `Сегмент ${index + 1}`);
        const segmentMetrics = [];
        const dashboardStats = [];
        for (const [key, value] of Object.entries(segment.stats).slice(0, 20)) {
          const percent = /%|rate|percent|accuracy/i.test(key);
          const number = numericFaceitValue(value, percent);
          const label = safeMetricLabel(key.replace(/[_-]+/g, ' '), '');
          if (number === null || !label) continue;
          if (percent && number > 100) {
            invalidPercentData = true;
            continue;
          }
          const formatted = percent
            ? `${formatNumber(number)}%`
            : formatNumber(number);
          segmentMetrics.push(textMetric(label, formatted));
          const dashboardKey = key.replace(/[^A-Za-z0-9 _%-]/g, ' ').trim().slice(0, 80);
          if (dashboardKey) {
            dashboardStats.push({
              key: dashboardKey,
              label,
              value: number,
              unit: percent ? 'percent' : 'number',
            });
          }
        }
        if (segmentMetrics.length) sections.push({ title: `Мапа або сегмент: ${mapName}`, metrics: segmentMetrics });
        if (dashboardStats.length && dashboard.maps.length < 32) {
          dashboard.maps.push({ name: mapName, stats: dashboardStats.slice(0, 20) });
        }
      });
    }
  }

  const history = await optionalJson(
    fetcher,
    `https://open.faceit.com/data/v4/players/${encodeURIComponent(player.player_id)}/history?game=cs2&offset=0&limit=20`,
    { method: 'GET', headers, signal },
    warnings,
    'FACEIT не надав останні результати CS2.',
    optionalTimeoutMs,
  );
  const historyItems = isRecord(history) && Array.isArray(history.items) ? history.items : null;
  if (historyItems) {
    if (historyItems.length > 20) warnings.push('FACEIT надав понад 20 матчів; додаткові результати не показано в кабінеті.');
    historyItems.slice(0, 20).forEach((match) => {
      if (!isRecord(match) || typeof match.match_id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(match.match_id)) return;
      const matchMetrics = [];
      const teams = isRecord(match.teams) ? match.teams : {};
      let playerTeam = '';
      for (const [teamName, team] of Object.entries(teams)) {
        if (!isRecord(team) || !Array.isArray(team.players)) continue;
        if (team.players.some((entry) => isRecord(entry) && entry.player_id === player.player_id)) {
          playerTeam = teamName;
          break;
        }
      }
      const results = isRecord(match.results) ? match.results : null;
      const winnerIsKnown = Boolean(results && typeof results.winner === 'string'
        && Object.prototype.hasOwnProperty.call(teams, results.winner));
      const result = playerTeam && winnerIsKnown
        ? (results.winner === playerTeam ? 'win' : 'loss')
        : 'unknown';
      let dashboardScore = null;
      if (results && typeof results.winner === 'string') {
        matchMetrics.push(textMetric(
          'Результат',
          playerTeam && winnerIsKnown
            ? (results.winner === playerTeam ? 'Перемога' : 'Поразка')
            : 'Переможця вказано; результат профілю не визначений',
        ));
      }
      if (typeof match.game_mode === 'string') {
        matchMetrics.push(textMetric('Режим', safeMetricLabel(match.game_mode)));
      }
      if (typeof match.started_at === 'number' && Number.isFinite(match.started_at)) {
        const startedAt = new Date(match.started_at * 1000);
        if (Number.isFinite(startedAt.getTime())) {
          matchMetrics.push(textMetric('Початок', startedAt.toISOString()));
        }
      }
      if (results && isRecord(results.score)) {
        const score1 = numericFaceitValue(results.score.faction1);
        const score2 = numericFaceitValue(results.score.faction2);
        if (score1 !== null && score2 !== null) {
          matchMetrics.push(textMetric('Рахунок', `${score1}:${score2}`));
          if (Number.isInteger(score1) && Number.isInteger(score2)) {
            dashboardScore = `${score1}:${score2}`;
          }
        }
      }
      if (dashboard.history.length < 20) {
        dashboard.history.push({
          id: match.match_id,
          result,
          mode: typeof match.game_mode === 'string' ? safeMetricLabel(match.game_mode, '') || null : null,
          startedAt: nonNegativeInteger(match.started_at) ? match.started_at : null,
          score: dashboardScore,
        });
      }
      sections.push({ title: `Матч FACEIT ${match.match_id}`, metrics: matchMetrics });
    });
  } else if (history !== null) {
    warnings.push('FACEIT повернув останні результати в неочікуваному форматі.');
  }

  if (invalidPercentData) {
    warnings.push('FACEIT повернув відсоткові показники поза межами 0–100; їх не показано.');
  }

  if (!metrics.length) metrics.push(textMetric('Статистика CS2', 'Доступні показники не надані'));
  return buildResult(
    'faceit',
    normalized.account,
    normalized.profileUrl,
    actualNickname,
    metrics,
    sections,
    warnings,
    dashboard,
  );
}

// Requests are spaced within each warm server instance; independent instances may
// still receive 429 and must defer to the provider's rate limit.
let analyserNextRequest = 0;
function analyserWait(signal) {
  const now = Date.now();
  const start = Math.max(now, analyserNextRequest);
  analyserNextRequest = start + 1100;
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new PublicError(504, 'UPSTREAM_TIMEOUT', 'Запит скасовано.'));
    const abort = () => { clearTimeout(timer); reject(new PublicError(504, 'UPSTREAM_TIMEOUT', 'Запит скасовано.')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, start - now);
    signal.addEventListener('abort', abort, { once: true });
  });
}
async function analyserStats(fetcher, account, signal, key) {
  const normalized = ProfileCore.normalizeFaceitIdentifier(account);
  const warnings = [];
  const request = async (endpoint, optional = false) => {
    await analyserWait(signal);
    const url = new URL(`https://faceitanalyser.com/api/${endpoint}/${encodeURIComponent(normalized.account)}/cs2`);
    url.searchParams.set('key', key);
    if (endpoint === 'matches') { url.searchParams.set('page', '1'); url.searchParams.set('page_size', '20'); }
    const options = { method: 'GET', headers: { Accept: 'application/json' }, signal };
    return optional
      ? optionalJson(fetcher, url.toString(), options, warnings, `Faceit Analyser не надав ${endpoint}.`, 4000)
      : fetchJson(fetcher, url.toString(), options);
  };
  const overview = await request('overview');
  if (!isRecord(overview) || typeof overview.id !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(overview.id)) {
    failure(502, 'UPSTREAM_INVALID_RESPONSE', 'Faceit Analyser повернув некоректний профіль.');
  }
  const stats = await request('stats', true);
  const history = await request('matches', true);
  const mapData = await request('maps', true);
  const number = (value) => numericFaceitValue(value);
  const integer = (value) => { const n = number(value); return Number.isSafeInteger(n) ? n : null; };
  const percent = (value) => faceitPercentValue(value);
  const dashboard = {
    game: 'cs2', faceitElo: number(overview.elo), skillLevel: integer(overview.lvl),
    lifetimeMatches: isRecord(stats) ? integer(stats.m) : null,
    lifetimeWins: isRecord(stats) ? integer(stats.w) : null,
    winRate: isRecord(stats) ? percent(stats.wr) : null,
    kd: isRecord(stats) ? number(stats.real_kdr ?? stats.avg_kdr) : null,
    headshotRate: isRecord(stats) ? percent(stats.hsp) : null,
    lifetime: [], maps: [], history: [],
  };
  if (dashboard.skillLevel !== null && (dashboard.skillLevel < 1 || dashboard.skillLevel > 10)) dashboard.skillLevel = null;
  const metricFields = [
    ['m','Матчі'],['w','Перемоги'],['l','Поразки'],['k','Вбивства'],['a','Допомоги'],['d','Смерті'],
    ['r','Раунди'],['avg_k','Вбивства за матч'],['avg_d','Смерті за матч'],
    ['real_kdr','K/D загальний'],['avg_kdr','K/D середній'],['avg_krr','K/R середній'],
    ['avg_hltv','HLTV середній'],['current_elo','Поточний ELO'],['highest_elo','Найвищий ELO'],
    ['wr','Частка перемог','percent'],['hsp','Влучання в голову','percent'],
  ];
  const mappedMetrics = (source) => !isRecord(source) ? [] : metricFields.flatMap(([field,label,unit]) => {
    const value = unit === 'percent' ? percent(source[field]) : number(source[field]);
    return value === null ? [] : [{ key: field, label, value, unit: unit || 'number' }];
  });
  dashboard.lifetime = mappedMetrics(stats);
  const sections = [];
  const metrics = [];
  if (dashboard.faceitElo !== null) metrics.push(textMetric('FACEIT ELO', formatNumber(dashboard.faceitElo)));
  dashboard.lifetime.slice(0, 4).forEach(m => metrics.push(textMetric(m.label, formatNumber(m.value))));
  if (dashboard.lifetime.length) sections.push({ title: 'Faceit Analyser: CS2', metrics: dashboard.lifetime.map(m => textMetric(m.label, `${formatNumber(m.value)}${m.unit === 'percent' ? '%' : ''}`)) });
  if (isRecord(mapData) && Array.isArray(mapData.segments)) {
    mapData.segments.slice(0,32).forEach(segment => {
      if (!isRecord(segment)) return;
      const name = safeMetricLabel(segment.segment_value, '');
      const values = mappedMetrics(segment);
      if (name && values.length) dashboard.maps.push({ name, stats: values });
    });
  } else if (mapData !== null) warnings.push('Некоректний формат статистики мап Faceit Analyser.');
  if (isRecord(history) && Array.isArray(history.segments)) {
    history.segments.slice(0,20).forEach(match => {
      if (!isRecord(match) || (match.playerId && match.playerId !== overview.id)) return;
      const id = match.matchId ?? match.mid;
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return;
      const win = match.w ?? match.i10;
      const result = win === 1 || win === '1' ? 'win' : win === 0 || win === '0' ? 'loss' : 'unknown';
      const rawScore = typeof match.s === 'string' ? match.s : match.i18;
      const scoreParts = typeof rawScore === 'string' ? rawScore.match(/^\s*(\d{1,3})\s*[:/]\s*(\d{1,3})\s*$/) : null;
      const item = { id, result, mode: typeof match.gameMode === 'string' ? safeMetricLabel(match.gameMode) : null,
        startedAt: integer(match.created_at), score: scoreParts ? `${scoreParts[1]}:${scoreParts[2]}` : null,
        map: safeMetricLabel(match.map, '') || null,
        kills: integer(match.k), deaths: integer(match.d), assists: integer(match.a),
        elo: integer(match.elo), kd: number(match.kdr), hltv: number(match.hltv),
      };
      dashboard.history.push(item);
      sections.push({ title: `Матч FACEIT ${id}`, metrics: [textMetric('Результат',result),...['kills','deaths','assists','elo','kd','hltv'].filter(k=>item[k]!==null).map(k=>textMetric(k,item[k]))] });
    });
  } else if (history !== null) warnings.push('Некоректний формат історії Faceit Analyser.');
  warnings.push('Джерело: Faceit Analyser. Історія показує показники прив’язаного гравця, а не повний склад команд.');
  if (!metrics.length) metrics.push(textMetric('Профіль', 'Підтверджено Faceit Analyser'));
  return buildResult('faceit', normalized.account, normalized.profileUrl, displayText(overview.name,normalized.account), metrics, sections, warnings, dashboard);
}

async function runProvider(provider, account, fetcher, signal, apiKey, optionalTimeoutMs) {
  if (provider === 'dota2') return dotaStats(fetcher, account, signal, optionalTimeoutMs);
  if (provider === 'chesscom') return chessComStats(fetcher, account, signal);
  if (provider === 'lichess') return lichessStats(fetcher, account, signal);
  return faceitStats(fetcher, account, signal, apiKey, optionalTimeoutMs);
}

async function handler(event = {}, context = {}) {
  const method = event.httpMethod || (event.requestContext && event.requestContext.http && event.requestContext.http.method);
  if (method !== 'GET') {
    return jsonResponse(
      405,
      { error: { code: 'METHOD_NOT_ALLOWED', message: 'Дозволено лише GET-запити.' } },
      { Allow: 'GET' },
    );
  }

  const { provider, account } = requestParameters(event);
  if (!['dota2', 'chesscom', 'lichess', 'faceit'].includes(provider)) {
    return jsonResponse(400, { error: { code: 'INVALID_PROVIDER', message: 'Непідтримуване джерело статистики.' } });
  }

  let normalized;
  try {
    normalized = normalizeAccount(provider, account);
  } catch (error) {
    if (error instanceof PublicError) {
      return jsonResponse(error.statusCode, { error: { code: error.code, message: error.message } });
    }
    return jsonResponse(400, { error: { code: 'INVALID_ACCOUNT', message: 'Перевірте ідентифікатор профілю.' } });
  }

  const env = context.env && typeof context.env === 'object' ? context.env : process.env;
  const apiKey = provider === 'faceit' && typeof env.FACEIT_API_KEY === 'string'
    ? env.FACEIT_API_KEY.trim()
    : '';
  const analyserKey = provider === 'faceit' && typeof env.FACEIT_ANALYSER_API_KEY === 'string' ? env.FACEIT_ANALYSER_API_KEY.trim() : '';
  if (provider === 'faceit' && !apiKey && !analyserKey) {
    return jsonResponse(503, {
      error: {
        code: 'FACEIT_NOT_CONFIGURED',
        message: 'Статистика FACEIT ще не налаштована. Потрібен ключ Faceit Analyser на сервері.',
      },
    });
  }

  const fetcher = typeof context.fetch === 'function' ? context.fetch : globalThis.fetch;
  if (typeof fetcher !== 'function') {
    return jsonResponse(503, { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Сервіс статистики тимчасово недоступний.' } });
  }

  const controller = new AbortController();
  const timeoutMs = Number.isFinite(context.timeoutMs) && context.timeoutMs > 0
    ? Math.min(context.timeoutMs, 20000)
    : 20000;
  const optionalTimeoutMs = Number.isFinite(context.optionalTimeoutMs) && context.optionalTimeoutMs > 0
    ? Math.min(context.optionalTimeoutMs, 2000)
    : 2000;
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new PublicError(504, 'UPSTREAM_TIMEOUT', 'Час очікування статистики вичерпано.'));
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([
      provider === 'faceit' && analyserKey
        ? analyserStats(fetcher, normalized.account, controller.signal, analyserKey)
        : runProvider(provider, normalized.account, fetcher, controller.signal, apiKey, optionalTimeoutMs),
      timeout,
    ]);
    return jsonResponse(200, result);
  } catch (error) {
    if (error instanceof PublicError) {
      return jsonResponse(error.statusCode, { error: { code: error.code, message: error.message } });
    }
    return jsonResponse(502, {
      error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Сервіс статистики тимчасово недоступний.' },
    });
  } finally {
    clearTimeout(timer);
  }
}

exports.handler = handler;
