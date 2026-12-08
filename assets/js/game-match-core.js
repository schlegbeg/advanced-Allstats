(function attachGameMatchCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AllStatsGameMatchCore = api;
}(globalThis, () => {
  'use strict';

  const MAX_DOTA_ACCOUNT_ID = 4294967295;
  const MAX_STAT_VALUE = 1000000000;

  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function positiveSafeInteger(value) {
    if (Number.isSafeInteger(value) && value > 0) return value;
    if (typeof value !== 'string' || !/^\d{1,16}$/.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  function normalizeMatchId(value) {
    return positiveSafeInteger(value);
  }

  function normalizeAccountId(value) {
    const id = positiveSafeInteger(value);
    return id !== null && id <= MAX_DOTA_ACCOUNT_ID ? id : null;
  }

  function optionalInteger(value, maximum = MAX_STAT_VALUE) {
    if (value === null || value === undefined) return null;
    return Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : null;
  }

  function optionalName(value) {
    if (typeof value !== 'string') return null;
    const name = value.trim().normalize('NFC');
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) return null;
    return name;
  }

  function matchButtonSemantics(matchId, selected) {
    const id = normalizeMatchId(matchId);
    if (id === null) return null;
    return {
      tagName: 'button',
      matchId: id,
      ariaControls: 'game-match-inspector',
      ariaPressed: Boolean(selected),
    };
  }

  function normalizePlayer(player) {
    if (!isRecord(player)) return null;
    const slot = player.player_slot;
    if (!Number.isInteger(slot) || !(slot >= 0 && slot <= 4 || slot >= 128 && slot <= 132)) return null;
    return {
      slot,
      accountId: normalizeAccountId(player.account_id),
      name: optionalName(player.personaname),
      heroId: optionalInteger(player.hero_id, 10000),
      level: optionalInteger(player.level, 1000),
      kills: optionalInteger(player.kills),
      deaths: optionalInteger(player.deaths),
      assists: optionalInteger(player.assists),
      netWorth: optionalInteger(player.net_worth),
      gpm: optionalInteger(player.gold_per_min),
      xpm: optionalInteger(player.xp_per_min),
      heroDamage: optionalInteger(player.hero_damage),
      towerDamage: optionalInteger(player.tower_damage),
      heroHealing: optionalInteger(player.hero_healing),
      lastHits: optionalInteger(player.last_hits),
      denies: optionalInteger(player.denies),
      isAccount: false,
    };
  }

  function normalizeMatch(payload, expectedId, accountId) {
    const matchId = normalizeMatchId(expectedId);
    if (matchId === null || !isRecord(payload)) return null;
    if (normalizeMatchId(payload.match_id) !== matchId || !Array.isArray(payload.players) || payload.players.length > 24) {
      return null;
    }

    const players = [];
    const slots = new Set();
    for (const rawPlayer of payload.players) {
      const player = normalizePlayer(rawPlayer);
      if (!player || slots.has(player.slot)) return null;
      slots.add(player.slot);
      players.push(player);
    }

    const normalizedAccountId = normalizeAccountId(accountId);
    const accountPlayers = normalizedAccountId === null
      ? []
      : players.filter((player) => player.accountId === normalizedAccountId);
    const userPlayer = accountPlayers.length === 1 ? accountPlayers[0] : null;
    if (userPlayer) userPlayer.isAccount = true;

    const radiantWin = typeof payload.radiant_win === 'boolean' ? payload.radiant_win : null;
    const userOutcome = userPlayer && radiantWin !== null
      ? ((userPlayer.slot < 128) === radiantWin ? 'win' : 'loss')
      : null;

    return {
      id: matchId,
      radiantWin,
      winner: radiantWin === null ? null : radiantWin ? 'Radiant' : 'Dire',
      radiantScore: optionalInteger(payload.radiant_score, 1000),
      direScore: optionalInteger(payload.dire_score, 1000),
      duration: optionalInteger(payload.duration, 86400),
      startTime: optionalInteger(payload.start_time, 4102444800),
      gameMode: optionalInteger(payload.game_mode, 1000),
      userSlot: userPlayer ? userPlayer.slot : null,
      userOutcome,
      players,
    };
  }

  return {
    MAX_DOTA_ACCOUNT_ID,
    normalizeMatchId,
    matchButtonSemantics,
    normalizeMatch,
  };
}));
