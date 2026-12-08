import { Chess } from 'chess.js';

const MAX_PGN_LENGTH = 100000;
const MAX_RECENT_GAMES = 20;
const MAX_ARCHIVE_MONTHS = 3;
const MAX_ARCHIVE_ENTRIES = 1200;
const MAX_ARCHIVE_GAMES = 2000;
const MAX_GAME_ID_LENGTH = 20;
const MAX_DATE = Date.UTC(2100, 0, 1);
const RESULT_VALUES = new Set(['1-0', '0-1', '1/2-1/2', '*']);

export class ChessViewerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ChessViewerError';
    this.code = code;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function boundedText(value, maximum = 100) {
  if (typeof value !== 'string') return null;
  const text = value.trim().normalize('NFC');
  if (!text || text.length > maximum || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return null;
  return text;
}

export function normalizeChessUsername(value) {
  const username = boundedText(value, 30);
  return username && /^[a-zA-Z0-9_-]{1,30}$/.test(username) ? username : null;
}

export function normalizeLichessUsername(value) {
  const username = boundedText(value, 30);
  return username && /^[a-zA-Z0-9_-]{2,30}$/.test(username) ? username : null;
}

function normalizeProviderUsername(provider, value) {
  return provider === 'lichess'
    ? normalizeLichessUsername(value)
    : normalizeChessUsername(value);
}

function normalizeMonth(value) {
  if (typeof value !== 'string' || !/^(\d{4})-(\d{2})$/.test(value)) return null;
  const [, yearText, monthText] = value.match(/^(\d{4})-(\d{2})$/);
  const year = Number(yearText);
  const month = Number(monthText);
  if (year < 1970 || year > 2100 || month < 1 || month > 12) return null;
  return { year, month, value: `${yearText}-${monthText}` };
}

function validChesscomId(value) {
  const pattern = new RegExp(`^\\d{1,${MAX_GAME_ID_LENGTH}}$`);
  if (typeof value !== 'string' || !pattern.test(value) || /^0+$/.test(value)) return null;
  return value;
}

export function parseLichessReference(value) {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (/^[a-zA-Z0-9]{8}$/.test(input)) return { id: input };

  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:'
    || url.hostname !== 'lichess.org'
    || url.port
    || url.username
    || url.password
  ) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (
    (parts.length !== 1 && parts.length !== 2)
    || !/^[a-zA-Z0-9]{8}$/.test(parts[0])
    || (parts.length === 2 && !['white', 'black'].includes(parts[1].toLowerCase()))
  ) return null;
  return { id: parts[0] };
}

export function parseChesscomReference(value) {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (validChesscomId(input)) return { id: input, type: null };

  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:'
    || !['chess.com', 'www.chess.com'].includes(url.hostname)
    || url.port
    || url.username
    || url.password
  ) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 3 || parts[0] !== 'game' || !['live', 'daily'].includes(parts[1])) return null;
  const id = validChesscomId(parts[2]);
  return id ? { id, type: parts[1] } : null;
}

export function parseChesscomLookup(gameReference, usernameValue, monthValue) {
  const reference = parseChesscomReference(gameReference);
  const username = normalizeChessUsername(usernameValue);
  const month = normalizeMonth(monthValue);
  if (!reference || !username || !month) return null;
  return { ...reference, username, month: month.value };
}

export function chesscomArchiveEndpoint(usernameValue, monthValue) {
  const username = normalizeChessUsername(usernameValue);
  const month = normalizeMonth(monthValue);
  if (!username || !month) return null;
  return `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${month.year}/${String(month.month).padStart(2, '0')}`;
}

export function parseChesscomArchiveUrl(value, expectedUsername) {
  const username = normalizeChessUsername(expectedUsername);
  if (typeof value !== 'string' || !username) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:'
    || url.hostname !== 'api.chess.com'
    || url.port
    || url.username
    || url.password
    || url.search
    || url.hash
  ) return null;
  const match = url.pathname.match(/^\/pub\/player\/([a-zA-Z0-9_-]{1,30})\/games\/(\d{4})\/(\d{2})$/);
  if (!match || match[1].toLowerCase() !== username.toLowerCase()) return null;
  const month = normalizeMonth(`${match[2]}-${match[3]}`);
  return month ? { username, month: month.value } : null;
}

export function newestChesscomArchiveMonths(archives, usernameValue, maximum = MAX_ARCHIVE_MONTHS) {
  const username = normalizeChessUsername(usernameValue);
  if (
    !username
    || !Array.isArray(archives)
    || archives.length > MAX_ARCHIVE_ENTRIES
    || !Number.isSafeInteger(maximum)
    || maximum < 1
    || maximum > MAX_ARCHIVE_MONTHS
  ) return [];
  const unique = new Set();
  archives.forEach((archive) => {
    const parsed = parseChesscomArchiveUrl(archive, username);
    if (parsed) unique.add(parsed.month);
  });
  return Array.from(unique)
    .sort((left, right) => right.localeCompare(left))
    .slice(0, maximum);
}

function safeInteger(value, minimum = 0, maximum = 1000000000) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
}

function safeTimestamp(value, milliseconds = false) {
  const timestamp = safeInteger(value, 1, milliseconds ? MAX_DATE : Math.floor(MAX_DATE / 1000));
  if (timestamp === null) return null;
  const date = new Date(milliseconds ? timestamp : timestamp * 1000);
  return Number.isFinite(date.getTime()) ? date.getTime() : null;
}

function safeRating(value) {
  return safeInteger(value, 0, 4000);
}

function parsePgnHeaders(pgn) {
  const headers = {};
  const headerLine = /^\[([A-Za-z][A-Za-z0-9_]*)\s+"((?:\\.|[^"\\])*)"\]\s*$/gm;
  let match;
  let count = 0;
  while ((match = headerLine.exec(pgn)) !== null) {
    count += 1;
    if (count > 32) break;
    const value = match[2].replace(/\\(["\\])/g, '$1');
    const safeValue = boundedText(value, 160);
    if (safeValue) headers[match[1]] = safeValue;
  }
  return headers;
}

function resultFromPgn(pgn) {
  const match = pgn.match(/^\[Result\s+"(1-0|0-1|1\/2-1\/2|\*)"\]\s*$/m);
  return match && RESULT_VALUES.has(match[1]) ? match[1] : null;
}

function normalizeVariant(value) {
  if (typeof value === 'string') return boundedText(value, 40);
  if (isRecord(value)) return boundedText(value.key || value.name, 40);
  return null;
}

function normalizePlayer(player) {
  if (!isRecord(player)) return { name: null, rating: null };
  const user = isRecord(player.user) ? player.user : player;
  return {
    name: boundedText(user.name || user.username, 64),
    rating: safeRating(player.rating),
  };
}

function chooseUserColor(provider, white, black, usernameValue) {
  const username = normalizeProviderUsername(provider, usernameValue);
  if (!username) return null;
  const key = username.toLowerCase();
  const whiteName = white.name && white.name.toLowerCase();
  const blackName = black.name && black.name.toLowerCase();
  const whiteMatches = whiteName === key;
  const blackMatches = blackName === key;
  if (whiteMatches === blackMatches) return null;
  return whiteMatches ? 'white' : 'black';
}

function gameResult(value) {
  return RESULT_VALUES.has(value) ? value : '*';
}

function safeGameRecord({ provider, id, url, pgn, white, black, username, date, opening, mode, timeControl, variant, result, month }) {
  const safePgn = typeof pgn === 'string' && pgn.length > 0 && pgn.length <= MAX_PGN_LENGTH ? pgn : null;
  if (!safePgn) return null;
  return {
    provider,
    id,
    url,
    pgn: safePgn,
    white,
    black,
    userColor: chooseUserColor(provider, white, black, username),
    date,
    opening: boundedText(opening, 120),
    mode: boundedText(mode, 40),
    timeControl: boundedText(timeControl, 40),
    variant: normalizeVariant(variant),
    result: gameResult(result || resultFromPgn(safePgn)),
    month: month || null,
  };
}

export function normalizeLichessGame(payload, expectedId, usernameValue = '') {
  const reference = parseLichessReference(expectedId);
  if (!reference || !isRecord(payload) || payload.id !== reference.id) return null;
  const white = normalizePlayer(payload.players && payload.players.white);
  const black = normalizePlayer(payload.players && payload.players.black);
  const winner = payload.winner === 'white' || payload.winner === 'black' ? payload.winner : null;
  const status = boundedText(payload.status, 32);
  const result = resultFromPgn(typeof payload.pgn === 'string' ? payload.pgn : '')
    || (winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : status === 'draw' ? '1/2-1/2' : '*');
  const clock = isRecord(payload.clock) ? payload.clock : {};
  const initial = safeInteger(clock.initial, 0, 1000000);
  const increment = safeInteger(clock.increment, 0, 1000000);
  const timeControl = initial === null ? null : `${initial}+${increment === null ? 0 : increment}`;
  const speed = boundedText(payload.speed, 32);
  const opening = payload.opening && isRecord(payload.opening) ? payload.opening.name : null;
  return safeGameRecord({
    provider: 'lichess',
    id: reference.id,
    url: `https://lichess.org/${reference.id}`,
    pgn: payload.pgn,
    white,
    black,
    username: usernameValue,
    date: safeTimestamp(payload.createdAt, true) || safeTimestamp(payload.lastMoveAt, true),
    opening,
    mode: speed,
    timeControl,
    variant: payload.variant,
    result,
  });
}

export function normalizeChesscomGame(payload, expectedId, usernameValue, monthValue) {
  const username = normalizeChessUsername(usernameValue);
  const month = normalizeMonth(monthValue);
  const expected = parseChesscomReference(expectedId);
  if (!username || !month || !expected || !isRecord(payload)) return null;
  const reference = parseChesscomReference(payload.url);
  if (!reference || reference.id !== expected.id || (expected.type && expected.type !== reference.type)) return null;
  const white = normalizePlayer(payload.white);
  const black = normalizePlayer(payload.black);
  const endDate = safeTimestamp(payload.end_time) || safeTimestamp(payload.start_time);
  const result = resultFromPgn(typeof payload.pgn === 'string' ? payload.pgn : '');
  const timeClass = boundedText(payload.time_class, 32);
  const rules = normalizeVariant(payload.rules);
  return safeGameRecord({
    provider: 'chesscom',
    id: reference.id,
    url: `https://www.chess.com/game/${reference.type}/${reference.id}`,
    pgn: payload.pgn,
    white,
    black,
    username,
    date: endDate,
    opening: payload.opening,
    mode: timeClass || rules,
    timeControl: payload.time_control,
    variant: rules,
    result,
    month: month.value,
  });
}

function resultFromLichessRecent(payload) {
  if (payload.winner === 'white') return '1-0';
  if (payload.winner === 'black') return '0-1';
  if (payload.status === 'draw') return '1/2-1/2';
  return '*';
}

export function parseLichessRecentGames(text, usernameValue) {
  if (typeof text !== 'string' || text.length > 262144) return null;
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length > MAX_RECENT_GAMES) return null;
  const games = [];
  for (const line of lines) {
    let payload;
    try {
      payload = JSON.parse(line);
    } catch {
      return null;
    }
    if (!isRecord(payload) || !parseLichessReference(payload.id)) continue;
    const reference = parseLichessReference(payload.id);
    const white = normalizePlayer(payload.players && payload.players.white);
    const black = normalizePlayer(payload.players && payload.players.black);
    const variant = normalizeVariant(payload.variant);
    const date = safeTimestamp(payload.createdAt, true) || safeTimestamp(payload.lastMoveAt, true);
    const mode = boundedText(payload.speed, 32);
    const clock = isRecord(payload.clock) ? payload.clock : {};
    const initial = safeInteger(clock.initial, 0, 1000000);
    const increment = safeInteger(clock.increment, 0, 1000000);
    const timeControl = initial === null ? null : `${initial}+${increment === null ? 0 : increment}`;
    games.push({
      provider: 'lichess',
      id: reference.id,
      url: `https://lichess.org/${reference.id}`,
      pgn: null,
      white,
      black,
      userColor: chooseUserColor('lichess', white, black, usernameValue),
      date,
      opening: null,
      mode,
      timeControl,
      variant,
      result: resultFromLichessRecent(payload),
      month: date ? new Date(date).toISOString().slice(0, 7) : null,
    });
  }
  return games.slice(0, MAX_RECENT_GAMES);
}

export function normalizeChesscomRecentGames(payload, usernameValue, monthValue) {
  const username = normalizeChessUsername(usernameValue);
  const month = normalizeMonth(monthValue);
  if (!username || !month || !isRecord(payload) || !Array.isArray(payload.games) || payload.games.length > MAX_ARCHIVE_GAMES) {
    return null;
  }
  return payload.games.reduce((games, rawGame) => {
    const reference = rawGame && parseChesscomReference(rawGame.url);
    if (!reference || !rawGame.pgn || !safeTimestamp(rawGame.end_time)) return games;
    const game = normalizeChesscomGame(rawGame, reference.id, username, month.value);
    if (!game || game.result === '*') return games;
    if (game.date && new Date(game.date).toISOString().slice(0, 7) !== month.value) return games;
    games.push({ ...game, pgn: null });
    return games;
  }, [])
    .sort((left, right) => (right.date || 0) - (left.date || 0))
    .slice(0, MAX_RECENT_GAMES);
}

function standardVariant(variant, pgnHeaders) {
  const value = (normalizeVariant(variant) || pgnHeaders.Variant || 'standard').toLowerCase();
  return ['standard', 'chess', 'normal'].includes(value);
}

export function prepareReplay(pgn, variant = null) {
  if (typeof pgn !== 'string' || !pgn.trim() || pgn.length > MAX_PGN_LENGTH) {
    throw new ChessViewerError('invalid-pgn', 'PGN відсутній або перевищує дозволений розмір.');
  }
  const pgnHeaders = parsePgnHeaders(pgn);
  if (!standardVariant(variant, pgnHeaders)) {
    throw new ChessViewerError('unsupported-variant', 'Цей варіант шахів не підтримується переглядом стандартної дошки.');
  }

  const parser = new Chess();
  try {
    parser.loadPgn(pgn);
  } catch {
    throw new ChessViewerError('invalid-pgn', 'PGN містить некоректні або нелегальні ходи.');
  }
  const headers = typeof parser.getHeaders === 'function' ? parser.getHeaders() : pgnHeaders;
  const initialFen = headers.SetUp === '1' && typeof headers.FEN === 'string' ? headers.FEN : null;
  const history = parser.history({ verbose: true });
  if (!Array.isArray(history) || history.length > 1000) {
    throw new ChessViewerError('invalid-pgn', 'Партія перевищує ліміт ходів перегляду.');
  }

  let replay;
  try {
    replay = initialFen ? new Chess(initialFen) : new Chess();
  } catch {
    throw new ChessViewerError('invalid-pgn', 'Початкова позиція PGN некоректна.');
  }
  const positions = [replay.fen()];
  const moves = [];
  for (const move of history) {
    let applied;
    try {
      applied = replay.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion,
      });
    } catch {
      applied = null;
    }
    if (!applied) throw new ChessViewerError('invalid-pgn', 'Не вдалося відтворити легальний хід із PGN.');
    moves.push({
      san: boundedText(move.san, 20) || 'Хід',
      from: move.from,
      to: move.to,
      color: move.color === 'w' ? 'white' : 'black',
      piece: move.piece,
      promotion: move.promotion || null,
    });
    positions.push(replay.fen());
  }

  return {
    headers: {
      white: boundedText(headers.White, 64),
      black: boundedText(headers.Black, 64),
      result: gameResult(headers.Result || resultFromPgn(pgn)),
      date: boundedText(headers.Date, 32),
      opening: boundedText(headers.Opening || headers.ECO, 120),
    },
    positions,
    moves,
    initialFen: positions[0],
  };
}

export const limits = Object.freeze({
  pgnLength: MAX_PGN_LENGTH,
  recentGames: MAX_RECENT_GAMES,
  archiveMonths: MAX_ARCHIVE_MONTHS,
  archiveEntries: MAX_ARCHIVE_ENTRIES,
  archiveGames: MAX_ARCHIVE_GAMES,
});

export default {
  ChessViewerError,
  normalizeChessUsername,
  normalizeLichessUsername,
  parseLichessReference,
  parseChesscomReference,
  parseChesscomLookup,
  chesscomArchiveEndpoint,
  parseChesscomArchiveUrl,
  newestChesscomArchiveMonths,
  normalizeLichessGame,
  normalizeChesscomGame,
  parseLichessRecentGames,
  normalizeChesscomRecentGames,
  prepareReplay,
  limits,
};
