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
  const existingBalance = new FakeElement('0');
  const duration = new FakeElement('35:25');
  const level = new FakeElement('standard');
  const errors = {
    balance: new FakeElement(),
    packages: new FakeElement(),
    duration: new FakeElement(),
    level: new FakeElement(),
  };
  const outputs = {
    currentBalance: new FakeElement(),
    packageTokens: new FakeElement(),
    availableTokens: new FakeElement(),
    packagePrice: new FakeElement(),
    roundedMinutes: new FakeElement(),
    analysisTokens: new FakeElement(),
    analysisPrice: new FakeElement(),
    balance: new FakeElement(),
  };
  const elements = {
    packages,
    balance: existingBalance,
    duration,
    level,
  };
  form.elements = {
    namedItem(name) {
      return elements[name];
    },
  };
  form.reset = () => {
    packages.value = packages.defaultValue;
    existingBalance.value = existingBalance.defaultValue;
    duration.value = duration.defaultValue;
    level.value = level.defaultValue;
    form.dispatch('reset');
  };

  const byId = {
    '#match-estimate-balance-error': errors.balance,
    '#match-estimate-packages-error': errors.packages,
    '#match-estimate-duration-error': errors.duration,
    '#match-estimate-level-error': errors.level,
    '#match-estimate-current-balance': outputs.currentBalance,
    '#match-estimate-package-tokens': outputs.packageTokens,
    '#match-estimate-available-tokens': outputs.availableTokens,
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
  return { form, packages, existingBalance, duration, level, errors, outputs };
}

test('default values calculate package balance, recharge price and analysis cost', () => {
  const { outputs } = createHarness();

  equal(outputs.currentBalance.textContent, '0 токенів', 'initial existing balance is zero');
  equal(outputs.packageTokens.textContent.replace(/\s/g, ''), '750токенів', 'one package adds 750 tokens');
  equal(outputs.availableTokens.textContent.replace(/\s/g, ''), '750токенів', 'available tokens combine balance and package');
  equal(outputs.packagePrice.textContent.replace(/\s/g, ''), '100,00грн', 'one package costs 100 UAH');
  equal(outputs.roundedMinutes.textContent, '36 хв', '35:25 rounds up to 36 billable minutes');
  equal(outputs.analysisTokens.textContent, '108 токенів', 'standard 35:25 costs 108 tokens');
  equal(outputs.analysisPrice.textContent, '14,40 грн', '108 tokens equal 14.40 UAH');
  equal(outputs.balance.textContent, 'Після розбору залишиться 642 токенів.', 'default estimate leaves 642 tokens');
});

test('100 existing tokens and no packages calculate the 30:00 standard estimate', () => {
  const { form, packages, existingBalance, duration, outputs } = createHarness();
  existingBalance.value = '100';
  packages.value = '0';
  duration.value = '30:00';
  form.dispatch('input');

  equal(outputs.currentBalance.textContent, '100 токенів', 'existing balance is shown');
  equal(outputs.packageTokens.textContent, '0 токенів', 'zero packages add no tokens');
  equal(outputs.availableTokens.textContent, '100 токенів', 'available tokens equal the current balance');
  equal(outputs.packagePrice.textContent.replace(/\s/g, ''), '0,00грн', 'zero packages cost zero UAH');
  equal(outputs.analysisTokens.textContent, '90 токенів', '30:00 standard analysis costs 90 tokens');
  equal(outputs.balance.textContent, 'Після розбору залишиться 10 токенів.', '10 tokens remain after the analysis');
});

test('input and change events recalculate 35:25 shortfall and package top-up', () => {
  const { form, packages, existingBalance, duration, outputs } = createHarness();
  existingBalance.value = '100';
  packages.value = '0';
  duration.value = '35:25';
  form.dispatch('change');

  equal(outputs.analysisTokens.textContent, '108 токенів', '35:25 standard analysis costs 108 tokens');
  equal(outputs.balance.textContent, 'Недостатньо токенів: бракує 8.', 'no-package balance is short by 8 tokens');

  packages.value = '1';
  form.dispatch('input');
  equal(outputs.availableTokens.textContent, '850 токенів', 'one package raises available balance to 850');
  equal(outputs.analysisTokens.textContent, '108 токенів', 'package does not change analysis cost');
  equal(outputs.balance.textContent, 'Після розбору залишиться 742 токенів.', '742 tokens remain after the analysis');
  equal(outputs.packagePrice.textContent.replace(/\s/g, ''), '100,00грн', 'one-package top-up costs 100 UAH');
});

test('detailed analysis uses five tokens per rounded minute', () => {
  const { form, existingBalance, packages, level, outputs } = createHarness();
  existingBalance.value = '100';
  packages.value = '0';
  level.value = 'detailed';
  form.dispatch('change');

  equal(outputs.analysisTokens.textContent, '180 токенів', '35:25 detailed analysis costs 180 tokens');
  equal(outputs.analysisPrice.textContent, '24,00 грн', '180 tokens equal 24.00 UAH');
  equal(outputs.balance.textContent, 'Недостатньо токенів: бракує 80.', 'detailed estimate reports the 80-token shortfall');
});

test('balance accepts zero and one million as inclusive limits', () => {
  const { form, existingBalance, outputs } = createHarness();
  equal(existingBalance.getAttribute('aria-invalid'), 'false', 'zero existing tokens is valid by default');
  equal(outputs.balance.textContent, 'Після розбору залишиться 642 токенів.', 'zero existing balance is included in the calculation');

  existingBalance.value = '1000000';
  form.dispatch('input');
  equal(existingBalance.getAttribute('aria-invalid'), 'false', 'one million existing tokens is valid');
  equal(outputs.availableTokens.textContent.replace(/\s/g, ''), '1000750токенів', 'maximum balance combines safely with one package');
  equal(outputs.balance.textContent.replace(/\s/g, ''), 'Післярозборузалишиться1000642токенів.', 'maximum balance is calculated without overflow');
});

test('balance validation rejects empty, letters, negative, decimal and oversized values', async (t) => {
  const scenarios = [
    ['', 'empty balance is rejected'],
    ['abc', 'letter balance is rejected'],
    ['-1', 'negative balance is rejected'],
    ['1.5', 'fractional balance is rejected'],
    ['1000001', 'balance above one million is rejected'],
    ['999999999999999999999999', 'oversized numeric balance is rejected'],
  ];

  for (const [value, scenario] of scenarios) {
    await t.test(scenario, () => {
      const { form, existingBalance, errors, outputs } = createHarness();
      existingBalance.value = value;
      form.dispatch('input');

      equal(existingBalance.getAttribute('aria-invalid'), 'true', `${scenario}: balance input is invalid`);
      equal(Boolean(errors.balance.textContent), true, `${scenario}: a Ukrainian validation message is shown`);
      equal(outputs.analysisTokens.textContent, '—', `${scenario}: invalid estimate is not displayed`);
      equal(outputs.balance.textContent, '—', `${scenario}: invalid result is cleared`);
      equal(outputs.analysisTokens.textContent.includes('NaN'), false, `${scenario}: no NaN is displayed`);
    });
  }
});

test('package validation rejects empty, negative, decimal, letters, unsafe and over-limit values', async (t) => {
  const scenarios = [
    ['', 'empty package count is rejected'],
    ['-1', 'negative package count is rejected'],
    ['1.5', 'fractional package count is rejected'],
    ['abc', 'letter package count is rejected'],
    ['101', 'package count above 100 is rejected'],
    ['9007199254740992', 'unsafe package count is rejected'],
  ];

  for (const [value, scenario] of scenarios) {
    await t.test(scenario, () => {
      const { form, packages, errors, outputs } = createHarness();
      packages.value = value;
      form.dispatch('input');

      equal(packages.getAttribute('aria-invalid'), 'true', `${scenario}: package input is invalid`);
      equal(Boolean(errors.packages.textContent), true, `${scenario}: a Ukrainian validation message is shown`);
      equal(outputs.analysisTokens.textContent, '—', `${scenario}: invalid estimate is not displayed`);
      equal(outputs.analysisTokens.textContent.includes('Infinity'), false, `${scenario}: no Infinity is displayed`);
    });
  }
});

test('zero packages are valid and report a shortage without negative remainder', () => {
  const { form, packages, existingBalance, outputs } = createHarness();
  packages.value = '0';
  existingBalance.value = '0';
  form.dispatch('input');

  equal(packages.getAttribute('aria-invalid'), 'false', 'zero packages is a valid quantity');
  equal(outputs.packageTokens.textContent, '0 токенів', 'zero packages produce zero package tokens');
  equal(outputs.packagePrice.textContent.replace(/\s/g, ''), '0,00грн', 'zero packages cost zero UAH');
  equal(outputs.balance.textContent, 'Недостатньо токенів: бракує 108.', 'shortage is explicit when no tokens are available');
  equal(outputs.balance.textContent.includes('залишиться -'), false, 'shortage is never a negative successful balance');
});

test('simultaneous input errors appear under their own fields and clear independently', () => {
  const { form, existingBalance, packages, duration, errors, outputs } = createHarness();
  existingBalance.value = '10000000000';
  packages.value = '32111111';
  duration.value = '35:253';
  form.dispatch('input');

  equal(Boolean(errors.balance.textContent), true, 'balance error appears below the balance input');
  equal(Boolean(errors.packages.textContent), true, 'package error appears below the package input');
  equal(Boolean(errors.duration.textContent), true, 'duration error appears below the duration input');
  equal(errors.level.textContent, '', 'valid analysis type has no error');
  equal(existingBalance.getAttribute('aria-invalid'), 'true', 'invalid balance is marked');
  equal(packages.getAttribute('aria-invalid'), 'true', 'invalid package count is marked');
  equal(duration.getAttribute('aria-invalid'), 'true', 'invalid duration is marked');
  equal(outputs.analysisTokens.textContent, '—', 'invalid inputs keep result values cleared');

  existingBalance.value = '100';
  form.dispatch('input');
  equal(errors.balance.textContent, '', 'fixing balance clears only its message');
  equal(Boolean(errors.packages.textContent), true, 'package error remains until its field is fixed');
  equal(Boolean(errors.duration.textContent), true, 'duration error remains until its field is fixed');

  packages.value = '1';
  form.dispatch('change');
  equal(errors.packages.textContent, '', 'fixing package count clears its message');
  equal(Boolean(errors.duration.textContent), true, 'duration error remains independently');
  equal(outputs.analysisTokens.textContent, '—', 'remaining invalid duration keeps results cleared');

  duration.value = '35:25';
  form.dispatch('input');
  equal(errors.duration.textContent, '', 'fixing duration clears its message');
  equal(outputs.analysisTokens.textContent, '108 токенів', 'valid fields restore the estimate');
});

test('invalid analysis type has its own error and reset clears every message', () => {
  const { form, packages, existingBalance, duration, level, errors, outputs } = createHarness();
  packages.value = '32111111';
  existingBalance.value = '10000000000';
  duration.value = '35:253';
  level.value = 'unknown';
  form.dispatch('input');

  equal(Boolean(errors.level.textContent), true, 'analysis type error appears beside the select');
  equal(level.getAttribute('aria-invalid'), 'true', 'invalid analysis type is marked');

  form.reset();
  equal(errors.balance.textContent, '', 'reset clears balance error');
  equal(errors.packages.textContent, '', 'reset clears package error');
  equal(errors.duration.textContent, '', 'reset clears duration error');
  equal(errors.level.textContent, '', 'reset clears analysis type error');
  equal(outputs.analysisTokens.textContent, '108 токенів', 'reset recalculates the default estimate');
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
      const { form, duration, errors, outputs } = createHarness();
      duration.value = value;
      form.dispatch('input');

      equal(duration.getAttribute('aria-invalid'), 'true', `${scenario}: duration input is invalid`);
      equal(Boolean(errors.duration.textContent), true, `${scenario}: a Ukrainian validation message is shown`);
      equal(outputs.roundedMinutes.textContent, '—', `${scenario}: invalid duration has no rounded result`);
      equal(outputs.analysisPrice.textContent.includes('NaN'), false, `${scenario}: no NaN is displayed`);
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
  equal(outputs.analysisTokens.textContent.replace(/\s/g, ''), '1500токенів', 'maximum duration has a finite detailed cost');
});

test('reset restores existing balance, packages, duration, analysis type and estimates', () => {
  const { form, packages, existingBalance, duration, level, outputs } = createHarness();
  packages.value = '4';
  existingBalance.value = '300';
  duration.value = '50:54';
  level.value = 'detailed';
  form.dispatch('input');
  form.reset();

  equal(existingBalance.value, '0', 'reset restores zero existing tokens');
  equal(packages.value, '1', 'reset restores one package');
  equal(duration.value, '35:25', 'reset restores the initial duration');
  equal(level.value, 'standard', 'reset restores standard analysis');
  equal(outputs.analysisTokens.textContent, '108 токенів', 'reset restores the initial token estimate');
  equal(outputs.analysisPrice.textContent, '14,40 грн', 'reset restores the initial price estimate');
  equal(outputs.availableTokens.textContent, '750 токенів', 'reset restores initial total availability');
  equal(outputs.balance.textContent, 'Після розбору залишиться 642 токенів.', 'reset restores the initial remainder');
});

test('calculator fields, result labels and analysis link match the new layout', () => {
  const calculatorStart = pageSource.indexOf('<section class="match-estimate" id="match-estimate"');
  const analyzerStart = pageSource.indexOf('<section class="match-analyzer" id="dota-analysis"');
  const calculatorMarkup = calculatorStart >= 0 && analyzerStart > calculatorStart
    ? pageSource.slice(calculatorStart, analyzerStart)
    : '';
  equal(Boolean(calculatorMarkup), true, 'calculator section with navigation id exists');
  equal(calculatorMarkup.includes('name="mode"'), false, 'mode switch is removed');
  equal(calculatorMarkup.includes('Наявні токени'), true, 'existing balance field is present');
  equal(calculatorMarkup.includes('Пакети по 750 токенів (0–100)'), true, 'package field allows zero');
  equal(calculatorMarkup.includes('Баланс і поповнення'), true, 'left card has its new title');
  equal(calculatorMarkup.includes('Загалом доступно'), true, 'left card reports total availability');
  equal(calculatorMarkup.includes('href="#dota-analysis"'), true, 'analysis link targets the analyzer');
  equal(calculatorMarkup.indexOf('match-estimate-results') < calculatorMarkup.indexOf('match-estimate-actions'), true, 'actions follow the results');
  equal(calculatorMarkup.includes('button button-primary match-estimate-analysis-link'), true, 'analysis link uses primary button styling');
  equal((calculatorMarkup.match(/class="match-estimate-field"/g) || []).length, 4, 'each input has a separate field container');
  equal(calculatorMarkup.includes('aria-describedby="match-estimate-balance-error"'), true, 'balance describes its own error message');
  equal(calculatorMarkup.includes('aria-describedby="match-estimate-packages-error"'), true, 'packages describe their own error message');
  equal(calculatorMarkup.includes('aria-describedby="match-estimate-duration-error"'), true, 'duration describes its own error message');
  equal(calculatorMarkup.includes('aria-describedby="match-estimate-level-error"'), true, 'analysis type describes its own error message');
  equal(calculatorMarkup.includes('id="match-estimate-error"'), false, 'shared combined error row is removed');
});
