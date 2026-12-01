const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const clientSource = fs.readFileSync(
  path.join(__dirname, '..', 'assets', 'js', 'match-estimate.js'),
  'utf8',
);
const pageSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function equal(actual, expected, scenario) {
  assert.equal(
    actual,
    expected,
    `${scenario}: actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`,
  );
}

function FakeElement(value = '') {
  this.value = value;
  this.defaultValue = value;
  this.textContent = '';
  this.attributes = {};
  this.listeners = {};
}

FakeElement.prototype.setAttribute = function setAttribute(name, value) {
  this.attributes[name] = String(value);
};

FakeElement.prototype.getAttribute = function getAttribute(name) {
  return this.attributes[name];
};

FakeElement.prototype.addEventListener = function addEventListener(name, callback) {
  this.listeners[name] = callback;
};

FakeElement.prototype.dispatch = function dispatch(name, event = {}) {
  const listener = this.listeners[name];
  if (listener) listener(event);
};

function createHarness() {
  const form = new FakeElement();
  const packages = new FakeElement('1');
  const duration = new FakeElement('35:25');
  const level = new FakeElement('standard');
  const error = new FakeElement();
  const outputs = {
    packageTokens: new FakeElement(),
    packagePrice: new FakeElement(),
    roundedMinutes: new FakeElement(),
    analysisTokens: new FakeElement(),
    analysisPrice: new FakeElement(),
    balance: new FakeElement(),
  };
  const elements = { packages, duration, level };
  form.elements = {
    namedItem(name) {
      return elements[name];
    },
  };
  form.reset = () => {
    packages.value = packages.defaultValue;
    duration.value = duration.defaultValue;
    level.value = level.defaultValue;
    form.dispatch('reset');
  };

  const byId = {
    '#match-estimate-error': error,
    '#match-estimate-package-tokens': outputs.packageTokens,
    '#match-estimate-package-price': outputs.packagePrice,
    '#match-estimate-rounded-minutes': outputs.roundedMinutes,
    '#match-estimate-analysis-tokens': outputs.analysisTokens,
    '#match-estimate-analysis-price': outputs.analysisPrice,
    '#match-estimate-balance': outputs.balance,
  };
  const context = {
    document: {
      querySelector(selector) {
        return selector === '#match-estimate-form' ? form : byId[selector] || null;
      },
    },
    window: {
      setTimeout(callback) {
        callback();
      },
    },
    Intl,
    Map,
    Number,
    Math,
  };

  vm.runInNewContext(clientSource, context, { filename: 'match-estimate.js' });
  return { form, packages, duration, level, error, outputs };
}

test('35:25 standard estimate rounds up to 36 minutes and deducts 108 tokens', () => {
  const { outputs } = createHarness();

  equal(outputs.packageTokens.textContent.replace(/\s/g, ''), '750', 'default package has 750 tokens');
  equal(outputs.packagePrice.textContent.replace(/\s/g, ''), '100,00грн', 'default package costs 100 UAH');
  equal(outputs.roundedMinutes.textContent, '36 хв', '35:25 rounds up to 36 billable minutes');
  equal(outputs.analysisTokens.textContent, '108 токенів', 'standard 35:25 costs 108 tokens');
  equal(outputs.analysisPrice.textContent, '14,40 грн', '108 tokens equal 14.40 UAH');
  equal(outputs.balance.textContent, 'Після розбору залишиться 642 токенів.', 'standard estimate leaves 642 tokens');
});

test('35:25 detailed estimate costs 180 tokens and leaves 820 tokens', () => {
  const { form, level, outputs } = createHarness();
  level.value = 'detailed';
  form.dispatch('change');

  equal(outputs.analysisTokens.textContent, '180 токенів', 'detailed 35:25 costs 180 tokens');
  equal(outputs.analysisPrice.textContent, '24,00 грн', '180 tokens equal 24.00 UAH');
  equal(outputs.balance.textContent, 'Після розбору залишиться 570 токенів.', 'detailed estimate leaves 570 tokens');
});

test('50:54 standard and detailed estimates use 51 billable minutes', () => {
  const { form, duration, level, outputs } = createHarness();
  duration.value = '50:54';
  form.dispatch('input');

  equal(outputs.roundedMinutes.textContent, '51 хв', '50:54 rounds up to 51 billable minutes');
  equal(outputs.analysisTokens.textContent, '153 токенів', 'standard 50:54 costs 153 tokens');

  level.value = 'detailed';
  form.dispatch('change');
  equal(outputs.analysisTokens.textContent, '255 токенів', 'detailed 50:54 costs 255 tokens');
});

test('package input updates token quantity and package price immediately', () => {
  const { form, packages, outputs } = createHarness();
  packages.value = '2';
  form.dispatch('input');

  equal(outputs.packageTokens.textContent.replace(/\s/g, ''), '1500', 'two packages provide 1500 tokens');
  equal(outputs.packagePrice.textContent.replace(/\s/g, ''), '200,00грн', 'two packages cost 200 UAH');
  equal(
    outputs.balance.textContent.replace(/\s/g, ''),
    'Післярозборузалишиться1392токенів.',
    'two-package estimate leaves 1392 tokens',
  );
});

test('detailed 300-minute analysis reports a shortfall instead of a negative balance', () => {
  const { form, duration, level, outputs } = createHarness();
  duration.value = '300:00';
  level.value = 'detailed';
  form.dispatch('change');

  equal(outputs.analysisTokens.textContent.replace(/\s/g, ''), '1500токенів', 'maximum detailed duration costs 1500 tokens');
  equal(outputs.balance.textContent, 'Недостатньо токенів: бракує 750.', 'shortfall is explicitly 750 tokens');
  equal(outputs.balance.getAttribute('data-state'), 'insufficient', 'shortfall is marked as insufficient');
  equal(outputs.balance.textContent.includes('залишиться -'), false, 'shortfall never appears as a negative balance');
});

test('package validation rejects empty, zero, negative, decimal, letters, unsafe and over-limit values', async (t) => {
  const scenarios = [
    ['', 'empty package count is rejected'],
    ['0', 'zero packages are rejected'],
    ['-1', 'negative package count is rejected'],
    ['1.5', 'fractional package count is rejected'],
    ['abc', 'letter package count is rejected'],
    ['101', 'package count above 100 is rejected'],
    ['9007199254740992', 'unsafe package count is rejected'],
  ];

  for (const [value, scenario] of scenarios) {
    await t.test(scenario, () => {
      const { form, packages, error, outputs } = createHarness();
      packages.value = value;
      form.dispatch('input');

      equal(packages.getAttribute('aria-invalid'), 'true', `${scenario}: package input is invalid`);
      equal(Boolean(error.textContent), true, `${scenario}: a Ukrainian validation message is shown`);
      equal(outputs.analysisTokens.textContent, '—', `${scenario}: invalid estimate is not displayed`);
      equal(outputs.analysisTokens.textContent.includes('NaN'), false, `${scenario}: invalid estimate contains no NaN`);
    });
  }
});

test('duration validation rejects malformed values and values outside 1 second to 300 minutes', async (t) => {
  const scenarios = [
    ['', 'empty duration is rejected'],
    ['0:00', 'zero duration is rejected'],
    ['-1:00', 'negative duration is rejected'],
    ['1:60', 'seconds above 59 are rejected'],
    ['abc', 'letter duration is rejected'],
    ['3.5:00', 'fractional minutes are rejected'],
    ['301:00', 'duration above 300 minutes is rejected'],
    ['1:5', 'duration without two-digit seconds is rejected'],
    ['999999999999999999999:00', 'unsafe duration is rejected'],
  ];

  for (const [value, scenario] of scenarios) {
    await t.test(scenario, () => {
      const { form, duration, error, outputs } = createHarness();
      duration.value = value;
      form.dispatch('input');

      equal(duration.getAttribute('aria-invalid'), 'true', `${scenario}: duration input is invalid`);
      equal(Boolean(error.textContent), true, `${scenario}: a Ukrainian validation message is shown`);
      equal(outputs.roundedMinutes.textContent, '—', `${scenario}: invalid duration has no rounded result`);
      equal(outputs.analysisPrice.textContent.includes('NaN'), false, `${scenario}: invalid duration contains no NaN`);
    });
  }
});

test('duration limits accept one second and exactly 300 minutes', () => {
  const { form, duration, level, outputs } = createHarness();
  duration.value = '0:01';
  form.dispatch('input');
  equal(outputs.roundedMinutes.textContent, '1 хв', 'one second is billed as one minute');
  equal(outputs.analysisTokens.textContent, '3 токенів', 'one-second standard match costs 3 tokens');

  duration.value = '300:00';
  level.value = 'detailed';
  form.dispatch('change');
  equal(duration.getAttribute('aria-invalid'), 'false', 'exactly 300 minutes is a valid duration');
  equal(outputs.roundedMinutes.textContent, '300 хв', 'maximum duration stays at 300 minutes');
  equal(
    outputs.analysisTokens.textContent.replace(/\s/g, ''),
    '1500токенів',
    'maximum duration has a finite detailed cost',
  );
});

test('reset restores initial package, duration, analysis type, and estimate', () => {
  const { form, packages, duration, level, outputs } = createHarness();
  packages.value = '4';
  duration.value = '50:54';
  level.value = 'detailed';
  form.dispatch('input');
  form.reset();

  equal(packages.value, '1', 'reset restores one package');
  equal(duration.value, '35:25', 'reset restores the initial duration');
  equal(level.value, 'standard', 'reset restores standard analysis');
  equal(outputs.analysisTokens.textContent, '108 токенів', 'reset restores the initial token estimate');
  equal(outputs.analysisPrice.textContent, '14,40 грн', 'reset restores the initial price estimate');
  equal(outputs.balance.textContent, 'Після розбору залишиться 642 токенів.', 'reset restores the initial remainder');
});

test('calculator section keeps navigation id and uses token-oriented copy', () => {
  const calculator = /<section class="match-estimate" id="match-estimate"[\s\S]*?<section class="content-section[^"]*" id="features"/.exec(pageSource);
  equal(Boolean(calculator), true, 'calculator section with navigation id exists');
  const calculatorMarkup = calculator ? calculator[0] : '';
  equal(calculatorMarkup.includes('Токени для розбору матчів'), true, 'calculator has the token title');
  equal(calculatorMarkup.includes('estimate-report'), false, 'calculator no longer offers the report option');
  equal(calculatorMarkup.includes('Пакети по 750 токенів'), true, 'calculator asks for 750-token packages');
});
