const assert = require('node:assert/strict');
const test = require('node:test');
const { handler } = require('../netlify/functions/player-stats.js');
const ProfileCore = require('../assets/js/profile-core.js');

function event(provider, account, method = 'GET') {
  return {
    httpMethod: method,
    queryStringParameters: { provider, account },
  };
}

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

function body(result) {
  return JSON.parse(result.body);
}

test('function allows GET only and rejects unsupported providers without fetching', async () => {
  let fetchCount = 0;
  const fetch = async () => {
    fetchCount += 1;
    return response({});
  };

  const methodNotAllowed = await handler(event('dota2', '10', 'POST'), { fetch });
  assert.equal(methodNotAllowed.statusCode, 405);
  assert.equal(methodNotAllowed.headers.Allow, 'GET');
  assert.equal((await handler(event('unknown', '10'), { fetch })).statusCode, 400);
  assert.equal(fetchCount, 0);
});

test('FACEIT without a configured key returns 503 without an upstream request', async () => {
  let fetchCount = 0;
  const result = await handler(event('faceit', 'player_name'), {
    env: {},
    fetch: async () => {
      fetchCount += 1;
      return response({});
    },
  });
  assert.equal(result.statusCode, 503);
  assert.equal(body(result).error.code, 'FACEIT_NOT_CONFIGURED');
  assert.match(body(result).error.message, /ще не налаштована/);
  assert.equal(fetchCount, 0);
});

test('OpenDota fetches summary and optional detail endpoints sequentially', async () => {
  const urls = [];
  const result = await handler(event('dota2', '123'), {
    fetch: async (url, options) => {
      urls.push(url);
      assert.equal(options.redirect, 'error');
      if (url.endsWith('/players/123')) {
        return response({
          profile: { personaname: 'DotA Player' },
          rank_tier: 55,
          leaderboard_rank: 123,
          mmr_estimate: { estimate: 9999 },
        });
      }
      if (url.endsWith('/wl')) return response({ win: 3, lose: 1 });
      if (url.endsWith('/totals')) return response([{ field: 'kills', n: 2, sum: 10 }]);
      if (url.endsWith('/heroes')) return response([{ hero_id: '7', games: 4, win: 3 }]);
      return response([{
        match_id: 500,
        player_slot: 0,
        radiant_win: true,
        kills: 4,
        deaths: 1,
        assists: 9,
        gold_per_min: 500,
        xp_per_min: 600,
        duration: 1800,
      }]);
    },
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(urls, [
    'https://api.opendota.com/api/players/123',
    'https://api.opendota.com/api/players/123/wl',
    'https://api.opendota.com/api/players/123/totals',
    'https://api.opendota.com/api/players/123/heroes',
    'https://api.opendota.com/api/players/123/recentMatches',
  ]);
  const payload = body(result);
  assert.equal(payload.displayName, 'DotA Player');
  assert.equal(payload.account, '123');
  assert.equal(payload.dashboard.game, 'dota2');
  assert.deepEqual(payload.dashboard.summary, {
    matches: 4,
    wins: 3,
    losses: 1,
    winRate: 75,
    rank: 'Legend 5',
    rankTier: 55,
    leaderboardRank: 123,
  });
  assert.deepEqual(payload.dashboard.heroes[0], {
    heroId: 7,
    games: 4,
    wins: 3,
    losses: 1,
    winRate: 75,
  });
  assert.equal(payload.dashboard.recentMatches[0].gpm, 500);
  assert.equal(payload.dashboard.recentMatches[0].xpm, 600);
  assert.ok(ProfileCore.sanitizeSnapshot(payload, 'dota2', '123'));
  assert.ok(payload.metrics.some((metric) => metric.label === 'Матчі' && metric.value === '4'));
  assert.ok(payload.metrics.some((metric) => metric.label === 'Частка перемог' && metric.value === '75.0%'));
  assert.ok(payload.metrics.every((metric) => !/MMR/i.test(metric.label)));
  assert.ok(payload.sections.some((section) => section.title === 'Статистика за героями'
    && section.metrics[0].label === 'Hero ID 7'));
  assert.ok(payload.sections.some((section) => section.title === 'Матч #500'
    && section.metrics.some((metric) => metric.value === 'Перемога')));
  const recentMatch = payload.sections.find((section) => section.title === 'Матч #500');
  assert.ok(recentMatch.metrics.some((metric) => metric.label === 'GPM' && metric.value === '500'));
  assert.ok(recentMatch.metrics.some((metric) => metric.label === 'XPM' && metric.value === '600'));
  assert.ok(payload.sections.some((section) => section.title === 'Ранг і рейтинг'
    && section.metrics.some((metric) => metric.label.includes('MMR') && metric.value === '9999')));
});

test('OpenDota zero games do not divide by zero and malformed required fields are rejected', async () => {
  const zeroGames = await handler(event('dota2', '12'), {
    fetch: async (url) => url.endsWith('/wl')
      ? response({ win: 0, lose: 0 })
      : response({ profile: { personaname: 'No matches' } }),
  });
  assert.equal(zeroGames.statusCode, 200);
  assert.ok(body(zeroGames).metrics.some((metric) => metric.value === 'Немає зіграних матчів'));
  assert.equal(body(zeroGames).dashboard.summary.winRate, null);

  const invalidStats = await handler(event('dota2', '12'), {
    fetch: async (url) => url.endsWith('/wl')
      ? response({ win: '3', lose: 1 })
      : response({ profile: { personaname: 'Player' } }),
  });
  assert.equal(invalidStats.statusCode, 502);
  assert.equal(body(invalidStats).error.code, 'UPSTREAM_INVALID_RESPONSE');
});

test('OpenDota optional failures preserve verified core statistics and null profiles fail binding', async () => {
  const partial = await handler(event('dota2', '77'), {
    fetch: async (url) => {
      if (url.endsWith('/players/77')) return response({ profile: { personaname: 'Public' } });
      if (url.endsWith('/wl')) return response({ win: 1, lose: 0 });
      return response({}, 503);
    },
  });
  assert.equal(partial.statusCode, 200);
  assert.equal(body(partial).warnings.length, 3);
  assert.ok(body(partial).metrics.some((metric) => metric.label === 'Перемоги'));
  assert.deepEqual(body(partial).dashboard.recentMatches, []);
  assert.ok(ProfileCore.sanitizeSnapshot(body(partial), 'dota2', '77'));

  const missing = await handler(event('dota2', '77'), {
    fetch: async () => response({ profile: null }),
  });
  assert.equal(missing.statusCode, 404);
  assert.equal(body(missing).error.code, 'PLAYER_NOT_FOUND');
});

test('OpenDota optional timeout keeps core statistics and records a partial-data warning', async () => {
  let totalsSignal;
  const result = await handler(event('dota2', '77'), {
    timeoutMs: 500,
    optionalTimeoutMs: 5,
    fetch: async (url, options) => {
      if (url.endsWith('/players/77')) return response({ profile: { personaname: 'Public' } });
      if (url.endsWith('/wl')) return response({ win: 2, lose: 1 });
      if (url.endsWith('/totals')) {
        totalsSignal = options.signal;
        return new Promise(() => {});
      }
      if (url.endsWith('/heroes')) return response([{ hero_id: '1', games: 1, win: 1 }]);
      return response([]);
    },
  });
  assert.equal(result.statusCode, 200);
  assert.equal(totalsSignal.aborted, true);
  assert.ok(body(result).metrics.some((metric) => metric.label === 'Перемоги' && metric.value === '2'));
  assert.ok(body(result).warnings.some((warning) => warning.includes('додаткові підсумкові показники')));
  assert.ok(ProfileCore.sanitizeSnapshot(body(result), 'dota2', '77'));
});

test('Chess.com returns full current/best ratings, records, 960, and puzzle sections', async () => {
  const result = await handler(event('chesscom', 'BoardPlayer'), {
    fetch: async (url) => {
      if (url.endsWith('/stats')) {
        return response({
          chess_rapid: {
            last: { rating: 1612, rating_deviation: 42, date: 1760000000 },
            best: { rating: 1700, date: 1750000000 },
            record: { win: 8, loss: 2, draw: 1, time_per_move: 24 },
          },
          chess960: { last: { rating: 1500 }, record: { win: 2, loss: 1, draw: 0 } },
          tactics: { highest: { rating: 2200 } },
          puzzle_rush: { best: { total: 25 } },
        });
      }
      assert.equal(url, 'https://api.chess.com/pub/player/boardplayer');
      return response({ username: 'BoardPlayer' });
    },
  });
  assert.equal(result.statusCode, 200);
  const sections = body(result).sections;
  assert.equal(body(result).dashboard.game, 'chess');
  assert.ok(body(result).dashboard.modes.some((mode) => mode.code === 'rapid' && mode.games === 11));
  assert.ok(body(result).dashboard.modes.some((mode) => mode.code === '960'));
  assert.ok(body(result).dashboard.puzzles.some((puzzle) => puzzle.code === 'puzzle-rush-best'));
  assert.ok(ProfileCore.sanitizeSnapshot(body(result), 'chesscom', 'boardplayer'));
  assert.ok(sections.some((section) => section.metrics.some((metric) => metric.label === 'Rapid · Поточний рейтинг' && metric.value === '1612')));
  assert.ok(sections.some((section) => section.metrics.some((metric) => metric.label === 'Rapid · Найкращий рейтинг' && metric.value === '1700')));
  assert.ok(sections.some((section) => section.metrics.some((metric) => metric.label === 'Chess960 · Поточний рейтинг')));
  assert.ok(sections.some((section) => section.title === 'Тактика й Puzzle Rush'));
});

test('Chess.com account with no stats is confirmed and distinguishes unavailable profiles', async () => {
  const urls = [];
  const empty = await handler(event('chesscom', 'quietplayer'), {
    fetch: async (url) => {
      urls.push(url);
      if (url.endsWith('/stats')) return response({}, 404);
      return response({ username: 'quietplayer' });
    },
  });
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(body(empty).metrics, []);
  assert.equal(body(empty).warnings.length, 1);
  assert.deepEqual(body(empty).dashboard.modes, []);
  assert.deepEqual(body(empty).dashboard.puzzles, []);
  assert.deepEqual(urls, [
    'https://api.chess.com/pub/player/quietplayer',
    'https://api.chess.com/pub/player/quietplayer/stats',
  ]);

  const missing = await handler(event('chesscom', 'player'), {
    fetch: async () => response({ unrelated: true }),
  });
  assert.equal(missing.statusCode, 502);
  assert.equal(body(missing).error.code, 'UPSTREAM_INVALID_RESPONSE');

  for (const [status, code] of [[404, 'PLAYER_NOT_FOUND'], [429, 'UPSTREAM_RATE_LIMITED'], [503, 'UPSTREAM_UNAVAILABLE']]) {
    const result = await handler(event('chesscom', 'player'), {
      fetch: async () => response({}, status),
    });
    assert.equal(result.statusCode, status === 503 ? 502 : status);
    assert.equal(body(result).error.code, code);
  }
});

test('Chess.com rejects nonnumeric fields rather than presenting them as metrics', async () => {
  const result = await handler(event('chesscom', 'BoardPlayer'), {
    fetch: async (url) => url.endsWith('/stats')
      ? response({
        chess_rapid: { last: { rating: 1612 }, record: { win: 8, loss: 2, draw: 1 } },
        chess_blitz: { last: { rating: '1600' }, record: { win: 4, loss: Number.POSITIVE_INFINITY, draw: 0 } },
      })
      : response({ username: 'BoardPlayer' }),
  });
  assert.equal(result.statusCode, 200);
  const ratings = body(result).sections.find((section) => section.title === 'Рейтингові режими').metrics;
  assert.ok(ratings.some((metric) => metric.label === 'Rapid · Поточний рейтинг' && metric.value === '1612'));
  assert.ok(ratings.some((metric) => metric.label === 'Rapid · Перемоги' && metric.value === '8'));
  assert.ok(!ratings.some((metric) => metric.label === 'Blitz · Поточний рейтинг'));
  assert.ok(!ratings.some((metric) => metric.label === 'Blitz · Поразки'));
});

test('Lichess sends its required User-Agent and returns numeric ratings and counts', async () => {
  const result = await handler(event('lichess', 'BoardUser'), {
    fetch: async (url, options) => {
      assert.equal(url, 'https://lichess.org/api/user/boarduser');
      assert.equal(options.headers['User-Agent'], 'AllStats educational prototype (https://advanced-allstats.netlify.app)');
      return response({
        username: 'BoardUser',
        perfs: {
          rapid: { rating: 1735, games: 12, rd: 40, prog: -3 },
          blitz: { rating: '1700' },
          bullet: { rating: 1200 },
          atomic: { rating: 1500, games: 4 },
          puzzle: { rating: 2200 },
        },
        count: { all: 12, win: 7, loss: 4, draw: 1 },
      });
    },
  });
  assert.equal(result.statusCode, 200);
  const payload = body(result);
  assert.equal(payload.displayName, 'BoardUser');
  assert.equal(payload.dashboard.game, 'chess');
  assert.equal(payload.dashboard.summary.all, 12);
  assert.ok(payload.dashboard.modes.some((mode) => mode.code === 'rapid' && mode.currentRating === 1735));
  assert.ok(payload.dashboard.puzzles.some((puzzle) => puzzle.code === 'lichess-rating'));
  assert.ok(ProfileCore.sanitizeSnapshot(payload, 'lichess', 'boarduser'));
  assert.ok(payload.metrics.length >= 6);
  assert.ok(payload.metrics.some((metric) => metric.label === 'Rapid · рейтинг' && metric.value === '1735'));
  assert.ok(payload.metrics.some((metric) => metric.label === 'Матчі' && metric.value === '12'));
  assert.ok(payload.sections.some((section) => section.title === 'Усі режими й задачі'
    && section.metrics.some((metric) => metric.label === 'Atomic · рейтинг')));
});

test('FACEIT calls endpoints in sequence and normalizes CS2 lifetime metrics', async () => {
  const urls = [];
  const result = await handler(event('faceit', 'PlayerName'), {
    env: { FACEIT_API_KEY: 'unit-test-key' },
    fetch: async (url, options) => {
      urls.push(url);
      assert.equal(options.headers.Authorization, 'Bearer unit-test-key');
      if (url.includes('/players?nickname=')) {
        return response({
          player_id: 'player-id-123',
          nickname: 'PlayerName',
          games: { cs2: { faceit_elo: 1420, skill_level: 6 } },
        });
      }
      if (url.includes('/stats/cs2')) {
        return response({
          lifetime: { Matches: '30', Wins: '17', 'Win Rate': '56.7%', Headshots: '120' },
          segments: [{ label: 'de_mirage', stats: { Matches: '12', Wins: '8', WinRate: '66.7%' } }],
        });
      }
      return response({
        items: [{
          match_id: 'match-1',
          game_mode: '5v5',
          started_at: 1760000000,
          teams: {
            faction1: { players: [{ player_id: 'player-id-123' }] },
            faction2: { players: [] },
          },
          results: { winner: 'faction1', score: { faction1: '13', faction2: '8' } },
        }],
      });
    },
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(urls, [
    'https://open.faceit.com/data/v4/players?nickname=PlayerName',
    'https://open.faceit.com/data/v4/players/player-id-123/stats/cs2',
    'https://open.faceit.com/data/v4/players/player-id-123/history?game=cs2&offset=0&limit=20',
  ]);
  const metrics = body(result).metrics;
  const dashboard = body(result).dashboard;
  assert.equal(dashboard.game, 'cs2');
  assert.equal(dashboard.faceitElo, 1420);
  assert.equal(dashboard.skillLevel, 6);
  assert.equal(dashboard.lifetimeMatches, 30);
  assert.equal(dashboard.headshotRate, null);
  assert.deepEqual(dashboard.lifetime.find((metric) => metric.key === 'Headshots'), {
    key: 'Headshots',
    label: 'Headshots',
    value: 120,
    unit: 'number',
  });
  assert.equal(dashboard.maps[0].name, 'de_mirage');
  assert.equal(dashboard.history[0].result, 'win');
  assert.equal(body(result).account, 'PlayerName');
  assert.ok(ProfileCore.sanitizeSnapshot(body(result), 'faceit', body(result).account));
  assert.ok(metrics.some((metric) => metric.label === 'FACEIT ELO' && metric.value === '1420'));
  assert.ok(metrics.some((metric) => metric.label === 'Матчі' && metric.value === '30'));
  assert.ok(metrics.some((metric) => metric.label === 'Частка перемог' && metric.value === '56.7%'));
  const sections = body(result).sections;
  assert.ok(sections.some((section) => section.title === 'Кар’єрна статистика CS2'
    && section.metrics.some((metric) => metric.label === 'Headshots' && metric.value === '120')));
  assert.ok(sections.some((section) => section.title === 'Мапа або сегмент: de_mirage'));
  assert.ok(sections.some((section) => section.title === 'Матч FACEIT match-1'
    && section.metrics.some((metric) => metric.value === 'Перемога')));
});

test('FACEIT distinguishes headshot counts from percentages and ignores out-of-range rates', async () => {
  const result = await handler(event('faceit', 'playername'), {
    env: { FACEIT_API_KEY: 'unit-test-key' },
    fetch: async (url) => {
      if (url.includes('/players?nickname=')) {
        return response({
          player_id: 'player-id',
          nickname: 'playername',
          games: { cs2: { faceit_elo: 1400, skill_level: 5 } },
        });
      }
      if (url.includes('/stats/cs2')) {
        return response({
          lifetime: {
            Headshots: '120',
            'Headshots %': '47.5%',
            'Win Rate': '140%',
          },
        });
      }
      return response({ items: [] });
    },
  });
  const snapshot = body(result);
  assert.equal(result.statusCode, 200);
  assert.equal(snapshot.dashboard.headshotRate, 47.5);
  assert.equal(snapshot.dashboard.winRate, null);
  assert.deepEqual(snapshot.dashboard.lifetime.find((metric) => metric.key === 'Headshots'), {
    key: 'Headshots',
    label: 'Headshots',
    value: 120,
    unit: 'number',
  });
  assert.ok(snapshot.warnings.some((warning) => warning.includes('0–100')));
  assert.ok(ProfileCore.sanitizeSnapshot(snapshot, 'faceit', 'playername'));
});

test('FACEIT profile without CS2 data is marked unavailable without requesting match stats', async () => {
  let fetchCount = 0;
  const result = await handler(event('faceit', 'playername'), {
    env: { FACEIT_API_KEY: 'unit-test-key' },
    fetch: async () => {
      fetchCount += 1;
      return response({ player_id: 'player-id', nickname: 'playername', games: {} });
    },
  });
  assert.equal(result.statusCode, 200);
  assert.equal(fetchCount, 1);
  assert.equal(body(result).metrics[0].value, 'Недоступна для цього профілю');
  assert.equal(body(result).dashboard.game, 'cs2');
  assert.deepEqual(body(result).dashboard.maps, []);
  assert.deepEqual(body(result).dashboard.history, []);
});

test('FACEIT dashboard retains bounded numeric lifetime fields beyond the old short summary', async () => {
  const lifetime = Object.fromEntries(
    Array.from({ length: 70 }, (_, index) => [`Metric ${index}`, String(index)]),
  );
  const result = await handler(event('faceit', 'playername'), {
    env: { FACEIT_API_KEY: 'unit-test-key' },
    fetch: async (url) => {
      if (url.includes('/players?nickname=')) {
        return response({
          player_id: 'player-id',
          nickname: 'playername',
          games: { cs2: { faceit_elo: 1400, skill_level: 5 } },
        });
      }
      if (url.includes('/stats/cs2')) return response({ lifetime });
      return response({ items: [] });
    },
  });
  assert.equal(result.statusCode, 200);
  assert.equal(body(result).dashboard.lifetime.length, 70);
  assert.ok(ProfileCore.sanitizeSnapshot(body(result), 'faceit', 'playername'));
});

test('server bounds detailed sections to a profile-core-compatible snapshot with a warning', async () => {
  const result = await handler(event('faceit', 'playername'), {
    env: { FACEIT_API_KEY: 'unit-test-key' },
    fetch: async (url) => {
      if (url.includes('/players?nickname=')) {
        return response({
          player_id: 'player-id',
          nickname: 'playername',
          games: { cs2: { faceit_elo: 1400, skill_level: 5 } },
        });
      }
      if (url.includes('/stats/cs2')) {
        return response({
          lifetime: { Matches: '30', Wins: '15' },
          segments: Array.from({ length: 40 }, (_, index) => ({
            label: `map-${index}`,
            stats: { Matches: '10' },
          })),
        });
      }
      return response({
        items: Array.from({ length: 20 }, (_, index) => ({
          match_id: `match-${index}`,
          results: { winner: 'faction1' },
        })),
      });
    },
  });

  const payload = body(result);
  assert.equal(result.statusCode, 200);
  assert.ok(payload.sections.length <= 32);
  assert.ok(payload.sections.reduce((total, section) => total + section.metrics.length, 0) <= 600);
  assert.ok(payload.warnings.some((warning) => warning.includes('скорочено')));
  assert.ok(JSON.stringify(payload).length <= 50000);
  assert.ok(ProfileCore.sanitizeSnapshot({
    provider: payload.provider,
    account: payload.account,
    displayName: payload.displayName,
    metrics: payload.metrics,
    sections: payload.sections,
    warnings: payload.warnings,
    fetchedAt: payload.fetchedAt,
    dashboard: payload.dashboard,
  }, 'faceit', 'playername'));
});

test('timeout, invalid JSON, and network errors do not expose upstream details or credentials', async () => {
  const timedOut = await handler(event('chesscom', 'player'), {
    timeoutMs: 5,
    fetch: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('internal timeout detail')), { once: true });
    }),
  });
  assert.equal(timedOut.statusCode, 504);
  assert.equal(body(timedOut).error.code, 'UPSTREAM_TIMEOUT');
  assert.ok(!timedOut.body.includes('internal timeout detail'));

  const invalidJson = await handler(event('chesscom', 'player'), {
    fetch: async () => ({ ok: true, status: 200, json: async () => { throw new Error('raw response'); } }),
  });
  assert.equal(invalidJson.statusCode, 502);
  assert.equal(body(invalidJson).error.code, 'UPSTREAM_INVALID_RESPONSE');

  const testCredential = 'unit-test-credential-never-return';
  const networkError = await handler(event('faceit', 'playername'), {
    env: { FACEIT_API_KEY: testCredential },
    fetch: async () => { throw new Error(`upstream echoed ${testCredential}`); },
  });
  assert.equal(networkError.statusCode, 502);
  assert.ok(!networkError.body.includes(testCredential));
  assert.ok(!networkError.body.includes('upstream echoed'));
});

test('invalid upstream account structures never become successful-shaped data', async () => {
  const result = await handler(event('lichess', 'player'), {
    fetch: async () => response({ username: 'player', count: { all: 1 } }),
  });
  assert.equal(result.statusCode, 502);
  assert.equal(body(result).error.code, 'UPSTREAM_INVALID_RESPONSE');
});
