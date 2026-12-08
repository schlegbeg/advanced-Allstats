import Core, { ChessViewerError } from './chess-viewer-core.js';

const LICHESS_API = 'https://lichess.org/api';
const LICHESS_GAME_EXPORT = 'https://lichess.org/game/export';
const CHESSCOM_API = 'https://api.chess.com/pub/player';
const MAX_JSON_BYTES = 2097152;
const MAX_GAME_JSON_BYTES = 524288;
const MAX_LICHESS_NDJSON_BYTES = 262144;

async function boundedResponseText(response, maximumBytes) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maximumBytes) {
      throw new ChessViewerError('response-too-large', 'Відповідь API перевищує дозволений розмір.');
    }
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumBytes) {
        await reader.cancel();
        throw new ChessViewerError('response-too-large', 'Відповідь API перевищує дозволений розмір.');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

async function requestText(url, signal, accept, maximumBytes) {
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: accept },
      signal,
      redirect: 'error',
    });
  } catch (error) {
    if (signal && signal.aborted) throw error;
    throw new ChessViewerError('network', 'Не вдалося з’єднатися з публічним API.');
  }
  if (response.status === 404) throw new ChessViewerError('not-found', 'Партію не знайдено у вибраному публічному джерелі.');
  if (response.status === 429) throw new ChessViewerError('rate-limited', 'Публічне джерело тимчасово обмежило запити. Спробуйте пізніше.');
  if (!response.ok) throw new ChessViewerError('upstream', `Публічне джерело повернуло помилку ${response.status}.`);
  return boundedResponseText(response, maximumBytes);
}

async function requestJson(url, signal, maximumBytes = MAX_JSON_BYTES) {
  const text = await requestText(url, signal, 'application/json', maximumBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new ChessViewerError('invalid-json', 'Публічне джерело повернуло некоректний JSON.');
  }
}

export async function fetchLichessGame(input, username, signal) {
  const reference = Core.parseLichessReference(input);
  if (!reference) throw new ChessViewerError('invalid-input', 'Введіть 8-символьний ID Lichess або офіційне посилання на партію.');
  const url = `${LICHESS_GAME_EXPORT}/${encodeURIComponent(reference.id)}?moves=true&pgnInJson=true&opening=true`;
  const payload = await requestJson(url, signal, MAX_GAME_JSON_BYTES);
  const game = Core.normalizeLichessGame(payload, reference.id, username);
  if (!game) throw new ChessViewerError('invalid-response', 'Lichess повернув дані, що не відповідають запитаній партії.');
  return game;
}

export async function fetchChesscomGame(input, usernameValue, monthValue, signal) {
  const lookup = Core.parseChesscomLookup(input, usernameValue, monthValue);
  if (!lookup) {
    throw new ChessViewerError('invalid-input', 'Для Chess.com потрібні ID або офіційне посилання, ім’я користувача та місяць архіву YYYY-MM.');
  }
  const endpoint = Core.chesscomArchiveEndpoint(lookup.username, lookup.month);
  const payload = await requestJson(endpoint, signal);
  if (!payload || !Array.isArray(payload.games) || payload.games.length > Core.limits.archiveGames) {
    throw new ChessViewerError('invalid-response', 'Архів Chess.com має неочікуваний формат або перевищує ліміт.');
  }
  const matchingGame = payload.games.find((game) => {
    const reference = game && Core.parseChesscomReference(game.url);
    return reference
      && reference.id === lookup.id
      && (!lookup.type || reference.type === lookup.type);
  });
  if (!matchingGame) throw new ChessViewerError('not-found', 'У вказаному архівному місяці Chess.com цю партію не знайдено.');
  const normalized = Core.normalizeChesscomGame(
    matchingGame,
    lookup.id,
    lookup.username,
    lookup.month,
  );
  if (!normalized) throw new ChessViewerError('invalid-response', 'Chess.com повернув некоректний PGN або метадані партії.');
  return normalized;
}

async function fetchChesscomRecentGames(usernameValue, signal) {
  const username = Core.normalizeChessUsername(usernameValue);
  if (!username) throw new ChessViewerError('invalid-input', 'Введіть коректне ім’я користувача Chess.com.');
  const archivesEndpoint = `${CHESSCOM_API}/${encodeURIComponent(username)}/games/archives`;
  const archivePayload = await requestJson(archivesEndpoint, signal);
  if (
    !archivePayload
    || !Array.isArray(archivePayload.archives)
    || archivePayload.archives.length > Core.limits.archiveEntries
  ) throw new ChessViewerError('invalid-response', 'Chess.com повернув некоректний список архівів.');

  const months = Core.newestChesscomArchiveMonths(
    archivePayload.archives,
    username,
    Core.limits.archiveMonths,
  );
  const games = [];
  for (const month of months) {
    const endpoint = Core.chesscomArchiveEndpoint(username, month);
    const monthPayload = await requestJson(endpoint, signal);
    const monthGames = Core.normalizeChesscomRecentGames(monthPayload, username, month);
    if (!monthGames) throw new ChessViewerError('invalid-response', `Архів Chess.com за ${month} має неочікуваний формат.`);
    games.push(...monthGames);
    if (games.length >= Core.limits.recentGames) break;
  }
  return games
    .sort((left, right) => (right.date || 0) - (left.date || 0))
    .slice(0, Core.limits.recentGames);
}

async function fetchLichessRecentGames(usernameValue, signal) {
  const username = Core.normalizeLichessUsername(usernameValue);
  if (!username) throw new ChessViewerError('invalid-input', 'Введіть коректне ім’я користувача Lichess.');
  const query = 'max=20&moves=false&ongoing=false&sort=dateDesc&clocks=false&evals=false';
  const endpoint = `${LICHESS_API}/games/user/${encodeURIComponent(username)}?${query}`;
  const text = await requestText(endpoint, signal, 'application/x-ndjson', MAX_LICHESS_NDJSON_BYTES);
  const games = Core.parseLichessRecentGames(text, username);
  if (!games) throw new ChessViewerError('invalid-response', 'Lichess повернув некоректний список партій.');
  return games.slice(0, Core.limits.recentGames);
}

export async function fetchRecentGames(provider, username, signal) {
  if (provider === 'lichess') return fetchLichessRecentGames(username, signal);
  if (provider === 'chesscom') return fetchChesscomRecentGames(username, signal);
  throw new ChessViewerError('invalid-provider', 'Підтримуються лише Lichess та Chess.com.');
}

export default {
  fetchLichessGame,
  fetchChesscomGame,
  fetchRecentGames,
};
