const assert = require('node:assert/strict');
const test = require('node:test');
const Core = require('../assets/js/game-match-core.js');

function payload(overrides = {}) {
  return {
    match_id: 9123504394,
    radiant_win: true,
    duration: 1800,
    start_time: 1700000000,
    game_mode: 23,
    radiant_score: 30,
    dire_score: 18,
    players: [
      {
        account_id: 7654321,
        player_slot: 2,
        personaname: '<script>not markup</script>',
        hero_id: 1,
        level: 25,
        kills: 12,
        deaths: 3,
        assists: 9,
        net_worth: 24000,
        gold_per_min: 600,
        xp_per_min: 700,
      },
      {
        account_id: 7654322,
        player_slot: 128,
        personaname: 'Dire player',
        hero_id: 2,
        level: 20,
      },
    ],
    ...overrides,
  };
}

test('normalizes match identity, bounded data, and account-relative win/loss by slot', () => {
  const radiantUser = Core.normalizeMatch(payload(), 9123504394, '7654321');
  assert.equal(radiantUser.id, 9123504394);
  assert.equal(radiantUser.winner, 'Radiant');
  assert.equal(radiantUser.userSlot, 2);
  assert.equal(radiantUser.userOutcome, 'win');
  assert.equal(radiantUser.players[0].isAccount, true);
  assert.equal(radiantUser.players[0].name, '<script>not markup</script>');
  assert.equal(radiantUser.players[0].gpm, 600);

  const direPayload = payload({
    players: payload().players.map((player) => (
      player.player_slot === 128
        ? { ...player, account_id: 7654321 }
        : { ...player, account_id: 7654322 }
    )),
  });
  const direUser = Core.normalizeMatch(direPayload, '9123504394', 7654321);
  assert.equal(direUser.userSlot, 128);
  assert.equal(direUser.userOutcome, 'loss');
  assert.equal(direUser.players[1].isAccount, true);
});

test('leaves unavailable optional fields null and does not infer a result without identity or winner', () => {
  const result = Core.normalizeMatch({
    match_id: 9123504394,
    players: [{ player_slot: 0 }],
  }, 9123504394, null);
  assert.equal(result.radiantWin, null);
  assert.equal(result.winner, null);
  assert.equal(result.userSlot, null);
  assert.equal(result.userOutcome, null);
  assert.equal(result.duration, null);
  assert.equal(result.players[0].kills, null);
  assert.equal(result.players[0].heroId, null);
  assert.equal(result.players[0].isAccount, false);
});

test('does not guess which player is the account when an ID appears more than once', () => {
  const ambiguous = payload({
    players: [
      { player_slot: 0, account_id: 7654321 },
      { player_slot: 128, account_id: 7654321 },
    ],
  });
  const result = Core.normalizeMatch(ambiguous, 9123504394, 7654321);
  assert.equal(result.userSlot, null);
  assert.equal(result.userOutcome, null);
  assert.equal(result.players.some((player) => player.isAccount), false);
});

test('rejects invalid IDs, mismatched matches, malformed players, duplicate slots, and oversized arrays', () => {
  assert.equal(Core.normalizeMatch(payload(), 0, '7654321'), null);
  assert.equal(Core.normalizeMatch(payload(), Number.MAX_SAFE_INTEGER + 1, '7654321'), null);
  assert.equal(Core.normalizeMatch(payload({ match_id: 9123453092 }), 9123504394, '7654321'), null);
  assert.equal(Core.normalizeMatch(payload({ players: [{}] }), 9123504394, '7654321'), null);
  assert.equal(Core.normalizeMatch(payload({
    players: [{ player_slot: 0 }, { player_slot: 0 }],
  }), 9123504394, null), null);
  assert.equal(Core.normalizeMatch(payload({
    players: Array.from({ length: 25 }, (_, index) => ({ player_slot: index % 5 })),
  }), 9123504394, null), null);
  assert.equal(Core.normalizeMatch(payload({
    players: [{ player_slot: 5 }],
  }), 9123504394, null), null);
});

test('invalid optional numbers and overlong names are sanitized without exposing raw fields', () => {
  const result = Core.normalizeMatch(payload({
    players: [{
      account_id: 7654321,
      player_slot: 0,
      personaname: 'x'.repeat(81),
      kills: -1,
      gold_per_min: Infinity,
      secret_field: 'not copied',
    }],
  }), 9123504394, 7654321);
  assert.equal(result.players[0].name, null);
  assert.equal(result.players[0].kills, null);
  assert.equal(result.players[0].gpm, null);
  assert.equal(Object.hasOwn(result.players[0], 'secret_field'), false);
});

test('match selection semantics use a native button and point to the inline inspector', () => {
  const semantics = Core.matchButtonSemantics(9123504394, true);
  assert.deepEqual(semantics, {
    tagName: 'button',
    matchId: 9123504394,
    ariaControls: 'game-match-inspector',
    ariaPressed: true,
  });
  assert.equal('href' in semantics, false);
  assert.equal(Core.matchButtonSemantics('0', false), null);
  assert.equal(Core.matchButtonSemantics('9123453092', false).ariaPressed, false);
});
