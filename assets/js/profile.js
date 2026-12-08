(() => {
  'use strict';

  const Core = window.AllStatsProfileCore;
  const statusElement = document.getElementById('profile-status');
  const createForm = document.getElementById('profile-create-form');
  const createNameInput = document.getElementById('profile-create-name');
  const createError = document.getElementById('profile-create-error');
  const reopenPanel = document.getElementById('profile-reopen-panel');
  const reopenButton = document.getElementById('profile-reopen-button');
  const dashboard = document.getElementById('profile-dashboard');
  const nameForm = document.getElementById('profile-name-form');
  const nameInput = document.getElementById('profile-name');
  const nameError = document.getElementById('profile-name-edit-error');
  const logoutButton = document.getElementById('profile-logout-button');

  if (
    !Core
    || !statusElement
    || !createForm
    || !createNameInput
    || !reopenPanel
    || !dashboard
    || !nameForm
    || !logoutButton
  ) return;

  let storage = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }

  const loaded = Core.readProfileState(storage);
  let state = loaded.state;
  const requests = new Map();
  const cardStatuses = new Map();
  const gameForms = new Map();
  let sessionGeneration = 0;

  function setStatus(element, message, kind = '') {
    element.textContent = message;
    if (kind) element.dataset.state = kind;
    else delete element.dataset.state;
  }

  function setGlobalStatus(message, kind = '') {
    setStatus(statusElement, message, kind);
  }

  function persistState(successMessage, announceSuccess = true) {
    const result = Core.writeProfileState(storage, state);
    if (result.ok) {
      state = result.state;
      if (announceSuccess && successMessage) setGlobalStatus(successMessage, 'ready');
      return true;
    }
    setGlobalStatus(
      'Зміни діють лише в цій вкладці: браузер не підтвердив збереження локальних даних.',
      'error',
    );
    return false;
  }

  function invalidateGame(game) {
    const request = requests.get(game);
    if (request) {
      request.controller.abort();
      requests.delete(game);
    }
    const form = gameForms.get(game);
    if (form) form.setAttribute('aria-busy', 'false');
    updateGameButtons(game);
  }

  function invalidateAll() {
    sessionGeneration += 1;
    requests.forEach((request) => request.controller.abort());
    requests.clear();
    gameForms.forEach((form) => form.setAttribute('aria-busy', 'false'));
  }

  function formatDate(value) {
    try {
      return new Intl.DateTimeFormat('uk-UA', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(value));
    } catch {
      return value;
    }
  }

  function addText(parent, tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    parent.append(element);
    return element;
  }

  function updateGameButtons(game) {
    const form = gameForms.get(game) || document.querySelector(`[data-profile-binding="${game}"]`);
    const submit = form && form.querySelector('button[type="submit"]');
    const refresh = document.querySelector(`[data-profile-refresh="${game}"]`);
    const busy = requests.has(game);
    if (submit) submit.disabled = busy || !state.active;
    if (refresh) refresh.disabled = busy || !state.active || !state.profile || !state.profile.games[game];
  }

  function getNormalizedBinding(game) {
    const form = gameForms.get(game);
    if (!form) return null;
    const input = form.querySelector('[data-profile-identifier]');
    const raw = input.value.trim();
    if (!raw) return null;
    if (game === 'cs2') return Core.normalizeFaceitIdentifier(raw);
    if (game === 'dota2') return Core.normalizeDotaIdentifier(raw);
    const provider = form.querySelector('#profile-chess-provider').value;
    return Core.normalizeChessIdentifier(provider, raw);
  }

  function updateBindingButton(game, form = gameForms.get(game)) {
    if (!form) return;
    const button = form.querySelector('button[type="submit"]');
    if (!button) return;
    const current = state.profile && state.profile.games[game];
    let matchesSavedBinding = false;
    try {
      const edited = getNormalizedBinding(game);
      matchesSavedBinding = Boolean(
        edited && current
        && edited.provider === current.provider
        && edited.account === current.account,
      );
    } catch {
      matchesSavedBinding = false;
    }
    button.textContent = matchesSavedBinding ? 'Перевірити прив’язку' : 'Прив’язати й перевірити';
  }

  function renderSummary(game) {
    const summary = document.querySelector(`[data-profile-summary="${game}"]`);
    const status = document.querySelector(`[data-profile-status="${game}"]`);
    if (!summary || !status || !state.profile) return;

    summary.replaceChildren();
    const binding = state.profile.games[game];
    if (!binding) {
      addText(summary, 'p', 'sw-muted', 'Гру не прив’язано.');
      updateGameButtons(game);
      setStatus(status, 'Після прив’язки перевіримо доступність публічних даних.', 'empty');
      return;
    }

    const providerName = binding.provider === 'faceit'
      ? 'FACEIT'
      : binding.provider === 'dota2'
        ? 'OpenDota'
        : binding.provider === 'chesscom'
          ? 'Chess.com'
          : 'Lichess';
    addText(summary, 'p', 'sw-card-meta', `${providerName} · ${binding.account}`);

    const normalized = game === 'cs2'
      ? Core.normalizeFaceitIdentifier(binding.account)
      : game === 'dota2'
        ? Core.normalizeDotaIdentifier(binding.account)
        : Core.normalizeChessIdentifier(binding.provider, binding.account);
    const link = document.createElement('a');
    link.className = 'sw-text-link';
    link.href = normalized.profileUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `Відкрити профіль ${providerName}`;
    summary.append(link);

    const dashboardLink = document.createElement('a');
    dashboardLink.className = 'sw-button sw-button-secondary';
    dashboardLink.href = `game.html?game=${encodeURIComponent(game)}`;
    dashboardLink.textContent = `Показати всю статистику ${game === 'cs2' ? 'CS2' : game === 'dota2' ? 'Dota 2' : 'шахів'}`;
    summary.append(dashboardLink);

    const snapshot = Core.sanitizeSnapshot(binding.snapshot, binding.provider, binding.account);
    if (snapshot) {
      if (snapshot.displayName) addText(summary, 'p', 'sw-muted', `Ім’я у сервісі: ${snapshot.displayName}`);

      if (snapshot.metrics.length) {
        const metrics = document.createElement('dl');
        metrics.className = 'tw-grid tw-grid-cols-1 tw-gap-2';
        snapshot.metrics.slice(0, 6).forEach((metric) => {
          const row = document.createElement('div');
          row.className = 'tw-flex tw-flex-wrap tw-items-baseline tw-justify-between tw-gap-2 tw-border-t tw-border-line-subtle tw-pt-2';
          addText(row, 'dt', 'sw-muted', metric.label);
          addText(row, 'dd', 'tw-m-0 tw-font-data tw-text-primary', metric.value);
          metrics.append(row);
        });
        summary.append(metrics);
      } else {
        addText(summary, 'p', 'sw-muted', 'Сервіс не надав числової статистики.');
      }
      if (snapshot.warnings.length) {
        addText(summary, 'p', 'sw-muted', 'Доступні часткові дані; подробиці наведені в ігровому кабінеті.');
      }
    } else {
      addText(summary, 'p', 'sw-muted', 'Статистика ще не завантажена.');
    }

    updateGameButtons(game);
    const savedStatus = cardStatuses.get(game);
    const defaultStatus = snapshot
      ? binding.status === 'verified'
        ? `Профіль перевірено API. Останні дані: ${formatDate(snapshot.fetchedAt)}.`
        : `Ідентифікатор збережено локально; API ще не підтвердив прив’язку. Дані станом на ${formatDate(snapshot.fetchedAt)} є попередніми.`
      : binding.status === 'verified'
        ? 'Профіль підтверджено API; числової статистики поки немає.'
        : 'Ідентифікатор збережено локально; прив’язка ще не підтверджена API.';
    setStatus(
      status,
      savedStatus ? savedStatus.message : defaultStatus,
      savedStatus ? savedStatus.kind : binding.status === 'verified' ? 'ready' : 'empty',
    );
  }

  function renderDashboard() {
    const isActive = Boolean(state.profile && state.active);
    createForm.hidden = Boolean(state.profile);
    reopenPanel.hidden = !state.profile || isActive;
    dashboard.hidden = !isActive;
    if (!isActive) return;

    nameInput.value = state.profile.displayName;
    for (const [game, form] of gameForms) {
      const binding = state.profile.games[game];
      const input = form.querySelector('[data-profile-identifier]');
      if (binding) {
        input.value = binding.account;
        if (game === 'chess') form.querySelector('#profile-chess-provider').value = binding.provider;
      } else {
        input.value = '';
        if (game === 'chess') form.querySelector('#profile-chess-provider').value = 'chesscom';
      }
      const error = form.querySelector('[data-binding-error]');
      if (error) error.textContent = '';
      input.setAttribute('aria-invalid', 'false');
      updateBindingButton(game, form);
      if (!requests.has(game)) cardStatuses.delete(game);
      renderSummary(game);
    }
  }

  function inputErrorMessage(error) {
    if (error instanceof Core.ProfileValidationError) return error.message;
    return 'Перевірте введене значення.';
  }

  function createProfile(event) {
    event.preventDefault();
    createError.textContent = '';
    createNameInput.setAttribute('aria-invalid', 'false');
    let displayName;
    try {
      displayName = Core.normalizeDisplayName(createNameInput.value);
    } catch (error) {
      createError.textContent = inputErrorMessage(error);
      createNameInput.setAttribute('aria-invalid', 'true');
      return;
    }

    invalidateAll();
    state = {
      version: Core.STORAGE_VERSION,
      active: true,
      profile: {
        displayName,
        games: { cs2: null, dota2: null, chess: null },
      },
    };
    const saved = persistState('Локальний профіль створено й збережено в цьому браузері.');
    renderDashboard();
    if (!saved) setGlobalStatus('Профіль відкритий лише в цій вкладці; повторне відкриття після перезавантаження не гарантоване.', 'error');
    dashboard.querySelector('h2')?.focus();
  }

  function saveName(event) {
    event.preventDefault();
    nameError.textContent = '';
    nameInput.setAttribute('aria-invalid', 'false');
    let displayName;
    try {
      displayName = Core.normalizeDisplayName(nameInput.value);
    } catch (error) {
      nameError.textContent = inputErrorMessage(error);
      nameInput.setAttribute('aria-invalid', 'true');
      return;
    }
    invalidateAll();
    state.profile.displayName = displayName;
    const saved = persistState('Ім’я профілю збережено в цьому браузері.');
    if (!saved) nameError.textContent = 'Зміни тимчасові: локальне сховище не підтвердило запис.';
    renderDashboard();
  }

  function reopenProfile() {
    if (!state.profile) return;
    invalidateAll();
    state.active = true;
    const saved = persistState('Збережений локальний профіль відкрито.');
    renderDashboard();
    if (!saved) setGlobalStatus('Профіль відкрито лише в цій вкладці; браузер не підтвердив зміну стану.', 'error');
    dashboard.querySelector('h2')?.focus();
  }

  function logout() {
    if (!state.profile) return;
    invalidateAll();
    state.active = false;
    const saved = persistState('Сесію закрито. Збережені дані профілю залишилися в цьому браузері.');
    renderDashboard();
    if (!saved) {
      setGlobalStatus('Сесію закрито в цій вкладці, але браузер не підтвердив збереження стану виходу.', 'error');
    }
    reopenButton.focus();
  }

  function saveBinding(game, form) {
    const errorElement = form.querySelector('[data-binding-error]');
    const input = form.querySelector('[data-profile-identifier]');
    errorElement.textContent = '';
    input.setAttribute('aria-invalid', 'false');

    let normalized = null;
    try {
      normalized = getNormalizedBinding(game);
    } catch (error) {
      errorElement.textContent = inputErrorMessage(error);
      input.setAttribute('aria-invalid', 'true');
      return;
    }

    invalidateGame(game);
    const previous = state.profile.games[game];
    if (!normalized) {
      if (!previous) {
        setCardStatus(game, 'Профіль не прив’язано.', 'empty');
        return;
      }
      state.profile.games[game] = null;
      cardStatuses.delete(game);
      const saved = persistState('Прив’язку видалено; її статистику очищено.');
      renderDashboard();
      if (!saved) setCardStatus(game, 'Прив’язку видалено лише в цій вкладці; збереження не підтверджено.', 'error');
      return;
    }

    const sameBinding = previous
      && previous.provider === normalized.provider
      && previous.account === normalized.account;
    state.profile.games[game] = {
      provider: normalized.provider,
      account: normalized.account,
      snapshot: sameBinding ? previous.snapshot : null,
      status: 'pending',
    };
    input.value = normalized.account;
    cardStatuses.delete(game);
    const saved = persistState('', false);
    renderDashboard();
    refreshStats(game, 'bind', saved);
  }

  function setCardStatus(game, message, kind) {
    cardStatuses.set(game, { message, kind });
    const status = document.querySelector(`[data-profile-status="${game}"]`);
    if (status) setStatus(status, message, kind);
    const form = gameForms.get(game);
    if (form) form.setAttribute('aria-busy', String(kind === 'loading'));
  }

  function editedBindingStatus(game) {
    const binding = state.profile && state.profile.games[game];
    try {
      const edited = getNormalizedBinding(game);
      const isSame = !edited && !binding
        || edited && binding && edited.provider === binding.provider && edited.account === binding.account;
      if (isSame) {
        updateBindingButton(game);
        if (!requests.has(game)) {
          cardStatuses.delete(game);
          renderSummary(game);
        }
        return;
      }
    } catch {
      // The form is still editable; validation is shown when its save button is used.
    }
    invalidateGame(game);
    setCardStatus(
      game,
      'Поле змінено. Збережені дані належать лише тій самій ігровій прив’язці.',
      'empty',
    );
    updateBindingButton(game);
  }

  function apiErrorMessage(code, statusCode) {
    if (code === 'FACEIT_NOT_CONFIGURED') return 'Статистика FACEIT ще не налаштована.';
    if (code === 'PLAYER_NOT_FOUND') return 'Профіль не знайдено у вибраному сервісі.';
    if (code === 'PROFILE_UNAVAILABLE') return 'Публічний профіль наразі недоступний для перевірки.';
    if (code === 'UPSTREAM_RATE_LIMITED' || statusCode === 429) return 'Сервіс обмежив запити. Спробуйте пізніше.';
    if (code === 'UPSTREAM_TIMEOUT' || statusCode === 504) return 'Час очікування статистики вичерпано.';
    if (code === 'INVALID_ACCOUNT' || code === 'INVALID_PROVIDER') return 'Перевірте прив’язаний ігровий ідентифікатор.';
    if (code === 'UPSTREAM_UNAVAILABLE' || code === 'UPSTREAM_ERROR') return 'Сервіс статистики тимчасово недоступний; це не означає, що профілю не існує.';
    return 'Не вдалося отримати статистику. Попередні дані, якщо є, залишилися позначеними.';
  }

  async function refreshStats(game, purpose = 'refresh', bindingPersisted = true) {
    if (!state.active || !state.profile || requests.has(game)) return;
    const binding = state.profile.games[game];
    if (!binding) {
      setCardStatus(game, 'Спочатку збережіть прив’язку гри.', 'empty');
      return;
    }

    const accountAtStart = binding.account;
    const providerAtStart = binding.provider;
    const request = {
      controller: new AbortController(),
      timedOut: false,
      generation: sessionGeneration,
    };
    requests.set(game, request);
    const previousSnapshot = binding.snapshot;
    setCardStatus(
      game,
      purpose === 'bind'
        ? 'Перевіряємо публічний профіль…'
        : previousSnapshot ? 'Оновлюємо статистику; нижче залишено попередні дані.' : 'Завантажуємо статистику…',
      'loading',
    );
    updateGameButtons(game);
    const timeout = window.setTimeout(() => {
      request.timedOut = true;
      request.controller.abort();
    }, 25000);

    const isCurrent = () => (
      state.active
      && request.generation === sessionGeneration
      && state.profile
      && state.profile.games[game]
      && state.profile.games[game].provider === providerAtStart
      && state.profile.games[game].account === accountAtStart
      && requests.get(game) === request
    );

    try {
      const query = new URLSearchParams({
        provider: binding.provider,
        account: binding.account,
      });
      const response = await fetch(`/.netlify/functions/player-stats?${query}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: request.controller.signal,
      });

      if (!isCurrent()) return;
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.toLowerCase().includes('application/json')) {
        throw new Error('FUNCTIONS_UNAVAILABLE');
      }

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error('INVALID_RESPONSE');
      }
      if (!response.ok) {
        const code = payload && payload.error && payload.error.code;
        const error = new Error(apiErrorMessage(code, response.status));
        error.userMessage = apiErrorMessage(code, response.status);
        error.apiCode = code;
        throw error;
      }

      if (
        !payload
        || payload.provider !== binding.provider
        || payload.account !== binding.account
        || !Array.isArray(payload.metrics)
      ) {
        throw new Error('INVALID_RESPONSE');
      }
      const snapshot = Core.sanitizeSnapshot(payload, binding.provider, binding.account);
      if (!snapshot) throw new Error('INVALID_RESPONSE');
      if (!isCurrent()) return;

      state.profile.games[game].snapshot = snapshot;
      state.profile.games[game].status = 'verified';
      const noCs2Stats = snapshot.metrics.some((metric) => (
        metric.label === 'Статистика CS2' && metric.value.includes('Недоступна')
      ));
      renderSummary(game);
      const saved = persistState(
        purpose === 'bind'
          ? 'Профіль підтверджено публічним API.'
          : `Статистику оновлено: ${formatDate(snapshot.fetchedAt)}.`,
      );
      const hasStats = snapshot.metrics.length > 0 && !noCs2Stats;
      let successMessage = purpose === 'bind'
        ? hasStats
          ? 'Профіль успішно прив’язано. Публічні дані отримано.'
          : 'Профіль успішно прив’язано. API підтвердив профіль, але статистики поки немає.'
        : hasStats
          ? `Статистику успішно оновлено: ${formatDate(snapshot.fetchedAt)}.`
          : `API підтвердив профіль, але статистики поки немає (${formatDate(snapshot.fetchedAt)}).`;
      if (!saved) {
        successMessage += ' Результат і прив’язка доступні лише в цій вкладці; постійне збереження не підтверджено.';
      }
      if (snapshot.warnings.length) successMessage += ' Частину додаткової статистики отримати не вдалося.';
      setCardStatus(game, successMessage, snapshot.warnings.length ? 'empty' : 'ready');
    } catch (error) {
      if (!isCurrent()) return;
      const message = error && error.message === 'FUNCTIONS_UNAVAILABLE'
        ? 'API статистики не запущено. Для локального запуску використайте npm run dev; звичайний Live Server підтримує лише сторінки.'
        : request.timedOut
          ? 'Час очікування статистики вичерпано.'
          : error && error.userMessage
            ? error.userMessage
            : 'Не вдалося отримати статистику. Перевірте з’єднання та спробуйте пізніше.';
      if (purpose === 'bind' && state.profile.games[game]) {
        state.profile.games[game].status = 'pending';
      }
      const oldSnapshot = Core.sanitizeSnapshot(
        state.profile.games[game].snapshot,
        binding.provider,
        binding.account,
      );
      const failurePrefix = purpose === 'bind'
        ? 'Не вдалося прив’язати/перевірити профіль: '
        : 'Не вдалося оновити статистику: ';
      let failureMessage;
      if (error && error.apiCode === 'FACEIT_NOT_CONFIGURED') {
        failureMessage = bindingPersisted
          ? 'Ідентифікатор збережено. Перевірка FACEIT недоступна: підключення ще не налаштоване.'
          : 'Перевірка FACEIT недоступна: підключення ще не налаштоване. Ідентифікатор доступний лише в цій вкладці; збереження не підтверджено.';
      } else {
        failureMessage = `${failurePrefix}${message}`;
        if (purpose === 'bind' && !bindingPersisted) {
          failureMessage += ' Ідентифікатор лишився лише в цій вкладці; збереження не підтверджено.';
        }
      }
      if (oldSnapshot) {
        setCardStatus(
          game,
          `${failureMessage} Показано попередні дані тієї самої прив’язки станом на ${formatDate(oldSnapshot.fetchedAt)}.`,
          error && error.apiCode === 'FACEIT_NOT_CONFIGURED' ? 'not-configured' : 'error',
        );
      } else {
        setCardStatus(game, failureMessage, error && error.apiCode === 'FACEIT_NOT_CONFIGURED' ? 'not-configured' : 'error');
      }
    } finally {
      window.clearTimeout(timeout);
      if (requests.get(game) === request) {
        requests.delete(game);
        const currentBinding = state.profile && state.profile.games[game];
        updateGameButtons(game);
      }
    }
  }

  for (const game of ['cs2', 'dota2', 'chess']) {
    const form = document.querySelector(`[data-profile-binding="${game}"]`);
    if (!form) continue;
    const input = form.querySelector('input:not([type="hidden"])');
    if (input) input.setAttribute('data-profile-identifier', '');
    gameForms.set(game, form);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      saveBinding(game, form);
    });
    form.addEventListener('input', () => editedBindingStatus(game));
    form.addEventListener('change', () => editedBindingStatus(game));
    const refresh = document.querySelector(`[data-profile-refresh="${game}"]`);
    if (refresh) refresh.addEventListener('click', () => refreshStats(game));
    updateBindingButton(game, form);
    updateGameButtons(game);
  }

  createForm.addEventListener('submit', createProfile);
  nameForm.addEventListener('submit', saveName);
  if (reopenButton) reopenButton.addEventListener('click', reopenProfile);
  logoutButton.addEventListener('click', logout);

  if (!loaded.ok && loaded.kind === 'unavailable') {
    setGlobalStatus('Сховище браузера недоступне. Профіль можна використовувати тимчасово в цій вкладці.', 'error');
  } else if (!loaded.ok && loaded.kind === 'corrupt') {
    setGlobalStatus('Збережені дані профілю пошкоджені й не змінювалися. Створіть новий локальний профіль, щоб замінити їх.', 'error');
  } else if (state.profile && state.active) {
    setGlobalStatus('Локальний профіль відновлено з цього браузера.', 'ready');
  }

  renderDashboard();
})();
