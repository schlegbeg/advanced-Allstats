const assert = require('node:assert/strict');
const test = require('node:test');
const Core = require('../assets/js/profile-core.js');

function expectCode(callback, code) {
  assert.throws(callback, (error) => error instanceof Core.ProfileValidationError && error.code === code);
}

test('display names count normalized Unicode code points and enforce bounds', () => {
  assert.equal(Core.normalizeDisplayName('  e\u0301💚 '), 'é💚');
  assert.equal(Core.normalizeDisplayName('😀🧩'), '😀🧩');
  expectCode(() => Core.normalizeDisplayName('x'), 'INVALID_DISPLAY_NAME');
  expectCode(() => Core.normalizeDisplayName('a'.repeat(51)), 'INVALID_DISPLAY_NAME');
  expectCode(() => Core.normalizeDisplayName('ok\nname'), 'INVALID_INPUT');
});

test('FACEIT identifiers accept player and CS2 stats paths, but reject untrusted URLs', () => {
  assert.deepEqual(Core.normalizeFaceitIdentifier('https://www.faceit.com/fr/players/Player_7/stats/cs2'), {
    provider: 'faceit',
    account: 'Player_7',
    profileUrl: 'https://www.faceit.com/en/players/Player_7',
  });
  assert.equal(Core.normalizeFaceitIdentifier('https://faceit.com/en/players/player-7').account, 'player-7');
  expectCode(() => Core.normalizeFaceitIdentifier('https://faceit.example/en/players/player'), 'INVALID_PROFILE_URL');
  expectCode(() => Core.normalizeFaceitIdentifier('https://user:pass@www.faceit.com/en/players/player'), 'INVALID_PROFILE_URL');
  expectCode(() => Core.normalizeFaceitIdentifier('javascript:alert(1)'), 'INVALID_PROFILE_URL');
  expectCode(() => Core.normalizeFaceitIdentifier('name/../../other'), 'INVALID_FACEIT_NICKNAME');
});

test('Dota identifiers enforce account boundaries and convert SteamID64 exactly', () => {
  const maximumSteamId = (76561197960265728n + 4294967295n).toString();
  assert.equal(Core.normalizeDotaIdentifier('1').account, '1');
  assert.equal(Core.normalizeDotaIdentifier('4294967295').account, '4294967295');
  assert.equal(Core.normalizeDotaIdentifier(maximumSteamId).account, '4294967295');
  assert.equal(
    Core.normalizeDotaIdentifier(`https://steamcommunity.com/profiles/${maximumSteamId}`).account,
    '4294967295',
  );
  expectCode(() => Core.normalizeDotaIdentifier('0'), 'INVALID_DOTA_ID');
  expectCode(() => Core.normalizeDotaIdentifier('4294967296'), 'INVALID_DOTA_ID');
  expectCode(() => Core.normalizeDotaIdentifier('76561197960265728'), 'INVALID_DOTA_ID');
  expectCode(() => Core.normalizeDotaIdentifier('765611979645606?'), 'INVALID_DOTA_ID');
  expectCode(
    () => Core.normalizeDotaIdentifier('https://steamcommunity.com/id/customvanity'),
    'DOTA_VANITY_UNSUPPORTED',
  );
  expectCode(() => Core.normalizeDotaIdentifier('https://evil.example/players/12'), 'INVALID_PROFILE_URL');
});

test('chess URLs require the selected provider host and expected profile path', () => {
  assert.equal(
    Core.normalizeChessIdentifier('chesscom', 'https://www.chess.com/member/Chess_Player').account,
    'chess_player',
  );
  assert.equal(
    Core.normalizeChessIdentifier('lichess', 'https://lichess.org/@/Chess_Player').account,
    'chess_player',
  );
  expectCode(
    () => Core.normalizeChessIdentifier('chesscom', 'https://notchess.com/member/player'),
    'INVALID_PROFILE_URL',
  );
  expectCode(
    () => Core.normalizeChessIdentifier('lichess', 'https://user:pass@lichess.org/@/player'),
    'INVALID_PROFILE_URL',
  );
  expectCode(() => Core.normalizeChessIdentifier('lichess', 'javascript:alert(1)'), 'INVALID_PROFILE_URL');
});

test('versioned profile storage normalizes identifiers and discards mismatched snapshots', () => {
  const state = {
    version: Core.STORAGE_VERSION,
    active: true,
    profile: {
      displayName: 'Player One',
      games: {
        cs2: {
          account: 'faceit_user',
          snapshot: {
            provider: 'faceit',
            account: 'another_user',
            displayName: 'Stale',
            metrics: [{ label: 'ELO', value: '1000' }],
            fetchedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        dota2: { account: '00042', snapshot: null },
        chess: { provider: 'lichess', account: 'BoardUser', snapshot: null },
      },
    },
  };
  const normalized = Core.sanitizeProfileState(state);
  assert.equal(normalized.profile.games.cs2.account, 'faceit_user');
  assert.equal(normalized.profile.games.cs2.snapshot, null);
  assert.equal(normalized.profile.games.dota2.account, '42');
  assert.equal(normalized.profile.games.chess.account, 'boarduser');
  assert.equal(normalized.profile.games.chess.provider, 'lichess');
  assert.equal(normalized.profile.games.dota2.status, 'pending');
});

test('snapshot sanitation keeps legacy snapshots and bounds detailed sections and warnings', () => {
  const legacy = Core.sanitizeSnapshot({
    provider: 'dota2',
    account: '42',
    displayName: 'Player',
    metrics: [{ label: 'Wins', value: 7 }],
    fetchedAt: '2026-01-01T00:00:00.000Z',
  }, 'dota2', '42');
  assert.deepEqual(legacy.sections, []);
  assert.deepEqual(legacy.warnings, []);

  const detailed = Core.sanitizeSnapshot({
    provider: 'dota2',
    account: '42',
    displayName: 'Player',
    metrics: [],
    sections: [{ title: 'Heroes', metrics: [{ label: 'Hero ID 1', value: '4 matches' }] }],
    warnings: ['Recent matches were unavailable.'],
    fetchedAt: '2026-01-01T00:00:00.000Z',
  }, 'dota2', '42');
  assert.equal(detailed.sections[0].metrics[0].value, '4 matches');
  assert.deepEqual(detailed.warnings, ['Recent matches were unavailable.']);

  const invalidSection = {
    provider: 'dota2',
    account: '42',
    metrics: [],
    sections: [{ title: 'Bad\u0000title', metrics: [] }],
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(Core.sanitizeSnapshot(invalidSection, 'dota2', '42'), null);

  const tooManySections = {
    provider: 'dota2',
    account: '42',
    metrics: [],
    sections: Array.from({ length: 33 }, (_, index) => ({ title: `Section ${index}`, metrics: [] })),
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(Core.sanitizeSnapshot(tooManySections, 'dota2', '42'), null);

  const repeatedMetric = { label: 'Metric', value: '1' };
  const tooManyMetrics = {
    provider: 'dota2',
    account: '42',
    metrics: [],
    sections: Array.from({ length: 3 }, (_, index) => ({
      title: `Section ${index}`,
      metrics: Array.from({ length: 201 }, () => repeatedMetric),
    })),
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(Core.sanitizeSnapshot(tooManyMetrics, 'dota2', '42'), null);

  const largeMetric = { label: 'L'.repeat(80), value: 'V'.repeat(160) };
  const tooLarge = {
    provider: 'dota2',
    account: '42',
    metrics: [],
    sections: Array.from({ length: 3 }, (_, index) => ({
      title: `Section ${index}`,
      metrics: Array.from({ length: 200 }, () => largeMetric),
    })),
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(Core.sanitizeSnapshot(tooLarge, 'dota2', '42'), null);

  const largeStructured = {
    provider: 'dota2',
    account: '42',
    metrics: [],
    sections: Array.from({ length: 3 }, (_, index) => ({
      title: `Section ${index}`,
      metrics: Array.from({ length: 200 }, () => largeMetric),
    })),
    dashboard: {
      game: 'dota2',
      summary: {
        matches: null, wins: null, losses: null, winRate: null,
        rank: null, rankTier: null, leaderboardRank: null,
      },
      heroes: [],
      recentMatches: [],
      totals: [],
    },
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.ok(Core.sanitizeSnapshot(largeStructured, 'dota2', '42'));

  const atBounds = {
    provider: 'dota2',
    account: '42',
    metrics: [],
    sections: Array.from({ length: 32 }, (_, index) => ({
      title: `Section ${index}`,
      metrics: Array.from({ length: index < 24 ? 19 : 18 }, () => repeatedMetric),
    })),
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  const boundedSnapshot = Core.sanitizeSnapshot(atBounds, 'dota2', '42');
  assert.equal(boundedSnapshot.sections.length, 32);
  assert.equal(boundedSnapshot.sections.reduce((total, section) => total + section.metrics.length, 0), 600);
});

test('typed dashboard snapshots sanitize allowed provider fields and preserve legacy snapshots', () => {
  const base = {
    displayName: 'Player',
    metrics: [{ label: 'Перемоги', value: '7' }],
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  const dota = Core.sanitizeSnapshot({
    ...base,
    provider: 'dota2',
    account: '42',
    dashboard: {
      game: 'dota2',
      summary: {
        matches: 12,
        wins: 7,
        losses: 5,
        winRate: 58.333,
        rank: 'Legend 2',
        rankTier: 52,
        leaderboardRank: 1200,
      },
      heroes: [{ heroId: 1, games: 5, wins: 3, losses: 2, winRate: 60 }],
      recentMatches: [{
        id: 123,
        heroId: 1,
        result: 'win',
        mode: 22,
        startedAt: 1760000000,
        duration: 1800,
        kills: 4,
        deaths: 2,
        assists: 9,
        gpm: 500,
        xpm: 600,
      }],
      totals: [{ field: 'kills', label: 'Вбивства', count: 5, sum: 20, average: 4 }],
    },
  }, 'dota2', '42');
  assert.equal(dota.dashboard.summary.rankTier, 52);
  assert.equal(dota.dashboard.recentMatches[0].gpm, 500);
  assert.equal(dota.dashboard.totals[0].average, 4);

  const chessWithoutStats = Core.sanitizeSnapshot({
    ...base,
    provider: 'chesscom',
    account: 'quietplayer',
    dashboard: {
      game: 'chess',
      summary: { all: null, wins: null, losses: null, draws: null },
      modes: [],
      puzzles: [],
    },
  }, 'chesscom', 'quietplayer');
  assert.deepEqual(chessWithoutStats.dashboard.modes, []);
  assert.deepEqual(chessWithoutStats.dashboard.puzzles, []);

  const chess960 = Core.sanitizeSnapshot({
    ...base,
    provider: 'chesscom',
    account: 'boardplayer',
    dashboard: {
      game: 'chess',
      summary: { all: null, wins: null, losses: null, draws: null },
      modes: [{
        code: '960',
        label: 'Chess960',
        currentRating: 1500,
        bestRating: null,
        ratingDeviation: null,
        games: 3,
        wins: 2,
        losses: 1,
        draws: 0,
        timePerMove: null,
        progress: null,
        provisional: null,
      }],
      puzzles: [{ code: 'puzzle-rush-best', label: 'Puzzle Rush · Рекорд', value: 25 }],
    },
  }, 'chesscom', 'boardplayer');
  assert.equal(chess960.dashboard.modes[0].code, '960');

  const cs2 = Core.sanitizeSnapshot({
    ...base,
    provider: 'faceit',
    account: 'player',
    dashboard: {
      game: 'cs2',
      faceitElo: 1420,
      skillLevel: 6,
      lifetimeMatches: 30,
      lifetimeWins: 17,
      winRate: 56.7,
      kd: 1.2,
      headshotRate: 47.5,
      lifetime: Array.from({ length: 61 }, (_, index) => ({
        key: `Metric ${index}`,
        label: `Показник ${index}`,
        value: index,
        unit: 'number',
      })),
      maps: [{
        name: 'de_mirage',
        stats: [{ key: 'WinRate', label: 'Win Rate', value: 66.7, unit: 'percent' }],
      }],
      history: [{ id: 'match-1', result: 'win', mode: '5v5', startedAt: 1760000000, score: '13:8' }],
    },
  }, 'faceit', 'player');
  assert.equal(cs2.dashboard.lifetime.length, 61);
  assert.equal(cs2.dashboard.maps[0].name, 'de_mirage');
  assert.equal(cs2.dashboard.history[0].score, '13:8');

  const oldSnapshot = Core.sanitizeSnapshot({
    ...base,
    provider: 'lichess',
    account: 'boarduser',
  }, 'lichess', 'boarduser');
  assert.equal(oldSnapshot.dashboard, undefined);
  assert.equal(oldSnapshot.metrics[0].value, '7');
});

test('typed dashboard sanitation rejects invalid fields and oversized collections', () => {
  const base = {
    provider: 'dota2',
    account: '42',
    metrics: [],
    fetchedAt: '2026-01-01T00:00:00.000Z',
  };
  const dashboard = {
    game: 'dota2',
    summary: {
      matches: 1, wins: 1, losses: 0, winRate: 100,
      rank: null, rankTier: null, leaderboardRank: null,
    },
    heroes: [],
    recentMatches: [{
      id: 1, heroId: 1, result: 'win', mode: null, startedAt: null, duration: null,
      kills: null, deaths: null, assists: null, gpm: null, xpm: null,
    }],
    totals: [],
  };
  assert.equal(Core.sanitizeSnapshot({
    ...base,
    dashboard: { ...dashboard, recentMatches: [{ ...dashboard.recentMatches[0], gpm: '500' }] },
  }, 'dota2', '42'), null);
  assert.equal(Core.sanitizeSnapshot({
    ...base,
    dashboard: { ...dashboard, extra: 'untrusted' },
  }, 'dota2', '42'), null);
  assert.equal(Core.sanitizeSnapshot({
    ...base,
    dashboard: {
      ...dashboard,
      heroes: Array.from({ length: 201 }, (_, heroId) => ({
        heroId: heroId + 1, games: 0, wins: 0, losses: 0, winRate: null,
      })),
    },
  }, 'dota2', '42'), null);
  assert.equal(Core.sanitizeSnapshot({
    provider: 'faceit',
    account: 'player',
    metrics: [],
    fetchedAt: '2026-01-01T00:00:00.000Z',
    dashboard: {
      game: 'cs2',
      faceitElo: null,
      skillLevel: null,
      lifetimeMatches: null,
      lifetimeWins: null,
      winRate: null,
      kd: null,
      headshotRate: null,
      lifetime: [{ key: 'Headshots %', label: 'Headshots %', value: 120, unit: 'percent' }],
      maps: [],
      history: [],
    },
  }, 'faceit', 'player'), null);
});

test('storage read/write handles missing, corrupt, inaccessible, and quota-limited storage', () => {
  const data = new Map();
  const storage = {
    getItem: (key) => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => data.set(key, value),
  };
  assert.equal(Core.readProfileState(storage).kind, 'empty');

  const state = {
    version: Core.STORAGE_VERSION,
    active: true,
    profile: { displayName: 'Local User', games: { cs2: null, dota2: null, chess: null } },
  };
  assert.equal(Core.writeProfileState(storage, state).ok, true);
  assert.equal(Core.readProfileState(storage).state.profile.displayName, 'Local User');
  expectCode(() => Core.sanitizeProfileState({
    version: Core.STORAGE_VERSION,
    active: true,
    profile: null,
  }), 'INVALID_STORAGE_SCHEMA');

  data.set(Core.STORAGE_KEY, '{broken');
  assert.equal(Core.readProfileState(storage).kind, 'corrupt');
  assert.equal(Core.readProfileState({ getItem() { throw new Error('storage blocked'); } }).kind, 'unavailable');
  assert.equal(Core.writeProfileState({ setItem() { throw new Error('quota'); } }, state).ok, false);
});
