(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const root = document.documentElement;
  const themeButtons = document.querySelectorAll('[data-theme-toggle]');
  const heroImages = [...document.querySelectorAll('.hero-art img')];
  let imagesReady = heroImages.length === 0;
  let pendingThemeChange = false;
  const heroReady = Promise.all(heroImages.map(image => image.decode().catch(() => {})))
    .then(() => { imagesReady = true; });
  let themeTimer;
  function applyTheme(theme) {
    const light = theme === 'light';

    root.dataset.theme = light ? 'light' : 'dark';
    root.classList.toggle('dark', !light);
    themeButtons.forEach(button => {
      button.textContent = light ? 'Темна тема' : 'Світла тема';
      button.setAttribute('aria-pressed', String(light));
      button.setAttribute('aria-label', light ? 'Увімкнути темну тему' : 'Увімкнути світлу тему');
    });
  }
  applyTheme(root.dataset.theme);
  themeButtons.forEach(button => button.addEventListener('click', async () => {
    if (pendingThemeChange) return;
    if (!imagesReady) {
      pendingThemeChange = true;
      await heroReady;
      pendingThemeChange = false;
    }
    clearTimeout(themeTimer);
    root.classList.toggle('theme-transition', !reducedMotion.matches);
    const theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(theme);
    try { localStorage.setItem('allstats-theme', theme); } catch { /* Optional preference storage. */ }
    themeTimer = setTimeout(() => root.classList.remove('theme-transition'), 650);
  }));
  reducedMotion.addEventListener?.('change', event => {
    if (event.matches) { clearTimeout(themeTimer); root.classList.remove('theme-transition'); }
  });


  document.querySelectorAll('.sw-menu-panel').forEach((panel) => {
    const opener = Array.from(document.querySelectorAll('[data-menu-open]'))
      .find((button) => button.getAttribute('aria-controls') === panel.id);
    const nav = panel.querySelector('.sw-menu-nav');
    if (!opener || !nav) return;

    const header = panel.parentElement;
    const actions = header.querySelector('.sw-header-actions');
    function placeMenu() {
      const parentBox = header.getBoundingClientRect();
      const openerBox = opener.getBoundingClientRect();
      const actionsBox = actions?.getBoundingClientRect();
      header.style.setProperty('--sw-menu-left', `${openerBox.right - parentBox.left + 12}px`);
      header.style.setProperty('--sw-menu-right', `${actionsBox ? parentBox.right - actionsBox.left + 12 : 0}px`);
    }
    placeMenu();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(placeMenu);
      observer.observe(header);
      observer.observe(opener);
      if (actions) observer.observe(actions);
    } else window.addEventListener('resize', placeMenu);

    let closeTimer = null;
    let closing = false;

    function finishClose() {
      if (!closing) return;
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
      panel.hidden = true;
      panel.inert = true;
      panel.classList.remove('is-open');
      closing = false;
    }

    function openMenu() {
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
      closing = false;
      panel.hidden = false;
      panel.inert = false;
      opener.setAttribute('aria-expanded', 'true');

      if (reducedMotion.matches) {
        panel.classList.add('is-open');
        return;
      }
      if (!panel.classList.contains('is-open')) {
        window.getComputedStyle(panel).clipPath;
        panel.classList.add('is-open');
      }
    }

    function closeMenu(restoreFocus) {
      if (panel.hidden) return;
      if (restoreFocus) opener.focus({ preventScroll: true });
      if (closing) return;
      opener.setAttribute('aria-expanded', 'false');
      panel.classList.remove('is-open');

      if (reducedMotion.matches) {
        closing = true;
        finishClose();
        return;
      }

      closing = true;
      closeTimer = window.setTimeout(finishClose, 360);
    }

    opener.addEventListener('click', () => {
      if (panel.hidden || closing) openMenu();
      else closeMenu(false);
    });

    nav.addEventListener('click', (event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (link) closeMenu(false);
    });

    panel.addEventListener('transitionend', (event) => {
      if (event.target === panel && event.propertyName === 'clip-path') finishClose();
    });

    document.addEventListener('click', (event) => {
      if (!panel.hidden && !panel.contains(event.target) && !opener.contains(event.target)) {
        closeMenu(false);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) {
        event.preventDefault();
        closeMenu(true);
      }
    });

    if (reducedMotion.addEventListener) {
      reducedMotion.addEventListener('change', (event) => {
        if (event.matches && closing) finishClose();
      });
    } else if (reducedMotion.addListener) {
      reducedMotion.addListener((event) => {
        if (event.matches && closing) finishClose();
      });
    }
  });
  const gameChoice = document.getElementById('game-choice');
  if (gameChoice) {
    const requestedGame = new URLSearchParams(window.location.search).get('game');
    if (['cs2', 'dota2', 'chess'].includes(requestedGame)) {
      gameChoice.value = requestedGame;
      gameChoice.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function updateGameDemo() {
      document.querySelectorAll('[data-game-demo]').forEach((panel) => {
        const isCurrentGame = panel.dataset.gameDemo === gameChoice.value;
        panel.hidden = !isCurrentGame;
        panel.inert = !isCurrentGame;
        panel.setAttribute('aria-hidden', String(!isCurrentGame));
      });

      const homeDemoLink = document.querySelector('[data-home-demo-link]');
      if (homeDemoLink) {
        homeDemoLink.href = `index.html?game=${encodeURIComponent(gameChoice.value)}#demo`;
      }
    }

    updateGameDemo();
    gameChoice.addEventListener('change', updateGameDemo);
  }

  const catalog = document.getElementById('game-catalog');
  const catalogStatus = document.getElementById('catalog-status');
  const catalogSearch = document.getElementById('catalog-search');
  const catalogTopic = document.getElementById('catalog-topic');
  const catalogRetry = document.getElementById('catalog-retry');

  if (catalog && catalogStatus && catalogSearch && catalogTopic && catalogRetry) {
    let entries = [];
    const topicLabels = new Map(
      Array.from(catalogTopic.options, (option) => [option.value, option.textContent]),
    );

    function renderCatalog() {
      const query = catalogSearch.value.trim().toLocaleLowerCase('uk-UA');
      const topic = catalogTopic.value;
      const visibleEntries = entries.filter((entry) => {
        const matchesTopic = topic === 'all' || entry.topic === topic;
        const searchable = [
          entry.game,
          entry.title,
          entry.topicLabel,
          entry.summary,
          entry.availability,
        ].join(' ').toLocaleLowerCase('uk-UA');
        return matchesTopic && searchable.includes(query);
      });

      catalog.replaceChildren();
      visibleEntries.forEach((entry) => {
        const card = document.createElement('article');
        card.className = 'sw-card tw-flex tw-flex-col tw-items-start tw-gap-4';

        const meta = document.createElement('p');
        meta.className = 'sw-card-meta';
        meta.textContent = `${entry.game} · ${entry.kind}`;

        const heading = document.createElement('h2');
        heading.textContent = entry.title;

        const tag = document.createElement('span');
        tag.className = 'sw-tag';
        tag.textContent = topicLabels.get(entry.topic) || entry.topicLabel;

        const summary = document.createElement('p');
        summary.textContent = entry.summary;

        const note = document.createElement('p');
        note.className = 'sw-muted';
        note.textContent = entry.availability;

        const link = document.createElement('a');
        link.className = 'sw-text-link';
        link.href = entry.slug === 'dota2'
          ? 'analysis.html?game=dota2'
          : `index.html?game=${encodeURIComponent(entry.slug)}#demo`;
        link.textContent = entry.slug === 'dota2'
          ? 'Відкрити сторінку аналізу'
          : 'Переглянути демо на головній';

        card.append(meta, heading, tag, summary, note, link);
        catalog.append(card);
      });

      catalog.setAttribute('aria-busy', 'false');
      if (visibleEntries.length === 0) {
        catalogStatus.textContent = 'За цими умовами сценаріїв не знайдено.';
        catalogStatus.dataset.state = 'empty';
      } else {
        catalogStatus.textContent = `Знайдено сценаріїв: ${visibleEntries.length}.`;
        catalogStatus.dataset.state = 'ready';
      }
    }

    async function loadCatalog() {
      catalogRetry.hidden = true;
      catalog.setAttribute('aria-busy', 'true');
      catalog.replaceChildren();
      catalogStatus.textContent = 'Завантажуємо сценарії…';
      catalogStatus.dataset.state = 'loading';

      try {
        const response = await fetch(new URL('./data.json', document.baseURI), {
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`Не вдалося завантажити каталог (HTTP ${response.status}).`);

        const payload = await response.json();
        if (!payload || !Array.isArray(payload.games)) {
          throw new Error('Файл каталогу має неочікуваний формат.');
        }

        const validEntries = payload.games.filter((entry) => (
          entry
          && ['cs2', 'dota2', 'chess'].includes(entry.slug)
          && typeof entry.game === 'string'
          && typeof entry.title === 'string'
          && typeof entry.topic === 'string'
          && typeof entry.topicLabel === 'string'
          && typeof entry.summary === 'string'
          && typeof entry.kind === 'string'
          && typeof entry.availability === 'string'
        ));
        if (validEntries.length !== payload.games.length) {
          throw new Error('У каталозі є записи з некоректними полями.');
        }

        entries = validEntries;
        renderCatalog();
      } catch (error) {
        catalog.replaceChildren();
        catalog.setAttribute('aria-busy', 'false');
        catalogStatus.textContent = error instanceof Error
          ? `${error.message} Перевірте з’єднання та спробуйте ще раз.`
          : 'Не вдалося завантажити каталог. Спробуйте ще раз.';
        catalogStatus.dataset.state = 'error';
        catalogRetry.hidden = false;
      }
    }

    catalogSearch.addEventListener('input', renderCatalog);
    catalogTopic.addEventListener('change', renderCatalog);
    catalogRetry.addEventListener('click', loadCatalog);
    loadCatalog();
  }
})();
