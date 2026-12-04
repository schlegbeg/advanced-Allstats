const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const clientSource = fs.readFileSync(
  path.join(__dirname, '..', 'assets', 'js', 'dota-match.js'),
  'utf8',
);
const matchAnalyzerSource = fs.readFileSync(
  path.join(__dirname, '..', 'assets', 'js', 'match-analyzer.js'),
  'utf8',
);
const pageSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const styleSource = fs.readFileSync(path.join(__dirname, '..', 'css', 'dota-match.css'), 'utf8');

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this._text = '';
  }

  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join('');
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this._text = '';
    this.children = nodes;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name];
  }

  addEventListener(name, callback, options = {}) {
    this.listeners[name] = { callback, once: Boolean(options.once) };
  }

  click() {
    return this.dispatch('click', { target: this });
  }

  dispatch(name, event = { target: this }) {
    const listener = this.listeners[name];
    if (!listener) return undefined;
    if (listener.once) delete this.listeners[name];
    return listener.callback(event);
  }

  requestSubmit() {
    return this.dispatch('submit', { preventDefault() {} });
  }
}

function makeResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

function makeMatch(matchId = 9099920889) {
  const players = [];
  const isSlarkExample = matchId === 9100202438;
  const sampleCount = isSlarkExample ? 51 : 36;
  for (let index = 0; index < 10; index += 1) {
    const playerSlot = index < 5 ? index : index + 123;
    const isTarget = isSlarkExample ? playerSlot === 0 : playerSlot === 130;
    players.push({
      player_slot: playerSlot,
      times: Array.from({ length: sampleCount }, (_, minute) => minute * 60),
      gold_t: Array.from({ length: sampleCount }, (_, minute) => index * 25 + minute * 100),
      xp_t: Array.from({ length: sampleCount }, (_, minute) => index * 50 + minute * 200),
      account_id: isSlarkExample && isTarget ? 1163643591 : undefined,
      personaname: isTarget ? 'шлєґбєґ' : `Player ${playerSlot}`,
      hero_id: isTarget ? (isSlarkExample ? 93 : 44) : 1,
      kills: isTarget ? (isSlarkExample ? 9 : 22) : 3,
      deaths: isTarget ? (isSlarkExample ? 4 : 3) : 4,
      assists: isTarget ? (isSlarkExample ? 17 : 9) : 5,
      gold_per_min: isTarget ? (isSlarkExample ? 500 : 872) : 500 + index * 20,
      xp_per_min: isTarget ? (isSlarkExample ? 700 : 1090) : 600 + index * 20,
      last_hits: isTarget ? 384 : 200,
      hero_damage: isTarget ? 36704 : 10000,
      tower_damage: isTarget ? 17497 : 300,
    });
  }

  return {
    match_id: matchId,
    radiant_win: false,
    radiant_score: isSlarkExample ? 43 : 22,
    dire_score: isSlarkExample ? 44 : 39,
    duration: isSlarkExample ? 3054 : 2125,
    players,
  };
}

function findAll(root, predicate, matches = []) {
  if (predicate(root)) matches.push(root);
  root.children.forEach((child) => findAll(child, predicate, matches));
  return matches;
}

function createHarness(fetchImplementation) {
  const form = new FakeElement('form');
  const matchId = new FakeElement('input');
  matchId.value = '9099920889';
  const status = new FakeElement('p');
  const result = new FakeElement('div');
  const successExample = new FakeElement('button');
  const unsuccessfulExample = new FakeElement('button');
  const elements = {
    '#dota-match-form': form,
    '#dota-match-id': matchId,
    '#dota-match-status': status,
    '#dota-match-result': result,
    '#dota-example-success': successExample,
    '#dota-example-unsuccessful': unsuccessfulExample,
  };
  const timers = new Map();
  let nextTimerId = 0;
  const window = {
    setTimeout(callback) {
      nextTimerId += 1;
      timers.set(nextTimerId, callback);
      return nextTimerId;
    },
    clearTimeout(timerId) {
      timers.delete(timerId);
    },
  };
  const context = {
    document: {
      querySelector: (selector) => elements[selector],
      createElement: (tagName) => new FakeElement(tagName),
      createElementNS: (namespace, tagName) => {
        const element = new FakeElement(tagName);
        element.namespaceURI = namespace;
        return element;
      },
    },
    window,
    fetch: fetchImplementation,
    navigator: { onLine: true },
    AbortController,
  };

  vm.runInNewContext(clientSource, context, { filename: 'dota-match.js' });

  return {
    form,
    matchId,
    status,
    result,
    examples: { success: successExample, unsuccessful: unsuccessfulExample },
    timers,
    async submit(value = matchId.value) {
      matchId.value = value;
      return form.dispatch('submit', { preventDefault() {} });
    },
  };
}

const heroDirectory = [
  { id: 44, localized_name: 'Phantom Assassin', name: 'npc_dota_hero_phantom_assassin' },
  { id: 1, localized_name: 'Anti-Mage', name: 'npc_dota_hero_antimage' },
  { id: 93, localized_name: 'Slark', name: 'npc_dota_hero_slark' },
];

function createMatchHarness(match) {
  return createHarness(async (url) => (
    url.endsWith('/heroes') ? makeResponse(heroDirectory) : makeResponse(match)
  ));
}

function getSvgForMetric(harness, metric) {
  return findAll(
    harness.result,
    (node) => node.tagName === 'svg' && node.getAttribute('data-metric') === metric,
  )[0];
}

function getHeroSvgForMetric(harness, metric) {
  return findAll(
    harness.result,
    (node) => node.tagName === 'svg'
      && node.getAttribute('class') === 'dota-hero-chart-svg'
      && node.getAttribute('data-metric') === metric,
  )[0];
}

function getSection(harness, className) {
  return findAll(harness.result, (node) => node.className === className)[0];
}

function getZoomButton(section, action) {
  return findAll(
    section,
    (node) => node.className === 'dota-time-zoom-button' && node.getAttribute('data-action') === action,
  )[0];
}

function getZoomInterval(section) {
  return findAll(section, (node) => node.className === 'dota-time-zoom-interval')[0].textContent;
}

function assertSvgHasFiniteAttributes(svg, scenario) {
  const attributes = findAll(svg, () => true)
    .flatMap((node) => Object.values(node.attributes))
    .join(' ');
  assert.doesNotMatch(attributes, /NaN|Infinity/, `${scenario}: expected finite SVG attributes; actual: ${attributes}`);
}

test('Fake DOM textContent includes appended nested element text', () => {
  const parent = new FakeElement('div');
  const child = new FakeElement('span');
  const grandchild = new FakeElement('b');
  grandchild.textContent = 'nested';
  child.append(grandchild);
  parent.append(child);

  assert.equal(parent.textContent, 'nested', 'nested append: expected "nested", got "' + parent.textContent + '"');
});

test('Index exposes the analyzer through navigation and accessible form status', () => {
  const menuLinks = pageSource.match(/href="#dota-analysis"/g) || [];
  const analyzer = /<section class="match-analyzer" id="dota-analysis"[\s\S]*?<\/section>/.exec(pageSource);
  assert.ok(pageSource.includes('id="dota-analysis"'), 'section: expected id="dota-analysis"');
  assert.ok(pageSource.includes('id="analysis-form"'), 'legacy CTA anchor: expected id="analysis-form"');
  assert.ok(analyzer, 'combined analyzer: expected one shared outer section');
  assert.ok(analyzer[0].includes('id="analysis-form"'), 'legacy anchor: expected inside the combined analyzer');
  const formTags = analyzer[0].match(/<\/?form\b[^>]*>/g) || [];
  let formDepth = 0;
  let maximumFormDepth = 0;
  formTags.forEach((tag) => {
    formDepth += tag.startsWith('</') ? -1 : 1;
    maximumFormDepth = Math.max(maximumFormDepth, formDepth);
  });
  assert.equal(formTags.length, 4, 'combined analyzer: expected the two existing forms');
  assert.equal(maximumFormDepth, 1, 'combined analyzer: forms must not be nested');
  assert.equal(formDepth, 0, 'combined analyzer: all forms must be closed');
  assert.equal(menuLinks.length, 3, 'navigation: expected desktop, mobile, and calculator links, got ' + menuLinks.length);
  assert.ok(pageSource.includes('<option value="dota2" selected>Dota 2</option>'), 'game selector: Dota 2 should be selected initially');
  assert.ok(pageSource.includes('id="demo-analysis-branch" data-analysis-branch="demo" hidden'), 'demo branch: expected initially hidden');
  assert.ok(pageSource.includes('assets/js/match-analyzer.js'), 'branch switcher: expected script link');
  assert.ok(pageSource.includes('value="9099920889"'), 'form default: expected match ID 9099920889');
  assert.ok(pageSource.includes('Вдалий матч · Phantom Assassin'), 'success example: expected visible Phantom Assassin sample');
  assert.ok(pageSource.includes('Невдалий матч · Slark'), 'unsuccessful example: expected visible Slark sample');
  assert.ok(pageSource.includes('id="dota-example-success"') && pageSource.includes('id="dota-example-unsuccessful"'), 'sample buttons: expected stable button IDs');
  assert.ok(pageSource.includes('id="dota-match-form"'), 'Dota submit: expected existing match form');
  assert.ok(pageSource.includes('id="player-id" name="player-id"'), 'demo form: expected existing player field');
  assert.ok(pageSource.includes('role="status" aria-live="polite"'), 'status: expected accessible live announcement');
  assert.ok(pageSource.includes('css/dota-match.css'), 'stylesheet: expected Dota analyzer CSS link');
  assert.ok(pageSource.includes('assets/js/dota-match.js'), 'script: expected Dota analyzer JavaScript link');
  assert.ok(styleSource.includes('@media (max-width: 34rem)'), 'responsive styles: expected narrow-screen layout');
  assert.ok(styleSource.includes('min-width: 460px'), 'responsive chart: expected readable horizontally scrollable SVG width');
  assert.ok(styleSource.includes('stroke: #00e3ad'), 'Radiant chart color: expected green stroke');
  assert.ok(styleSource.includes('stroke: #ff7777'), 'Dire chart color: expected red stroke');
});

test('Game selector switches visible branches and preserves the Dota result node', () => {
  const gameChoice = new FakeElement('select');
  gameChoice.value = 'dota2';
  const dotaBranch = new FakeElement('div');
  const demoBranch = new FakeElement('div');
  const retainedResult = new FakeElement('div');
  retainedResult.textContent = 'loaded match';
  dotaBranch.append(retainedResult);
  const elements = {
    '#game-choice': gameChoice,
    '#dota-analysis-branch': dotaBranch,
    '#demo-analysis-branch': demoBranch,
  };

  vm.runInNewContext(matchAnalyzerSource, {
    document: { querySelector: (selector) => elements[selector] },
  }, { filename: 'match-analyzer.js' });

  assert.equal(dotaBranch.hidden, false, 'initial game: Dota branch should be visible');
  assert.equal(demoBranch.hidden, true, 'initial game: demo branch should be hidden');

  gameChoice.value = 'cs2';
  gameChoice.dispatch('change');
  assert.equal(dotaBranch.hidden, true, 'CS2 selection: Dota branch should be hidden');
  assert.equal(demoBranch.hidden, false, 'CS2 selection: demo branch should be visible');

  gameChoice.value = 'chess';
  gameChoice.dispatch('change');
  assert.equal(demoBranch.hidden, false, 'chess selection: demo branch should remain visible');

  gameChoice.value = 'dota2';
  gameChoice.dispatch('change');
  assert.equal(dotaBranch.hidden, false, 'return to Dota: Dota branch should be visible');
  assert.equal(demoBranch.hidden, true, 'return to Dota: demo branch should be hidden');
  assert.equal(dotaBranch.children[0].textContent, 'loaded match', 'switching preserves loaded Dota result content');
});

test('Empty and non-numeric match IDs are rejected without fetch', async () => {
  let fetchCalls = 0;
  const harness = createHarness(async () => {
    fetchCalls += 1;
    return makeResponse({});
  });

  await harness.submit('');
  assert.equal(fetchCalls, 0, 'empty ID: expected 0 fetch calls, got ' + fetchCalls);
  assert.equal(harness.matchId.getAttribute('aria-invalid'), 'true', 'empty ID: expected aria-invalid true');

  await harness.submit('12x');
  assert.equal(fetchCalls, 0, 'non-numeric ID: expected 0 fetch calls, got ' + fetchCalls);
  assert.equal(harness.status.getAttribute('data-state'), 'error', 'non-numeric ID: expected error state');
});

test('Mock OpenDota payload renders match fields and player calculations', async () => {
  const calls = [];
  const harness = createHarness(async (url) => {
    calls.push(url);
    return url.endsWith('/heroes')
      ? makeResponse(heroDirectory)
      : makeResponse(makeMatch());
  });

  await harness.submit('9099920889');
  const text = harness.result.textContent;
  const compactText = text.replace(/[\s\u00a0]/g, '');

  assert.ok(calls.includes('https://api.opendota.com/api/matches/9099920889'), 'match endpoint: expected OpenDota match URL; actual calls: ' + calls.join(', '));
  assert.ok(calls.includes('https://api.opendota.com/api/heroes'), 'hero endpoint: expected OpenDota heroes URL; actual calls: ' + calls.join(', '));
  assert.ok(text.includes('Dire'), 'winner: expected Dire; actual result text: ' + text);
  assert.ok(text.includes('Radiant 22'), 'score: expected Radiant 22; actual result text: ' + text);
  assert.ok(text.includes('39 Dire'), 'score: expected 39 Dire; actual result text: ' + text);
  assert.ok(text.includes('35:25'), 'duration: expected 35:25; actual result text: ' + text);
  assert.ok(text.includes('Phantom Assassin'), 'hero lookup: expected Phantom Assassin; actual result text: ' + text);
  assert.ok(text.includes('Anti-Mage'), 'hero lookup: expected Anti-Mage; actual result text: ' + text);
  assert.ok(text.includes('K / D / A22 / 3 / 9'), 'player K/D/A: expected 22 / 3 / 9; actual result text: ' + text);
  assert.ok(compactText.includes('872'), 'GPM: expected 872; actual result text: ' + text);
  assert.ok(compactText.includes('1090'), 'XPM: expected 1090; actual result text: ' + text);
  assert.ok(compactText.includes('384'), 'last hits: expected 384; actual result text: ' + text);
  assert.ok(compactText.includes('36704'), 'hero damage: expected 36704; actual result text: ' + text);
  assert.ok(compactText.includes('17497'), 'tower damage: expected 17497; actual result text: ' + text);
  assert.ok(text.includes('10,33'), 'KDA formula: expected 10,33; actual result text: ' + text);
  assert.ok(text.includes('79,49%'), 'kill participation: expected 79,49%; actual result text: ' + text);
  assert.ok(text.includes('GPM: 872'), 'team GPM comparison: expected player value; actual result text: ' + text);
  assert.ok(text.includes('XPM: 1 090'), 'team XPM comparison: expected player value; actual result text: ' + text);
  assert.equal(text.includes('Аналіз за статистикою OpenDota; для розбору рішень потрібен реплей.'), false, 'removed replay footer: expected exact footer text absent; actual result text: ' + text);
  const heroIcon = findAll(harness.result, (node) => node.tagName === 'img' && node.src.endsWith('/phantom_assassin.png'))[0];
  assert.ok(heroIcon, 'hero icon: expected Phantom Assassin minimap icon; actual image URLs: ' + findAll(harness.result, (node) => node.tagName === 'img').map((node) => node.src).join(', '));
  assert.equal(
    heroIcon.src,
    'https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/icons/phantom_assassin.png',
    'hero icon source: expected verified Valve Steam CDN path',
  );
  assert.equal(heroIcon.alt, '', 'hero icon: expected empty alt beside visible hero name');
  assert.equal(heroIcon.width, 32, 'hero icon: expected 32px width');
  assert.equal(heroIcon.height, 32, 'hero icon: expected 32px height');
  assert.equal(heroIcon.loading, 'lazy', 'hero icon: expected lazy loading below the first screen');
  assert.equal(heroIcon.decoding, 'async', 'hero icon: expected asynchronous image decoding');
  assert.equal(
    findAll(harness.result, (node) => node.tagName === 'a')[0].href,
    'https://www.opendota.com/matches/9099920889',
    'source link: expected OpenDota match URL',
  );
  const pressedButtons = findAll(
    harness.result,
    (node) => node.className === 'dota-player-select' && node.getAttribute('aria-pressed') === 'true',
  );
  assert.equal(pressedButtons.length, 1, 'default target selection: expected exactly one selected player');
  assert.ok(pressedButtons[0].textContent.includes('Phantom Assassin'), 'default target selection: expected hero Phantom Assassin; actual selected text: ' + pressedButtons[0].textContent);
  const detail = findAll(harness.result, (node) => node.className === 'dota-player-detail')[0];
  assert.ok(detail.textContent.includes('Статистичний розбір: Phantom Assassin'), 'detail heading: expected hero name only; actual detail: ' + detail.textContent);
});

test('Hero timeline starts with ten colored series and native checked filters', async () => {
  const match = makeMatch();
  match.duration = 120;
  match.players.forEach((player, index) => {
    player.times = [0, 60, 120];
    player.gold_t = [index * 100, index * 100 + 100, index * 100 + 200];
    player.xp_t = [index * 200, index * 200 + 200, index * 200 + 400];
  });
  const harness = createMatchHarness(match);
  await harness.submit();

  const goldSvg = getHeroSvgForMetric(harness, 'gold_t');
  const xpSvg = getHeroSvgForMetric(harness, 'xp_t');
  assert.ok(goldSvg, 'hero gold chart: expected SVG for gold_t');
  assert.ok(xpSvg, 'hero XP chart: expected SVG for xp_t');
  assert.equal(
    findAll(goldSvg, (node) => node.getAttribute('class') === 'dota-hero-line').length,
    10,
    'hero gold lines: expected ten initial series',
  );
  assert.equal(
    findAll(xpSvg, (node) => node.getAttribute('class') === 'dota-hero-line').length,
    10,
    'hero XP lines: expected ten initial series',
  );
  const checkboxes = findAll(harness.result, (node) => node.tagName === 'input' && node.type === 'checkbox');
  assert.equal(checkboxes.length, 10, 'hero filters: expected ten native checkboxes');
  assert.equal(new Set(checkboxes.map((checkbox) => checkbox.id)).size, 10, 'duplicate hero names: expected checkbox identity to use unique player slots');
  assert.ok(checkboxes.every((checkbox) => checkbox.checked), 'initial selection: expected every hero checked');
  assert.equal(new Set(findAll(goldSvg, (node) => node.getAttribute('class') === 'dota-hero-line').map((line) => line.getAttribute('stroke'))).size, 10, 'hero line colors: expected ten distinct colors');
  assert.ok(harness.result.textContent.includes('Накопичене золото'), 'gold label: expected exact accumulated-gold label');
  assert.ok(harness.result.textContent.includes('Накопичений досвід'), 'XP label: expected accumulated-XP chart');
  assert.equal(findAll(harness.result, (node) => node.className === 'dota-hero-legend-item').length, 10, 'hero legend: expected all ten selected heroes');
  const filterRows = findAll(harness.result, (node) => node.className === 'dota-hero-filter-row');
  assert.equal(
    filterRows.filter((row) => findAll(row, (node) => node.tagName === 'img' && node.className === 'dota-hero-icon').length === 1).length,
    10,
    'hero filter icons: expected one icon per hero entry',
  );
  assert.equal(harness.result.textContent.includes('net worth'), false, 'gold metric: expected no net-worth label');
});

test('Hero checkboxes and group controls filter both charts and legend', async () => {
  const harness = createMatchHarness(makeMatch());
  await harness.submit();
  const buttons = findAll(harness.result, (node) => node.className === 'dota-hero-filter-button');
  const button = (label) => buttons.find((item) => item.textContent === label);
  const checkboxes = findAll(harness.result, (node) => node.tagName === 'input' && node.type === 'checkbox');
  const lineCount = (metric) => findAll(
    getHeroSvgForMetric(harness, metric),
    (node) => node.getAttribute('class') === 'dota-hero-line',
  ).length;

  button('Лише Radiant').click();
  assert.equal(lineCount('gold_t'), 5, 'Radiant filter gold: expected five lines');
  assert.equal(lineCount('xp_t'), 5, 'Radiant filter XP: expected five lines');
  assert.ok(checkboxes.slice(0, 5).every((item) => item.checked), 'Radiant filter: expected Radiant slots checked');
  assert.ok(checkboxes.slice(5).every((item) => !item.checked), 'Radiant filter: expected Dire slots unchecked');
  assert.equal(findAll(harness.result, (node) => node.className === 'dota-hero-legend-item').length, 5, 'Radiant filter legend: expected five entries');

  checkboxes[0].checked = false;
  checkboxes[0].dispatch('change');
  assert.equal(lineCount('gold_t'), 4, 'checkbox gold filter: expected four Radiant lines');
  assert.equal(lineCount('xp_t'), 4, 'checkbox XP filter: expected four Radiant lines');
  assert.equal(findAll(harness.result, (node) => node.className === 'dota-hero-legend-item').length, 4, 'checkbox legend filter: expected four entries');

  button('Лише Dire').click();
  assert.equal(lineCount('gold_t'), 5, 'Dire filter gold: expected five lines');
  assert.equal(lineCount('xp_t'), 5, 'Dire filter XP: expected five lines');
  assert.ok(checkboxes.slice(0, 5).every((item) => !item.checked), 'Dire filter: expected Radiant slots unchecked');
  assert.ok(checkboxes.slice(5).every((item) => item.checked), 'Dire filter: expected Dire slots checked');

  button('Очистити').click();
  assert.equal(getHeroSvgForMetric(harness, 'gold_t'), undefined, 'empty selection gold: expected no fabricated chart');
  assert.equal(getHeroSvgForMetric(harness, 'xp_t'), undefined, 'empty selection XP: expected no fabricated chart');
  assert.equal(findAll(harness.result, (node) => node.className === 'dota-hero-legend-item').length, 0, 'empty selection legend: expected no entries');
  const emptyMessage = findAll(harness.result, (node) => node.className === 'dota-hero-empty-selection')[0];
  assert.equal(emptyMessage.hidden, false, 'empty selection state: expected visible instruction');
  assert.ok(harness.result.textContent.includes('Виберіть хоча б одного героя'), 'empty accessible values: expected selection guidance');

  button('Усі').click();
  assert.equal(lineCount('gold_t'), 10, 'all filter gold: expected ten lines restored');
  assert.equal(lineCount('xp_t'), 10, 'all filter XP: expected ten lines restored');
  assert.equal(emptyMessage.hidden, true, 'restored selection: expected empty-state prompt hidden');
});

test('Hero timeline uses exact per-player timestamps and exposes selected values accessibly', async () => {
  const match = makeMatch();
  match.duration = 90;
  match.players.forEach((player) => {
    player.times = [0, 60, 90];
    player.gold_t = [10, 20, 30];
    player.xp_t = [100, 200, 300];
  });
  const target = match.players.find((player) => player.player_slot === 130);
  target.times = [0, 30, 90];
  target.gold_t = [50, 80, 170];
  target.xp_t = [150, 250, 450];
  const harness = createMatchHarness(match);
  await harness.submit();

  const goldSvg = getHeroSvgForMetric(harness, 'gold_t');
  const targetPoint = findAll(
    goldSvg,
    (node) => node.getAttribute('class') === 'dota-hero-hit-target'
      && node.getAttribute('data-player-slot') === '130'
      && node.getAttribute('data-seconds') === '30',
  )[0];
  assert.ok(targetPoint, 'exact time point: expected target slot 130 at 30 seconds');
  assert.equal(targetPoint.getAttribute('data-value'), '80', 'exact gold point: expected API value 80');
  targetPoint.dispatch('pointerenter');

  const slider = findAll(harness.result, (node) => node.className === 'dota-hero-slider')[0];
  const summary = findAll(harness.result, (node) => node.className === 'dota-hero-minute-summary')[0];
  const values = findAll(harness.result, (node) => node.className === 'dota-hero-minute-values')[0];
  assert.equal(slider.value, '1', 'time cursor: expected union timestamp index 1 for 30 seconds');
  assert.ok(summary.textContent.includes('Хвилина 0,5 (0:30)'), 'time summary: expected exact half-minute; actual: ' + summary.textContent);
  assert.ok(values.textContent.includes('Phantom Assassin (Dire), 0:30'), 'accessible value list: expected hero and exact timestamp; actual: ' + values.textContent);
  assert.ok(values.textContent.includes('Накопичене золото: 80 золота'), 'accessible gold: expected exact gold_t value; actual: ' + values.textContent);
  assert.ok(values.textContent.includes('Накопичений досвід: 250 досвіду'), 'accessible XP: expected exact xp_t value; actual: ' + values.textContent);
  assert.ok(values.textContent.includes('немає даних на цю мітку'), 'no interpolation: expected no value for other players at 30 seconds');
  assert.equal(slider.getAttribute('aria-valuetext'), summary.textContent, 'accessible slider: expected exact current time in aria-valuetext');
});

test('Hero timelines break missing samples and report mismatched lengths or missing times', async () => {
  const match = makeMatch();
  match.duration = 180;
  match.players.forEach((player) => {
    player.times = [0, 60, 120, 180];
    player.gold_t = [10, 20, 30, 40];
    player.xp_t = [100, 200, 300, 400];
  });
  const target = match.players.find((player) => player.player_slot === 130);
  target.gold_t = [100, null, 300, 400];
  target.xp_t = [10, 20];
  match.players.find((player) => player.player_slot === 128).xp_t[2] = NaN;
  delete match.players.find((player) => player.player_slot === 0).times;
  const harness = createMatchHarness(match);
  await harness.submit();

  const goldSvg = getHeroSvgForMetric(harness, 'gold_t');
  const targetLines = findAll(
    goldSvg,
    (node) => node.getAttribute('class') === 'dota-hero-line' && node.getAttribute('data-player-slot') === '130',
  );
  assert.equal(targetLines.length, 1, 'gold missing sample: expected only the contiguous post-gap segment');
  assert.equal((targetLines[0].getAttribute('d').match(/[ML]/g) || []).length, 2, 'gold gap: expected no line bridging across null');
  const xpSvg = getHeroSvgForMetric(harness, 'xp_t');
  assert.equal(
    findAll(xpSvg, (node) => node.getAttribute('class') === 'dota-hero-line' && node.getAttribute('data-player-slot') === '130').length,
    1,
    'short XP series: expected only matched value/time pairs',
  );
  const targetStatus = findAll(harness.result, (node) => node.className === 'dota-hero-filter-row')
    .find((row) => row.textContent.includes('Phantom Assassin'));
  assert.ok(targetStatus.textContent.includes('різна довжина часів і ряду (4/2)'), 'mismatched lengths: expected visible warning; actual: ' + targetStatus.textContent);
  const missingTimesStatus = findAll(harness.result, (node) => node.className === 'dota-hero-filter-row')
    .find((row) => row.textContent.includes('Anti-Mage'));
  assert.ok(missingTimesStatus.textContent.includes('немає часових міток'), 'missing player.times: expected explicit warning; actual: ' + missingTimesStatus.textContent);
  assert.equal(findAll(goldSvg, (node) => node.getAttribute('class') === 'dota-hero-line' && node.getAttribute('data-player-slot') === '0').length, 0, 'missing player.times: expected no fabricated line for slot 0');
  assert.doesNotMatch(harness.result.textContent, /NaN|Infinity/, 'invalid API samples: expected no NaN/Infinity user-facing text');
  assertSvgHasFiniteAttributes(goldSvg, 'hero gold with missing samples');
  assertSvgHasFiniteAttributes(xpSvg, 'hero XP with mismatched lengths');
});

test('Hero timeline handles missing, empty, single-point and all-zero data', async (t) => {
  await t.test('No player time arrays show messages and disable the minute slider', async () => {
    const match = makeMatch();
    match.players.forEach((player) => {
      delete player.times;
    });
    const harness = createMatchHarness(match);
    await harness.submit();

    assert.equal(getHeroSvgForMetric(harness, 'gold_t'), undefined, 'no times gold: expected no plotted SVG');
    assert.equal(getHeroSvgForMetric(harness, 'xp_t'), undefined, 'no times XP: expected no plotted SVG');
    assert.ok(harness.result.textContent.includes('OpenDota не надав часові мітки'), 'no times: expected honest message');
    const slider = findAll(harness.result, (node) => node.className === 'dota-hero-slider')[0];
    assert.equal(slider.disabled, true, 'no times: expected disabled slider');
  });

  await t.test('A missing gold row leaves the available XP chart visible', async () => {
    const match = makeMatch();
    match.players.forEach((player) => {
      delete player.gold_t;
    });
    const harness = createMatchHarness(match);
    await harness.submit();

    assert.equal(getHeroSvgForMetric(harness, 'gold_t'), undefined, 'missing gold_t: expected no fabricated chart');
    assert.ok(getHeroSvgForMetric(harness, 'xp_t'), 'available xp_t: expected its chart to remain visible');
    assert.ok(harness.result.textContent.includes('OpenDota не надав ряд накопичене золото'), 'missing gold_t: expected explicit message');
  });

  await t.test('Single-point series render markers without invented line segments', async () => {
    const match = makeMatch();
    match.duration = 60;
    match.players.forEach((player) => {
      player.times = [0];
      player.gold_t = [0];
      player.xp_t = [0];
    });
    const harness = createMatchHarness(match);
    await harness.submit();

    for (const metric of ['gold_t', 'xp_t']) {
      const svg = getHeroSvgForMetric(harness, metric);
      assert.equal(findAll(svg, (node) => node.getAttribute('class') === 'dota-hero-point').length, 10, `${metric} single point: expected ten actual markers`);
      assert.equal(findAll(svg, (node) => node.getAttribute('class') === 'dota-hero-line').length, 0, `${metric} single point: expected no fabricated segments`);
      assertSvgHasFiniteAttributes(svg, `${metric} single point`);
    }
  });

  await t.test('All-zero series remain visible with finite scale values', async () => {
    const match = makeMatch();
    match.duration = 60;
    match.players.forEach((player) => {
      player.times = [0, 60];
      player.gold_t = [0, 0];
      player.xp_t = [0, 0];
    });
    const harness = createMatchHarness(match);
    await harness.submit();

    for (const metric of ['gold_t', 'xp_t']) {
      const svg = getHeroSvgForMetric(harness, metric);
      assert.equal(findAll(svg, (node) => node.getAttribute('class') === 'dota-hero-line').length, 10, `${metric} zeros: expected ten real flat series`);
      assertSvgHasFiniteAttributes(svg, `${metric} all-zero scale`);
    }
  });
});

test('Unselected heroes do not affect either hero chart scale', async () => {
  const match = makeMatch();
  match.duration = 60;
  match.players.forEach((player) => {
    player.times = [0, 60];
    player.gold_t = player.player_slot < 128 ? [10, 20] : [10000, 20000];
    player.xp_t = player.player_slot < 128 ? [100, 200] : [100000, 200000];
  });
  const harness = createMatchHarness(match);
  await harness.submit();
  const initialGoldMax = Number(getHeroSvgForMetric(harness, 'gold_t').getAttribute('data-y-max'));
  const initialXpMax = Number(getHeroSvgForMetric(harness, 'xp_t').getAttribute('data-y-max'));
  const checkboxes = findAll(harness.result, (node) => node.tagName === 'input' && node.type === 'checkbox');
  findAll(harness.result, (node) => node.className === 'dota-hero-filter-button')
    .find((button) => button.textContent === 'Очистити')
    .click();
  checkboxes[0].checked = true;
  checkboxes[0].dispatch('change');

  const filteredGold = getHeroSvgForMetric(harness, 'gold_t');
  const filteredXp = getHeroSvgForMetric(harness, 'xp_t');
  assert.equal(findAll(filteredGold, (node) => node.getAttribute('class') === 'dota-hero-line').length, 1, 'scale filter gold: expected only selected line');
  assert.equal(findAll(filteredXp, (node) => node.getAttribute('class') === 'dota-hero-line').length, 1, 'scale filter XP: expected only selected line');
  assert.ok(Number(filteredGold.getAttribute('data-y-max')) < initialGoldMax, 'gold scale: expected excluded heroes not to affect max');
  assert.ok(Number(filteredXp.getAttribute('data-y-max')) < initialXpMax, 'XP scale: expected excluded heroes not to affect max');
});

test('Changing the match resets hero selection without duplicate filter handlers', async () => {
  const harness = createHarness(async (url) => {
    if (url.endsWith('/heroes')) return makeResponse(heroDirectory);
    return makeResponse(makeMatch(Number(url.split('/').pop())));
  });
  await harness.submit('9099920889');
  let checkboxes = findAll(harness.result, (node) => node.tagName === 'input' && node.type === 'checkbox');
  checkboxes[0].checked = false;
  checkboxes[0].dispatch('change');
  assert.equal(findAll(getHeroSvgForMetric(harness, 'gold_t'), (node) => node.getAttribute('class') === 'dota-hero-line').length, 9, 'first match filter: expected one removed line');

  await harness.submit('9100202438');
  checkboxes = findAll(harness.result, (node) => node.tagName === 'input' && node.type === 'checkbox');
  assert.equal(checkboxes.length, 10, 'new match controls: expected ten new checkbox inputs');
  assert.ok(checkboxes.every((checkbox) => checkbox.checked), 'new match reset: expected all heroes selected');
  checkboxes[0].checked = false;
  checkboxes[0].dispatch('change');
  assert.equal(findAll(getHeroSvgForMetric(harness, 'gold_t'), (node) => node.getAttribute('class') === 'dota-hero-line').length, 9, 'new match handler: expected exactly one series removed');
  assert.equal(findAll(getHeroSvgForMetric(harness, 'xp_t'), (node) => node.getAttribute('class') === 'dota-hero-line').length, 9, 'new match handler: expected a single synchronized update');
});

test('Example buttons fetch both sample IDs and select their designated hero slots', async () => {
  const calls = [];
  const harness = createHarness(async (url) => {
    calls.push(url);
    if (url.endsWith('/heroes')) return makeResponse(heroDirectory);
    const matchId = Number(url.split('/').pop());
    return makeResponse(makeMatch(matchId));
  });

  await harness.examples.success.click();
  assert.equal(harness.matchId.value, '9099920889', 'successful sample ID: expected 9099920889, got ' + harness.matchId.value);
  assert.ok(calls.includes('https://api.opendota.com/api/matches/9099920889'), 'successful sample submit: expected real API fetch; calls: ' + calls.join(', '));
  assert.equal(harness.examples.success.getAttribute('aria-pressed'), 'true', 'successful sample active state: expected aria-pressed true');
  assert.equal(harness.examples.unsuccessful.getAttribute('aria-pressed'), 'false', 'other sample active state: expected aria-pressed false');
  let selected = findAll(harness.result, (node) => node.className === 'dota-player-select' && node.getAttribute('aria-pressed') === 'true');
  assert.equal(selected.length, 1, 'successful sample selection: expected exactly one selected player');
  assert.ok(selected[0].textContent.includes('Phantom Assassin'), 'successful sample slot 130: expected Phantom Assassin; actual: ' + selected[0].textContent);

  await harness.examples.unsuccessful.click();
  assert.equal(harness.matchId.value, '9100202438', 'unsuccessful sample ID: expected 9100202438, got ' + harness.matchId.value);
  assert.ok(calls.includes('https://api.opendota.com/api/matches/9100202438'), 'unsuccessful sample submit: expected real API fetch; calls: ' + calls.join(', '));
  assert.equal(harness.examples.success.getAttribute('aria-pressed'), 'false', 'previous sample active state: expected aria-pressed false');
  assert.equal(harness.examples.unsuccessful.getAttribute('aria-pressed'), 'true', 'unsuccessful sample active state: expected aria-pressed true');
  selected = findAll(harness.result, (node) => node.className === 'dota-player-select' && node.getAttribute('aria-pressed') === 'true');
  assert.equal(selected.length, 1, 'unsuccessful sample selection: expected exactly one selected player');
  assert.ok(selected[0].textContent.includes('Slark'), 'unsuccessful sample slot 0: expected Slark; actual: ' + selected[0].textContent);
  assert.ok(harness.result.textContent.includes('K / D / A9 / 4 / 17'), 'Slark sample stats: expected K/D/A 9/4/17 from fetched payload; actual: ' + harness.result.textContent);
  assert.equal(harness.result.textContent.includes('1163643591'), false, 'account ID privacy: expected account ID absent from result');

  harness.matchId.value = '123';
  harness.matchId.dispatch('input');
  assert.equal(harness.examples.success.getAttribute('aria-pressed'), 'false', 'manual ID input: expected successful sample inactive');
  assert.equal(harness.examples.unsuccessful.getAttribute('aria-pressed'), 'false', 'manual ID input: expected unsuccessful sample inactive');
});

test('Rapid sample switching keeps the newest OpenDota response', async () => {
  let resolveFirstMatch;
  const harness = createHarness((url) => {
    if (url.endsWith('/heroes')) return Promise.resolve(makeResponse(heroDirectory));
    if (url.endsWith('/matches/9099920889')) {
      return new Promise((resolve) => {
        resolveFirstMatch = resolve;
      });
    }
    return Promise.resolve(makeResponse(makeMatch(9100202438)));
  });

  const firstRequest = harness.examples.success.click();
  const secondRequest = harness.examples.unsuccessful.click();
  await secondRequest;
  resolveFirstMatch(makeResponse(makeMatch(9099920889)));
  await firstRequest;

  assert.equal(
    findAll(harness.result, (node) => node.tagName === 'a')[0].href,
    'https://www.opendota.com/matches/9100202438',
    'rapid sample switch: expected newest match result to remain rendered',
  );
  const selected = findAll(harness.result, (node) => node.className === 'dota-player-select' && node.getAttribute('aria-pressed') === 'true');
  assert.equal(selected.length, 1, 'rapid sample switch: expected one selected player');
  assert.ok(selected[0].textContent.includes('Slark'), 'rapid sample switch: expected latest sample selected hero Slark');
});

test('Time zoom synchronizes team axes, slider timestamps, pan and boundary states', async () => {
  const match = makeMatch();
  match.duration = 600;
  match.players.forEach((player, index) => {
    player.times = Array.from({ length: 11 }, (_, minute) => minute * 60);
    player.gold_t = Array.from({ length: 11 }, (_, minute) => minute * 100 + index);
    player.xp_t = Array.from({ length: 11 }, (_, minute) => minute * 200 + index);
  });
  match.radiant_gold_adv = Array.from({ length: 11 }, (_, minute) => minute * 100);
  match.radiant_xp_adv = Array.from({ length: 11 }, (_, minute) => minute * 250);
  const harness = createMatchHarness(match);
  await harness.submit();

  const section = getSection(harness, 'dota-advantage-section');
  const slider = findAll(section, (node) => node.className === 'dota-advantage-slider')[0];
  assert.equal(getZoomInterval(section), '0–10 хв · 1×', 'initial team interval: expected full match at 1x');
  slider.value = '5';
  slider.dispatch('input');
  assert.ok(findAll(section, (node) => node.className === 'dota-advantage-minute-summary')[0].textContent.includes('Хвилина 5'), 'minute selection: expected actual minute 5 before zoom');

  getZoomButton(section, 'zoom-in').click();
  assert.equal(getZoomInterval(section), '2,5–7,5 хв · 2×', '2x team zoom: expected window centered on minute 5');
  for (const metric of ['gold', 'xp']) {
    const svg = getSvgForMetric(harness, metric);
    assert.equal(Number(svg.getAttribute('data-x-start')), 150, `${metric} x-axis: expected 150-second start`);
    assert.equal(Number(svg.getAttribute('data-x-end')), 450, `${metric} x-axis: expected 450-second end`);
    const samples = findAll(svg, (node) => node.getAttribute('class') === 'dota-advantage-hit-target');
    assert.ok(samples.every((sample) => Number(sample.getAttribute('data-seconds')) >= 150 && Number(sample.getAttribute('data-seconds')) <= 450), `${metric} zoom: expected only points within visible interval`);
  }
  assert.equal(slider.max, '4', 'zoomed slider: expected only five actual in-window timestamps');
  assert.equal(slider.value, '2', 'zoomed slider: expected current minute 5 to remain selected');
  const goldSvg = getSvgForMetric(harness, 'gold');
  assert.ok(goldSvg.textContent.includes('2,5'), 'zoomed X axis: expected new start tick at 2.5 minutes');
  assert.ok(goldSvg.textContent.includes('7,5'), 'zoomed X axis: expected new end tick at 7.5 minutes');
  const hoveredPoint = findAll(
    goldSvg,
    (node) => node.getAttribute('class') === 'dota-advantage-hit-target'
      && node.getAttribute('data-seconds') === '360',
  )[0];
  hoveredPoint.dispatch('pointerenter');
  assert.equal(slider.value, '3', 'zoomed hover: expected cursor to follow minute 6 timestamp');
  assert.ok(findAll(section, (node) => node.className === 'dota-advantage-minute-summary')[0].textContent.includes('Хвилина 6'), 'zoomed hover summary: expected exact minute 6');
  slider.value = '2';
  slider.dispatch('input');
  assert.ok(findAll(section, (node) => node.className === 'dota-advantage-minute-summary')[0].textContent.includes('Хвилина 5'), 'zoomed slider: expected selectable minute 5 in visible range');

  getZoomButton(section, 'zoom-in').click();
  assert.equal(getZoomInterval(section), '3,75–6,25 хв · 4×', '4x team zoom: expected narrower interval centered on minute 5');
  assert.equal(slider.value, '1', '4x slider: expected minute 5 at second index in visible timestamps');
  assert.equal(getZoomButton(section, 'zoom-in').disabled, true, 'maximum zoom: expected plus disabled at 4x');
  assert.equal(getZoomButton(section, 'zoom-out').disabled, false, '4x zoom: expected minus enabled');
  assert.equal(getZoomButton(section, 'reset').disabled, false, '4x zoom: expected reset enabled');
  for (const metric of ['gold', 'xp']) {
    const svg = getSvgForMetric(harness, metric);
    assert.equal(Number(svg.getAttribute('data-x-start')), 225, `${metric} 4x axis: expected start 225 seconds`);
    assert.equal(Number(svg.getAttribute('data-x-end')), 375, `${metric} 4x axis: expected end 375 seconds`);
  }

  getZoomButton(section, 'zoom-out').click();
  assert.equal(getZoomInterval(section), '2,5–7,5 хв · 2×', 'zoom out: expected return to centered 2x view');
  getZoomButton(section, 'reset').click();
  assert.equal(getZoomInterval(section), '0–10 хв · 1×', 'reset: expected full match at 1x');
  assert.equal(getZoomButton(section, 'zoom-out').disabled, true, '1x scale: expected minus disabled');
  assert.equal(getZoomButton(section, 'reset').disabled, true, '1x scale: expected reset disabled');
});

test('Time zoom pans by half-window, clamps at edges and disables boundary arrows', async () => {
  const match = makeMatch();
  match.duration = 600;
  match.players.forEach((player) => {
    player.times = Array.from({ length: 11 }, (_, minute) => minute * 60);
    player.gold_t = Array.from({ length: 11 }, (_, minute) => minute);
    player.xp_t = Array.from({ length: 11 }, (_, minute) => minute * 2);
  });
  match.radiant_gold_adv = Array.from({ length: 11 }, (_, minute) => minute);
  match.radiant_xp_adv = Array.from({ length: 11 }, (_, minute) => minute * 2);
  const harness = createMatchHarness(match);
  await harness.submit();

  const section = getSection(harness, 'dota-advantage-section');
  assert.equal(getZoomButton(section, 'pan-left').disabled, true, 'full-window left edge: expected left arrow disabled');
  assert.equal(getZoomButton(section, 'pan-right').disabled, true, 'full-window right edge: expected right arrow disabled');
  getZoomButton(section, 'zoom-in').click();
  assert.equal(getZoomInterval(section), '0–5 хв · 2×', 'zoomed left edge: expected clamped interval');
  assert.equal(getZoomButton(section, 'pan-left').disabled, true, 'zoomed left edge: expected left arrow disabled');
  assert.equal(getZoomButton(section, 'pan-right').disabled, false, 'zoomed left edge: expected right arrow enabled');

  getZoomButton(section, 'pan-right').click();
  assert.equal(getZoomInterval(section), '2,5–7,5 хв · 2×', 'pan right: expected half-window shift');
  assert.equal(Number(getSvgForMetric(harness, 'gold').getAttribute('data-x-start')), 150, 'pan right axis: expected start 150 seconds');
  getZoomButton(section, 'pan-right').click();
  assert.equal(getZoomInterval(section), '5–10 хв · 2×', 'pan at right boundary: expected clamped final interval');
  assert.equal(getZoomButton(section, 'pan-right').disabled, true, 'right boundary: expected right arrow disabled');
  assert.equal(getZoomButton(section, 'pan-left').disabled, false, 'right boundary: expected left arrow enabled');

  getZoomButton(section, 'pan-left').click();
  assert.equal(getZoomInterval(section), '2,5–7,5 хв · 2×', 'pan left: expected half-window shift back');
  getZoomButton(section, 'reset').click();
  assert.equal(getZoomInterval(section), '0–10 хв · 1×', 'reset after pan: expected full interval');
  assert.equal(getZoomButton(section, 'pan-left').disabled, true, 'reset pan bounds: expected left disabled');
  assert.equal(getZoomButton(section, 'pan-right').disabled, true, 'reset pan bounds: expected right disabled');
});

test('Hero and team zoom are independent, preserve hero filters and expand separately', async () => {
  const match = makeMatch();
  match.duration = 1200;
  match.players.forEach((player, index) => {
    player.times = Array.from({ length: 21 }, (_, minute) => minute * 60);
    player.gold_t = Array.from({ length: 21 }, (_, minute) => index * 100 + minute);
    player.xp_t = Array.from({ length: 21 }, (_, minute) => index * 200 + minute * 2);
  });
  match.radiant_gold_adv = Array.from({ length: 21 }, (_, minute) => minute * 10);
  match.radiant_xp_adv = Array.from({ length: 21 }, (_, minute) => minute * 20);
  const harness = createMatchHarness(match);
  await harness.submit();

  const teamSection = getSection(harness, 'dota-advantage-section');
  const heroSection = getSection(harness, 'dota-hero-stats-section');
  const heroFilter = findAll(heroSection, (node) => node.className === 'dota-hero-filter-button')
    .find((button) => button.textContent === 'Лише Dire');
  heroFilter.click();
  getZoomButton(heroSection, 'zoom-in').click();
  getZoomButton(heroSection, 'zoom-in').click();
  assert.equal(getZoomInterval(heroSection), '0–5 хв · 4×', 'hero group zoom: expected independent 4x interval');
  assert.equal(getZoomInterval(teamSection), '0–20 хв · 1×', 'team group isolation: expected unchanged full interval');
  assert.equal(findAll(heroSection, (node) => node.className === 'dota-hero-legend-item').length, 5, 'hero filter: expected five selected legend entries after zoom');
  assert.ok(findAll(heroSection, (node) => node.tagName === 'input' && node.type === 'checkbox').slice(0, 5).every((checkbox) => !checkbox.checked), 'hero filter persistence: expected Radiant checkboxes to remain unchecked');
  assert.ok(findAll(heroSection, (node) => node.tagName === 'input' && node.type === 'checkbox').slice(5).every((checkbox) => checkbox.checked), 'hero filter persistence: expected Dire checkboxes to remain checked');
  assert.equal(Number(getHeroSvgForMetric(harness, 'gold_t').getAttribute('data-x-end')), 300, 'hero chart 4x axis: expected 300-second end');

  const heroExpand = findAll(heroSection, (node) => node.className === 'dota-time-expand-button')[0];
  heroExpand.click();
  assert.equal(heroExpand.textContent, 'Згорнути', 'hero expand: expected collapse label');
  assert.equal(heroExpand.getAttribute('aria-expanded'), 'true', 'hero expand: expected aria-expanded true');
  assert.ok(heroSection.className.includes('is-expanded'), 'hero expand: expected expanded section state');
  assert.equal(getHeroSvgForMetric(harness, 'gold_t').getAttribute('viewBox'), '0 0 760 250', 'hero expand: expected compact-height SVG viewport');
  assert.equal(getZoomButton(teamSection, 'zoom-in').disabled, false, 'independent team controls: expected enabled zoom');

  getZoomButton(teamSection, 'zoom-in').click();
  assert.equal(getZoomInterval(teamSection), '0–10 хв · 2×', 'team zoom: expected independent 2x interval');
  assert.equal(getZoomInterval(heroSection), '0–5 хв · 4×', 'hero interval: expected unchanged after team zoom');
  const teamExpand = findAll(teamSection, (node) => node.className === 'dota-time-expand-button')[0];
  teamExpand.click();
  assert.equal(teamExpand.getAttribute('aria-expanded'), 'true', 'team expand: expected independent expanded state');
  assert.equal(getSvgForMetric(harness, 'gold').getAttribute('viewBox'), '0 0 760 390', 'team expand: expected larger SVG viewport');
  heroExpand.click();
  assert.equal(heroExpand.textContent, 'Розгорнути графіки', 'hero collapse: expected expand label');
  assert.equal(heroExpand.getAttribute('aria-expanded'), 'false', 'hero collapse: expected aria-expanded false');
  assert.ok(teamSection.className.includes('is-expanded'), 'team expanded state: expected to remain expanded independently');
  teamExpand.click();
  assert.equal(teamExpand.textContent, 'Розгорнути графіки', 'team collapse: expected collapse to restore button label');
  assert.equal(teamExpand.getAttribute('aria-expanded'), 'false', 'team collapse: expected aria-expanded false');
});

test('Zoom, expansion and hero selection reset when the match changes', async () => {
  const harness = createHarness(async (url) => {
    if (url.endsWith('/heroes')) return makeResponse(heroDirectory);
    return makeResponse(makeMatch(Number(url.split('/').pop())));
  });
  await harness.submit('9099920889');
  const teamSection = getSection(harness, 'dota-advantage-section');
  const heroSection = getSection(harness, 'dota-hero-stats-section');
  getZoomButton(teamSection, 'zoom-in').click();
  getZoomButton(heroSection, 'zoom-in').click();
  findAll(heroSection, (node) => node.className === 'dota-hero-filter-button')
    .find((button) => button.textContent === 'Лише Radiant')
    .click();
  findAll(teamSection, (node) => node.className === 'dota-time-expand-button')[0].click();
  findAll(heroSection, (node) => node.className === 'dota-time-expand-button')[0].click();

  await harness.submit('9100202438');
  const newTeamSection = getSection(harness, 'dota-advantage-section');
  const newHeroSection = getSection(harness, 'dota-hero-stats-section');
  assert.equal(getZoomInterval(newTeamSection), '0–50,9 хв · 1×', 'new match team zoom: expected reset full match and 1x');
  assert.equal(getZoomInterval(newHeroSection), '0–50,9 хв · 1×', 'new match hero zoom: expected reset full match and 1x');
  assert.equal(newTeamSection.className.includes('is-expanded'), false, 'new match team expansion: expected collapsed');
  assert.equal(newHeroSection.className.includes('is-expanded'), false, 'new match hero expansion: expected collapsed');
  const checkboxes = findAll(newHeroSection, (node) => node.tagName === 'input' && node.type === 'checkbox');
  assert.ok(checkboxes.every((checkbox) => checkbox.checked), 'new match selection: expected all heroes selected');
  assert.equal(Number(getHeroSvgForMetric(harness, 'gold_t').getAttribute('data-x-end')), 3054, 'new match axis: expected new match duration');
});

test('Short matches and missing graph data keep zoom controls finite and safe', async (t) => {
  await t.test('A 30-second match stays at 1x with a non-zero window', async () => {
    const match = makeMatch();
    match.duration = 30;
    match.players.forEach((player) => {
      player.times = [0, 15, 30];
      player.gold_t = [0, 50, 100];
      player.xp_t = [0, 75, 150];
    });
    match.radiant_gold_adv = [0, 10, 20];
    match.radiant_xp_adv = [0, 15, 30];
    const harness = createMatchHarness(match);
    await harness.submit();

    for (const section of [
      getSection(harness, 'dota-advantage-section'),
      getSection(harness, 'dota-hero-stats-section'),
    ]) {
      assert.equal(getZoomInterval(section), '0–0,5 хв · 1×', 'short match interval: expected exact 30-second span');
      assert.equal(getZoomButton(section, 'zoom-in').disabled, true, 'short match: expected no impossible zoom below one-minute minimum');
      assert.equal(getZoomButton(section, 'zoom-out').disabled, true, 'short match: expected minus disabled at 1x');
      assert.equal(getZoomButton(section, 'reset').disabled, true, 'short match: expected reset disabled at 1x');
      assert.equal(getZoomButton(section, 'pan-left').disabled, true, 'short match: expected left pan disabled');
      assert.equal(getZoomButton(section, 'pan-right').disabled, true, 'short match: expected right pan disabled');
    }
    assert.ok(findAll(getSvgForMetric(harness, 'gold'), (node) => node.getAttribute('class') === 'dota-advantage-hit-target')
      .every((point) => Number(point.getAttribute('data-seconds')) <= 30), 'short match team points: expected no points beyond duration');
  });

  await t.test('Missing data and zero duration do not create invalid zoom or SVG coordinates', async () => {
    const match = makeMatch();
    match.duration = 0;
    match.radiant_gold_adv = undefined;
    match.radiant_xp_adv = undefined;
    match.players.forEach((player) => {
      delete player.times;
      delete player.gold_t;
      delete player.xp_t;
    });
    const harness = createMatchHarness(match);
    await harness.submit();

    for (const sectionClass of ['dota-advantage-section', 'dota-hero-stats-section']) {
      const section = getSection(harness, sectionClass);
      assert.equal(getZoomButton(section, 'zoom-in').disabled, true, `${sectionClass} missing data: expected zoom-in disabled`);
      assert.equal(getZoomButton(section, 'pan-left').disabled, true, `${sectionClass} missing data: expected pan disabled`);
      assert.equal(getZoomInterval(section), '0–0 хв · 1×', `${sectionClass} missing duration: expected finite zero interval`);
    }
    assert.doesNotMatch(harness.result.textContent, /NaN|Infinity/, 'missing zoom data: expected no non-finite text');
    assert.equal(getSvgForMetric(harness, 'gold'), undefined, 'missing team data: expected no false graph');
    assert.equal(getHeroSvgForMetric(harness, 'gold_t'), undefined, 'missing hero data: expected no false graph');
  });
});

test('Advantage graphs encode team lead and linked slider minutes', async () => {
  const match = makeMatch();
  match.duration = 180;
  match.radiant_gold_adv = [0, 500, -250, 1000];
  match.radiant_xp_adv = [-300, 0, null, 400];
  const harness = createMatchHarness(match);
  await harness.submit();

  const goldSvg = getSvgForMetric(harness, 'gold');
  const xpSvg = getSvgForMetric(harness, 'xp');
  assert.ok(goldSvg, 'gold chart: expected SVG graph');
  assert.ok(xpSvg, 'experience chart: expected SVG graph');
  assert.equal(goldSvg.namespaceURI, 'http://www.w3.org/2000/svg', 'chart namespace: expected native SVG elements');
  assert.ok(
    findAll(goldSvg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-zero-line')).length === 1,
    'gold chart: expected one clear zero line',
  );
  assert.ok(goldSvg.textContent.includes('Хвилина матчу'), 'X axis: expected minute label; actual SVG text: ' + goldSvg.textContent);
  assert.ok(goldSvg.textContent.includes('Різниця Radiant − Dire, золота'), 'Y axis: expected signed gold unit; actual SVG text: ' + goldSvg.textContent);
  assert.ok(harness.result.textContent.includes('Radiant — перевага'), 'legend: expected Radiant entry');
  assert.ok(harness.result.textContent.includes('Dire — перевага'), 'legend: expected Dire entry');
  assert.ok(harness.result.textContent.includes('Рівність'), 'legend: expected equality entry');
  const goldSegments = findAll(goldSvg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-segment'));
  assert.ok(goldSegments.some((node) => node.getAttribute('class').includes('dota-advantage-radiant')), 'positive gold: expected Radiant-colored segment');
  assert.ok(goldSegments.some((node) => node.getAttribute('class').includes('dota-advantage-dire')), 'negative gold: expected Dire-colored segment');

  const slider = findAll(harness.result, (node) => node.className === 'dota-advantage-slider')[0];
  const summary = findAll(harness.result, (node) => node.className === 'dota-advantage-minute-summary')[0];
  assert.equal(slider.min, '0', 'minute slider: expected minimum 0');
  assert.equal(slider.max, '3', 'minute slider: expected duration-bounded maximum 3');
  assert.ok(summary.textContent.includes('Хвилина 0'), 'initial minute: expected minute 0; actual: ' + summary.textContent);
  assert.ok(summary.textContent.includes('Золото: рівність (0 золота)'), 'zero advantage: expected equality; actual: ' + summary.textContent);
  assert.ok(summary.textContent.includes('Досвід: перевага Dire 300 досвіду'), 'negative XP: expected Dire lead; actual: ' + summary.textContent);

  slider.value = '1';
  slider.dispatch('input');
  assert.ok(summary.textContent.includes('Золото: перевага Radiant 500 золота'), 'positive gold: expected Radiant lead; actual: ' + summary.textContent);
  assert.ok(summary.textContent.includes('Досвід: рівність (0 досвіду)'), 'zero XP: expected equality; actual: ' + summary.textContent);

  const goldHitTargets = findAll(
    goldSvg,
    (node) => (node.getAttribute('class') || '').includes('dota-advantage-hit-target'),
  );
  goldHitTargets[2].dispatch('pointerenter');
  assert.equal(slider.value, '2', 'hover point: expected slider to follow minute 2');
  assert.ok(summary.textContent.includes('Золото: перевага Dire 250 золота'), 'negative gold: expected Dire lead; actual: ' + summary.textContent);
  assert.ok(summary.textContent.includes('Досвід: на цю хвилину немає даних'), 'missing XP sample: expected no-data indicator; actual: ' + summary.textContent);

  const xpHitTargets = findAll(
    xpSvg,
    (node) => (node.getAttribute('class') || '').includes('dota-advantage-hit-target'),
  );
  xpHitTargets[2].dispatch('click');
  assert.equal(slider.value, '3', 'touch/click point: expected slider to follow minute 3');
  assert.ok(summary.textContent.includes('Досвід: перевага Radiant 400 досвіду'), 'touch/click point: expected both metrics to update; actual: ' + summary.textContent);
  assert.equal(slider.getAttribute('aria-valuetext'), summary.textContent, 'accessible slider value: expected both metric summaries');
  assertSvgHasFiniteAttributes(goldSvg, 'gold sign and zero graph');
  assertSvgHasFiniteAttributes(xpSvg, 'XP graph with null gap');
});

test('Advantage series keep different lengths and never join across a missing point', async () => {
  const match = makeMatch();
  match.duration = 150;
  match.radiant_gold_adv = [100, -100];
  match.radiant_xp_adv = [50, null, -50, 900];
  const harness = createMatchHarness(match);
  await harness.submit();

  const goldSvg = getSvgForMetric(harness, 'gold');
  const xpSvg = getSvgForMetric(harness, 'xp');
  const count = (svg, className) => findAll(
    svg,
    (node) => (node.getAttribute('class') || '').includes(className),
  ).length;
  const goldPoints = findAll(goldSvg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-point'));
  const xpPoints = findAll(xpSvg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-point'));
  assert.equal(goldPoints.length, 2, 'short gold series: expected its two actual points');
  assert.equal(count(xpSvg, 'dota-advantage-point'), 2, 'long XP series: expected valid in-duration points only');
  const expectedGoldMinuteOneX = 76 + (60 / 150) * (560 - 76 - 12);
  assert.ok(
    Math.abs(Number(goldPoints[1].getAttribute('cx')) - expectedGoldMinuteOneX) < 0.01,
    `time axis: expected minute-1 x=${expectedGoldMinuteOneX}, got ${goldPoints[1].getAttribute('cx')}`,
  );
  const expectedXpMinuteTwoX = 76 + (120 / 150) * (560 - 76 - 12);
  assert.ok(
    Math.abs(Number(xpPoints[1].getAttribute('cx')) - expectedXpMinuteTwoX) < 0.01,
    `different series length: expected minute-2 x=${expectedXpMinuteTwoX}, got ${xpPoints[1].getAttribute('cx')}`,
  );
  assert.equal(count(goldSvg, 'dota-advantage-segment'), 2, 'gold sign crossing: expected two colored segments at zero');
  assert.equal(count(xpSvg, 'dota-advantage-segment'), 0, 'XP null gap: expected no line joining nonadjacent points');
  const slider = findAll(harness.result, (node) => node.className === 'dota-advantage-slider')[0];
  assert.equal(slider.max, '2', 'duration bound: expected last selectable minute not past 150 seconds');
  assertSvgHasFiniteAttributes(goldSvg, 'different-length gold series');
  assertSvgHasFiniteAttributes(xpSvg, 'different-length XP series');
});

test('A missing advantage row reports it while displaying the available chart', async () => {
  const match = makeMatch();
  match.duration = 60;
  match.radiant_gold_adv = undefined;
  match.radiant_xp_adv = [0, -250];
  const harness = createMatchHarness(match);
  await harness.submit();

  assert.equal(getSvgForMetric(harness, 'gold'), undefined, 'missing gold row: expected no fabricated chart');
  assert.ok(getSvgForMetric(harness, 'xp'), 'available XP row: expected chart to remain visible');
  assert.ok(
    harness.result.textContent.includes('OpenDota не надав похвилинні дані для золота'),
    'missing gold row: expected explicit OpenDota message; actual: ' + harness.result.textContent,
  );
  const slider = findAll(harness.result, (node) => node.className === 'dota-advantage-slider')[0];
  assert.equal(slider.disabled, false, 'available XP row: expected minute slider enabled');
});

test('Empty and corrupt advantage rows show messages without non-finite graph values', async () => {
  const match = makeMatch();
  match.duration = 120;
  match.radiant_gold_adv = [];
  match.radiant_xp_adv = [null, NaN, 'not-a-number'];
  const harness = createMatchHarness(match);
  await harness.submit();

  assert.equal(findAll(harness.result, (node) => node.tagName === 'svg' && node.getAttribute('class') === 'dota-advantage-svg').length, 0, 'empty/corrupt rows: expected no misleading team-advantage SVG plot');
  assert.ok(harness.result.textContent.includes('порожній ряд похвилинних даних'), 'empty row: expected explicit empty-series message');
  assert.ok(harness.result.textContent.includes('немає коректних числових точок'), 'corrupt row: expected invalid-points message');
  const slider = findAll(harness.result, (node) => node.className === 'dota-advantage-slider')[0];
  assert.equal(slider.disabled, true, 'empty/corrupt rows: expected disabled minute slider');
  assert.doesNotMatch(harness.result.textContent, /NaN|Infinity/, 'empty/corrupt rows: expected no NaN/Infinity text');
});

test('Single-point and all-zero data render with finite scales', async (t) => {
  await t.test('Single point remains a marker without a line', async () => {
    const match = makeMatch();
    match.duration = 60;
    match.radiant_gold_adv = [500];
    match.radiant_xp_adv = [0];
    const harness = createMatchHarness(match);
    await harness.submit();

    for (const metric of ['gold', 'xp']) {
      const svg = getSvgForMetric(harness, metric);
      assert.equal(findAll(svg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-point')).length, 1, `${metric} single point: expected one marker`);
      assert.equal(findAll(svg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-segment')).length, 0, `${metric} single point: expected no line segment`);
      assertSvgHasFiniteAttributes(svg, `${metric} single-point scale`);
    }
  });

  await t.test('All-zero series draw equality at the zero line', async () => {
    const match = makeMatch();
    match.duration = 120;
    match.radiant_gold_adv = [0, 0, 0];
    match.radiant_xp_adv = [0, 0, 0];
    const harness = createMatchHarness(match);
    await harness.submit();

    const goldSvg = getSvgForMetric(harness, 'gold');
    assert.equal(findAll(goldSvg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-point')).length, 3, 'all-zero gold: expected all three real samples');
    assert.ok(
      findAll(goldSvg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-point dota-advantage-equal')).length === 3,
      'all-zero gold: expected neutral equality markers',
    );
    assert.ok(findAll(goldSvg, (node) => (node.getAttribute('class') || '').includes('dota-advantage-zero-line')).length === 1, 'all-zero gold: expected visible zero line');
    assertSvgHasFiniteAttributes(goldSvg, 'all-zero gold scale');
    assertSvgHasFiniteAttributes(getSvgForMetric(harness, 'xp'), 'all-zero XP scale');
  });
});

test('Real and malicious player nicknames never appear in text or attributes', async () => {
  const match = makeMatch();
  match.players.find((player) => player.player_slot === 130).personaname = '<img src=x>';
  const harness = createHarness(async (url) => (
    url.endsWith('/heroes') ? makeResponse(heroDirectory) : makeResponse(match)
  ));

  await harness.submit();
  const nodes = findAll(harness.result, () => true);
  const attributes = nodes
    .flatMap((node) => Object.entries(node.attributes).map(([name, value]) => `${name}=${value}`))
    .concat(nodes.map((node) => `title=${node.title || ''}`))
    .concat(nodes.map((node) => `aria-label=${node.getAttribute('aria-label') || ''}`))
    .join('\n');
  const nicknames = match.players.map((player) => player.personaname);

  nicknames.forEach((nickname) => {
    assert.equal(harness.result.textContent.includes(nickname), false, `nickname text leakage: expected "${nickname}" absent`);
    assert.equal(attributes.includes(nickname), false, `nickname attribute leakage: expected "${nickname}" absent`);
  });
  assert.ok(harness.result.textContent.includes('Phantom Assassin'), 'visible hero name: expected Phantom Assassin; actual result: ' + harness.result.textContent);
  assert.equal(
    findAll(harness.result, (node) => node.tagName === 'img' && node.src === 'x').length,
    0,
    'malicious nickname: expected no injected img with API-controlled src',
  );
});

test('Clicking a player updates the statistical analysis', async () => {
  const harness = createHarness(async (url) => (
    url.endsWith('/heroes') ? makeResponse(heroDirectory) : makeResponse(makeMatch())
  ));
  await harness.submit();

  const playerButtons = findAll(harness.result, (node) => node.className === 'dota-player-select');
  playerButtons[0].click();
  const detail = findAll(harness.result, (node) => node.className === 'dota-player-detail')[0];

  assert.ok(detail.textContent.includes('Anti-Mage'), 'player click: expected clicked hero Anti-Mage; actual detail: ' + detail.textContent);
  assert.equal(detail.textContent.includes('Player 0'), false, 'player click: expected no player nickname in detail');
  assert.equal(playerButtons[0].getAttribute('aria-pressed'), 'true', 'player click: expected clicked player aria-pressed true');
});

test('A different match defaults to the first player', async () => {
  const harness = createHarness(async (url) => (
    url.endsWith('/heroes') ? makeResponse(heroDirectory) : makeResponse(makeMatch(123))
  ));
  await harness.submit('123');

  const selectedButtons = findAll(
    harness.result,
    (node) => node.className === 'dota-player-select' && node.getAttribute('aria-pressed') === 'true',
  );
  assert.equal(selectedButtons.length, 1, 'other match selection: expected exactly one selected player');
  assert.ok(selectedButtons[0].textContent.includes('Anti-Mage'), 'other match selection: expected first player hero Anti-Mage; actual: ' + selectedButtons[0].textContent);
});

test('Invalid match_id and players structures are rejected', async () => {
  const harness = createHarness(async () => makeResponse({ ...makeMatch(), players: [] }));
  await harness.submit();
  assert.equal(harness.status.getAttribute('data-state'), 'error', 'empty players: expected error state');
  assert.equal(harness.result.children.length, 0, 'empty players: expected no match output');

  const invalidSlotMatch = makeMatch();
  invalidSlotMatch.players[0].player_slot = 42;
  const invalidSlotHarness = createHarness(async () => makeResponse(invalidSlotMatch));
  await invalidSlotHarness.submit();
  assert.equal(invalidSlotHarness.status.getAttribute('data-state'), 'error', 'invalid player_slot: expected error state');
  assert.equal(invalidSlotHarness.result.children.length, 0, 'invalid player_slot: expected no match output');

  const wrongMatchHarness = createHarness(async () => makeResponse({ ...makeMatch(), match_id: 123 }));
  await wrongMatchHarness.submit('9099920889');
  assert.equal(wrongMatchHarness.status.getAttribute('data-state'), 'error', 'mismatched match_id: expected error state');
  assert.equal(wrongMatchHarness.result.children.length, 0, 'mismatched match_id: expected no match output');
});

test('HTTP 404 and 429 responses are reported', async (t) => {
  await t.test('HTTP 404 is reported', async () => {
    const harness = createHarness(async () => makeResponse({}, 404));
    await harness.submit();
    assert.equal(harness.status.getAttribute('data-state'), 'error', '404 response: expected error state');
    assert.ok(harness.status.textContent.includes('404'), '404 response: expected status code in message; actual: ' + harness.status.textContent);
  });

  await t.test('HTTP 429 is reported', async () => {
    const harness = createHarness(async () => makeResponse({}, 429));
    await harness.submit();
    assert.equal(harness.status.getAttribute('data-state'), 'error', '429 response: expected error state');
    assert.ok(harness.status.textContent.includes('429'), '429 response: expected status code in message; actual: ' + harness.status.textContent);
  });
});

test('Network failure is reported without fabricated match output', async () => {
  const harness = createHarness(async () => {
    throw new TypeError('network unavailable');
  });
  await harness.submit();

  assert.equal(harness.status.getAttribute('data-state'), 'error', 'offline/network failure: expected error state');
  assert.equal(harness.result.children.length, 0, 'offline/network failure: expected no fabricated match data');
});

test('Heroes endpoint failure preserves match stats and labels hero ID', async () => {
  const harness = createHarness(async (url) => (
    url.endsWith('/heroes')
      ? Promise.reject(new TypeError('network unavailable'))
      : Promise.resolve(makeResponse(makeMatch()))
  ));
  await harness.submit();

  assert.equal(harness.status.getAttribute('data-state'), 'warning', 'heroes offline: expected partial-result warning');
  assert.ok(harness.result.textContent.includes('ID героя 44'), 'heroes offline: expected actual hero ID fallback; actual result text: ' + harness.result.textContent);
  assert.ok(harness.result.textContent.includes('22 / 3 / 9'), 'heroes offline: expected match stats to remain visible');
  assert.equal(findAll(harness.result, (node) => node.tagName === 'img').length, 0, 'heroes offline: expected no icons without API short names');
});

test('Hero icon failure hides the image and keeps the hero name', async () => {
  const harness = createHarness(async (url) => (
    url.endsWith('/heroes') ? makeResponse(heroDirectory) : makeResponse(makeMatch())
  ));
  await harness.submit();
  const icon = findAll(harness.result, (node) => node.tagName === 'img' && node.src.endsWith('/phantom_assassin.png'))[0];

  assert.ok(icon, 'icon failure setup: expected Phantom Assassin icon');
  icon.dispatch('error');
  assert.equal(icon.hidden, true, 'icon error: expected image hidden');
  assert.ok(harness.result.textContent.includes('Phantom Assassin'), 'icon error: expected hero name to remain visible');
  assert.equal(icon.listeners.error, undefined, 'icon error: expected one-shot handler with no retry');
});

test('Unsafe heroes.name values do not produce icon URLs', async () => {
  const unsafeDirectory = heroDirectory.map((hero) => (
    hero.id === 44
      ? { ...hero, name: 'npc_dota_hero_phantom_assassin/../../other' }
      : hero
  ));
  const harness = createHarness(async (url) => (
    url.endsWith('/heroes')
      ? makeResponse(unsafeDirectory)
      : makeResponse(makeMatch())
  ));
  await harness.submit();

  const iconSources = findAll(harness.result, (node) => node.tagName === 'img').map((node) => node.src);
  assert.equal(
    iconSources.some((source) => source.includes('phantom_assassin')),
    false,
    'unsafe heroes.name: expected no Phantom Assassin icon URL; actual sources: ' + iconSources.join(', '),
  );
  assert.ok(harness.result.textContent.includes('Phantom Assassin'), 'unsafe heroes.name: expected API hero name to remain visible');
});

test('AbortController timeout is surfaced to the user', async () => {
  const harness = createHarness((url, options) => {
    if (url.endsWith('/heroes')) return Promise.resolve(makeResponse(heroDirectory));
    return new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  });
  const pendingRequest = harness.submit();
  const timeout = [...harness.timers.values()].at(-1);
  assert.equal(typeof timeout, 'function', 'timeout setup: expected a scheduled callback');
  timeout();
  await pendingRequest;

  assert.ok(harness.status.textContent.includes('15 секунд'), 'timeout: expected 15-second message; actual: ' + harness.status.textContent);
  assert.equal(harness.status.getAttribute('data-state'), 'error', 'timeout: expected error state');
});

test('Newer request wins when an older response arrives later', async () => {
  let resolveFirstRequest;
  const harness = createHarness((url) => {
    if (url.endsWith('/heroes')) return Promise.resolve(makeResponse(heroDirectory));
    if (url.endsWith('/matches/111')) {
      return new Promise((resolve) => {
        resolveFirstRequest = resolve;
      });
    }
    return Promise.resolve(makeResponse(makeMatch()));
  });

  const firstRequest = harness.submit('111');
  const secondRequest = harness.submit('9099920889');
  await secondRequest;
  resolveFirstRequest(makeResponse(makeMatch(111)));
  await firstRequest;

  const source = findAll(harness.result, (node) => node.tagName === 'a')[0];
  assert.equal(source.href, 'https://www.opendota.com/matches/9099920889', 'race: expected newest match source; actual: ' + source.href);
  assert.ok(harness.result.textContent.includes('Phantom Assassin'), 'race: expected newest match hero; actual result text: ' + harness.result.textContent);
});
