(function attachGameDashboardCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AllStatsGameDashboardCore = api;
}(globalThis, () => {
  'use strict';

  const GAME_CONFIG = Object.freeze({
    dota2: Object.freeze({
      key: 'dota2',
      title: 'Dota 2',
      provider: 'dota2',
      tabs: Object.freeze([
        Object.freeze({ key: 'overview', label: 'Огляд' }),
        Object.freeze({ key: 'matches', label: 'Матчі' }),
        Object.freeze({ key: 'heroes', label: 'Герої' }),
        Object.freeze({ key: 'totals', label: 'Показники' }),
      ]),
    }),
    chess: Object.freeze({
      key: 'chess',
      title: 'Шахи',
      provider: null,
      tabs: Object.freeze([
        Object.freeze({ key: 'overview', label: 'Огляд' }),
        Object.freeze({ key: 'modes', label: 'Режими' }),
        Object.freeze({ key: 'puzzles', label: 'Задачі' }),
      ]),
    }),
    cs2: Object.freeze({
      key: 'cs2',
      title: 'CS2',
      provider: 'faceit',
      tabs: Object.freeze([
        Object.freeze({ key: 'overview', label: 'Огляд' }),
        Object.freeze({ key: 'maps', label: 'Мапи' }),
        Object.freeze({ key: 'matches', label: 'Матчі' }),
      ]),
    }),
  });

  function resolveGame(value) {
    return Object.prototype.hasOwnProperty.call(GAME_CONFIG, value) ? GAME_CONFIG[value] : null;
  }

  function resolveSnapshot(snapshot, game) {
    if (!snapshot) return { kind: 'empty', dashboard: null, legacyMetrics: [] };
    if (snapshot.dashboard && snapshot.dashboard.game === game) {
      return {
        kind: 'structured',
        dashboard: snapshot.dashboard,
        legacyMetrics: snapshot.metrics.slice(0, 6),
      };
    }
    return {
      kind: 'legacy',
      dashboard: null,
      legacyMetrics: snapshot.metrics.slice(0, 6),
    };
  }

  function calculateWinRate(wins, games) {
    if (!Number.isFinite(wins) || !Number.isFinite(games) || games <= 0) return null;
    return (wins / games) * 100;
  }

  function filterDotaMatches(matches, result = 'all') {
    if (!Array.isArray(matches)) return [];
    if (result === 'all') return matches.slice();
    return matches.filter((match) => match.result === result);
  }

  function filterDotaHeroes(heroes, query = '') {
    if (!Array.isArray(heroes)) return [];
    const needle = String(query).trim().toLocaleLowerCase('uk-UA');
    if (!needle) return heroes.slice();
    return heroes.filter((hero) => (
      String(hero.name || '').toLocaleLowerCase('uk-UA').includes(needle)
      || String(hero.heroId).includes(needle)
    ));
  }

  function sortDotaHeroes(heroes, sortBy = 'games') {
    if (!Array.isArray(heroes)) return [];
    const eligible = sortBy === 'winRate'
      ? heroes.filter((hero) => hero.games >= 5)
      : heroes.slice();
    return eligible.sort((left, right) => {
      const difference = sortBy === 'winRate'
        ? (right.winRate || 0) - (left.winRate || 0)
        : right.games - left.games;
      return difference || right.games - left.games || left.heroId - right.heroId;
    });
  }

  function filterChessModes(modes, mode = 'all') {
    if (!Array.isArray(modes)) return [];
    return mode === 'all' ? modes.slice() : modes.filter((entry) => entry.code === mode);
  }

  function filterCs2Maps(maps, query = '') {
    if (!Array.isArray(maps)) return [];
    const needle = String(query).trim().toLocaleLowerCase('uk-UA');
    return needle
      ? maps.filter((map) => map.name.toLocaleLowerCase('uk-UA').includes(needle))
      : maps.slice();
  }

  function paginate(items, requestedPage = 1, pageSize = 10) {
    const list = Array.isArray(items) ? items : [];
    const safePageSize = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 10;
    const pageCount = Math.max(1, Math.ceil(list.length / safePageSize));
    const numericPage = Number(requestedPage);
    const page = Number.isFinite(numericPage)
      ? Math.min(pageCount, Math.max(1, Math.trunc(numericPage)))
      : 1;
    const offset = (page - 1) * safePageSize;
    return {
      page,
      pageCount,
      total: list.length,
      items: list.slice(offset, offset + safePageSize),
    };
  }

  return {
    GAME_CONFIG,
    resolveGame,
    resolveSnapshot,
    calculateWinRate,
    filterDotaMatches,
    filterDotaHeroes,
    sortDotaHeroes,
    filterChessModes,
    filterCs2Maps,
    paginate,
  };
}));
