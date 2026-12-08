const assert = require('node:assert/strict');
const test = require('node:test');

async function loadCore() {
  return import('../assets/js/chess-viewer-core.js');
}

test('provider references accept only supported official URLs and bounded identifiers', async () => {
  const Core = await loadCore();
  assert.deepEqual(Core.parseLichessReference('a1B2c3D4'), { id: 'a1B2c3D4' });
  assert.deepEqual(Core.parseLichessReference('https://lichess.org/a1B2c3D4/white'), { id: 'a1B2c3D4' });
  assert.equal(Core.parseLichessReference('https://lichess.org.evil.test/a1B2c3D4'), null);
  assert.equal(Core.parseLichessReference('https://lichess.org/a1B2c3D4/black/extra'), null);
  assert.equal(Core.parseLichessReference('short'), null);

  assert.deepEqual(Core.parseChesscomReference('https://www.chess.com/game/live/123456'), {
    id: '123456',
    type: 'live',
  });
  assert.deepEqual(Core.parseChesscomReference('987654'), { id: '987654', type: null });
  assert.equal(Core.parseChesscomReference('https://chess.com.evil.test/game/live/123456'), null);
  assert.equal(Core.parseChesscomReference('https://chess.com/game/daily/0000'), null);
  assert.equal(Core.parseChesscomReference('123456789012345678901'), null);

  assert.deepEqual(Core.parseChesscomLookup('987654', 'Player_1', '2024-02'), {
    id: '987654',
    type: null,
    username: 'Player_1',
    month: '2024-02',
  });
  assert.equal(Core.parseChesscomLookup('987654', 'Player_1', '2024-13'), null);
});

test('Lichess game export omits the API prefix while recent games retain it', async () => {
  const { fetchLichessGame, fetchRecentGames } = await import('../assets/js/chess-viewer-service.js');
  const originalFetch = global.fetch;
  const requestedUrls = [];
  global.fetch = async (url) => {
    requestedUrls.push(String(url));
    if (requestedUrls.length === 1) {
      return new Response(JSON.stringify({
        id: 'L07dBpjM',
        pgn: '[Result "*"]\n\n1. e4 *',
        players: {},
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('', { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
  };
  try {
    await fetchLichessGame('L07dBpjM', '', new AbortController().signal);
    await fetchRecentGames('lichess', 'Player_1', new AbortController().signal);
    assert.match(requestedUrls[0], /^https:\/\/lichess\.org\/game\/export\/L07dBpjM\?/);
    assert.match(requestedUrls[1], /^https:\/\/lichess\.org\/api\/games\/user\/Player_1\?/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('game normalizers enforce requested identity and derive player color/result only from supplied data', async () => {
  const Core = await loadCore();
  const pgn = '[Event "Public game"]\n[Result "1-0"]\n\n1. e4 e5 1-0';
  const lichessPayload = {
    id: 'a1B2c3D4',
    pgn,
    winner: 'white',
    status: 'mate',
    createdAt: 1700000000000,
    players: {
      white: { user: { name: 'Alice' }, rating: 1500 },
      black: { user: { name: 'Bob' }, rating: 1400 },
    },
  };
  const lichess = Core.normalizeLichessGame(lichessPayload, 'a1B2c3D4', 'Alice');
  assert.equal(lichess.result, '1-0');
  assert.equal(lichess.userColor, 'white');
  assert.equal(lichess.white.rating, 1500);
  assert.equal(Core.normalizeLichessGame(lichessPayload, '87654321', 'Alice'), null);
  assert.equal(Core.normalizeLichessGame({ ...lichessPayload, id: null }, 'a1B2c3D4', 'Alice'), null);

  const chesscomPayload = {
    url: 'https://www.chess.com/game/live/123456',
    pgn,
    start_time: 1700000000,
    end_time: 1700000300,
    time_class: 'rapid',
    time_control: '600+5',
    white: { username: 'Player_1', rating: 1200, result: 'win' },
    black: { username: 'Opponent', rating: 1180, result: 'checkmated' },
  };
  const chesscom = Core.normalizeChesscomGame(chesscomPayload, '123456', 'Player_1', '2023-11');
  assert.equal(chesscom.userColor, 'white');
  assert.equal(chesscom.result, '1-0');
  assert.equal(Core.normalizeChesscomGame(chesscomPayload, 'https://www.chess.com/game/daily/123456', 'Player_1', '2023-11'), null);
  assert.equal(Core.normalizeChesscomGame(chesscomPayload, '654321', 'Player_1', '2023-11'), null);
});

test('Chess.com archive URLs are reconstructed from a fixed host and limited to newest three months', async () => {
  const Core = await loadCore();
  const archives = [
    'https://api.chess.com/pub/player/Player_1/games/2023/11',
    'https://api.chess.com/pub/player/Player_1/games/2024/01',
    'https://api.chess.com/pub/player/Player_1/games/2023/12',
    'https://api.chess.com/pub/player/Other/games/2025/01',
    'https://attacker.test/pub/player/Player_1/games/2025/01',
    'http://api.chess.com/pub/player/Player_1/games/2025/01',
  ];
  assert.equal(
    Core.chesscomArchiveEndpoint('Player_1', '2024-01'),
    'https://api.chess.com/pub/player/Player_1/games/2024/01',
  );
  assert.deepEqual(Core.newestChesscomArchiveMonths(archives, 'Player_1'), ['2024-01', '2023-12', '2023-11']);
  assert.deepEqual(Core.newestChesscomArchiveMonths(archives, 'Player_1', 2), ['2024-01', '2023-12']);
  assert.deepEqual(Core.newestChesscomArchiveMonths(Array(1201).fill(archives[0]), 'Player_1'), []);
  assert.equal(
    Core.parseChesscomArchiveUrl('https://api.chess.com/pub/player/Player_1/games/2024/01?x=1', 'Player_1'),
    null,
  );
});

test('Lichess recent NDJSON is parsed with an explicit 20-record bound', async () => {
  const Core = await loadCore();
  const record = (id) => JSON.stringify({
    id,
    winner: 'black',
    status: 'mate',
    createdAt: 1700000000000,
    speed: 'blitz',
    players: {
      white: { user: { name: 'Opponent' }, rating: 1400 },
      black: { user: { name: 'Alice' }, rating: 1500 },
    },
  });
  const recent = Core.parseLichessRecentGames(record('a1B2c3D4'), 'Alice');
  assert.equal(recent.length, 1);
  assert.equal(recent[0].result, '0-1');
  assert.equal(recent[0].userColor, 'black');
  assert.equal(recent[0].pgn, null);
  assert.deepEqual(Core.parseLichessRecentGames('', 'Alice'), []);
  assert.equal(Core.parseLichessRecentGames('{invalid}', 'Alice'), null);
  assert.equal(
    Core.parseLichessRecentGames(Array.from({ length: 21 }, (_, index) => record(`a${String(index).padStart(7, '0')}`)).join('\n'), 'Alice'),
    null,
  );
});

test('replay validates castling, promotion, en passant, and rejects illegal PGN or variants', async () => {
  const [Core, ChessModule] = await Promise.all([
    loadCore(),
    import('chess.js'),
  ]);
  const Chess = ChessModule.Chess;
  const pgnFromFen = (fen, moves) => [
    '[Event "Replay test"]',
    '[SetUp "1"]',
    `[FEN "${fen}"]`,
    '[Result "*"]',
    '',
    `${moves} *`,
  ].join('\n');

  const castling = Core.prepareReplay(
    pgnFromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', '1. O-O O-O-O'),
  );
  assert.deepEqual(castling.moves.map((move) => move.san), ['O-O', 'O-O-O']);
  assert.equal(new Chess(castling.positions[1]).get('g1').type, 'k');
  assert.equal(new Chess(castling.positions[2]).get('c8').type, 'k');

  const enPassant = Core.prepareReplay(
    pgnFromFen('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', '1. exd6'),
  );
  const afterEnPassant = new Chess(enPassant.positions[1]);
  assert.equal(afterEnPassant.get('d6').type, 'p');
  assert.equal(afterEnPassant.get('d5'), undefined);

  const promotion = Core.prepareReplay(
    pgnFromFen('4k3/P7/8/8/8/8/8/4K3 w - - 0 1', '1. a8=Q+ Kf7'),
  );
  assert.equal(promotion.moves[0].promotion, 'q');
  assert.equal(new Chess(promotion.positions[1]).get('a8').type, 'q');

  assert.throws(() => Core.prepareReplay('1. e5'), { code: 'invalid-pgn' });
  assert.throws(
    () => Core.prepareReplay('[Variant "Chess960"]\n\n1. e4'),
    { code: 'unsupported-variant' },
  );
});
