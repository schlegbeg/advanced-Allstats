(function () {
  'use strict';

  const ProfileCore = window.AllStatsProfileCore;
  const DashboardCore = window.AllStatsGameDashboardCore;
  const MatchCore = window.AllStatsGameMatchCore;
  if (!ProfileCore || !DashboardCore || !MatchCore) return;

  const elements = {
    title: document.getElementById('game-title'),
    provider: document.getElementById('game-provider'),
    account: document.getElementById('game-account'),
    source: document.getElementById('game-source'),
    fetchedAt: document.getElementById('game-fetched-at'),
    warnings: document.getElementById('game-warnings'),
    refresh: document.getElementById('game-refresh'),
    status: document.getElementById('game-status'),
    empty: document.getElementById('game-empty'),
    emptyTitle: document.getElementById('game-empty-title'),
    emptyCopy: document.getElementById('game-empty-copy'),
    content: document.getElementById('game-content'),
    legacyNote: document.getElementById('game-legacy-note'),
    kpis: document.getElementById('game-kpis'),
    tabs: document.getElementById('game-tabs'),
    matchInspector: document.getElementById('game-match-inspector'),
    panels: document.getElementById('game-panels'),
  };
  if (Object.values(elements).some((element) => !element)) return;

  const requestedGame = new URLSearchParams(window.location.search).get('game');
  const gameConfig = DashboardCore.resolveGame(requestedGame);
  const state = {
    game: requestedGame,
    config: gameConfig,
    profileState: ProfileCore.emptyProfileState(),
    binding: null,
    snapshot: null,
    dashboard: null,
    refreshErrorCode: null,
    request: null,
    generation: 0,
    activeTab: 'overview',
    metadata: null,
    metadataPromise: null,
    matchPage: 1,
    matchFilter: 'all',
    heroPage: 1,
    heroSort: 'games',
    heroSearch: '',
    totalsPage: 1,
    chessMode: 'all',
    mapPage: 1,
    mapSearch: '',
    cs2MatchPage: 1,
    selectedMatchId: null,
    selectedMatchTrigger: null,
    matchRequest: null,
    matchRequestToken: 0,
    matchCache: new Map(),
  };
  const DOTA_GAME_MODES = Object.freeze({
    1: 'All Pick',
    2: 'Captains Mode',
    3: 'Random Draft',
    4: 'Single Draft',
    5: 'All Random',
    22: 'All Draft',
    23: 'Turbo',
  });

  function createElement(tag, className = '', text = '') {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== '') element.textContent = text;
    return element;
  }

  function readStoredState() {
    let storage;
    try {
      storage = window.localStorage;
    } catch {
      return { storage: null, state: ProfileCore.emptyProfileState(), available: false };
    }
    const result = ProfileCore.readProfileState(storage);
    return {
      storage,
      state: result.state,
      available: result.ok,
      kind: result.kind,
    };
  }

  function getCurrentBinding(profileState = state.profileState) {
    if (!profileState.active || !profileState.profile) return null;
    return profileState.profile.games[state.game] || null;
  }

  function providerName(provider) {
    if (provider === 'dota2') return 'OpenDota';
    if (provider === 'chesscom') return 'Chess.com';
    if (provider === 'lichess') return 'Lichess';
    return 'FACEIT';
  }

  function formatNumber(value, maximumFractionDigits = 1) {
    if (!Number.isFinite(value)) return '—';
    return new Intl.NumberFormat('uk-UA', { maximumFractionDigits }).format(value);
  }

  function formatDate(seconds) {
    if (!Number.isSafeInteger(seconds) || seconds < 0) return '—';
    const date = new Date(seconds * 1000);
    if (!Number.isFinite(date.getTime())) return '—';
    const parts = new Intl.DateTimeFormat('uk-UA', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.day}.${values.month}.${values.year} ${values.hour}:${values.minute}`;
  }

  function dotaModeLabel(mode) {
    return Object.prototype.hasOwnProperty.call(DOTA_GAME_MODES, mode)
      ? DOTA_GAME_MODES[mode]
      : `Режим #${mode}`;
  }

  function formatFetchedAt(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
      : '—';
  }

  function formatDuration(seconds) {
    if (!Number.isSafeInteger(seconds) || seconds < 0) return '—';
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function setStatus(message, kind = 'empty') {
    elements.status.textContent = message;
    elements.status.dataset.status = kind;
  }

  function showEmpty(title, message) {
    elements.empty.hidden = false;
    elements.emptyTitle.textContent = title;
    elements.emptyCopy.textContent = message;
    elements.content.hidden = true;
    elements.refresh.disabled = true;
    elements.tabs.replaceChildren();
    elements.panels.replaceChildren();
    elements.matchInspector.hidden = true;
    elements.matchInspector.replaceChildren();
  }

  function addKpi(label, value) {
    if (value === null || value === undefined || value === '') return;
    const card = createElement('article', 'gd-kpi');
    card.append(
      createElement('span', 'gd-kpi-label', label),
      createElement('strong', '', String(value)),
    );
    elements.kpis.append(card);
  }

  function renderKpis(snapshot, dashboard) {
    elements.kpis.replaceChildren();
    if (!dashboard) {
      snapshot.metrics.slice(0, 6).forEach((metric) => addKpi(metric.label, metric.value));
      return;
    }
    if (dashboard.game === 'dota2') {
      const summary = dashboard.summary;
      addKpi('Матчі', summary.matches === null ? null : formatNumber(summary.matches, 0));
      addKpi('Перемоги', summary.wins === null ? null : formatNumber(summary.wins, 0));
      addKpi('Поразки', summary.losses === null ? null : formatNumber(summary.losses, 0));
      addKpi('Частка перемог', summary.winRate === null ? null : `${formatNumber(summary.winRate)}%`);
      addKpi('Ранг', summary.rank === null ? null : `${summary.rank}${summary.rankTier === null ? '' : ` · код ${summary.rankTier}`}`);
      addKpi('Місце в таблиці', summary.leaderboardRank === null ? null : formatNumber(summary.leaderboardRank, 0));
    } else if (dashboard.game === 'chess') {
      const summary = dashboard.summary;
      const summaryFields = [
        ['Матчі', summary.all],
        ['Перемоги', summary.wins],
        ['Поразки', summary.losses],
        ['Нічиї', summary.draws],
      ];
      if (summaryFields.some(([, value]) => value !== null)) {
        summaryFields.forEach(([label, value]) => {
          addKpi(label, value === null ? null : formatNumber(value, 0));
        });
      } else {
        const primaryModes = new Set(['rapid', 'blitz', 'bullet', 'daily']);
        sortedChessModes(dashboard.modes)
          .filter((mode) => primaryModes.has(mode.code.toLowerCase()))
          .forEach((mode) => {
            if (mode.currentRating !== null) {
              addKpi(`${mode.label} · рейтинг`, formatNumber(mode.currentRating, 0));
            }
          });
      }
    } else {
      addKpi('FACEIT ELO', dashboard.faceitElo === null ? null : formatNumber(dashboard.faceitElo, 0));
      addKpi('Рівень', dashboard.skillLevel === null ? null : formatNumber(dashboard.skillLevel, 0));
      addKpi('Матчі', dashboard.lifetimeMatches === null ? null : formatNumber(dashboard.lifetimeMatches, 0));
      addKpi('Перемоги', dashboard.lifetimeWins === null ? null : formatNumber(dashboard.lifetimeWins, 0));
      addKpi('Частка перемог', dashboard.winRate === null ? null : `${formatNumber(dashboard.winRate)}%`);
      addKpi('K/D', dashboard.kd === null ? null : formatNumber(dashboard.kd, 2));
      addKpi('Headshots', dashboard.headshotRate === null ? null : `${formatNumber(dashboard.headshotRate)}%`);
    }
  }

  function addTabPanel(tab) {
    const button = createElement('button', 'gd-tab', tab.label);
    button.type = 'button';
    button.id = `game-tab-${tab.key}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', `game-panel-${tab.key}`);
    button.setAttribute('aria-selected', String(tab.key === state.activeTab));
    button.tabIndex = tab.key === state.activeTab ? 0 : -1;
    button.addEventListener('click', () => selectTab(tab.key, false));
    elements.tabs.append(button);

    const panel = createElement('section', 'gd-panel');
    panel.id = `game-panel-${tab.key}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    panel.tabIndex = 0;
    panel.hidden = tab.key !== state.activeTab;
    elements.panels.append(panel);
    return panel;
  }

  function setupTabs() {
    elements.tabs.replaceChildren();
    elements.panels.replaceChildren();
    state.config.tabs.forEach(addTabPanel);
    elements.tabs.addEventListener('keydown', onTabKeydown);
    renderActivePanel();
  }

  function onTabKeydown(event) {
    const tabs = Array.from(elements.tabs.querySelectorAll('[role="tab"]'));
    const currentIndex = tabs.indexOf(document.activeElement);
    if (currentIndex < 0 || !tabs.length) return;
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;
    event.preventDefault();
    tabs[nextIndex].focus();
    selectTab(tabs[nextIndex].id.replace('game-tab-', ''), false);
  }

  function selectTab(tabKey, focusTab = false) {
    if (!state.config.tabs.some((tab) => tab.key === tabKey)) return;
    state.activeTab = tabKey;
    elements.tabs.querySelectorAll('[role="tab"]').forEach((button) => {
      const selected = button.id === `game-tab-${tabKey}`;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) button.focus();
    });
    elements.panels.querySelectorAll('[role="tabpanel"]').forEach((panel) => {
      panel.hidden = panel.id !== `game-panel-${tabKey}`;
    });
    renderActivePanel();
  }

  function renderActivePanel() {
    const panel = document.getElementById(`game-panel-${state.activeTab}`);
    if (!panel) return;
    panel.replaceChildren();
    if (!state.snapshot) {
      if (state.game === 'cs2' && state.refreshErrorCode === 'FACEIT_NOT_CONFIGURED') {
        const empty = createElement('section', 'gd-cs2-empty');
        empty.append(
          createElement('span', 'gd-cs2-empty-level', 'CS2 · FACEIT'),
          createElement('h2', '', 'Перевірка FACEIT ще не налаштована'),
          createElement('p', '', 'Для публічної статистики CS2 потрібен серверний FACEIT API key. У браузер ключ не передається. Після налаштування можна повернутися й повторити запит.'),
        );
        const link = createElement('a', 'sw-button sw-button-secondary', 'До профілю');
        link.href = 'profile.html';
        empty.append(link);
        panel.append(empty);
        return;
      }
      panel.append(createElement(
        'p',
        'gd-empty-results',
        state.request
          ? 'Перевіряємо публічне джерело статистики…'
          : 'Статистику ще не завантажено. Натисніть «Оновити статистику», щоб перевірити публічне джерело.',
      ));
      return;
    }
    if (!state.dashboard) {
      if (state.activeTab === 'overview') renderLegacyOverview(panel);
      else panel.append(createElement('p', 'gd-empty-results', 'Цей знімок не містить структурованих даних для розділу. Оновіть статистику для нового кабінету.'));
      return;
    }
    if (state.game === 'dota2') renderDotaTab(panel, state.activeTab);
    else if (state.game === 'chess') renderChessTab(panel, state.activeTab);
    else renderCs2Tab(panel, state.activeTab);
  }

  function renderLegacyOverview(panel) {
    panel.append(createElement('h2', '', 'Збережений огляд'));
    const list = createElement('dl', 'gd-legacy-metrics');
    state.snapshot.metrics.slice(0, 6).forEach((metric) => {
      const row = createElement('div', 'gd-legacy-metric');
      row.append(createElement('dt', '', metric.label), createElement('dd', '', metric.value));
      list.append(row);
    });
    if (!state.snapshot.metrics.length) {
      panel.append(createElement('p', 'gd-empty-results', 'Сервіс не надав коротких показників.'));
    } else {
      panel.append(list);
    }
  }

  function loadHeroMetadata() {
    if (state.metadataPromise) return state.metadataPromise;
    state.metadataPromise = fetch('https://api.opendota.com/api/heroes', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'force-cache',
    }).then((response) => {
      if (!response.ok) throw new Error('HERO_METADATA_UNAVAILABLE');
      return response.json();
    }).then((rows) => {
      const metadata = new Map();
      if (Array.isArray(rows)) {
        rows.forEach((hero) => {
          if (!hero || !Number.isSafeInteger(hero.id) || hero.id < 1) return;
          if (typeof hero.localized_name !== 'string') return;
          const localizedName = hero.localized_name.trim().normalize('NFC');
          if (!localizedName || localizedName.length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(localizedName)) return;
          if (typeof hero.name !== 'string' || !/^npc_dota_hero_[a-z0-9_]+$/.test(hero.name)) return;
          const shortName = hero.name.slice('npc_dota_hero_'.length);
          if (!/^[a-z0-9_]+$/.test(shortName)) return;
          metadata.set(hero.id, { name: localizedName, shortName });
        });
      }
      state.metadata = metadata;
      if (state.game === 'dota2' && ['overview', 'heroes', 'matches'].includes(state.activeTab)) {
        renderActivePanel();
      }
      refreshSelectedMatchView();
      return metadata;
    }).catch(() => {
      state.metadata = new Map();
      if (state.game === 'dota2' && ['overview', 'heroes', 'matches'].includes(state.activeTab)) {
        renderActivePanel();
      }
      refreshSelectedMatchView();
      return state.metadata;
    });
    return state.metadataPromise;
  }

  function heroLabel(heroId) {
    if (!Number.isSafeInteger(heroId)) return 'Герой не вказаний API';
    const metadata = state.metadata && state.metadata.get(heroId);
    return metadata ? metadata.name : `ID героя ${heroId}`;
  }

  function heroCell(heroId) {
    const wrapper = createElement('span', 'gd-hero-cell');
    if (Number.isSafeInteger(heroId)) {
      const metadata = state.metadata && state.metadata.get(heroId);
      if (metadata && /^[a-z0-9_]+$/.test(metadata.shortName)) {
        const image = createElement('img', 'gd-hero-icon');
        image.src = `https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/icons/${metadata.shortName}.png`;
        image.alt = '';
        image.width = 28;
        image.height = 28;
        image.loading = 'lazy';
        image.addEventListener('error', () => image.remove(), { once: true });
        wrapper.append(image);
      }
    }
    wrapper.append(createElement('span', '', heroLabel(heroId)));
    return wrapper;
  }

  function makeTable(headers, rows, className = '') {
    const wrapper = createElement('div', `gd-table-wrap ${className}`.trim());
    const table = createElement('table', 'gd-table');
    const head = createElement('thead');
    const headingRow = createElement('tr');
    headers.forEach((header) => headingRow.append(createElement('th', '', header)));
    head.append(headingRow);
    const body = createElement('tbody');
    rows.forEach((row) => {
      const tableRow = createElement('tr');
      row.forEach((cell) => {
        const tableCell = createElement('td');
        if (cell instanceof Node) tableCell.append(cell);
        else tableCell.textContent = cell === null || cell === undefined ? '—' : String(cell);
        tableRow.append(tableCell);
      });
      body.append(tableRow);
    });
    table.append(head, body);
    wrapper.append(table);
    return wrapper;
  }

  function createMatchSelectButton(matchId, label) {
    const semantics = MatchCore.matchButtonSemantics(
      matchId,
      Number(matchId) === state.selectedMatchId,
    );
    if (!semantics) return createElement('span', '', label);
    const button = createElement(semantics.tagName, 'gd-match-select');
    button.type = 'button';
    button.dataset.matchSelect = String(semantics.matchId);
    button.setAttribute('aria-controls', semantics.ariaControls);
    button.setAttribute('aria-pressed', String(semantics.ariaPressed));
    button.append(createElement('span', '', label));
    if (semantics.ariaPressed) {
      button.append(createElement('span', 'gd-match-selected-badge', 'Обраний'));
    }
    button.addEventListener('click', () => selectDotaMatch(semantics.matchId, button));
    return button;
  }

  function attachMatchRowSelection(container, matches) {
    const rows = container.querySelectorAll('.gd-table tbody tr');
    rows.forEach((row, index) => {
      const match = matches[index];
      if (!match) return;
      row.classList.add('gd-match-selectable-row');
      row.dataset.matchId = String(match.id);
      row.dataset.matchSelected = String(Number(match.id) === state.selectedMatchId);
      if (Number(match.id) === state.selectedMatchId) row.classList.add('is-selected');
      row.addEventListener('click', (event) => {
        if (event.target && typeof event.target.closest === 'function' && event.target.closest('button, a')) return;
        const button = row.querySelector('[data-match-select]');
        if (button) selectDotaMatch(match.id, button);
      });
    });
  }

  function updateMatchSelection() {
    document.querySelectorAll('[data-match-select]').forEach((button) => {
      const selected = Number(button.dataset.matchSelect) === state.selectedMatchId;
      button.setAttribute('aria-pressed', String(selected));
      const badge = button.querySelector('.gd-match-selected-badge');
      if (selected && !badge) button.append(createElement('span', 'gd-match-selected-badge', 'Обраний'));
      else if (!selected && badge) badge.remove();
    });
    document.querySelectorAll('.gd-match-selectable-row').forEach((row) => {
      const selected = Number(row.dataset.matchId) === state.selectedMatchId;
      row.dataset.matchSelected = String(selected);
      row.classList.toggle('is-selected', selected);
    });
  }

  function cancelMatchRequest() {
    state.matchRequestToken += 1;
    const request = state.matchRequest;
    state.matchRequest = null;
    if (!request) return;
    window.clearTimeout(request.timeout);
    request.controller.abort();
  }

  function resetMatchInspector() {
    cancelMatchRequest();
    state.matchCache.clear();
    state.selectedMatchId = null;
    state.selectedMatchTrigger = null;
    elements.matchInspector.hidden = true;
    elements.matchInspector.replaceChildren();
    updateMatchSelection();
  }

  function createMatchInspectorShell(matchId) {
    elements.matchInspector.hidden = false;
    elements.matchInspector.replaceChildren();
    elements.matchInspector.setAttribute('aria-labelledby', 'game-match-inspector-title');
    const header = createElement('div', 'gd-match-inspector-header');
    const title = createElement('h2', 'gd-match-inspector-title', `Матч #${matchId}`);
    title.id = 'game-match-inspector-title';
    title.tabIndex = -1;
    const close = createElement('button', 'gd-match-close', 'Закрити деталі');
    close.type = 'button';
    close.setAttribute('aria-label', `Закрити деталі матчу #${matchId}`);
    close.addEventListener('click', closeMatchInspector);
    header.append(title, close);
    elements.matchInspector.append(header);
    return title;
  }

  function focusMatchInspector(scroll = false) {
    const heading = elements.matchInspector.querySelector('#game-match-inspector-title');
    if (!heading) return;
    heading.focus({ preventScroll: true });
    if (scroll) {
      const reducedMotion = window.matchMedia
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      heading.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    }
  }

  function renderMatchLoading(matchId) {
    createMatchInspectorShell(matchId);
    const status = createElement('p', 'gd-match-status', `Завантажуємо дані матчу #${matchId} з OpenDota…`);
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    elements.matchInspector.append(status);
  }

  function renderMatchError(matchId, message) {
    const hadInspectorFocus = elements.matchInspector.contains(document.activeElement);
    createMatchInspectorShell(matchId);
    const status = createElement('p', 'gd-match-status gd-match-status--error', message);
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const retry = createElement('button', 'sw-button sw-button-secondary gd-match-retry', 'Повторити');
    retry.type = 'button';
    retry.addEventListener('click', () => {
      renderMatchLoading(matchId);
      focusMatchInspector();
      requestMatchDetails(matchId);
    });
    elements.matchInspector.append(status, retry);
    if (hadInspectorFocus) focusMatchInspector();
  }

  function appendMatchMetric(container, label, value) {
    const item = createElement('div', 'gd-match-metric');
    item.append(createElement('dt', '', label), createElement('dd', '', value));
    container.append(item);
  }

  function matchKda(player) {
    return `${player.kills ?? '—'} / ${player.deaths ?? '—'} / ${player.assists ?? '—'}`;
  }

  function matchNumber(value) {
    return value === null ? '—' : formatNumber(value, 0);
  }

  function createMatchTeamTable(teamName, players) {
    const wrapper = createElement('div', 'gd-table-wrap gd-match-team-wrap');
    const table = createElement('table', 'gd-table gd-match-team-table');
    const caption = createElement('caption', '', teamName);
    const head = createElement('thead');
    const headingRow = createElement('tr');
    ['Герой', 'Гравець', 'Рівень', 'K/D/A', 'Net worth', 'GPM', 'XPM', 'Шкода героям', 'Шкода вежам']
      .forEach((label) => {
        const cell = createElement('th', '', label);
        cell.scope = 'col';
        headingRow.append(cell);
      });
    head.append(headingRow);
    const body = createElement('tbody');
    const teamPlayers = players
      .filter((player) => (player.slot < 128 ? 'Radiant' : 'Dire') === teamName)
      .slice()
      .sort((left, right) => left.slot - right.slot);
    if (!teamPlayers.length) {
      const row = createElement('tr');
      const cell = createElement('td', 'gd-empty-results', 'OpenDota не надав дані про гравців цієї команди.');
      cell.colSpan = 9;
      row.append(cell);
      body.append(row);
    } else {
      teamPlayers.forEach((player) => {
        const row = createElement('tr');
        if (player.isAccount) {
          row.classList.add('gd-match-user-row');
          row.setAttribute('aria-label', 'Гравець прив’язаного профілю');
        }
        const hero = createElement('td');
        hero.append(heroCell(player.heroId));
        const name = createElement('td', player.isAccount ? 'gd-match-player-name gd-match-player-name--user' : 'gd-match-player-name');
        name.textContent = player.name || 'Ім’я не надано';
        if (player.isAccount) name.append(createElement('span', 'gd-match-user-badge', 'Ваш профіль'));
        const cells = [
          hero,
          name,
          matchNumber(player.level),
          matchKda(player),
          matchNumber(player.netWorth),
          matchNumber(player.gpm),
          matchNumber(player.xpm),
          matchNumber(player.heroDamage),
          matchNumber(player.towerDamage),
        ];
        cells.forEach((value) => {
          const cell = value instanceof Node ? value : createElement('td', '', value);
          if (value instanceof Node && value.tagName !== 'TD') {
            const tableCell = createElement('td');
            tableCell.append(value);
            row.append(tableCell);
          } else {
            row.append(cell);
          }
        });
        body.append(row);
      });
    }
    table.append(caption, head, body);
    wrapper.append(table);
    return wrapper;
  }

  function renderMatchDetails(entry) {
    const match = entry.match;
    const hadInspectorFocus = elements.matchInspector.contains(document.activeElement);
    const title = createMatchInspectorShell(match.id);
    const received = createElement('p', 'gd-match-status', `Дані OpenDota отримано: ${formatFetchedAt(entry.fetchedAt)}.`);
    received.setAttribute('role', 'status');
    received.setAttribute('aria-live', 'polite');

    const scoreboard = createElement('div', 'gd-match-scoreboard');
    [
      { team: 'Radiant', score: match.radiantScore, winner: match.winner === 'Radiant' },
      { team: 'Dire', score: match.direScore, winner: match.winner === 'Dire' },
    ].forEach(({ team, score, winner }) => {
      const card = createElement('div', `gd-match-team-score${winner ? ' is-winner' : ''}`);
      card.append(
        createElement('span', 'gd-match-team-label', team),
        createElement('strong', 'gd-match-score', matchNumber(score)),
        createElement('span', 'gd-match-team-result', winner ? 'Переможець' : ''),
      );
      scoreboard.append(card);
    });
    const details = createElement('dl', 'gd-match-meta');
    appendMatchMetric(details, 'Тривалість', match.duration === null ? '—' : formatDuration(match.duration));
    appendMatchMetric(details, 'Дата', match.startTime === null ? '—' : formatDate(match.startTime));
    appendMatchMetric(details, 'Режим', match.gameMode === null ? '—' : dotaModeLabel(match.gameMode));
    appendMatchMetric(details, 'Переможець', match.winner || 'Не визначено API');

    const currentPlayer = match.players.find((player) => player.isAccount);
    const outcomeText = currentPlayer
      ? match.userOutcome
        ? `Ваш результат: ${match.userOutcome === 'win' ? 'перемога' : 'поразка'} (${currentPlayer.slot < 128 ? 'Radiant' : 'Dire'}).`
        : 'Профіль знайдено серед гравців, але API не визначив переможця.'
      : 'Прив’язаний профіль не знайдено серед даних гравців; персональний результат не визначено.';
    const outcome = createElement('p', 'gd-match-outcome', outcomeText);

    const content = createElement('div', 'gd-match-detail-content');
    content.append(received, scoreboard, details, outcome);
    if (currentPlayer) {
      const playerCard = createElement('section', 'gd-match-player-card');
      const playerHeading = createElement('h3', '', 'Показники прив’язаного гравця');
      const identity = createElement('div', 'gd-match-player-identity');
      identity.append(
        heroCell(currentPlayer.heroId),
        createElement('strong', '', currentPlayer.name || 'Ім’я не надано'),
      );
      const metrics = createElement('dl', 'gd-match-metrics');
      [
        ['K/D/A', matchKda(currentPlayer)],
        ['Рівень', matchNumber(currentPlayer.level)],
        ['Net worth', matchNumber(currentPlayer.netWorth)],
        ['GPM', matchNumber(currentPlayer.gpm)],
        ['XPM', matchNumber(currentPlayer.xpm)],
        ['Шкода героям', matchNumber(currentPlayer.heroDamage)],
        ['Шкода вежам', matchNumber(currentPlayer.towerDamage)],
        ['Лікування', matchNumber(currentPlayer.heroHealing)],
        ['Останні удари', matchNumber(currentPlayer.lastHits)],
        ['Заперечення', matchNumber(currentPlayer.denies)],
      ].forEach(([label, value]) => appendMatchMetric(metrics, label, value));
      playerCard.append(playerHeading, identity, metrics);
      content.append(playerCard);
    }

    const teams = createElement('div', 'gd-match-team-tables');
    teams.append(
      createMatchTeamTable('Radiant', match.players),
      createMatchTeamTable('Dire', match.players),
    );
    content.append(teams);

    const source = createElement('a', 'gd-external-link gd-match-source', 'Джерело: відкрити матч на OpenDota');
    source.href = `https://www.opendota.com/matches/${match.id}`;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    content.append(source);
    elements.matchInspector.append(content);
    if (hadInspectorFocus || document.activeElement === title) focusMatchInspector();
  }

  function refreshSelectedMatchView() {
    if (state.selectedMatchId === null) return;
    const entry = state.matchCache.get(state.selectedMatchId);
    if (entry) renderMatchDetails(entry);
  }

  function cacheMatch(entry) {
    state.matchCache.delete(entry.match.id);
    state.matchCache.set(entry.match.id, entry);
    while (state.matchCache.size > 5) {
      state.matchCache.delete(state.matchCache.keys().next().value);
    }
  }

  function isCurrentMatchRequest(request) {
    if (
      state.matchRequest !== request
      || request.token !== state.matchRequestToken
      || request.matchId !== state.selectedMatchId
      || state.game !== 'dota2'
    ) return false;
    const stored = readStoredState();
    const currentState = stored.available ? stored.state : state.profileState;
    const currentBinding = getCurrentBinding(currentState);
    return Boolean(
      currentState.active
      && currentBinding
      && currentBinding.provider === 'dota2'
      && sameBinding(currentBinding, request.binding),
    );
  }

  async function fetchMatchDetails(request) {
    const response = await fetch(`https://api.opendota.com/api/matches/${request.matchId}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: request.controller.signal,
      redirect: 'error',
    });
    if (response.status === 404) throw Object.assign(new Error('Матч не знайдено в OpenDota.'), { code: 'not-found' });
    if (response.status === 429) throw Object.assign(new Error('OpenDota тимчасово обмежив запити. Спробуйте пізніше.'), { code: 'rate-limited' });
    if (!response.ok) throw Object.assign(new Error(`OpenDota повернув помилку ${response.status}.`), { code: 'upstream' });

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw Object.assign(new Error('OpenDota повернув некоректний JSON.'), { code: 'invalid-json' });
    }
    const match = MatchCore.normalizeMatch(payload, request.matchId, request.binding.account);
    if (!match) throw Object.assign(new Error('Відповідь OpenDota не містить коректних деталей цього матчу.'), { code: 'invalid-response' });
    return match;
  }

  function requestMatchDetails(matchId) {
    cancelMatchRequest();
    const binding = { provider: state.binding.provider, account: state.binding.account };
    const request = {
      matchId,
      binding,
      controller: new AbortController(),
      timeout: null,
      token: ++state.matchRequestToken,
      timedOut: false,
    };
    state.matchRequest = request;
    const timeout = new Promise((resolve, reject) => {
      request.timeout = window.setTimeout(() => {
        request.timedOut = true;
        request.controller.abort();
        reject(Object.assign(new Error('Запит до OpenDota перевищив ліміт 15 секунд.'), { code: 'timeout' }));
      }, 15000);
    });

    Promise.race([fetchMatchDetails(request), timeout]).then((match) => {
      if (!isCurrentMatchRequest(request)) return;
      const entry = { match, fetchedAt: new Date().toISOString() };
      cacheMatch(entry);
      renderMatchDetails(entry);
    }).catch((error) => {
      if (!isCurrentMatchRequest(request)) return;
      const errorMessages = {
        'not-found': 'Матч не знайдено в OpenDota.',
        'rate-limited': 'OpenDota тимчасово обмежив запити. Спробуйте пізніше.',
        'invalid-json': 'OpenDota повернув некоректний JSON.',
        'invalid-response': 'Відповідь OpenDota не містить коректних деталей цього матчу.',
      };
      const message = request.timedOut
        ? 'Час очікування OpenDota вичерпано. Перевірте з’єднання та повторіть запит.'
        : error && error.code === 'upstream' && error.message
          ? error.message
          : error && error.code && errorMessages[error.code]
            ? errorMessages[error.code]
            : 'Не вдалося отримати деталі матчу через мережеву помилку. Перевірте з’єднання та спробуйте ще раз.';
      renderMatchError(matchId, message);
    }).finally(() => {
      window.clearTimeout(request.timeout);
      if (state.matchRequest === request) state.matchRequest = null;
    });
  }

  function selectDotaMatch(matchId, trigger, focus = true) {
    const id = MatchCore.normalizeMatchId(matchId);
    if (id === null || state.game !== 'dota2' || !state.binding || state.binding.provider !== 'dota2') return;
    cancelMatchRequest();
    state.selectedMatchId = id;
    state.selectedMatchTrigger = trigger && trigger.isConnected ? trigger : null;
    updateMatchSelection();
    elements.matchInspector.hidden = false;

    const cached = state.matchCache.get(id);
    if (cached) {
      state.matchCache.delete(id);
      state.matchCache.set(id, cached);
      renderMatchDetails(cached);
    } else {
      renderMatchLoading(id);
      requestMatchDetails(id);
    }
    if (focus) focusMatchInspector(true);
  }

  function closeMatchInspector() {
    const selectedId = state.selectedMatchId;
    const trigger = state.selectedMatchTrigger;
    cancelMatchRequest();
    state.selectedMatchId = null;
    state.selectedMatchTrigger = null;
    elements.matchInspector.hidden = true;
    elements.matchInspector.replaceChildren();
    updateMatchSelection();
    const matchButton = trigger && trigger.isConnected
      ? trigger
      : selectedId === null
        ? null
        : document.querySelector(`[data-match-select="${selectedId}"]`);
    const fallbackTab = document.getElementById('game-tab-matches');
    (matchButton || fallbackTab)?.focus();
  }

  function resultBadge(result) {
    const labels = { win: 'Перемога', loss: 'Поразка', unknown: 'Невідомо' };
    const badge = createElement('span', `gd-result gd-result--${result}`, labels[result] || labels.unknown);
    return badge;
  }

  function pagination(container, pageResult, onPage) {
    container.replaceChildren();
    if (pageResult.pageCount <= 1) return;
    const wrapper = createElement('nav', 'gd-pagination');
    wrapper.setAttribute('aria-label', 'Сторінки результатів');
    const previous = createElement('button', '', 'Попередня');
    previous.type = 'button';
    previous.disabled = pageResult.page <= 1;
    previous.addEventListener('click', () => onPage(pageResult.page - 1));
    const status = createElement('span', '', `Сторінка ${pageResult.page} з ${pageResult.pageCount} · ${pageResult.total} рядків`);
    const next = createElement('button', '', 'Наступна');
    next.type = 'button';
    next.disabled = pageResult.page >= pageResult.pageCount;
    next.addEventListener('click', () => onPage(pageResult.page + 1));
    wrapper.append(previous, status, next);
    container.append(wrapper);
  }

  function addPanelHeading(panel, title, description = '') {
    const heading = createElement('div', 'gd-panel-heading');
    const text = createElement('div');
    text.append(createElement('h2', '', title));
    if (description) text.append(createElement('p', 'sw-muted', description));
    heading.append(text);
    panel.append(heading);
    return heading;
  }

  function addFilter(label, id, options, currentValue, onChange) {
    const wrapper = createElement('div', 'gd-control');
    const controlLabel = createElement('label', '', label);
    controlLabel.htmlFor = id;
    const select = createElement('select');
    select.id = id;
    options.forEach((option) => {
      const element = createElement('option', '', option.label);
      element.value = option.value;
      select.append(element);
    });
    select.value = currentValue;
    select.addEventListener('change', () => onChange(select.value));
    wrapper.append(controlLabel, select);
    return wrapper;
  }

  function addSearch(label, id, value, onInput) {
    const wrapper = createElement('div', 'gd-control');
    const controlLabel = createElement('label', '', label);
    controlLabel.htmlFor = id;
    const input = createElement('input');
    input.type = 'search';
    input.id = id;
    input.value = value;
    input.addEventListener('input', () => onInput(input.value));
    wrapper.append(controlLabel, input);
    return wrapper;
  }

  function sourceName() {
    return state.binding ? providerName(state.binding.provider) : 'джерело не вибране';
  }

  function renderPage(snapshot) {
    const resolved = DashboardCore.resolveSnapshot(snapshot, state.game);
    state.snapshot = snapshot;
    state.dashboard = resolved.kind === 'structured' ? resolved.dashboard : null;
    elements.empty.hidden = true;
    elements.content.hidden = false;
    elements.title.textContent = `${state.config.title} · ігровий кабінет`;
    elements.provider.textContent = `${sourceName()} · публічні дані`;
    elements.account.textContent = `${snapshot && snapshot.displayName ? snapshot.displayName : state.binding.account} · ${state.binding.account}`;
    elements.source.textContent = `Джерело: ${sourceName()}. Кабінет показує лише поля, надані публічним API.`;
    elements.fetchedAt.textContent = snapshot
      ? `Останнє отримання: ${formatFetchedAt(snapshot.fetchedAt)}`
      : 'Публічну статистику ще не отримано.';
    elements.warnings.textContent = snapshot && snapshot.warnings.length
      ? `Часткові дані: ${snapshot.warnings.join(' ')}`
      : '';
    elements.legacyNote.hidden = resolved.kind !== 'legacy';
    elements.refresh.disabled = Boolean(state.request);
    renderKpis(snapshot || { metrics: [] }, state.dashboard);
    if (!state.config.tabs.some((tab) => tab.key === state.activeTab)) {
      state.activeTab = state.config.tabs[0].key;
    }
    setupTabs();
    if (state.binding.status === 'pending') {
      setStatus(snapshot
        ? 'Прив’язка очікує перевірки; показано раніше отримані дані.'
        : 'Ідентифікатор збережено локально, але API його ще не підтвердив.',
      'empty');
    } else if (snapshot) {
      setStatus('Показано останній збережений знімок публічних даних.', 'ready');
    } else {
      setStatus('Профіль прив’язаний, але статистики ще немає. Оновлення запускається лише вручну.', 'empty');
    }
  }

  function initializePage() {
    if (!state.config) {
      elements.title.textContent = 'Ігровий кабінет';
      elements.provider.textContent = 'НЕВІДОМА ГРА';
      showEmpty('Оберіть гру', 'Відкрийте цей кабінет за посиланням Dota 2, шахів або CS2.');
      setStatus('Параметр гри відсутній або не підтримується.', 'error');
      return;
    }

    document.body.dataset.gameSkin = state.game;
    const emblem = document.querySelector(`[data-game-emblem="${state.game}"]`);
    if (emblem) emblem.removeAttribute('hidden');
    document.querySelectorAll('[data-game-link]').forEach((link) => {
      if (link.dataset.gameLink === state.game) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    const stored = readStoredState();
    state.profileState = stored.state;
    state.binding = getCurrentBinding();
    if (!state.binding) {
      const message = stored.kind === 'unavailable' || stored.kind === 'corrupt'
        ? 'Не вдалося прочитати локальний профіль у цьому браузері. Відкрийте профіль і перевірте його сховище.'
        : !stored.state.active
          ? 'Відкрийте активний локальний профіль, перш ніж переглядати статистику гри.'
          : `У локальному профілі немає прив’язки для ${state.config.title}.`;
      showEmpty('Профіль гри недоступний', message);
      elements.title.textContent = `${state.config.title} · ігровий кабінет`;
      elements.provider.textContent = 'ЛОКАЛЬНИЙ ПРОФІЛЬ';
      setStatus(message, 'empty');
      return;
    }

    elements.refresh.disabled = false;
    const snapshot = ProfileCore.sanitizeSnapshot(
      state.binding.snapshot,
      state.binding.provider,
      state.binding.account,
    );
    renderPage(snapshot);
    if (!snapshot || !snapshot.dashboard) {
      refreshStatistics();
    }
  }

  initializePage();

  function sameBinding(left, right) {
    return Boolean(
      left && right
      && left.provider === right.provider
      && left.account === right.account,
    );
  }

  function isCurrentRequest(request) {
    if (
      state.request !== request
      || request.generation !== state.generation
      || request.game !== state.game
    ) return false;
    const stored = readStoredState();
    const currentState = stored.available ? stored.state : state.profileState;
    return Boolean(
      currentState.active
      && currentState.profile
      && sameBinding(currentState.profile.games[state.game], request.binding),
    );
  }

  function invalidateRequest(message = '') {
    state.generation += 1;
    if (state.request) {
      state.request.controller.abort();
      window.clearTimeout(state.request.timeout);
      state.request = null;
    }
    elements.refresh.disabled = !state.binding || !state.profileState.active;
    if (message) setStatus(message, 'empty');
  }

  function errorMessage(code, status) {
    if (code === 'FACEIT_NOT_CONFIGURED') return 'Статистика FACEIT ще не налаштована.';
    if (code === 'PLAYER_NOT_FOUND' || status === 404) return 'Публічний профіль не знайдено у вибраному сервісі.';
    if (code === 'UPSTREAM_RATE_LIMITED' || status === 429) return 'Сервіс обмежив запити. Спробуйте пізніше.';
    if (code === 'UPSTREAM_TIMEOUT' || status === 504) return 'Час очікування статистики вичерпано.';
    if (code === 'UPSTREAM_UNAVAILABLE' || status >= 500) return 'Публічне джерело статистики тимчасово недоступне.';
    return 'Не вдалося перевірити профіль. Спробуйте ще раз пізніше.';
  }

  async function refreshStatistics() {
    if (state.request || !state.profileState.active || !state.binding) return;
    const request = {
      controller: new AbortController(),
      generation: ++state.generation,
      game: state.game,
      binding: { provider: state.binding.provider, account: state.binding.account },
      timedOut: false,
      timeout: 0,
    };
    state.request = request;
    state.refreshErrorCode = null;
    elements.refresh.disabled = true;
    setStatus('Оновлюємо публічну статистику…', 'loading');
    if (!state.snapshot) renderActivePanel();
    request.timeout = window.setTimeout(() => {
      request.timedOut = true;
      request.controller.abort();
    }, 25000);

    try {
      const query = new URLSearchParams({
        provider: request.binding.provider,
        account: request.binding.account,
      });
      const response = await fetch(`/.netlify/functions/player-stats?${query}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: request.controller.signal,
      });
      if (!isCurrentRequest(request)) return;
      if (!(response.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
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
        const error = new Error(errorMessage(code, response.status));
        error.userMessage = errorMessage(code, response.status);
        error.code = code;
        throw error;
      }
      const snapshot = ProfileCore.sanitizeSnapshot(
        payload,
        request.binding.provider,
        request.binding.account,
      );
      if (!snapshot || !snapshot.dashboard || snapshot.dashboard.game !== state.game) {
        throw new Error('INVALID_RESPONSE');
      }
      if (!isCurrentRequest(request)) return;
      saveSnapshot(snapshot, request);
    } catch (error) {
      if (!isCurrentRequest(request)) return;
      const message = error && error.message === 'FUNCTIONS_UNAVAILABLE'
        ? 'API статистики не запущено. Для локального запуску використайте npm run dev; звичайний Live Server підтримує лише сторінки.'
        : request.timedOut
          ? 'Час очікування статистики вичерпано.'
          : error && error.userMessage
            ? error.userMessage
            : 'Не вдалося отримати статистику. Попередні збережені дані залишилися без змін.';
      state.refreshErrorCode = error && error.code ? error.code : null;
      setStatus(message, 'error');
      if (!state.snapshot && state.game === 'cs2' && state.refreshErrorCode === 'FACEIT_NOT_CONFIGURED') {
        renderActivePanel();
      }
      if (state.snapshot) {
        elements.warnings.textContent = `${message} Показано попередні дані від ${formatFetchedAt(state.snapshot.fetchedAt)}.`;
      }
    } finally {
      window.clearTimeout(request.timeout);
      if (state.request === request) {
        state.request = null;
        elements.refresh.disabled = !state.binding || !state.profileState.active;
      }
    }
  }

  function saveSnapshot(snapshot, request) {
    if (!isCurrentRequest(request)) return;
    const stored = readStoredState();
    const sourceState = stored.available ? stored.state : state.profileState;
    const currentBinding = getCurrentBinding(sourceState);
    if (!sameBinding(currentBinding, request.binding)) return;

    const nextState = {
      version: sourceState.version,
      active: sourceState.active,
      profile: {
        displayName: sourceState.profile.displayName,
        games: { ...sourceState.profile.games },
      },
    };
    nextState.profile.games[state.game] = {
      ...currentBinding,
      snapshot,
      status: 'verified',
    };
    const result = stored.storage
      ? ProfileCore.writeProfileState(stored.storage, nextState)
      : { ok: false, state: nextState };
    state.profileState = result.ok ? result.state : nextState;
    state.binding = state.profileState.profile.games[state.game];
    state.snapshot = snapshot;
    state.dashboard = snapshot.dashboard;
    renderPage(snapshot);
    if (result.ok) {
      setStatus(`Статистику збережено й оновлено: ${formatFetchedAt(snapshot.fetchedAt)}.`, 'ready');
    } else {
      setStatus(`Дані отримано, але браузер не підтвердив їх збереження. Поточний перегляд доступний у цій вкладці.`, 'error');
    }
  }

  function renderDotaTab(panel, tab) {
    if (tab === 'overview') renderDotaOverview(panel);
    else if (tab === 'matches') renderDotaMatches(panel);
    else if (tab === 'heroes') renderDotaHeroes(panel);
    else renderDotaTotals(panel);
  }

  function dotaMatchRow(match) {
    return [
      createMatchSelectButton(match.id, `Матч #${match.id}`),
      formatDate(match.startedAt),
      heroCell(match.heroId),
      match.mode === null ? '—' : dotaModeLabel(match.mode),
      resultBadge(match.result),
      `${match.kills ?? '—'}/${match.deaths ?? '—'}/${match.assists ?? '—'}`,
      match.gpm === null ? '—' : formatNumber(match.gpm, 0),
      match.xpm === null ? '—' : formatNumber(match.xpm, 0),
      formatDuration(match.duration),
    ];
  }

  function renderDonut(summary) {
    const wrapper = createElement('div', 'gd-donut-wrap');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'gd-donut');
    svg.setAttribute('viewBox', '0 0 120 120');
    svg.setAttribute('role', 'img');
    const total = summary.wins + summary.losses;
    const knownRecord = Number.isSafeInteger(summary.wins)
      && Number.isSafeInteger(summary.losses)
      && Number.isSafeInteger(total);
    const rate = total > 0 ? (summary.wins / total) * 100 : null;
    svg.setAttribute(
      'aria-label',
      !knownRecord
        ? 'OpenDota не надав достатньо даних для діаграми перемог і поразок.'
        : rate === null
          ? 'Немає зіграних матчів для діаграми перемог і поразок.'
        : `${summary.wins} перемог і ${summary.losses} поразок; частка перемог ${formatNumber(rate)} відсотка.`,
    );
    const track = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    track.setAttribute('class', 'gd-donut-track');
    track.setAttribute('cx', '60');
    track.setAttribute('cy', '60');
    track.setAttribute('r', '46');
    const wins = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    wins.setAttribute('class', 'gd-donut-wins');
    wins.setAttribute('cx', '60');
    wins.setAttribute('cy', '60');
    wins.setAttribute('r', '46');
    const circumference = 2 * Math.PI * 46;
    wins.setAttribute('stroke-dasharray', `${circumference} ${circumference}`);
    wins.setAttribute('stroke-dashoffset', rate === null ? String(circumference) : String(circumference * (1 - rate / 100)));
    svg.append(track, wins);
    const text = createElement(
      'p',
      'gd-donut-text',
      !knownRecord
        ? 'Немає достатніх даних про результати.'
        : rate === null
          ? 'Зіграних матчів немає.'
        : `Перемоги: ${summary.wins}. Поразки: ${summary.losses}. Частка перемог: ${formatNumber(rate)}%.`,
    );
    wrapper.append(svg, text);
    return wrapper;
  }

  function renderHeroProgress(container, hero) {
    const row = createElement('div', 'gd-hero-row');
    const name = heroCell(hero.heroId);
    const value = createElement('span', 'sw-muted', `${formatNumber(hero.winRate)}% · ${formatNumber(hero.games, 0)} ігор`);
    const progress = createElement('progress', 'gd-progress');
    progress.max = 100;
    progress.value = hero.winRate === null ? 0 : hero.winRate;
    progress.setAttribute('aria-label', `${heroLabel(hero.heroId)}: ${hero.winRate === null ? 'немає даних' : `${formatNumber(hero.winRate)} відсотків перемог`}`);
    row.append(name, value, progress);
    container.append(row);
  }

  function renderDotaOverview(panel) {
    const overview = createElement('div', 'gd-overview-grid');
    const matchesCard = createElement('section', 'gd-card gd-card--accent');
    matchesCard.append(createElement('h2', '', 'Останні матчі'));
    const recent = state.dashboard.recentMatches.slice(0, 5);
    if (recent.length) {
      matchesCard.append(makeTable(
        ['Матч', 'Дата', 'Герой', 'Режим', 'Результат', 'K/D/A', 'GPM', 'XPM', 'Тривалість'],
        recent.map((match) => dotaMatchRow(match)),
        'gd-table--compact',
      ));
      attachMatchRowSelection(matchesCard, recent);
    } else {
      matchesCard.append(createElement('p', 'gd-empty-results', 'OpenDota не надав останні матчі.'));
    }

    const distributionCard = createElement('section', 'gd-card');
    distributionCard.append(createElement('h2', '', 'Перемоги та поразки'));
    distributionCard.append(renderDonut(state.dashboard.summary));
    overview.append(matchesCard, distributionCard);
    panel.append(overview);

    const topCard = createElement('section', 'gd-card gd-card--accent');
    topCard.append(createElement('h2', '', 'П’ять найчастіше зіграних героїв'));
    const heroList = createElement('div', 'gd-hero-list');
    topCard.append(heroList);
    panel.append(topCard);
    const drawTopHeroes = () => {
      heroList.replaceChildren();
      const top = DashboardCore.sortDotaHeroes(state.dashboard.heroes, 'games')
        .filter((hero) => hero.games > 0)
        .slice(0, 5);
      if (!top.length) {
        heroList.append(createElement('p', 'gd-empty-results', 'Статистики за героями немає.'));
        return;
      }
      top.forEach((hero) => renderHeroProgress(heroList, hero));
    };
    drawTopHeroes();
    loadHeroMetadata().then(() => {
      if (heroList.isConnected) drawTopHeroes();
    });
  }

  function renderDotaMatches(panel) {
    const heading = addPanelHeading(panel, 'Матчі', 'До 20 останніх матчів із фактичними полями OpenDota.');
    const controls = createElement('div', 'gd-controls');
    controls.append(addFilter('Результат', 'dota-match-filter', [
      { value: 'all', label: 'Усі результати' },
      { value: 'win', label: 'Перемоги' },
      { value: 'loss', label: 'Поразки' },
    ], state.matchFilter, (value) => {
      state.matchFilter = value;
      state.matchPage = 1;
      drawDotaMatches(rows, pager);
    }));
    heading.append(controls);
    const rows = createElement('div');
    const pager = createElement('div');
    panel.append(rows, pager);
    drawDotaMatches(rows, pager);
    loadHeroMetadata();
  }

  function drawDotaMatches(rows, pager) {
    const filtered = DashboardCore.filterDotaMatches(state.dashboard.recentMatches, state.matchFilter);
    const page = DashboardCore.paginate(filtered, state.matchPage, 10);
    state.matchPage = page.page;
    rows.replaceChildren();
    if (!page.items.length) {
      rows.append(createElement('p', 'gd-empty-results', 'Матчів із таким результатом немає.'));
    } else {
      rows.append(makeTable(
        ['Матч', 'Дата', 'Герой', 'Режим', 'Результат', 'K/D/A', 'GPM', 'XPM', 'Тривалість'],
        page.items.map((match) => [
          createMatchSelectButton(match.id, `#${match.id}`),
          formatDate(match.startedAt),
          heroCell(match.heroId),
          match.mode === null ? '—' : dotaModeLabel(match.mode),
          resultBadge(match.result),
          `${match.kills ?? '—'}/${match.deaths ?? '—'}/${match.assists ?? '—'}`,
          match.gpm === null ? '—' : formatNumber(match.gpm, 0),
          match.xpm === null ? '—' : formatNumber(match.xpm, 0),
          formatDuration(match.duration),
        ]),
      ));
      attachMatchRowSelection(rows, page.items);
    }
    pagination(pager, page, (nextPage) => {
      state.matchPage = nextPage;
      drawDotaMatches(rows, pager);
    });
  }

  function renderDotaHeroes(panel) {
    const heading = addPanelHeading(panel, 'Герої', 'Winrate для сортування враховує героїв щонайменше з п’ятьма матчами.');
    const controls = createElement('div', 'gd-controls');
    controls.append(
      addSearch('Пошук за назвою або ID', 'dota-hero-search', state.heroSearch, (value) => {
        state.heroSearch = value;
        state.heroPage = 1;
        drawDotaHeroes(rows, pager);
      }),
      addFilter('Сортування', 'dota-hero-sort', [
        { value: 'games', label: 'За кількістю ігор' },
        { value: 'winRate', label: 'За winrate · мінімум 5 ігор' },
      ], state.heroSort, (value) => {
        state.heroSort = value;
        state.heroPage = 1;
        drawDotaHeroes(rows, pager);
      }),
    );
    heading.append(controls);
    const rows = createElement('div');
    const pager = createElement('div');
    panel.append(rows, pager);
    drawDotaHeroes(rows, pager);
    loadHeroMetadata();
  }

  function drawDotaHeroes(rows, pager) {
    const namedHeroes = state.dashboard.heroes.map((hero) => ({
      ...hero,
      name: heroLabel(hero.heroId),
    }));
    let heroes = DashboardCore.filterDotaHeroes(namedHeroes, state.heroSearch);
    heroes = DashboardCore.sortDotaHeroes(heroes, state.heroSort);
    const page = DashboardCore.paginate(heroes, state.heroPage, 10);
    state.heroPage = page.page;
    rows.replaceChildren();
    if (!page.items.length) {
      rows.append(createElement('p', 'gd-empty-results', state.heroSort === 'winRate'
        ? 'Немає героїв із п’ятьма або більше іграми.'
        : 'Героїв за цим пошуком не знайдено.'));
    } else {
      rows.append(makeTable(
        ['Герой', 'Ігор', 'Перемоги', 'Поразки', 'Winrate'],
        page.items.map((hero) => [
          heroCell(hero.heroId),
          formatNumber(hero.games, 0),
          formatNumber(hero.wins, 0),
          formatNumber(hero.losses, 0),
          hero.winRate === null ? 'Немає зіграних матчів' : `${formatNumber(hero.winRate)}%`,
        ]),
      ));
    }
    pagination(pager, page, (nextPage) => {
      state.heroPage = nextPage;
      drawDotaHeroes(rows, pager);
    });
  }

  function renderDotaTotals(panel) {
    addPanelHeading(panel, 'Показники', 'Суми та середні обчислюються лише для API-рядків із ненульовою кількістю матчів.');
    const rows = createElement('div');
    const pager = createElement('div');
    panel.append(rows, pager);
    drawDotaTotals(rows, pager);
  }

  function drawDotaTotals(rows, pager) {
    const page = DashboardCore.paginate(state.dashboard.totals, state.totalsPage, 10);
    state.totalsPage = page.page;
    rows.replaceChildren();
    if (!page.items.length) {
      rows.append(createElement('p', 'gd-empty-results', 'Додаткових показників OpenDota немає.'));
    } else {
      rows.append(makeTable(
        ['Показник', 'Сума', 'Середнє', 'Кількість матчів'],
        page.items.map((item) => [
          item.label,
          formatNumber(item.sum),
          formatNumber(item.average),
          formatNumber(item.count, 0),
        ]),
      ));
    }
    pagination(pager, page, (nextPage) => {
      state.totalsPage = nextPage;
      drawDotaTotals(rows, pager);
    });
  }

  function renderChessTab(panel, tab) {
    if (tab === 'overview') renderChessOverview(panel);
    else if (tab === 'modes') renderChessModes(panel);
    else renderChessPuzzles(panel);
  }

  function chessModePriority(mode) {
    const name = `${mode.code} ${mode.label}`.toLocaleLowerCase('en');
    if (name.includes('rapid')) return 0;
    if (name.includes('blitz')) return 1;
    if (name.includes('bullet') && !name.includes('ultra')) return 2;
    if (name.includes('daily')) return 3;
    return 4;
  }

  function sortedChessModes(modes) {
    return modes.slice().sort((left, right) => (
      chessModePriority(left) - chessModePriority(right)
      || left.label.localeCompare(right.label, 'uk-UA')
    ));
  }

  function chessModeCard(mode) {
    const card = createElement('article', 'gd-mode-card');
    card.append(createElement('h3', '', mode.label));
    if (mode.currentRating !== null) {
      const currentRating = createElement('div', 'gd-mode-current-rating');
      currentRating.append(
        createElement('span', 'gd-mode-current-label', 'Поточний рейтинг'),
        createElement('strong', 'gd-mode-current-value', formatNumber(mode.currentRating, 0)),
      );
      card.append(currentRating);
    }
    const metrics = createElement('dl', 'gd-mode-stats gd-chess-secondary');
    const fields = [
      ['Найкращий рейтинг', mode.bestRating],
      ['Відхилення', mode.ratingDeviation],
      ['Ігор', mode.games],
      ['Перемоги', mode.wins],
      ['Поразки', mode.losses],
      ['Нічиї', mode.draws],
      ['Час на хід', mode.timePerMove === null ? null : `${formatNumber(mode.timePerMove)} с`],
    ];
    fields.forEach(([label, value]) => {
      if (value === null) return;
      const item = createElement('div', 'gd-mode-stat');
      item.append(
        createElement('dt', '', label),
        createElement('dd', '', typeof value === 'number' ? formatNumber(value, 0) : value),
      );
      metrics.append(item);
    });
    if (mode.progress !== null) {
      const item = createElement('div', 'gd-mode-stat');
      item.append(
        createElement('dt', '', 'Зміна рейтингу'),
        createElement('dd', '', formatNumber(mode.progress)),
      );
      metrics.append(item);
    }
    if (mode.provisional !== null) {
      const item = createElement('div', 'gd-mode-stat');
      item.append(
        createElement('dt', '', 'Попередній рейтинг'),
        createElement('dd', '', mode.provisional ? 'Так' : 'Ні'),
      );
      metrics.append(item);
    }
    card.append(metrics);
    if (mode.wins !== null && mode.losses !== null && mode.draws !== null) {
      card.append(renderChessDistribution(mode.wins, mode.losses, mode.draws));
    }
    return card;
  }

  function renderChessDistribution(wins, losses, draws) {
    const total = wins + losses + draws;
    const section = createElement('div', 'gd-chess-distribution');
    if (!Number.isSafeInteger(total)) {
      section.append(createElement('p', 'sw-muted', 'Сумарна кількість результатів не може бути точно відображена.'));
      return section;
    }
    if (total <= 0) {
      section.append(createElement('p', 'sw-muted', 'У цьому режимі зіграних партій немає.'));
      return section;
    }
    const bar = createElement('div', 'gd-distribution');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `Результати режиму: ${wins} перемог, ${losses} поразок, ${draws} нічиїх.`);
    [
      [wins, 'gd-distribution-win'],
      [losses, 'gd-distribution-loss'],
      [draws, 'gd-distribution-draw'],
    ].forEach(([count, className]) => {
      if (!count) return;
      const segment = createElement('span', className);
      segment.style.width = `${(count / total) * 100}%`;
      bar.append(segment);
    });
    section.append(bar, createElement('p', 'sw-muted', `Перемоги ${wins} · Поразки ${losses} · Нічиї ${draws}`));
    return section;
  }

  function renderChessOverview(panel) {
    addPanelHeading(panel, 'Шаховий огляд', 'Рейтинги та результати відображають лише дані, надані Chess.com або Lichess.');
    const dashboard = state.dashboard;
    if (dashboard.summary.all === null && !dashboard.modes.length && !dashboard.puzzles.length) {
      panel.append(createElement('p', 'gd-empty-results', 'Провайдер підтвердив профіль, але статистики для показу не надав.'));
      return;
    }
    if (dashboard.summary.all === null) {
      panel.append(createElement('p', 'sw-muted', 'Провайдер не надав загального лічильника ігор; результати показані окремо для кожного режиму.'));
    }
    const cards = createElement('div', 'gd-card-grid');
    sortedChessModes(dashboard.modes).forEach((mode) => cards.append(chessModeCard(mode)));
    if (cards.childElementCount) panel.append(cards);
    if (!dashboard.modes.length) panel.append(createElement('p', 'gd-empty-results', 'Рейтингових режимів немає.'));
  }

  function renderChessModes(panel) {
    const heading = addPanelHeading(panel, 'Рейтингові режими');
    const controls = createElement('div', 'gd-controls');
    const options = [{ value: 'all', label: 'Усі режими' }];
    sortedChessModes(state.dashboard.modes).forEach((mode) => options.push({ value: mode.code, label: mode.label }));
    controls.append(addFilter('Фільтр режиму', 'chess-mode-filter', options, state.chessMode, (value) => {
      state.chessMode = value;
      drawChessModes(cards);
    }));
    heading.append(controls);
    const cards = createElement('div', 'gd-card-grid');
    panel.append(cards);
    drawChessModes(cards);
  }

  function drawChessModes(cards) {
    cards.replaceChildren();
    const modes = sortedChessModes(DashboardCore.filterChessModes(state.dashboard.modes, state.chessMode));
    if (!modes.length) {
      cards.append(createElement('p', 'gd-empty-results', 'Режимів за цим фільтром немає.'));
      return;
    }
    modes.forEach((mode) => cards.append(chessModeCard(mode)));
  }

  function renderChessPuzzles(panel) {
    addPanelHeading(panel, 'Задачі та Puzzle Rush', 'Показані лише puzzle-поля, які фактично повернув провайдер.');
    const cards = createElement('div', 'gd-card-grid');
    state.dashboard.puzzles.forEach((puzzle) => {
      const card = createElement('article', 'gd-mode-card');
      card.append(createElement('h3', '', puzzle.label));
      card.append(createElement('p', 'gd-puzzle-value', formatNumber(puzzle.value, 0)));
      cards.append(card);
    });
    if (!cards.childElementCount) {
      panel.append(createElement('p', 'gd-empty-results', 'Chess.com або Lichess не надали статистику задач.'));
    } else {
      panel.append(cards);
    }
  }

  function renderCs2Tab(panel, tab) {
    if (tab === 'overview') renderCs2Overview(panel);
    else if (tab === 'maps') renderCs2Maps(panel);
    else renderCs2Matches(panel);
  }

  function renderCs2Overview(panel) {
    addPanelHeading(panel, 'CS2 · FACEIT', 'Доступність показників залежить від публічної відповіді FACEIT.');
    const dashboard = state.dashboard;
    if (
      !dashboard.lifetime.length
      && dashboard.faceitElo === null
      && dashboard.skillLevel === null
      && !dashboard.maps.length
      && !dashboard.history.length
    ) {
      panel.append(createElement('p', 'gd-empty-results', 'FACEIT не надав статистику CS2 для цієї прив’язки. Перевірте профіль пізніше або поверніться до прив’язок.'));
      return;
    }
    if (!dashboard.lifetime.length && dashboard.faceitElo === null && dashboard.skillLevel === null) {
      panel.append(createElement('p', 'sw-muted', 'Рейтинг і lifetime-показники недоступні; нижче доступні лише повернуті API деталі.'));
    }
    if (dashboard.faceitElo !== null || dashboard.skillLevel !== null) {
      const rating = createElement('section', 'gd-cs2-rating');
      rating.append(createElement('span', 'gd-cs2-rating-label', 'Рейтинг FACEIT'));
      if (dashboard.faceitElo !== null) {
        rating.append(createElement('strong', 'gd-cs2-elo', `ELO ${formatNumber(dashboard.faceitElo, 0)}`));
      }
      if (dashboard.skillLevel !== null) {
        rating.append(createElement('strong', 'gd-cs2-level-badge', `Рівень ${formatNumber(dashboard.skillLevel, 0)}`));
      }
      panel.append(rating);
    }
    if (dashboard.lifetime.length) {
      const card = createElement('section', 'gd-card gd-card--accent');
      card.append(createElement('h2', '', 'Доступні lifetime-показники'));
      const grid = createElement('dl', 'gd-lifetime-grid');
      dashboard.lifetime.forEach((metric) => {
        const row = createElement('div', 'gd-lifetime-item');
        const value = metric.unit === 'percent' ? `${formatNumber(metric.value)}%` : formatNumber(metric.value);
        row.append(createElement('dt', '', metric.label), createElement('dd', '', value));
        grid.append(row);
      });
      card.append(grid);
      panel.append(card);
    }
    if (!dashboard.maps.length && !dashboard.history.length) {
      panel.append(createElement('p', 'gd-empty-results', 'Деталей за мапами чи недавніх матчів API не надав.'));
    }
  }

  function renderCs2Maps(panel) {
    const heading = addPanelHeading(panel, 'Мапи та сегменти', 'Показники відображають лише числові поля FACEIT.');
    const controls = createElement('div', 'gd-controls');
    controls.append(addSearch('Пошук мапи', 'cs2-map-search', state.mapSearch, (value) => {
      state.mapSearch = value;
      state.mapPage = 1;
      drawCs2Maps(cards, pager);
    }));
    heading.append(controls);
    const cards = createElement('div', 'gd-card-grid');
    const pager = createElement('div');
    panel.append(cards, pager);
    drawCs2Maps(cards, pager);
  }

  function drawCs2Maps(cards, pager) {
    const filtered = DashboardCore.filterCs2Maps(state.dashboard.maps, state.mapSearch);
    const page = DashboardCore.paginate(filtered, state.mapPage, 10);
    state.mapPage = page.page;
    cards.replaceChildren();
    if (!page.items.length) {
      cards.append(createElement('p', 'gd-empty-results', 'Мап за цим пошуком немає.'));
    } else {
      page.items.forEach((map) => {
        const card = createElement('article', 'gd-map-card');
        card.append(createElement('h3', '', map.name));
        const stats = createElement('dl', 'gd-mode-stats');
        map.stats.forEach((metric) => {
          const item = createElement('div', 'gd-mode-stat');
          const value = metric.unit === 'percent' ? `${formatNumber(metric.value)}%` : formatNumber(metric.value);
          item.append(createElement('dt', '', metric.label), createElement('dd', '', value));
          stats.append(item);
        });
        card.append(stats);
        cards.append(card);
      });
    }
    pagination(pager, page, (nextPage) => {
      state.mapPage = nextPage;
      drawCs2Maps(cards, pager);
    });
  }

  function renderCs2Matches(panel) {
    addPanelHeading(panel, 'Недавні матчі', 'До 20 доступних результатів FACEIT; історія не розширюється автоматичними запитами.');
    const rows = createElement('div');
    const pager = createElement('div');
    panel.append(rows, pager);
    drawCs2Matches(rows, pager);
  }

  function drawCs2Matches(rows, pager) {
    const page = DashboardCore.paginate(state.dashboard.history, state.cs2MatchPage, 10);
    state.cs2MatchPage = page.page;
    rows.replaceChildren();
    if (!page.items.length) {
      rows.append(createElement('p', 'gd-empty-results', 'FACEIT не надав недавніх матчів.'));
    } else {
      rows.append(makeTable(
        ['Матч ID', 'Результат', 'Режим', 'Початок', 'Рахунок', 'Мапа', 'K/D/A', 'ELO', 'K/D', 'HLTV'],
        page.items.map((match) => [
          match.id,
          resultBadge(match.result),
          match.mode || '—',
          match.startedAt === null ? '—' : formatDate(match.startedAt),
          match.score || '—',
          match.map || '—',
          [match.kills, match.deaths, match.assists].map(value => value ?? '—').join('/'),
          match.elo ?? '—',
          match.kd ?? '—',
          match.hltv ?? '—',
        ]),
      ));
    }
    pagination(pager, page, (nextPage) => {
      state.cs2MatchPage = nextPage;
      drawCs2Matches(rows, pager);
    });
  }

  elements.refresh.addEventListener('click', refreshStatistics);

  window.addEventListener('pagehide', cancelMatchRequest);

  window.addEventListener('storage', (event) => {
    if (event.key !== ProfileCore.STORAGE_KEY && event.key !== null) return;
    const stored = readStoredState();
    const nextState = stored.state;
    const nextBinding = getCurrentBinding(nextState);
    if (!sameBinding(nextBinding, state.binding) || !nextState.active) {
      invalidateRequest('Локальна сесія або прив’язка змінилися. Перевірте профіль ще раз.');
      resetMatchInspector();
    }
    state.profileState = nextState;
    state.binding = nextBinding;
    if (!nextBinding) {
      showEmpty('Профіль гри недоступний', 'Профіль вийшов із сесії або прив’язку гри змінено. Поверніться до профілю.');
      return;
    }
    const snapshot = ProfileCore.sanitizeSnapshot(nextBinding.snapshot, nextBinding.provider, nextBinding.account);
    renderPage(snapshot);
  });
}());
