const dotaMatchForm = document.querySelector('#dota-match-form');

if (dotaMatchForm) {
  const matchIdInput = document.querySelector('#dota-match-id');
  const exampleButtons = [
    { button: document.querySelector('#dota-example-success'), matchId: '9099920889' },
    { button: document.querySelector('#dota-example-unsuccessful'), matchId: '9100202438' },
  ];
  const status = document.querySelector('#dota-match-status');
  const result = document.querySelector('#dota-match-result');
  const numberFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });
  const ratioFormat = new Intl.NumberFormat('uk-UA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const minuteFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });
  const intervalMinuteFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });
  const axisValueFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const advantageMetrics = [
    { key: 'gold', field: 'radiant_gold_adv', label: 'Золото', genitive: 'золота', unit: 'золота' },
    { key: 'xp', field: 'radiant_xp_adv', label: 'Досвід', genitive: 'досвіду', unit: 'досвіду' },
  ];
  const heroTimelineMetrics = [
    { key: 'gold_t', field: 'gold_t', label: 'Накопичене золото', unit: 'золота' },
    { key: 'xp_t', field: 'xp_t', label: 'Накопичений досвід', unit: 'досвіду' },
  ];
  const heroTimelineColors = [
    '#53d8fb', '#ff70a6', '#c6f36b', '#c59bff', '#ffbd59',
    '#50e3c2', '#f07a55', '#89a5ff', '#f3e55c', '#ee8ef2',
  ];
  let requestNumber = 0;
  let activeController = null;

  function setActiveExample(matchId) {
    exampleButtons.forEach(({ button, matchId: exampleMatchId }) => {
      button.setAttribute('aria-pressed', String(exampleMatchId === matchId));
    });
  }

  matchIdInput.addEventListener('input', () => setActiveExample(null));
  exampleButtons.forEach(({ button, matchId }) => {
    button.addEventListener('click', () => {
      matchIdInput.value = matchId;
      setActiveExample(matchId);
      return dotaMatchForm.requestSubmit();
    });
  });

  function setStatus(message, state) {
    status.textContent = message;
    status.setAttribute('data-state', state);
  }

  function clearResult() {
    result.replaceChildren();
    result.setAttribute('aria-busy', 'false');
  }

  function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function formatValue(value) {
    return isNumber(value) ? numberFormat.format(value) : '—';
  }

  function createElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function createSvgElement(tagName, attributes) {
    const element = document.createElementNS(svgNamespace, tagName);
    Object.entries(attributes).forEach(([name, value]) => {
      element.setAttribute(name, String(value));
    });
    return element;
  }

  function validateMatch(match, requestedId) {
    if (!match || typeof match !== 'object' || Array.isArray(match)) {
      throw new Error('invalid-match');
    }

    const receivedId = Number(match.match_id);
    if (!Number.isSafeInteger(receivedId) || receivedId !== requestedId) {
      throw new Error('invalid-match-id');
    }

    if (!Array.isArray(match.players) || match.players.length === 0) {
      throw new Error('invalid-players');
    }

    const playersAreValid = match.players.every((player) => {
      if (!player || typeof player !== 'object' || Array.isArray(player)) return false;
      const slot = player.player_slot;
      return Number.isInteger(slot) && (slot >= 0 && slot <= 4 || slot >= 128 && slot <= 132);
    });

    if (!playersAreValid) throw new Error('invalid-players');
    return match;
  }

  function formatDuration(seconds) {
    if (!isNumber(seconds) || seconds < 0) return 'Немає даних';
    const minutes = Math.floor(seconds / 60);
    const remainder = Math.floor(seconds % 60);
    return `${minutes}:${String(remainder).padStart(2, '0')}`;
  }

  function createAdvantageSeries(match, duration) {
    const source = advantageMetrics.map((metric) => ({
      metric,
      values: match[metric.field],
      available: Array.isArray(match[metric.field]),
    }));
    const maxLength = source.reduce(
      (longest, series) => Math.max(longest, series.available ? series.values.length : 0),
      0,
    );
    const timePlayer = match.players.find((player) => (
      Array.isArray(player.times) && player.times.length > 0
    ));
    const timeAxis = [];
    let previousSecond = -1;

    for (let index = 0; index < maxLength; index += 1) {
      // OpenDota's live player.times confirms index 0, 60, 120...; use that axis when present.
      const seconds = timePlayer ? timePlayer.times[index] : index * 60;
      if (
        isNumber(seconds)
        && seconds >= 0
        && seconds <= duration
        && seconds > previousSecond
      ) {
        timeAxis.push(seconds);
        previousSecond = seconds;
      } else {
        timeAxis.push(null);
      }
    }

    return source.map((series) => ({
      ...series,
      points: series.available
        ? series.values.map((value, index) => {
          const seconds = timeAxis[index];
          if (!isNumber(value) || !isNumber(seconds)) return null;
          return { index, seconds, minute: seconds / 60, value };
        })
        : [],
    }));
  }

  function formatAdvantagePoint(series, seconds) {
    if (!series.available) return `${series.metric.label}: OpenDota не надав похвилинні дані.`;
    if (series.values.length === 0) return `${series.metric.label}: OpenDota повернув порожній ряд похвилинних даних.`;
    if (!series.points.some(Boolean)) return `${series.metric.label}: немає коректних похвилинних точок.`;

    const point = series.points.find((item) => item && item.seconds === seconds);
    if (!point) return `${series.metric.label}: на цю хвилину немає даних.`;
    if (point.value === 0) return `${series.metric.label}: рівність (0 ${series.metric.unit}).`;

    const leadingTeam = point.value > 0 ? 'Radiant' : 'Dire';
    return `${series.metric.label}: перевага ${leadingTeam} ${formatValue(Math.abs(point.value))} ${series.metric.unit}.`;
  }

  function renderAdvantageChart(container, series, duration, onPointSelect, interval, expanded) {
    const figure = createElement('figure', 'dota-advantage-chart');
    figure.append(createElement('figcaption', 'dota-advantage-caption', `Перевага ${series.metric.genitive} за хвилинами`));

    if (!series.available) {
      figure.append(createElement(
        'p',
        'dota-advantage-message',
        `OpenDota не надав похвилинні дані для ${series.metric.genitive}.`,
      ));
      container.append(figure);
      return;
    }

    if (!isNumber(duration) || duration <= 0) {
      figure.append(createElement('p', 'dota-advantage-message', 'Немає коректної тривалості матчу для часової осі.'));
      container.append(figure);
      return;
    }

    if (series.values.length === 0) {
      figure.append(createElement('p', 'dota-advantage-message', 'OpenDota повернув порожній ряд похвилинних даних.'));
      container.append(figure);
      return;
    }

    if (!series.points.some(Boolean)) {
      figure.append(createElement('p', 'dota-advantage-message', 'У ряді немає коректних числових точок у межах матчу.'));
      container.append(figure);
      return;
    }

    const visiblePoints = series.points.map((point) => (
      point && point.seconds >= interval.start && point.seconds <= interval.end ? point : null
    ));
    const validPoints = visiblePoints.filter(Boolean);
    if (validPoints.length === 0) {
      figure.append(createElement('p', 'dota-advantage-message', 'У видимому інтервалі немає фактичних точок OpenDota.'));
      container.append(figure);
      return;
    }

    const width = expanded ? 760 : 560;
    const height = expanded ? 390 : 270;
    const margin = { top: 16, right: 12, bottom: 52, left: 76 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const plotBottom = margin.top + plotHeight;
    const maxMagnitude = validPoints.reduce(
      (largest, point) => Math.max(largest, Math.abs(point.value)),
      0,
    );
    const paddedMagnitude = maxMagnitude === 0 ? 1 : maxMagnitude * 1.1;
    const yLimit = Number.isFinite(paddedMagnitude) ? paddedMagnitude : maxMagnitude;
    const xPosition = (seconds) => (
      margin.left + ((seconds - interval.start) / interval.span) * plotWidth
    );
    const yPosition = (value) => (
      margin.top + ((1 - (value / yLimit)) / 2) * plotHeight
    );
    const svg = createSvgElement('svg', {
      class: 'dota-advantage-svg',
      'data-metric': series.metric.key,
      'data-x-start': interval.start,
      'data-x-end': interval.end,
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-labelledby': `dota-${series.metric.key}-chart-title dota-${series.metric.key}-chart-description`,
    });
    const title = createSvgElement('title', { id: `dota-${series.metric.key}-chart-title` });
    title.textContent = `Командна перевага за ${series.metric.genitive}`;
    const description = createSvgElement('desc', { id: `dota-${series.metric.key}-chart-description` });
    description.textContent = `Позитивні значення означають перевагу Radiant, від’ємні — Dire, нуль — рівність. Одиниця виміру: ${series.metric.unit}.`;
    svg.append(title, description);

    const yTicks = [yLimit, yLimit / 2, 0, -yLimit / 2, -yLimit];
    yTicks.forEach((value) => {
      const y = yPosition(value);
      svg.append(createSvgElement('line', {
        class: value === 0 ? 'dota-advantage-zero-line' : 'dota-advantage-grid-line',
        x1: margin.left,
        x2: width - margin.right,
        y1: y,
        y2: y,
      }));
      const formattedTick = axisValueFormat.format(value);
      const tickLabel = value > 0 ? `+${formattedTick}` : formattedTick;
      const label = createSvgElement('text', {
        class: 'dota-advantage-tick',
        x: margin.left - 8,
        y: y + 4,
        'text-anchor': 'end',
      });
      label.textContent = tickLabel;
      svg.append(label);
    });

    const axis = createSvgElement('line', {
      class: 'dota-advantage-axis-line',
      x1: margin.left,
      x2: width - margin.right,
      y1: plotBottom,
      y2: plotBottom,
    });
    svg.append(axis);

    for (let tick = 0; tick <= 5; tick += 1) {
      const seconds = interval.start + interval.span * (tick / 5);
      const x = xPosition(seconds);
      svg.append(createSvgElement('line', {
        class: 'dota-advantage-grid-line dota-advantage-x-grid',
        x1: x,
        x2: x,
        y1: margin.top,
        y2: plotBottom,
      }));
      const tickText = minuteFormat.format(seconds / 60);
      const label = createSvgElement('text', {
        class: 'dota-advantage-tick',
        x,
        y: plotBottom + 18,
        'text-anchor': 'middle',
      });
      label.textContent = tickText;
      svg.append(label);
    }

    const xAxisLabel = createSvgElement('text', {
      class: 'dota-advantage-axis-label',
      x: margin.left + plotWidth / 2,
      y: height - 7,
      'text-anchor': 'middle',
    });
    xAxisLabel.textContent = 'Хвилина матчу';
    const yAxisLabel = createSvgElement('text', {
      class: 'dota-advantage-axis-label',
      transform: `translate(15 ${margin.top + plotHeight / 2}) rotate(-90)`,
      'text-anchor': 'middle',
    });
    yAxisLabel.textContent = `Різниця Radiant − Dire, ${series.metric.unit}`;
    svg.append(xAxisLabel, yAxisLabel);

    function addSegment(start, end, sign) {
      const colorClass = sign > 0 ? 'dota-advantage-radiant' : sign < 0 ? 'dota-advantage-dire' : 'dota-advantage-equal';
      svg.append(createSvgElement('line', {
        class: `dota-advantage-segment ${colorClass}`,
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
      }));
    }

    for (let index = 1; index < visiblePoints.length; index += 1) {
      const previous = visiblePoints[index - 1];
      const current = visiblePoints[index];
      if (!previous || !current) continue;

      const first = { x: xPosition(previous.seconds), y: yPosition(previous.value) };
      const second = { x: xPosition(current.seconds), y: yPosition(current.value) };
      const previousSign = Math.sign(previous.value);
      const currentSign = Math.sign(current.value);

      if (previousSign && currentSign && previousSign !== currentSign) {
        const segmentMagnitude = Math.max(Math.abs(previous.value), Math.abs(current.value));
        const firstRatio = Math.abs(previous.value) / segmentMagnitude;
        const secondRatio = Math.abs(current.value) / segmentMagnitude;
        const crossingRatio = firstRatio / (firstRatio + secondRatio);
        const crossing = {
          x: first.x + (second.x - first.x) * crossingRatio,
          y: yPosition(0),
        };
        addSegment(first, crossing, previousSign);
        addSegment(crossing, second, currentSign);
      } else {
        addSegment(first, second, previousSign || currentSign);
      }
    }

    validPoints.forEach((point) => {
      const x = xPosition(point.seconds);
      const y = yPosition(point.value);
      const signClass = point.value > 0
        ? 'dota-advantage-radiant'
        : point.value < 0 ? 'dota-advantage-dire' : 'dota-advantage-equal';
      const hitTarget = createSvgElement('circle', {
        class: 'dota-advantage-hit-target',
        cx: x,
        cy: y,
        r: 10,
        'data-seconds': point.seconds,
        'data-value': point.value,
        'aria-hidden': 'true',
      });
      hitTarget.addEventListener('pointerenter', () => onPointSelect(point));
      hitTarget.addEventListener('click', () => onPointSelect(point));
      svg.append(
        hitTarget,
        createSvgElement('circle', {
          class: `dota-advantage-point ${signClass}`,
          cx: x,
          cy: y,
          r: 3.5,
          'aria-hidden': 'true',
        }),
      );
    });

    const scrollRegion = createElement('div', 'dota-advantage-chart-scroll');
    scrollRegion.tabIndex = 0;
    scrollRegion.setAttribute('role', 'region');
    scrollRegion.setAttribute(
      'aria-label',
      `Графік переваги ${series.metric.genitive}; горизонтально прокручуйте для перегляду.`,
    );
    scrollRegion.append(svg);
    figure.append(scrollRegion);
    container.append(figure);
  }

  function createTimeWindow(duration) {
    const validDuration = isNumber(duration) && duration > 0;
    const minimumWindow = validDuration ? Math.min(60, duration) : 0;
    const maxScale = validDuration
      ? [1, 2, 4].filter((scale) => duration / scale >= minimumWindow).pop()
      : 1;
    let scale = 1;
    let start = 0;
    let focus = 0;
    let expanded = false;

    function width() {
      return validDuration ? Math.max(minimumWindow, duration / scale) : 0;
    }

    function interval() {
      const span = width();
      return { start, end: start + span, span };
    }

    function clampStart(value) {
      return Math.min(Math.max(0, duration - width()), Math.max(0, value));
    }

    function centerOnFocus() {
      start = clampStart(focus - width() / 2);
    }

    return {
      getInterval: interval,
      getState() {
        return {
          scale,
          maxScale,
          expanded,
          start,
          end: start + width(),
          canPanLeft: validDuration && start > 0.001,
          canPanRight: validDuration && start + width() < duration - 0.001,
        };
      },
      setFocus(seconds) {
        if (!isNumber(seconds) || !validDuration) return;
        const current = interval();
        focus = Math.min(current.end, Math.max(current.start, seconds));
      },
      zoomIn() {
        if (scale >= maxScale) return;
        scale *= 2;
        centerOnFocus();
      },
      zoomOut() {
        if (scale <= 1) return;
        scale /= 2;
        centerOnFocus();
      },
      reset() {
        scale = 1;
        start = 0;
        focus = Math.min(duration, Math.max(0, focus));
      },
      pan(direction) {
        if (!validDuration) return;
        start = clampStart(start + direction * width() / 2);
      },
      toggleExpanded() {
        expanded = !expanded;
      },
    };
  }

  function createTimeWindowControls(section, windowState, groupName, onChange) {
    const toolbar = createElement('div', 'dota-time-zoom-panel');
    const actions = [
      {
        action: 'zoom-in',
        label: '+',
        ariaLabel: `Збільшити масштаб часової осі: ${groupName}`,
        invoke: () => windowState.zoomIn(),
      },
      {
        action: 'zoom-out',
        label: '−',
        ariaLabel: `Зменшити масштаб часової осі: ${groupName}`,
        invoke: () => windowState.zoomOut(),
      },
      {
        action: 'reset',
        label: 'Скинути масштаб',
        ariaLabel: `Скинути масштаб часової осі: ${groupName}`,
        invoke: () => windowState.reset(),
      },
      {
        action: 'pan-left',
        label: '←',
        ariaLabel: `Пересунути часовий інтервал ліворуч: ${groupName}`,
        invoke: () => windowState.pan(-1),
      },
      {
        action: 'pan-right',
        label: '→',
        ariaLabel: `Пересунути часовий інтервал праворуч: ${groupName}`,
        invoke: () => windowState.pan(1),
      },
    ];
    const buttons = new Map();
    const buttonGroup = createElement('div', 'dota-time-zoom-actions');
    actions.forEach(({ action, label, ariaLabel, invoke }) => {
      const button = createElement('button', 'dota-time-zoom-button', label);
      button.type = 'button';
      button.setAttribute('aria-label', ariaLabel);
      button.setAttribute('data-action', action);
      button.addEventListener('click', () => {
        invoke();
        onChange();
      });
      buttons.set(action, button);
      buttonGroup.append(button);
    });

    const intervalLabel = createElement('p', 'dota-time-zoom-interval');
    intervalLabel.setAttribute('aria-live', 'polite');
    const expandButton = createElement('button', 'dota-time-expand-button', 'Розгорнути графіки');
    expandButton.type = 'button';
    expandButton.setAttribute('aria-label', `Розгорнути графіки: ${groupName}`);
    expandButton.setAttribute('aria-expanded', 'false');
    expandButton.addEventListener('click', () => {
      windowState.toggleExpanded();
      onChange();
    });
    toolbar.append(buttonGroup, intervalLabel, expandButton);
    section.append(toolbar);

    function refresh() {
      const state = windowState.getState();
      buttons.get('zoom-in').disabled = state.scale >= state.maxScale;
      buttons.get('zoom-out').disabled = state.scale <= 1;
      buttons.get('reset').disabled = state.scale <= 1;
      buttons.get('pan-left').disabled = !state.canPanLeft;
      buttons.get('pan-right').disabled = !state.canPanRight;
      intervalLabel.textContent = `${intervalMinuteFormat.format(state.start / 60)}–${intervalMinuteFormat.format(state.end / 60)} хв · ${state.scale}×`;
      expandButton.textContent = state.expanded ? 'Згорнути' : 'Розгорнути графіки';
      expandButton.setAttribute('aria-label', `${state.expanded ? 'Згорнути' : 'Розгорнути'} графіки: ${groupName}`);
      expandButton.setAttribute('aria-expanded', String(state.expanded));
      section.className = `${section.className.split(' is-expanded')[0]}${state.expanded ? ' is-expanded' : ''}`;
    }

    return { refresh };
  }

  function renderAdvantageSection(match, parent) {
    const section = createElement('section', 'dota-advantage-section');
    section.append(createElement('h3', '', 'Перевага команд за хвилинами'));
    section.append(createElement(
      'p',
      'dota-advantage-intro',
      'Позитивна різниця означає перевагу Radiant, від’ємна — Dire, 0 — рівність.',
    ));

    const duration = match.duration;
    const validDuration = isNumber(duration) && duration > 0;
    const series = createAdvantageSeries(match, validDuration ? duration : NaN);
    const timeWindow = createTimeWindow(duration);
    const charts = createElement('div', 'dota-advantage-charts');
    const sliderId = 'dota-advantage-minute';
    const sliderLabel = createElement('label', 'dota-advantage-slider-label', 'Обрати хвилину матчу');
    sliderLabel.setAttribute('for', sliderId);
    const slider = document.createElement('input');
    slider.className = 'dota-advantage-slider';
    slider.type = 'range';
    slider.id = sliderId;
    slider.min = '0';
    slider.max = String(validDuration ? Math.floor(duration / 60) : 0);
    slider.step = '1';
    slider.setAttribute('aria-describedby', 'dota-advantage-minute-summary');
    const summary = createElement('p', 'dota-advantage-minute-summary');
    summary.id = 'dota-advantage-minute-summary';
    summary.setAttribute('role', 'status');
    summary.setAttribute('aria-live', 'polite');
    summary.setAttribute('aria-atomic', 'true');

    const allPoints = series.flatMap((item) => item.points.filter(Boolean));
    let selectedSeconds = allPoints.length ? allPoints[0].seconds : 0;
    let visibleTimes = [];
    let updateView = () => {};
    const zoomControls = createTimeWindowControls(
      section,
      timeWindow,
      'графіків командної переваги',
      () => updateView(),
    );

    const legend = createElement('ul', 'dota-advantage-legend');
    [
      ['dota-advantage-legend-radiant', 'Radiant — перевага'],
      ['dota-advantage-legend-dire', 'Dire — перевага'],
      ['dota-advantage-legend-equal', 'Рівність'],
    ].forEach(([className, label]) => {
      const item = createElement('li', '');
      item.append(createElement('span', `dota-advantage-legend-mark ${className}`));
      item.append(createElement('span', '', label));
      legend.append(item);
    });

    function selectPoint(point) {
      selectedSeconds = point.seconds;
      timeWindow.setFocus(selectedSeconds);
      updateView();
    }

    updateView = () => {
      const interval = timeWindow.getInterval();
      visibleTimes = Array.from(new Set(allPoints
        .map((point) => point.seconds)
        .filter((seconds) => seconds >= interval.start && seconds <= interval.end)))
        .sort((left, right) => left - right);

      if (visibleTimes.length > 0 && !visibleTimes.includes(selectedSeconds)) {
        const desiredSecond = Math.min(interval.end, Math.max(interval.start, selectedSeconds));
        selectedSeconds = visibleTimes.reduce((closest, seconds) => (
          Math.abs(seconds - desiredSecond) < Math.abs(closest - desiredSecond) ? seconds : closest
        ), visibleTimes[0]);
      } else {
        selectedSeconds = Math.min(interval.end, Math.max(interval.start, selectedSeconds));
      }
      timeWindow.setFocus(selectedSeconds);

      slider.min = '0';
      slider.max = String(Math.max(0, visibleTimes.length - 1));
      slider.disabled = !validDuration || visibleTimes.length === 0;
      const selectedIndex = visibleTimes.indexOf(selectedSeconds);
      if (selectedIndex >= 0) slider.value = String(selectedIndex);
      const pointText = `Хвилина ${minuteFormat.format(selectedSeconds / 60)} (${formatDuration(selectedSeconds)}).`;
      const text = `${pointText} ${formatAdvantagePoint(series[0], selectedSeconds)} ${formatAdvantagePoint(series[1], selectedSeconds)}`;
      summary.textContent = text;
      slider.setAttribute('aria-valuetext', text);

      charts.replaceChildren();
      const state = timeWindow.getState();
      series.forEach((item) => {
        renderAdvantageChart(
          charts,
          item,
          duration,
          selectPoint,
          interval,
          state.expanded,
        );
      });
      zoomControls.refresh();
    };

    slider.addEventListener('input', () => {
      const seconds = visibleTimes[Number(slider.value)];
      if (isNumber(seconds)) selectPoint({ seconds });
    });
    slider.addEventListener('change', () => {
      const seconds = visibleTimes[Number(slider.value)];
      if (isNumber(seconds)) selectPoint({ seconds });
    });
    section.append(
      charts,
      legend,
      createElement('div', 'dota-advantage-slider-control'),
    );
    const sliderControl = section.children[section.children.length - 1];
    sliderControl.append(sliderLabel, slider, summary);
    updateView();
    parent.append(section);
  }

  function createHeroTimelineMetric(player, metric, duration) {
    const times = Array.isArray(player.times) ? player.times : null;
    const values = Array.isArray(player[metric.field]) ? player[metric.field] : null;
    let previousSecond = -1;
    const points = values
      ? values.map((value, index) => {
        const seconds = times && times[index];
        if (
          !isNumber(seconds)
          || seconds < 0
          || seconds > duration
          || seconds <= previousSecond
        ) {
          return null;
        }
        previousSecond = seconds;
        if (!isNumber(value)) return null;
        return { seconds, value };
      })
      : [];

    let statusText;
    if (!times || times.length === 0) {
      statusText = 'немає часових міток';
    } else if (!values) {
      statusText = 'ряд не надано';
    } else if (values.length === 0) {
      statusText = 'порожній ряд';
    } else if (!points.some(Boolean)) {
      statusText = 'немає коректних точок';
    } else if (times.length !== values.length) {
      statusText = `різна довжина часів і ряду (${times.length}/${values.length})`;
    } else {
      statusText = `${points.filter(Boolean).length} точок`;
    }

    return { metric, times, values, points, statusText };
  }

  function renderHeroMetricChart(
    container,
    metric,
    records,
    duration,
    interval,
    selectedSeconds,
    expanded,
    onPointSelect,
  ) {
    const figure = createElement('figure', 'dota-hero-chart');
    figure.append(createElement('figcaption', 'dota-hero-chart-caption', metric.label));

    if (records.length === 0) {
      figure.append(createElement(
        'p',
        'dota-hero-chart-message',
        'Оберіть хоча б одного героя, щоб побачити графік.',
      ));
      container.append(figure);
      return;
    }

    if (!isNumber(duration) || duration <= 0) {
      figure.append(createElement(
        'p',
        'dota-hero-chart-message',
        'Немає коректної тривалості матчу для часової осі.',
      ));
      container.append(figure);
      return;
    }

    const plotted = records
      .map((record) => {
        const series = record.metrics[metric.key];
        return {
          record,
          series,
          points: series.points.map((point) => (
            point && point.seconds >= interval.start && point.seconds <= interval.end ? point : null
          )),
        };
      })
      .filter(({ points }) => points.some(Boolean));
    if (plotted.length === 0) {
      const pointsOutsideWindow = records.some((record) => (
        record.metrics[metric.key].points.some(Boolean)
      ));
      const noTimes = records.every(({ player }) => (
        !Array.isArray(player.times) || player.times.length === 0
      ));
      const noRows = records.every(({ player }) => !Array.isArray(player[metric.field]));
      const emptyRows = records.every(({ player }) => (
        Array.isArray(player[metric.field]) && player[metric.field].length === 0
      ));
      const message = pointsOutsideWindow
        ? 'У видимому інтервалі немає фактичних точок OpenDota.'
        : noTimes
          ? 'OpenDota не надав часові мітки для побудови графіка.'
        : noRows
          ? `OpenDota не надав ряд ${metric.label.toLocaleLowerCase('uk-UA')}.`
          : emptyRows
            ? 'OpenDota повернув порожні ряди.'
            : 'Немає коректних числових точок для побудови графіка.';
      figure.append(createElement('p', 'dota-hero-chart-message', message));
      container.append(figure);
      return;
    }

    const allPoints = plotted.flatMap(({ points }) => points.filter(Boolean));
    let minValue = allPoints.reduce((minimum, point) => Math.min(minimum, point.value), Infinity);
    let maxValue = allPoints.reduce((maximum, point) => Math.max(maximum, point.value), -Infinity);
    if (minValue === maxValue) {
      const padding = Math.abs(minValue) * 0.05 || 1;
      minValue -= padding;
      maxValue += padding;
    } else {
      const padding = (maxValue - minValue) * 0.08;
      minValue -= padding;
      maxValue += padding;
    }

    const width = expanded ? 760 : 560;
    const height = expanded ? 250 : 265;
    const margin = { top: 16, right: 12, bottom: 52, left: 76 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const plotBottom = margin.top + plotHeight;
    const xPosition = (seconds) => (
      margin.left + ((seconds - interval.start) / interval.span) * plotWidth
    );
    const yPosition = (value) => (
      margin.top + ((maxValue - value) / (maxValue - minValue)) * plotHeight
    );
    const svg = createSvgElement('svg', {
      class: 'dota-hero-chart-svg',
      'data-metric': metric.key,
      'data-x-start': interval.start,
      'data-x-end': interval.end,
      'data-y-min': minValue,
      'data-y-max': maxValue,
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': `${metric.label} за фактичними часовими мітками матчу`,
    });
    const title = createSvgElement('title', {});
    title.textContent = metric.label;
    const description = createSvgElement('desc', {});
    description.textContent = `Значення ${metric.unit} за хвилинами; показані лише часові точки, надані OpenDota.`;
    svg.append(title, description);

    for (let tick = 0; tick <= 4; tick += 1) {
      const value = minValue + ((maxValue - minValue) * tick) / 4;
      const y = yPosition(value);
      svg.append(createSvgElement('line', {
        class: 'dota-hero-grid-line',
        x1: margin.left,
        x2: width - margin.right,
        y1: y,
        y2: y,
      }));
      const label = createSvgElement('text', {
        class: 'dota-hero-axis-tick',
        x: margin.left - 8,
        y: y + 4,
        'text-anchor': 'end',
      });
      label.textContent = axisValueFormat.format(value);
      svg.append(label);
    }

    for (let tick = 0; tick <= 5; tick += 1) {
      const seconds = interval.start + interval.span * (tick / 5);
      const x = xPosition(seconds);
      svg.append(createSvgElement('line', {
        class: 'dota-hero-grid-line dota-hero-x-grid',
        x1: x,
        x2: x,
        y1: margin.top,
        y2: plotBottom,
      }));
      const label = createSvgElement('text', {
        class: 'dota-hero-axis-tick',
        x,
        y: plotBottom + 18,
        'text-anchor': tick === 0 ? 'start' : tick === 5 ? 'end' : 'middle',
      });
      label.textContent = minuteFormat.format(seconds / 60);
      svg.append(label);
    }

    const xAxisLabel = createSvgElement('text', {
      class: 'dota-hero-axis-label',
      x: margin.left + plotWidth / 2,
      y: height - 7,
      'text-anchor': 'middle',
    });
    xAxisLabel.textContent = 'Хвилина матчу';
    const yAxisLabel = createSvgElement('text', {
      class: 'dota-hero-axis-label',
      transform: `translate(15 ${margin.top + plotHeight / 2}) rotate(-90)`,
      'text-anchor': 'middle',
    });
    yAxisLabel.textContent = `${metric.label} (${metric.unit})`;
    svg.append(xAxisLabel, yAxisLabel);

    const cursorSeconds = Math.min(interval.end, Math.max(interval.start, selectedSeconds));
    const cursorX = xPosition(cursorSeconds);
    svg.append(createSvgElement('line', {
      class: 'dota-hero-time-cursor',
      x1: cursorX,
      x2: cursorX,
      y1: margin.top,
      y2: plotBottom,
    }));

    plotted.forEach(({ record, points }) => {
      let run = [];
      const appendRun = () => {
        if (run.length > 1) {
          const pathData = run.map((point, index) => (
            `${index === 0 ? 'M' : 'L'}${xPosition(point.seconds)},${yPosition(point.value)}`
          )).join(' ');
          svg.append(createSvgElement('path', {
            class: 'dota-hero-line',
            d: pathData,
            stroke: record.color,
            'data-player-slot': record.slot,
          }));
        }

        run.forEach((point) => {
          const x = xPosition(point.seconds);
          const y = yPosition(point.value);
          const hitTarget = createSvgElement('circle', {
            class: 'dota-hero-hit-target',
            cx: x,
            cy: y,
            r: 9,
            'data-player-slot': record.slot,
            'data-seconds': point.seconds,
            'data-value': point.value,
            'aria-hidden': 'true',
          });
          hitTarget.addEventListener('pointerenter', () => onPointSelect(point.seconds));
          hitTarget.addEventListener('click', () => onPointSelect(point.seconds));
          svg.append(
            hitTarget,
            createSvgElement('circle', {
              class: 'dota-hero-point',
              cx: x,
              cy: y,
              r: 2.8,
              fill: record.color,
              'data-player-slot': record.slot,
              'data-seconds': point.seconds,
              'aria-hidden': 'true',
            }),
          );
        });
        run = [];
      };

      points.forEach((point) => {
        if (point) {
          run.push(point);
        } else {
          appendRun();
        }
      });
      appendRun();
    });

    const scrollRegion = createElement('div', 'dota-hero-chart-scroll');
    scrollRegion.tabIndex = 0;
    scrollRegion.setAttribute('role', 'region');
    scrollRegion.setAttribute('aria-label', `Графік: ${metric.label}; горизонтальна вісь — хвилини матчу.`);
    scrollRegion.append(svg);
    figure.append(scrollRegion);
    container.append(figure);
  }

  function renderHeroStatsSection(match, heroes, parent) {
    const duration = match.duration;
    const validDuration = isNumber(duration) && duration > 0;
    const records = match.players
      .slice()
      .sort((left, right) => left.player_slot - right.player_slot)
      .map((player, index) => ({
        player,
        slot: player.player_slot,
        heroInfo: getHeroInfo(player, heroes),
        team: player.player_slot < 128 ? 'Radiant' : 'Dire',
        color: heroTimelineColors[index % heroTimelineColors.length],
        metrics: Object.fromEntries(heroTimelineMetrics.map((metric) => [
          metric.key,
          createHeroTimelineMetric(player, metric, validDuration ? duration : NaN),
        ])),
      }));
    const section = createElement('section', 'dota-hero-stats-section');
    section.append(createElement('h3', '', 'Показники героїв за хвилинами'));
    section.append(createElement(
      'p',
      'dota-hero-stats-intro',
      'Показані лише значення gold_t та xp_t за фактичними часовими мітками OpenDota; пропущені точки не інтерполюються.',
    ));
    const timeWindow = createTimeWindow(duration);
    const zoomControls = createTimeWindowControls(
      section,
      timeWindow,
      'графіків показників героїв',
      () => renderSelectedHeroState(),
    );
    const initialTimeline = records.flatMap((record) => (
      heroTimelineMetrics.flatMap((metric) => record.metrics[metric.key].points
        .filter(Boolean)
        .map((point) => point.seconds))
    )).sort((left, right) => left - right);
    let selectedSeconds = initialTimeline.length ? initialTimeline[0] : 0;
    let visibleTimes = [];

    const layout = createElement('div', 'dota-hero-stats-layout');
    const filterPanel = createElement('div', 'dota-hero-filter-panel');
    filterPanel.append(createElement('h4', '', 'Герої матчу'));
    const groupButtons = createElement('div', 'dota-hero-filter-actions');
    const filterList = createElement('div', 'dota-hero-filter-list');
    const checkboxes = new Map();
    const selectedSlots = new Set(records.map((record) => record.slot));

    records.forEach((record) => {
      const row = createElement('div', 'dota-hero-filter-row');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = true;
      input.value = String(record.slot);
      input.id = `dota-hero-slot-${record.slot}`;
      input.addEventListener('change', () => {
        if (input.checked) selectedSlots.add(record.slot);
        else selectedSlots.delete(record.slot);
        renderSelectedHeroState();
      });
      checkboxes.set(record.slot, input);

      const label = createElement('label', 'dota-hero-filter-label');
      label.setAttribute('for', input.id);
      label.append(input);
      if (record.heroInfo.iconUrl) {
        const icon = document.createElement('img');
        icon.className = 'dota-hero-icon';
        icon.alt = '';
        icon.width = 32;
        icon.height = 32;
        icon.loading = 'lazy';
        icon.decoding = 'async';
        icon.addEventListener('error', () => {
          icon.hidden = true;
        }, { once: true });
        icon.src = record.heroInfo.iconUrl;
        label.append(icon);
      }
      const identity = createElement('span', 'dota-hero-filter-identity');
      identity.append(
        createElement('span', 'dota-hero-filter-name', record.heroInfo.label),
        createElement('span', 'dota-hero-filter-team', record.team),
      );
      label.append(identity);
      const colorKey = createElement('span', 'dota-hero-color-key');
      colorKey.setAttribute('aria-hidden', 'true');
      colorKey.setAttribute('style', `--hero-line-color: ${record.color}`);
      label.append(colorKey);

      const statuses = heroTimelineMetrics.map((metric) => (
        `${metric.key}: ${record.metrics[metric.key].statusText}`
      )).join(' · ');
      row.append(label, createElement('small', 'dota-hero-data-status', statuses));
      filterList.append(row);
    });

    [
      { label: 'Усі', match: () => true },
      { label: 'Лише Radiant', match: (record) => record.team === 'Radiant' },
      { label: 'Лише Dire', match: (record) => record.team === 'Dire' },
      { label: 'Очистити', match: () => false },
    ].forEach(({ label, match }) => {
      const button = createElement('button', 'dota-hero-filter-button', label);
      button.type = 'button';
      button.addEventListener('click', () => {
        selectedSlots.clear();
        records.forEach((record) => {
          const checked = match(record);
          checkboxes.get(record.slot).checked = checked;
          if (checked) selectedSlots.add(record.slot);
        });
        renderSelectedHeroState();
      });
      groupButtons.append(button);
    });
    filterPanel.append(groupButtons, filterList);

    const graphPanel = createElement('div', 'dota-hero-graph-panel');
    const legend = createElement('ul', 'dota-hero-legend');
    const charts = createElement('div', 'dota-hero-charts');
    const sliderLabel = createElement('label', 'dota-hero-slider-label', 'Обрати хвилину матчу');
    const slider = document.createElement('input');
    slider.className = 'dota-hero-slider';
    slider.type = 'range';
    slider.id = 'dota-hero-minute';
    slider.min = '0';
    slider.max = '0';
    slider.step = '1';
    slider.setAttribute('aria-describedby', 'dota-hero-minute-summary');
    sliderLabel.setAttribute('for', slider.id);
    slider.disabled = true;
    const minuteSummary = createElement('p', 'dota-hero-minute-summary');
    minuteSummary.id = 'dota-hero-minute-summary';
    minuteSummary.setAttribute('role', 'status');
    minuteSummary.setAttribute('aria-live', 'polite');
    minuteSummary.setAttribute('aria-atomic', 'true');
    const valueList = createElement('ul', 'dota-hero-minute-values');
    valueList.setAttribute('aria-live', 'polite');
    valueList.setAttribute('aria-label', 'Точні значення вибраних героїв на поточний час');
    const emptySelectionMessage = createElement(
      'p',
      'dota-hero-empty-selection',
      'Оберіть хоча б одного героя, щоб побудувати графіки.',
    );
    function renderSelectedHeroState() {
      const selectedRecords = records.filter((record) => selectedSlots.has(record.slot));
      emptySelectionMessage.hidden = selectedRecords.length > 0;
      const interval = timeWindow.getInterval();
      visibleTimes = Array.from(new Set(selectedRecords.flatMap((record) => (
        heroTimelineMetrics.flatMap((metric) => record.metrics[metric.key].points
          .filter((point) => point && point.seconds >= interval.start && point.seconds <= interval.end)
          .map((point) => point.seconds))
      )))).sort((left, right) => left - right);
      if (visibleTimes.length > 0 && !visibleTimes.includes(selectedSeconds)) {
        const desiredSecond = Math.min(interval.end, Math.max(interval.start, selectedSeconds));
        selectedSeconds = visibleTimes.reduce((closest, seconds) => (
          Math.abs(seconds - desiredSecond) < Math.abs(closest - desiredSecond) ? seconds : closest
        ), visibleTimes[0]);
      } else {
        selectedSeconds = Math.min(interval.end, Math.max(interval.start, selectedSeconds));
      }
      timeWindow.setFocus(selectedSeconds);
      slider.max = String(Math.max(0, visibleTimes.length - 1));
      slider.disabled = visibleTimes.length === 0;
      const timelineIndex = visibleTimes.indexOf(selectedSeconds);
      if (timelineIndex >= 0) slider.value = String(timelineIndex);

      charts.replaceChildren();
      legend.replaceChildren();
      selectedRecords.forEach((record) => {
        const item = createElement('li', 'dota-hero-legend-item');
        const swatch = createElement('span', 'dota-hero-legend-mark');
        swatch.setAttribute('style', `--hero-line-color: ${record.color}`);
        swatch.setAttribute('aria-hidden', 'true');
        item.append(
          swatch,
          createElement('span', '', `${record.heroInfo.label} · ${record.team}`),
        );
        legend.append(item);
      });

      heroTimelineMetrics.forEach((metric) => {
        renderHeroMetricChart(
          charts,
          metric,
          selectedRecords,
          duration,
          interval,
          selectedSeconds,
          timeWindow.getState().expanded,
          selectHeroTimelinePoint,
        );
      });

      const selectedTimeText = visibleTimes.length
        ? `Хвилина ${minuteFormat.format(selectedSeconds / 60)} (${formatDuration(selectedSeconds)}). Значення наведено лише для фактичних точок.`
        : 'OpenDota не надав коректних часових міток для повзунка.';
      minuteSummary.textContent = selectedTimeText;
      slider.setAttribute('aria-valuetext', selectedTimeText);

      valueList.replaceChildren();
      if (selectedRecords.length === 0) {
        valueList.append(createElement('li', '', 'Виберіть хоча б одного героя, щоб переглянути значення.'));
      } else if (visibleTimes.length === 0) {
        valueList.append(createElement('li', '', 'Немає часових міток для показу значень.'));
      } else {
        selectedRecords.forEach((record) => {
          const valuesText = heroTimelineMetrics.map((metric) => {
            const point = record.metrics[metric.key].points.find(
              (candidate) => candidate && candidate.seconds === selectedSeconds,
            );
            return `${metric.label}: ${point ? `${String(point.value)} ${metric.unit}` : 'немає даних на цю мітку'}`;
          }).join('; ');
          valueList.append(createElement(
            'li',
            '',
            `${record.heroInfo.label} (${record.team}), ${formatDuration(selectedSeconds)} — ${valuesText}.`,
          ));
        });
      }
      zoomControls.refresh();
    }

    function selectHeroTimelinePoint(seconds) {
      selectedSeconds = seconds;
      timeWindow.setFocus(seconds);
      renderSelectedHeroState();
    }

    slider.addEventListener('input', () => {
      const seconds = visibleTimes[Number(slider.value)];
      if (isNumber(seconds)) selectHeroTimelinePoint(seconds);
    });
    slider.addEventListener('change', () => {
      const seconds = visibleTimes[Number(slider.value)];
      if (isNumber(seconds)) selectHeroTimelinePoint(seconds);
    });

    graphPanel.append(legend, charts);
    const sliderControl = createElement('div', 'dota-hero-slider-control');
    sliderControl.append(sliderLabel, slider, minuteSummary, valueList);
    const rightColumn = createElement('div', 'dota-hero-right-column');
    rightColumn.append(graphPanel, sliderControl);
    layout.append(filterPanel, rightColumn);
    section.append(emptySelectionMessage, layout);
    parent.append(section);
    renderSelectedHeroState();
  }

  function createStat(label, value) {
    const item = createElement('div');
    item.append(
      createElement('dt', '', label),
      createElement('dd', '', typeof value === 'string' ? value : formatValue(value)),
    );
    return item;
  }

  function getHeroInfo(player, heroes) {
    if (!Number.isInteger(player.hero_id)) {
      return { label: 'ID героя не надано API', iconUrl: '' };
    }

    const hero = heroes.get(player.hero_id);
    const label = hero && hero.localizedName
      ? hero.localizedName
      : `ID героя ${formatValue(player.hero_id)}`;
    const apiName = hero && typeof hero.apiName === 'string' ? hero.apiName : '';
    const prefix = 'npc_dota_hero_';
    let iconUrl = '';

    if (/^[a-z0-9_]+$/.test(apiName) && apiName.startsWith(prefix)) {
      const shortName = apiName.slice(prefix.length);
      if (shortName) {
        iconUrl = `https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/icons/${shortName}.png`;
      }
    }

    return { label, iconUrl };
  }

  function compareTeamStat(player, teamPlayers, property, label) {
    if (!isNumber(player[property])) return `${label}: немає даних гравця.`;

    const values = teamPlayers
      .map((teammate) => teammate[property])
      .filter(isNumber);
    if (values.length === 0) return `${label}: немає командних даних для порівняння.`;

    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    const difference = player[property] - average;
    const sample = `середнє доступних гравців команди (${values.length}/${teamPlayers.length}) — ${numberFormat.format(average)}`;
    if (Math.abs(difference) < 0.5) {
      return `${label}: ${formatValue(player[property])}, приблизно на рівні ${sample}.`;
    }

    const direction = difference > 0 ? 'вище' : 'нижче';
    const magnitude = average > 0
      ? `${numberFormat.format(Math.abs(difference) / average * 100)}%`
      : numberFormat.format(Math.abs(difference));
    return `${label}: ${formatValue(player[property])}, на ${magnitude} ${direction} за ${sample}.`;
  }

  function renderPlayerAnalysis(container, entry) {
    container.replaceChildren();
    const { player, heroInfo, team, teamPlayers, teamKills } = entry;
    const heading = createElement('h3', '', `Статистичний розбір: ${heroInfo.label}`);
    container.append(heading);

    if (isNumber(player.kills) && isNumber(player.deaths) && isNumber(player.assists)) {
      const kda = (player.kills + player.assists) / Math.max(player.deaths, 1);
      container.append(createElement(
        'p',
        '',
        `KDA = (K+A)/max(D,1): (${formatValue(player.kills)}+${formatValue(player.assists)})/max(${formatValue(player.deaths)},1) = ${ratioFormat.format(kda)}.`,
      ));

      if (isNumber(teamKills) && teamKills > 0) {
        const participation = (player.kills + player.assists) / teamKills * 100;
        container.append(createElement(
          'p',
          '',
          `Участь у вбивствах ${team}: ${ratioFormat.format(participation)}% (${formatValue(player.kills + player.assists)} з ${formatValue(teamKills)} командних убивств).`,
        ));
      } else {
        container.append(createElement('p', '', `Участь у вбивствах ${team}: немає даних про вбивства команди для обчислення.`));
      }
    } else {
      container.append(createElement('p', '', 'KDA та участь у вбивствах не обчислюються: API не надав повні K/D/A.'));
    }

    container.append(
      createElement('p', '', compareTeamStat(player, teamPlayers, 'gold_per_min', 'GPM')),
      createElement('p', '', compareTeamStat(player, teamPlayers, 'xp_per_min', 'XPM')),
      createElement(
        'p',
        'dota-analysis-caveat',
        'Ці показники описують статистику матчу, але самі по собі не доводять якість рішень чи конкретні епізоди.',
      ),
    );
  }

  function renderMatch(match, heroes, matchId) {
    clearResult();

    const winner = match.radiant_win === true
      ? 'Radiant'
      : match.radiant_win === false ? 'Dire' : 'Немає даних';
    const overview = createElement('div', 'dota-match-overview');
    const winnerBlock = createElement('div');
    winnerBlock.append(
      createElement('strong', '', 'Переможець'),
      createElement('p', '', winner),
    );
    const durationBlock = createElement('div');
    durationBlock.append(
      createElement('strong', '', 'Тривалість'),
      createElement('p', '', formatDuration(match.duration)),
    );
    const scoreBlock = createElement('div');
    scoreBlock.append(
      createElement('strong', '', 'Рахунок'),
      createElement(
        'p',
        '',
        `Radiant ${formatValue(match.radiant_score)} — ${formatValue(match.dire_score)} Dire`,
      ),
    );
    overview.append(winnerBlock, durationBlock, scoreBlock);
    result.append(overview);
    renderAdvantageSection(match, result);
    renderHeroStatsSection(match, heroes, result);

    const teamsContainer = createElement('div', 'dota-teams');
    const teamDefinitions = [
      { key: 'Radiant', players: match.players.filter((player) => player.player_slot < 128), score: match.radiant_score },
      { key: 'Dire', players: match.players.filter((player) => player.player_slot >= 128), score: match.dire_score },
    ];
    const entries = [];
    const detail = createElement('section', 'dota-player-detail');
    detail.setAttribute('aria-live', 'polite');
    detail.setAttribute('aria-atomic', 'true');
    detail.setAttribute('aria-label', 'Статистичний розбір гравця');

    teamDefinitions.forEach((teamDefinition) => {
      const teamSection = createElement('section', 'dota-team');
      const heading = createElement(
        'h3',
        '',
        `${teamDefinition.key}${isNumber(teamDefinition.score) ? ` — ${formatValue(teamDefinition.score)}` : ''}`,
      );
      const list = createElement('div', 'dota-player-list');
      teamSection.append(heading, list);

      if (teamDefinition.players.length === 0) {
        list.append(createElement('p', '', 'OpenDota не надав гравців цієї команди.'));
      }

      teamDefinition.players
        .slice()
        .sort((left, right) => left.player_slot - right.player_slot)
        .forEach((player) => {
          const article = createElement('article', 'dota-player');
          const button = createElement('button', 'dota-player-select');
          button.type = 'button';
          button.setAttribute('aria-pressed', 'false');
          const heroInfo = getHeroInfo(player, heroes);
          const identity = createElement('span', 'dota-player-identity');
          if (heroInfo.iconUrl) {
            const icon = document.createElement('img');
            icon.className = 'dota-hero-icon';
            icon.alt = '';
            icon.width = 32;
            icon.height = 32;
            icon.loading = 'lazy';
            icon.decoding = 'async';
            icon.addEventListener('error', () => {
              icon.hidden = true;
            }, { once: true });
            icon.src = heroInfo.iconUrl;
            identity.append(icon);
          }
          identity.append(createElement('span', 'dota-player-hero', heroInfo.label));
          button.append(identity);

          const stats = createElement('dl', 'dota-player-stats');
          stats.append(
            createStat('K / D / A', [player.kills, player.deaths, player.assists].every(isNumber)
              ? `${formatValue(player.kills)} / ${formatValue(player.deaths)} / ${formatValue(player.assists)}`
              : NaN),
            createStat('GPM', player.gold_per_min),
            createStat('XPM', player.xp_per_min),
            createStat('Last hits', player.last_hits),
            createStat('Hero damage', player.hero_damage),
            createStat('Tower damage', player.tower_damage),
          );

          const entry = {
            player,
            heroInfo,
            team: teamDefinition.key,
            teamPlayers: teamDefinition.players,
            teamKills: teamDefinition.score,
            button,
          };
          button.addEventListener('click', () => {
            entries.forEach((playerEntry) => {
              playerEntry.button.setAttribute(
                'aria-pressed',
                String(playerEntry === entry),
              );
            });
            renderPlayerAnalysis(detail, entry);
          });
          entries.push(entry);
          article.append(button, stats);
          list.append(article);
        });

      teamsContainer.append(teamSection);
    });

    result.append(teamsContainer, detail);

    const source = createElement('a', 'dota-source-link', 'Відкрити матч на OpenDota');
    source.href = `https://www.opendota.com/matches/${matchId}`;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    result.append(source);

    let selectedEntry;
    if (matchId === 9099920889) {
      selectedEntry = entries.find((entry) => entry.player.player_slot === 130);
    } else if (matchId === 9100202438) {
      selectedEntry = entries.find((entry) => entry.player.player_slot === 0);
    }
    selectedEntry = selectedEntry || entries[0];
    if (selectedEntry) selectedEntry.button.click();
  }

  function getHeroDirectory(signal, requestNumberForCall, wasTimedOut) {
    return fetch('https://api.opendota.com/api/heroes', { signal })
      .then(async (response) => {
        if (!response.ok) {
          return {
            heroes: new Map(),
            warning: response.status === 429
              ? 'Довідник героїв обмежив запит (429); показано ID героїв.'
              : `Довідник героїв недоступний (HTTP ${response.status}); показано ID героїв.`,
          };
        }

        const payload = await response.json();
        if (!Array.isArray(payload)) {
          return { heroes: new Map(), warning: 'Довідник героїв має неочікуваний формат; показано ID героїв.' };
        }

        const heroes = new Map();
        payload.forEach((hero) => {
          if (
            hero
            && Number.isInteger(hero.id)
            && typeof hero.localized_name === 'string'
            && hero.localized_name.trim()
          ) {
            heroes.set(hero.id, {
              localizedName: hero.localized_name.trim(),
              apiName: hero.name,
            });
          }
        });

        return heroes.size
          ? { heroes, warning: '' }
          : { heroes, warning: 'У довіднику немає назв героїв; показано ID героїв.' };
      })
      .catch((error) => {
        if (requestNumberForCall !== requestNumber) throw error;
        if (signal.aborted && wasTimedOut()) {
          return { heroes: new Map(), warning: 'Довідник героїв не відповів вчасно; показано ID героїв.' };
        }
        if (signal.aborted) throw error;
        return {
          heroes: new Map(),
          warning: 'Не вдалося завантажити довідник героїв; показано ID героїв.',
        };
      });
  }

  function messageForError(error, timedOut) {
    if (timedOut) return 'Запит до OpenDota перевищив час очікування (15 секунд). Спробуйте ще раз.';
    if (error.status === 404) return 'Матч не знайдено в OpenDota (404). Перевірте ID.';
    if (error.status === 429) return 'OpenDota обмежив частоту запитів (429). Спробуйте пізніше.';
    if (error.status) return `OpenDota повернув помилку HTTP ${error.status}.`;
    if (error.message === 'invalid-match-id') return 'OpenDota повернув інший або некоректний ID матчу.';
    if (error.message === 'invalid-players') return 'OpenDota повернув некоректну структуру гравців.';
    if (error.message === 'invalid-match') return 'OpenDota повернув некоректні дані матчу.';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'Немає з’єднання з інтернетом. Перевірте мережу та спробуйте ще раз.';
    }
    if (error.name === 'TypeError') {
      return 'Не вдалося з’єднатися з OpenDota. Перевірте інтернет або доступність API.';
    }
    if (error.name === 'SyntaxError') return 'OpenDota повернув відповідь, яку не вдалося прочитати.';
    return 'Не вдалося отримати дані матчу з OpenDota. Спробуйте пізніше.';
  }

  dotaMatchForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const thisRequest = ++requestNumber;
    if (activeController) activeController.abort();
    activeController = null;
    clearResult();

    const rawId = matchIdInput.value.trim();
    const numericId = Number(rawId);
    if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(numericId) || numericId < 1) {
      matchIdInput.setAttribute('aria-invalid', 'true');
      dotaMatchForm.setAttribute('aria-busy', 'false');
      setStatus('Введіть числовий ID матчу: лише цифри, більше нуля.', 'error');
      return;
    }

    matchIdInput.setAttribute('aria-invalid', 'false');
    const controller = new AbortController();
    activeController = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 15000);

    dotaMatchForm.setAttribute('aria-busy', 'true');
    result.setAttribute('aria-busy', 'true');
    setStatus('Завантажую статистику матчу з OpenDota…', 'loading');

    try {
      const matchResponse = await fetch(
        `https://api.opendota.com/api/matches/${numericId}`,
        { signal: controller.signal },
      );
      if (thisRequest !== requestNumber) return;
      if (!matchResponse.ok) {
        const error = new Error('match-http-error');
        error.status = matchResponse.status;
        throw error;
      }

      const match = validateMatch(await matchResponse.json(), numericId);
      if (thisRequest !== requestNumber) return;

      const directory = await getHeroDirectory(
        controller.signal,
        thisRequest,
        () => timedOut,
      );
      if (thisRequest !== requestNumber) return;

      renderMatch(match, directory.heroes, numericId);
      if (directory.warning) {
        setStatus(`Дані матчу отримано. ${directory.warning}`, 'warning');
      } else {
        setStatus('Статистику матчу та назви героїв отримано з OpenDota.', 'success');
      }
    } catch (error) {
      if (thisRequest !== requestNumber) return;
      if (controller.signal.aborted && !timedOut) return;
      setStatus(messageForError(error, timedOut), 'error');
    } finally {
      window.clearTimeout(timeoutId);
      if (thisRequest === requestNumber) {
        activeController = null;
        dotaMatchForm.setAttribute('aria-busy', 'false');
        result.setAttribute('aria-busy', 'false');
      }
    }
  });
}
