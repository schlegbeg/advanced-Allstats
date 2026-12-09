import { Chess } from 'chess.js';
import Core, { ChessViewerError } from './chess-viewer-core.js';
import { fetchChesscomGame, fetchLichessGame, fetchRecentGames } from './chess-viewer-service.js';

const PIECES = Object.freeze({
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟',
});
const PIECE_NAMES = Object.freeze({
  k: 'король', q: 'ферзь', r: 'тура', b: 'слон', n: 'кінь', p: 'пішак',
});
const RESULT_LABELS = Object.freeze({
  '1-0': 'Перемога білих',
  '0-1': 'Перемога чорних',
  '1/2-1/2': 'Нічия',
  '*': 'Результат не визначено',
});
const MODE_LABELS = Object.freeze({
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Класика',
  correspondence: 'Листування',
  ultraBullet: 'UltraBullet',
});
const PROFILE_KEY = 'allstats-local-profile-v1';

function createElement(tag, className = '', text = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== '') element.textContent = text;
  return element;
}

function readProfileState() {
  const ProfileCore = window.AllStatsProfileCore;
  if (!ProfileCore) return null;
  try {
    const result = ProfileCore.readProfileState(window.localStorage);
    return result.ok ? result.state : null;
  } catch {
    return null;
  }
}

function readChessBinding(requireActive = false) {
  const state = readProfileState();
  if (!state || !state.profile || (requireActive && !state.active)) return null;
  const binding = state.profile.games.chess;
  if (!binding || !['chesscom', 'lichess'].includes(binding.provider)) return null;
  const validAccount = binding.provider === 'lichess'
    ? Core.normalizeLichessUsername(binding.account)
    : Core.normalizeChessUsername(binding.account);
  if (!validAccount) return null;
  return {
    active: Boolean(state.active),
    provider: binding.provider,
    account: validAccount,
  };
}

function bindingFingerprint(binding) {
  return binding
    ? `${binding.active ? 'active' : 'inactive'}:${binding.provider}:${binding.account.toLowerCase()}`
    : 'no-binding';
}

function formatDate(timestamp) {
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return '—';
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat('uk-UA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function resultLabel(result) {
  return RESULT_LABELS[result] || RESULT_LABELS['*'];
}

function userOutcome(game) {
  if (!game.userColor || !['1-0', '0-1', '1/2-1/2'].includes(game.result)) {
    return { label: 'Не визначено', className: 'unknown' };
  }
  if (game.result === '1/2-1/2') return { label: 'Нічия', className: 'draw' };
  const winnerColor = game.result === '1-0' ? 'white' : 'black';
  return winnerColor === game.userColor
    ? { label: 'Перемога', className: 'win' }
    : { label: 'Поразка', className: 'loss' };
}

function winnerLabel(result) {
  if (result === '1-0') return 'Переможець: білі';
  if (result === '0-1') return 'Переможець: чорні';
  if (result === '1/2-1/2') return 'Партія завершилася нічиєю';
  return 'Переможець не визначений API';
}

function modeLabel(mode) {
  if (!mode) return '—';
  return MODE_LABELS[mode] || mode;
}

function playerName(player) {
  return player && player.name ? player.name : 'Не визначено API';
}

function providerLabel(provider) {
  return provider === 'lichess' ? 'Lichess' : 'Chess.com';
}

function statusMessage(error) {
  if (error instanceof ChessViewerError) return error.message;
  return 'Не вдалося завантажити партію. Перевірте з’єднання та повторіть запит.';
}

function setStatus(status, message, state = '') {
  status.textContent = message;
  if (state) status.dataset.state = state;
  else delete status.dataset.state;
}

function focusedScroll(element) {
  element.focus({ preventScroll: true });
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
}

function gameCacheKey(provider, user, month, gameId) {
  return `${provider}:${String(user).toLowerCase()}:${month}:${gameId}`;
}

function cacheValue(cache, key, value) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > 5) cache.delete(cache.keys().next().value);
}

function runWithTimeout(operation, controller, request, timeoutMs = 20000) {
  const timeout = new Promise((resolve, reject) => {
    request.timeout = window.setTimeout(() => {
      request.timedOut = true;
      controller.abort();
      reject(new ChessViewerError('timeout', 'Час очікування публічного API вичерпано (20 секунд).'));
    }, timeoutMs);
  });
  return Promise.race([operation, timeout]).finally(() => {
    window.clearTimeout(request.timeout);
    request.timeout = null;
  });
}

function isStandardVariant(game) {
  const variant = game.variant && String(game.variant).toLowerCase();
  return !variant || ['standard', 'chess', 'normal'].includes(variant);
}

function renderReplay(container, game, replay, closeTarget, onClose) {
  container.replaceChildren();
  container.hidden = false;
  let ply = 0;
  let flipped = false;

  const header = createElement('header', 'cv-replay-header');
  const heading = createElement('h4', '', `${providerLabel(game.provider)} · партія ${game.id}`);
  heading.tabIndex = -1;
  const close = createElement('button', 'cv-replay-close', 'Закрити перегляд');
  close.type = 'button';
  close.addEventListener('click', () => {
    const returnedFocusTarget = onClose();
    container.hidden = true;
    container.replaceChildren();
    const fallback = closeTarget && closeTarget.isConnected
      ? closeTarget
      : returnedFocusTarget
        || container.closest('[data-chess-viewer]')?.querySelector('[data-chess-game]')
        || container.closest('[data-chess-recent]')?.querySelector('[data-chess-recent-load]');
    fallback?.focus({ preventScroll: true });
  });
  header.append(heading, close);

  const details = createElement('dl', 'cv-replay-meta');
  [
    ['Результат', resultLabel(game.result)],
    ['Дата', formatDate(game.date)],
    ['Дебют', game.opening || 'Не надано API'],
    ['Режим', modeLabel(game.mode)],
    ['Контроль часу', game.timeControl || 'Не надано API'],
    ['Варіант', game.variant || 'Standard'],
  ].forEach(([label, value]) => {
    const item = createElement('div', 'cv-meta-item');
    item.append(createElement('dt', '', label), createElement('dd', '', value));
    details.append(item);
  });
  const players = createElement('div', 'cv-player-colors');
  players.append(
    createElement('span', '', `Білі: ${playerName(game.white)}${game.white.rating === null ? '' : ` · ${game.white.rating}`}`),
    createElement('span', '', `Чорні: ${playerName(game.black)}${game.black.rating === null ? '' : ` · ${game.black.rating}`}`),
  );
  if (game.userColor) {
    players.append(createElement('span', 'cv-user-color', `Ваш колір за збігом імені: ${game.userColor === 'white' ? 'білі' : 'чорні'}.`));
  }

  const layout = createElement('div', 'cv-replay-layout');
  const boardWrap = createElement('div', 'cv-board-wrap');
  const board = createElement('div', 'cv-board');
  board.tabIndex = 0;
  board.setAttribute('role', 'grid');
  board.setAttribute('aria-label', 'Шахова дошка. Стрілки переміщують перегляд ходів; Home і End переходять на початок і кінець.');
  board.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Home End');
  const controls = createElement('div', 'cv-board-controls');
  const moveStatus = createElement('p', 'cv-move-status');
  moveStatus.setAttribute('role', 'status');
  moveStatus.setAttribute('aria-live', 'polite');
  const moveList = createElement('div', 'cv-moves');
  moveList.setAttribute('role', 'list');
  moveList.setAttribute('aria-label', 'Список ходів');

  function goTo(nextPly) {
    ply = Math.max(0, Math.min(replay.moves.length, nextPly));
    drawBoard();
    drawMoves();
    const move = ply > 0 ? replay.moves[ply - 1] : null;
    moveStatus.textContent = move
      ? `Хід ${ply} із ${replay.moves.length}: ${move.san}.`
      : `Початкова позиція · 0 із ${replay.moves.length} ходів.`;
  }

  function drawBoard() {
    board.replaceChildren();
    const chess = new Chess(replay.positions[ply]);
    const squares = chess.board();
    const ranks = flipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
    const files = flipped ? ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'] : ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const lastMove = ply > 0 ? replay.moves[ply - 1] : null;
    ranks.forEach((rank, rowIndex) => {
      const row = createElement('div', 'cv-board-row');
      row.setAttribute('role', 'row');
      files.forEach((file, columnIndex) => {
        const squareName = `${file}${rank}`;
        const piece = squares[8 - rank][file.charCodeAt(0) - 97];
        const isLight = (rank + file.charCodeAt(0) - 97) % 2 === 0;
        const square = createElement('div', `cv-square ${isLight ? 'cv-square--light' : 'cv-square--dark'}`);
        square.setAttribute('role', 'gridcell');
        const pieceLabel = piece
          ? `${piece.color === 'w' ? 'білий' : 'чорний'} ${PIECE_NAMES[piece.type]}`
          : 'порожнє поле';
        square.setAttribute('aria-label', `${squareName}, ${pieceLabel}`);
        if (lastMove && (lastMove.from === squareName || lastMove.to === squareName)) {
          square.classList.add('is-last-move');
        }
        if (piece) {
          const glyph = createElement('span', `cv-piece--${piece.color === 'w' ? 'white' : 'black'}`, PIECES[`${piece.color}${piece.type}`]);
          glyph.setAttribute('aria-hidden', 'true');
          square.append(glyph);
        }
        if (columnIndex === 0) square.append(createElement('span', 'cv-square-coordinate', String(rank)));
        if (rowIndex === 7) square.append(createElement('span', 'cv-square-coordinate cv-square-coordinate--file', file));
        row.append(square);
      });
      board.append(row);
    });
  }

  function drawMoves() {
    moveList.replaceChildren();
    replay.moves.forEach((move, index) => {
      const number = Math.floor(index / 2) + 1;
      const label = move.color === 'white' ? `${number}. ${move.san}` : `${number}… ${move.san}`;
      const button = createElement('button', 'cv-move', label);
      button.type = 'button';
      if (ply === index + 1) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => goTo(index + 1));
      const item = createElement('div');
      item.setAttribute('role', 'listitem');
      item.append(button);
      moveList.append(item);
    });
  }

  const controlDefinitions = [
    ['На початок', () => goTo(0)],
    ['Попередній хід', () => goTo(ply - 1)],
    ['Наступний хід', () => goTo(ply + 1)],
    ['В кінець', () => goTo(replay.moves.length)],
  ];
  controlDefinitions.forEach(([label, onClick]) => {
    const button = createElement('button', '', label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    controls.append(button);
  });
  const flip = createElement('button', '', 'Перевернути дошку');
  flip.type = 'button';
  flip.addEventListener('click', () => {
    flipped = !flipped;
    drawBoard();
  });
  controls.append(flip);

  board.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') goTo(ply - 1);
    else if (event.key === 'ArrowRight') goTo(ply + 1);
    else if (event.key === 'Home') goTo(0);
    else if (event.key === 'End') goTo(replay.moves.length);
    else return;
    event.preventDefault();
  });

  boardWrap.append(board, controls, moveStatus);
  layout.append(boardWrap, moveList);
  container.append(header, details, players, layout);
  goTo(0);
  focusedScroll(heading);
}

function lookupForms() {
  return Array.from(document.querySelectorAll('[data-chess-lookup]'));
}

function initLookup(form, pageCache) {
  const provider = form.querySelector('[data-chess-provider]');
  const user = form.querySelector('[data-chess-user]');
  const month = form.querySelector('[data-chess-month]');
  const userField = form.querySelector('[data-chess-user-field]');
  const monthField = form.querySelector('[data-chess-month-field]');
  const gameInput = form.querySelector('[data-chess-game]');
  const help = form.querySelector('[data-chess-help]');
  const status = form.querySelector('[data-chess-status]');
  const submit = form.querySelector('[type="submit"]');
  let retry = form.querySelector('[data-chess-retry]');
  const host = form.closest('[data-chess-viewer]');
  const replayContainer = host && host.querySelector('[data-chess-replay]');
  if (!provider || !user || !month || !userField || !monthField || !gameInput || !help || !status || !submit || !replayContainer) return null;

  form.noValidate = true;
  const touched = new Set();
  let submitted = false;
  const errors = new Map();
  [user, month, gameInput].forEach((input) => {
    const message = createElement('p', 'cv-field-error');
    message.id = `${input.id}-error`;
    message.hidden = true;
    message.setAttribute('aria-live', 'polite');
    input.insertAdjacentElement('afterend', message);
    const descriptions = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    descriptions.add(message.id);
    input.setAttribute('aria-describedby', Array.from(descriptions).join(' '));
    errors.set(input, message);
  });
  function validateFields(force = false) {
    const chesscom = provider.value === 'chesscom';
    const messages = new Map();
    const username = user.value.trim();
    if (chesscom && !username) messages.set(user, 'Вкажіть нікнейм одного з учасників партії Chess.com.');
    else if (username && !(chesscom ? Core.normalizeChessUsername(username) : Core.normalizeLichessUsername(username))) {
      messages.set(user, chesscom
        ? 'Використовуйте 1–30 латинських літер, цифр, дефіс або підкреслення.'
        : 'Використовуйте 2–30 латинських літер, цифр, дефіс або підкреслення.');
    }
    if (chesscom && !Core.chesscomArchiveEndpoint('player', month.value)) {
      messages.set(month, 'Вкажіть місяць у форматі YYYY-MM, наприклад 2026-12 (рік 1970–2100, місяць 01–12).');
    }
    const reference = chesscom ? Core.parseChesscomReference(gameInput.value) : Core.parseLichessReference(gameInput.value);
    if (!reference) messages.set(gameInput, chesscom
      ? 'Введіть числовий ID партії або посилання https://www.chess.com/game/live/ID чи /game/daily/ID.'
      : 'Введіть 8 латинських літер/цифр або офіційне посилання https://lichess.org/ID.');
    errors.forEach((message, input) => {
      const text = messages.get(input) || '';
      const show = Boolean(text) && (force || submitted || touched.has(input));
      message.textContent = show ? text : '';
      message.hidden = !show;
      if (show) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    });
    return messages;
  }

  let token = 0;
  let activeRequest = null;
  let retryAvailable = false;
  let lastOpener = submit;

  function abortActive() {
    token += 1;
    const request = activeRequest;
    activeRequest = null;
    if (request) {
      window.clearTimeout(request.timeout);
      request.controller.abort();
    }
    submit.disabled = false;
  }

  function setProviderFields(prefill = false) {
    const chesscom = provider.value === 'chesscom';
    userField.hidden = false;
    monthField.hidden = !chesscom;
    user.required = chesscom;
    month.required = chesscom;
    help.textContent = chesscom
      ? 'Chess.com не має публічного пошуку за окремим ID. Потрібні ім’я користувача та місяць YYYY-MM; партію буде знайдено лише в офіційному архіві.'
      : 'Для Lichess потрібен 8-символьний ID або офіційне посилання. Ім’я профілю необов’язкове й використовується лише для визначення кольору.';
    if (prefill) {
      const binding = readChessBinding();
      user.value = binding && binding.provider === provider.value ? binding.account : '';
    }
  }

  function invalidateFromInput() {
    if (activeRequest) abortActive();
    retryAvailable = false;
    if (retry) retry.hidden = true;
    if (status.dataset.state === 'loading') setStatus(status, 'Параметри змінено. Запустіть запит ще раз.');
  }

  provider.addEventListener('change', () => {
    invalidateFromInput();
    setProviderFields(true);
    validateFields();
  });
  [user, month, gameInput].forEach((input) => {
    const update = () => {
      touched.add(input);
      invalidateFromInput();
      setStatus(status, '');
      validateFields();
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
    input.addEventListener('blur', () => { touched.add(input); validateFields(); });
  });

  const binding = readChessBinding();
  if (binding && ['chesscom', 'lichess'].includes(binding.provider)) {
    provider.value = binding.provider;
  }
  setProviderFields(true);

  async function submitLookup(event) {
    if (event) event.preventDefault();
    if (activeRequest) abortActive();
    submitted = true;
    const fieldErrors = validateFields(true);
    if (fieldErrors.size) {
      setStatus(status, '');
      fieldErrors.keys().next().value.focus();
      return;
    }

    const selectedProvider = provider.value;
    const input = {
      provider: selectedProvider,
      game: gameInput.value.trim(),
      user: user.value.trim(),
      month: month.value,
    };
    if (selectedProvider === 'lichess') {
      const parsed = Core.parseLichessReference(input.game);
      if (!parsed) {
        setStatus(status, 'Введіть 8-символьний ID Lichess або офіційне посилання на партію.', 'error');
        return;
      }
      input.gameId = parsed.id;
    } else {
      const parsed = Core.parseChesscomLookup(input.game, input.user, input.month);
      if (!parsed) {
        setStatus(status, 'Перевірте ID/посилання Chess.com, ім’я користувача та місяць архіву YYYY-MM.', 'error');
        return;
      }
      input.gameId = parsed.id;
      input.user = parsed.username;
    }

    const key = gameCacheKey(input.provider, input.user, input.month, input.gameId);
    lastOpener = document.activeElement || submit;
    retryAvailable = false;
    if (retry) retry.hidden = true;
    replayContainer.hidden = true;
    replayContainer.replaceChildren();
    const cached = pageCache.get(key);
    if (cached) {
      pageCache.delete(key);
      pageCache.set(key, cached);
      renderReplay(replayContainer, cached.game, cached.replay, lastOpener, abortActive);
      setStatus(status, `Партію ${cached.game.id} відтворено з кешу цієї сторінки.`, 'ready');
      return;
    }
    const request = {
      token: ++token,
      controller: new AbortController(),
      timeout: null,
      timedOut: false,
      fingerprint: bindingFingerprint(readChessBinding()),
      inputKey: key,
    };
    activeRequest = request;
    submit.disabled = true;
    setStatus(status, `Завантажуємо партію ${input.gameId} з ${providerLabel(input.provider)}…`, 'loading');

    const operation = input.provider === 'lichess'
      ? fetchLichessGame(input.game, input.user, request.controller.signal)
      : fetchChesscomGame(input.game, input.user, input.month, request.controller.signal);
    try {
      const game = await runWithTimeout(operation, request.controller, request);
      if (
        activeRequest !== request
        || request.token !== token
        || request.fingerprint !== bindingFingerprint(readChessBinding())
        || request.inputKey !== gameCacheKey(provider.value, user.value.trim(), month.value, input.gameId)
      ) return;
      if (!isStandardVariant(game)) {
        throw new ChessViewerError('unsupported-variant', 'Цей варіант шахів не підтримується переглядом стандартної дошки.');
      }
      const replay = Core.prepareReplay(game.pgn, game.variant);
      cacheValue(pageCache, key, { game, replay });
      renderReplay(replayContainer, game, replay, lastOpener, abortActive);
      setStatus(status, `Партію ${game.id} перевірено за PGN та відтворено легальними ходами.`, 'ready');
    } catch (error) {
      if (
        activeRequest !== request
        || request.token !== token
        || request.fingerprint !== bindingFingerprint(readChessBinding())
      ) return;
      retryAvailable = true;
      setStatus(status, request.timedOut
        ? 'Час очікування вичерпано (20 секунд). Спробуйте повторити запит.'
        : statusMessage(error), 'error');
      if (retry) retry.hidden = false;
    } finally {
      window.clearTimeout(request.timeout);
      if (activeRequest === request) {
        activeRequest = null;
        submit.disabled = false;
      }
    }
  }

  form.addEventListener('submit', (event) => submitLookup(event));
  if (retry) {
    retry.addEventListener('click', () => {
      if (retryAvailable) submitLookup(null);
    });
  }
  if (!retry) {
    const retryButton = createElement('button', 'cv-button', 'Повторити запит');
    retryButton.type = 'button';
    retryButton.dataset.chessRetry = '';
    retryButton.hidden = true;
    retryButton.addEventListener('click', () => {
      if (retryAvailable) submitLookup(null);
    });
    form.append(retryButton);
    retry = retryButton;
  }

  const query = new URLSearchParams(window.location.search);
  const deepProvider = query.get('provider');
  const deepGame = query.get('gameId');
  if (deepGame && ['lichess', 'chesscom'].includes(deepProvider)) {
    provider.value = deepProvider;
    setProviderFields(false);
    user.value = query.get('user') || user.value;
    month.value = query.get('month') || '';
    gameInput.value = deepGame;
    window.setTimeout(() => {
      const syntheticEvent = new Event('submit', { bubbles: true, cancelable: true });
      form.dispatchEvent(syntheticEvent);
    }, 0);
  }

  return {
    invalidate() {
      abortActive();
      replayContainer.hidden = true;
      replayContainer.replaceChildren();
    },
    getFingerprint: () => bindingFingerprint(readChessBinding()),
  };
}

function initRecentGames() {
  const section = document.querySelector('[data-chess-recent]');
  if (!section || new URLSearchParams(window.location.search).get('game') !== 'chess') return null;
  const status = section.querySelector('[data-chess-recent-status]');
  const loadButton = section.querySelector('[data-chess-recent-load]');
  const results = section.querySelector('[data-chess-recent-results]');
  const pagination = section.querySelector('[data-chess-recent-pagination]');
  const replaySection = section.querySelector('[data-chess-recent-inspector]');
  const replayStatus = section.querySelector('[data-chess-replay-status]');
  const replayContent = section.querySelector('[data-chess-replay-content]');
  const replayActions = section.querySelector('[data-chess-replay-actions]');
  if (!status || !loadButton || !results || !pagination || !replaySection || !replayStatus || !replayContent || !replayActions) return null;
  section.hidden = false;
  let token = 0;
  let request = null;
  let detailToken = 0;
  let detailRequest = null;
  let games = [];
  let gamesBinding = null;
  let selectedMatchKey = null;
  let selectedMatchButton = null;
  const replayCache = new Map();
  let page = 1;
  const pageSize = 10;

  function cancelRequest() {
    token += 1;
    const current = request;
    request = null;
    if (current) {
      window.clearTimeout(current.timeout);
      current.controller.abort();
    }
    loadButton.disabled = false;
  }

  function bindingStillCurrent(captured) {
    const current = readChessBinding(true);
    return Boolean(captured)
      && current
      && current.provider === captured.provider
      && current.account.toLowerCase() === captured.account.toLowerCase();
  }

  function makeReplayLink(game, captured) {
    const query = new URLSearchParams({
      game: 'chess',
      provider: game.provider,
      gameId: game.id,
      user: captured.account,
    });
    if (game.provider === 'chesscom' && game.month) query.set('month', game.month);
    return `analysis.html?${query.toString()}`;
  }

  function matchCacheKey(game, binding) {
    return gameCacheKey(game.provider, binding.account, game.month || '', game.id);
  }

  function cancelDetailRequest() {
    detailToken += 1;
    const current = detailRequest;
    detailRequest = null;
    if (current) {
      window.clearTimeout(current.timeout);
      current.controller.abort();
    }
  }

  function updateSelectedMatchRows() {
    selectedMatchButton = null;
    results.querySelectorAll('[data-chess-match-key]').forEach((row) => {
      const selected = row.dataset.chessMatchKey === selectedMatchKey;
      row.classList.toggle('is-selected', selected);
      const button = row.querySelector('[data-chess-match-select]');
      if (button) button.setAttribute('aria-pressed', String(selected));
      const badge = row.querySelector('.cv-selected-badge');
      if (badge) badge.hidden = !selected;
      if (selected) selectedMatchButton = button;
    });
  }

  function closeSelectedMatch() {
    const target = Array.from(results.querySelectorAll('[data-chess-match-select]'))
      .find((button) => button.dataset.chessMatchKey === selectedMatchKey);
    const fallbackTarget = target || (selectedMatchButton && selectedMatchButton.isConnected ? selectedMatchButton : null);
    cancelDetailRequest();
    selectedMatchKey = null;
    selectedMatchButton = null;
    updateSelectedMatchRows();
    replaySection.hidden = true;
    replayStatus.textContent = '';
    delete replayStatus.dataset.state;
    replayContent.replaceChildren();
    replayContent.hidden = true;
    replayActions.replaceChildren();
    return fallbackTarget || loadButton;
  }

  function cacheReplay(key, value) {
    replayCache.delete(key);
    replayCache.set(key, value);
    while (replayCache.size > 5) replayCache.delete(replayCache.keys().next().value);
  }

  function showReplayError(game, key, button, error, currentRequest) {
    replayContent.replaceChildren();
    replayContent.hidden = true;
    setStatus(replayStatus, currentRequest.timedOut
      ? 'Час очікування вичерпано (20 секунд). Повторіть запит.'
      : statusMessage(error), 'error');
    const retry = createElement('button', 'cv-button', 'Повторити завантаження');
    retry.type = 'button';
    retry.addEventListener('click', () => {
      const currentButton = Array.from(results.querySelectorAll('[data-chess-match-select]'))
        .find((item) => item.dataset.chessMatchKey === key);
      selectMatch(game, currentButton || button || loadButton);
    });
    replayActions.append(retry);
  }

  function selectMatch(game, button) {
    const binding = readChessBinding(true);
    if (!binding || binding.provider !== game.provider || !gamesBinding
      || binding.account.toLowerCase() !== gamesBinding.account.toLowerCase()) {
      closeSelectedMatch();
      replaySection.hidden = false;
      setStatus(replayStatus, 'Активна шахова прив’язка змінилася. Оновіть сторінку або список партій.', 'error');
      return;
    }

    const key = matchCacheKey(game, binding);
    if (selectedMatchKey === key && (detailRequest || replayContent.childElementCount > 0)) return;
    cancelDetailRequest();
    selectedMatchKey = key;
    selectedMatchButton = button;
    updateSelectedMatchRows();
    replaySection.hidden = false;
    replayContent.hidden = true;
    replayContent.replaceChildren();
    replayActions.replaceChildren();

    const cached = replayCache.get(key);
    if (cached) {
      replayCache.delete(key);
      replayCache.set(key, cached);
      replayContent.hidden = false;
      replayStatus.textContent = '';
      delete replayStatus.dataset.state;
      renderReplay(replayContent, cached.game, cached.replay, button, closeSelectedMatch);
      return;
    }

    const cancel = createElement('button', 'cv-button', 'Закрити завантаження');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      const target = closeSelectedMatch();
      target?.focus();
    });
    replayActions.append(cancel);
    setStatus(replayStatus, `Завантажуємо PGN партії ${game.id} з ${providerLabel(game.provider)}…`, 'loading');
    const currentRequest = {
      controller: new AbortController(),
      timeout: null,
      timedOut: false,
      fingerprint: bindingFingerprint(binding),
      key,
      token: detailToken,
    };
    detailRequest = currentRequest;
    const operation = game.provider === 'lichess'
      ? fetchLichessGame(game.id, binding.account, currentRequest.controller.signal)
      : fetchChesscomGame(game.id, binding.account, game.month, currentRequest.controller.signal);

    runWithTimeout(operation, currentRequest.controller, currentRequest).then((fullGame) => {
      if (
        detailRequest !== currentRequest
        || currentRequest.token !== detailToken
        || selectedMatchKey !== key
        || currentRequest.fingerprint !== bindingFingerprint(readChessBinding(true))
        || !bindingStillCurrent(binding)
      ) return;
      const replay = Core.prepareReplay(fullGame.pgn, fullGame.variant);
      cacheReplay(key, { game: fullGame, replay });
      replayStatus.textContent = '';
      delete replayStatus.dataset.state;
      replayContent.hidden = false;
      replayActions.replaceChildren();
      renderReplay(replayContent, fullGame, replay, button, closeSelectedMatch);
    }).catch((error) => {
      if (
        detailRequest !== currentRequest
        || currentRequest.token !== detailToken
        || selectedMatchKey !== key
        || !bindingStillCurrent(binding)
      ) return;
      showReplayError(game, key, button, error, currentRequest);
    }).finally(() => {
      window.clearTimeout(currentRequest.timeout);
      if (detailRequest === currentRequest) detailRequest = null;
    });
  }

  function renderGames() {
    results.replaceChildren();
    pagination.replaceChildren();
    if (!games.length) {
      results.append(createElement('p', 'cv-recent-copy', 'У межах доступної історії API партій не надано.'));
      pagination.hidden = true;
      return;
    }
    const totalPages = Math.max(1, Math.ceil(games.length / pageSize));
    page = Math.max(1, Math.min(page, totalPages));
    const table = createElement('table', 'cv-recent-table');
    const headers = ['Дата', 'Суперник', 'Колір', 'Ваш результат / результат партії', 'Режим', 'Контроль часу', 'Рейтинг білих / чорних', 'Перегляд'];
    const thead = createElement('thead');
    const headerRow = createElement('tr');
    headers.forEach((label) => headerRow.append(createElement('th', '', label)));
    thead.append(headerRow);
    const tbody = createElement('tbody');
    games.slice((page - 1) * pageSize, page * pageSize).forEach((game) => {
      const row = createElement('tr');
      const key = gamesBinding ? matchCacheKey(game, gamesBinding) : '';
      const selected = key !== '' && key === selectedMatchKey;
      row.dataset.chessMatchKey = key;
      if (selected) row.classList.add('is-selected');
      const opponent = game.userColor === 'white' ? game.black : game.userColor === 'black' ? game.white : null;
      const colorLabel = game.userColor === 'white' ? 'Білі' : game.userColor === 'black' ? 'Чорні' : 'Не визначено';
      const ratings = `${game.white.rating ?? '—'} / ${game.black.rating ?? '—'}`;
      [
        formatDate(game.date),
        opponent ? playerName(opponent) : 'Не визначено API',
        colorLabel,
      ].forEach((value) => row.append(createElement('td', '', value)));
      const resultCell = createElement('td', 'cv-result-cell');
      const outcome = userOutcome(game);
      const primaryResult = createElement(
        'strong',
        `cv-result-primary cv-result--${outcome.className}`,
        `Ваш результат: ${outcome.label}`,
      );
      const secondaryResult = createElement('small', 'cv-result-winner', `${winnerLabel(game.result)} · ${resultLabel(game.result)}`);
      resultCell.append(primaryResult, secondaryResult);
      row.append(resultCell);
      [modeLabel(game.mode), game.timeControl || '—', ratings]
        .forEach((value) => row.append(createElement('td', '', value)));
      const linkCell = createElement('td');
      const selectButton = createElement('button', 'cv-replay-select', `Матч #${game.id}`);
      selectButton.type = 'button';
      selectButton.setAttribute('aria-controls', 'chess-recent-replay');
      selectButton.setAttribute('aria-pressed', String(selected));
      selectButton.dataset.chessMatchSelect = '';
      selectButton.dataset.chessMatchKey = key;
      selectButton.addEventListener('click', () => selectMatch(game, selectButton));
      const selectedBadge = createElement('span', 'cv-selected-badge', 'Вибрано');
      selectedBadge.hidden = !selected;
      const link = createElement('a', 'cv-replay-secondary', 'В окремій сторінці');
      link.href = makeReplayLink(game, gamesBinding);
      link.setAttribute('aria-label', `Відкрити партію ${game.id} в окремому переглядачі`);
      linkCell.append(selectButton, selectedBadge, link);
      row.append(linkCell);
      tbody.append(row);
    });
    table.append(thead, tbody);
    results.append(table);
    updateSelectedMatchRows();

    if (totalPages > 1) {
      pagination.hidden = false;
      const previous = createElement('button', '', 'Попередня');
      previous.type = 'button';
      previous.disabled = page <= 1;
      previous.addEventListener('click', () => {
        page -= 1;
        renderGames();
      });
      const pageStatus = createElement('span', '', `Сторінка ${page} з ${totalPages} · ${games.length} партій`);
      const next = createElement('button', '', 'Наступна');
      next.type = 'button';
      next.disabled = page >= totalPages;
      next.addEventListener('click', () => {
        page += 1;
        renderGames();
      });
      pagination.append(previous, pageStatus, next);
    } else {
      pagination.hidden = true;
    }
  }

  function load() {
    if (request) cancelRequest();
    closeSelectedMatch();
    const currentBinding = readChessBinding(true);
    if (!currentBinding) {
      setStatus(status, 'Для списку партій потрібен активний локальний профіль із прив’язкою Chess.com або Lichess.', 'error');
      return;
    }
    const currentToken = ++token;
    const currentRequest = {
      token: currentToken,
      controller: new AbortController(),
      timeout: null,
      timedOut: false,
      binding: currentBinding,
    };
    request = currentRequest;
    gamesBinding = currentBinding;
    loadButton.disabled = true;
    setStatus(status, `Завантажуємо до 20 останніх партій ${providerLabel(currentBinding.provider)}…`, 'loading');
    results.replaceChildren();
    const operation = fetchRecentGames(currentBinding.provider, currentBinding.account, currentRequest.controller.signal);

    runWithTimeout(operation, currentRequest.controller, currentRequest).then((loadedGames) => {
      if (request !== currentRequest || currentToken !== token || !bindingStillCurrent(currentBinding)) return;
      games = loadedGames.slice(0, 20);
      page = 1;
      renderGames();
      setStatus(status, `Отримано партій: ${games.length}. Показані лише дані, надані публічним API.`, 'ready');
      loadButton.textContent = 'Оновити список';
    }).catch((error) => {
      if (request !== currentRequest || currentToken !== token || !bindingStillCurrent(currentBinding)) return;
      setStatus(status, currentRequest.timedOut
        ? 'Час очікування вичерпано (20 секунд). Спробуйте повторити.'
        : statusMessage(error), 'error');
      loadButton.textContent = 'Повторити завантаження';
    }).finally(() => {
      window.clearTimeout(currentRequest.timeout);
      if (request === currentRequest) {
        request = null;
        loadButton.disabled = false;
      }
    });
  }

  loadButton.addEventListener('click', load);
  let knownBinding = readChessBinding(true);
  if (!knownBinding) {
    loadButton.disabled = true;
    setStatus(status, 'Відкрийте активний локальний профіль і прив’яжіть Chess.com або Lichess, щоб завантажити партії.');
  } else {
    loadButton.disabled = false;
    setStatus(status, `Джерело: ${providerLabel(knownBinding.provider)} · ${knownBinding.account}. Список не завантажується автоматично.`);
  }

  function cancelRecentRequest() {
    cancelRequest();
    cancelDetailRequest();
  }

  window.addEventListener('storage', (event) => {
    if (event.key !== PROFILE_KEY && event.key !== null) return;
    const nextBinding = readChessBinding(true);
    if (!nextBinding || !bindingStillCurrent(knownBinding)) {
      cancelRequest();
      closeSelectedMatch();
      games = [];
      gamesBinding = null;
      results.replaceChildren();
      pagination.hidden = true;
      loadButton.disabled = !nextBinding;
      setStatus(status, nextBinding
        ? `Прив’язка змінилася на ${providerLabel(nextBinding.provider)} · ${nextBinding.account}. Натисніть кнопку, щоб завантажити актуальні партії.`
        : 'Сесію завершено або прив’язку змінено. Партії більше не завантажуються.',
      nextBinding ? '' : 'error');
      knownBinding = nextBinding;
    }
  });

  window.addEventListener('pagehide', cancelRecentRequest);
  return { cancel: cancelRecentRequest };
}

function initialize() {
  const pageCache = new Map();
  const controllers = lookupForms()
    .map((form) => initLookup(form, pageCache))
    .filter(Boolean);
  initRecentGames();
  const gameChoice = document.getElementById('game-choice');
  if (gameChoice) {
    gameChoice.addEventListener('change', () => {
      if (gameChoice.value !== 'chess') controllers.forEach((controller) => controller.invalidate());
    });
  }


  window.addEventListener('storage', (event) => {
    if (event.key !== PROFILE_KEY && event.key !== null) return;
    controllers.forEach((controller) => controller.invalidate());
  });
  window.addEventListener('pagehide', () => controllers.forEach((controller) => controller.invalidate()));
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initialize, { once: true });
} else {
  initialize();
}
