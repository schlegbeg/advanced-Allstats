const assert = require('node:assert/strict');
const test = require('node:test');
const Core = require('../assets/js/game-dashboard-core.js');

test('game configuration and legacy snapshots remain backward compatible', () => {
  assert.equal(Core.resolveGame('dota2').title, 'Dota 2');
  assert.equal(Core.resolveGame('chess').tabs.length, 3);
  assert.equal(Core.resolveGame('cs2').provider, 'faceit');
  assert.equal(Core.resolveGame('unknown'), null);
  assert.deepEqual(Core.resolveSnapshot(null, 'dota2'), {
    kind: 'empty',
    dashboard: null,
    legacyMetrics: [],
  });

  const legacy = Core.resolveSnapshot({
    metrics: Array.from({ length: 8 }, (_, index) => ({ label: `M${index}`, value: index })),
  }, 'dota2');
  assert.equal(legacy.kind, 'legacy');
  assert.equal(legacy.legacyMetrics.length, 6);
});

test('win rate, result filters, hero name search, and minimum-game sorting handle empty data', () => {
  assert.equal(Core.calculateWinRate(3, 4), 75);
  assert.equal(Core.calculateWinRate(0, 0), null);
  assert.deepEqual(Core.filterDotaMatches([], 'win'), []);
  assert.deepEqual(Core.filterDotaMatches([
    { id: 1, result: 'win' },
    { id: 2, result: 'loss' },
  ], 'win').map((match) => match.id), [1]);

  const heroes = [
    { heroId: 1, name: 'Axe', games: 4, winRate: 100 },
    { heroId: 2, name: 'Crystal Maiden', games: 10, winRate: 60 },
    { heroId: 3, name: 'Pudge', games: 20, winRate: 45 },
  ];
  assert.deepEqual(Core.filterDotaHeroes(heroes, 'crystal').map((hero) => hero.heroId), [2]);
  assert.deepEqual(Core.filterDotaHeroes(heroes, '3').map((hero) => hero.heroId), [3]);
  assert.deepEqual(Core.sortDotaHeroes(heroes, 'winRate').map((hero) => hero.heroId), [2, 3]);
  assert.deepEqual(Core.sortDotaHeroes([], 'winRate'), []);
});

test('chess and map filters are case-insensitive and preserve empty states', () => {
  const modes = [{ code: 'rapid' }, { code: 'chess960' }];
  assert.deepEqual(Core.filterChessModes(modes, 'chess960'), [{ code: 'chess960' }]);
  assert.deepEqual(Core.filterChessModes([], 'all'), []);
  assert.deepEqual(Core.filterCs2Maps([
    { name: 'de_mirage' },
    { name: 'de_inferno' },
  ], 'MIR'), [{ name: 'de_mirage' }]);
  assert.deepEqual(Core.filterCs2Maps([], 'mirage'), []);
});

test('pagination clamps requested pages and returns bounded rows', () => {
  const items = Array.from({ length: 25 }, (_, index) => index + 1);
  const thirdPage = Core.paginate(items, 3, 10);
  assert.deepEqual(thirdPage, {
    page: 3,
    pageCount: 3,
    total: 25,
    items: [21, 22, 23, 24, 25],
  });
  assert.equal(Core.paginate(items, 99, 10).page, 3);
  assert.deepEqual(Core.paginate([], 0, 10), {
    page: 1,
    pageCount: 1,
    total: 0,
    items: [],
  });
});
