const estimateForm = document.querySelector('#match-estimate-form');

if (estimateForm) {
  const packages = estimateForm.elements.namedItem('packages');
  const existingBalance = estimateForm.elements.namedItem('balance');
  const duration = estimateForm.elements.namedItem('duration');
  const level = estimateForm.elements.namedItem('level');
  const balanceError = document.querySelector('#match-estimate-balance-error');
  const packagesError = document.querySelector('#match-estimate-packages-error');
  const durationError = document.querySelector('#match-estimate-duration-error');
  const levelError = document.querySelector('#match-estimate-level-error');
  const currentBalanceOutput = document.querySelector('#match-estimate-current-balance');
  const packageTokens = document.querySelector('#match-estimate-package-tokens');
  const availableTokens = document.querySelector('#match-estimate-available-tokens');
  const packagePrice = document.querySelector('#match-estimate-package-price');
  const roundedMinutes = document.querySelector('#match-estimate-rounded-minutes');
  const analysisTokens = document.querySelector('#match-estimate-analysis-tokens');
  const analysisPrice = document.querySelector('#match-estimate-analysis-price');
  const balanceStatus = document.querySelector('#match-estimate-balance');
  const analysisRates = new Map([['standard', 3], ['detailed', 5]]);
  const tokenFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });
  const currencyFormat = new Intl.NumberFormat('uk-UA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const tokensPerPackage = 750;
  const pricePerPackage = 100;
  const maximumPackages = 100;
  const maximumBalance = 1000000;
  const maximumDurationMinutes = 300;

  function validatePackages(rawValue) {
    const raw = rawValue.trim();
    if (!raw) return 'Вкажіть кількість пакетів від 0 до 100.';
    if (/[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/.test(raw)) return 'Кількість пакетів введіть цифрами, без літер.';
    if (raw.startsWith('-')) return 'Кількість пакетів не може бути від’ємною.';
    if (/[.,]/.test(raw)) return 'Кількість пакетів має бути цілим числом.';
    if (!/^\d+$/.test(raw)) return 'Введіть цілу кількість пакетів від 0 до 100.';

    const count = Number(raw);
    if (!Number.isSafeInteger(count)) return 'Число пакетів завелике для точного розрахунку.';
    if (count > maximumPackages) return 'Максимальна кількість пакетів — 100.';
    return '';
  }

  function validateBalance(rawValue) {
    const raw = rawValue.trim();
    if (!raw) return 'Вкажіть наявну кількість токенів від 0 до 1 000 000.';
    if (/[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/.test(raw)) return 'Наявні токени введіть цифрами, без літер.';
    if (raw.startsWith('-')) return 'Баланс токенів не може бути від’ємним.';
    if (/[.,]/.test(raw)) return 'Баланс токенів має бути цілим числом.';
    if (!/^\d+$/.test(raw)) return 'Введіть ціле число токенів від 0 до 1 000 000.';

    const count = Number(raw);
    if (!Number.isSafeInteger(count)) return 'Баланс завеликий для точного розрахунку.';
    if (count > maximumBalance) return 'Максимальний баланс — 1 000 000 токенів.';
    return '';
  }

  function parseDuration(rawValue) {
    const raw = rawValue.trim();
    if (!raw) return { error: 'Вкажіть тривалість у форматі хв:сс, наприклад 35:25.' };
    if (/[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/.test(raw)) {
      return { error: 'Тривалість введіть цифрами у форматі хв:сс.' };
    }
    if (raw.startsWith('-') || /:-/.test(raw)) {
      return { error: 'Тривалість не може бути від’ємною.' };
    }
    if (/[.,]/.test(raw)) return { error: 'Використовуйте цілі хвилини й секунди без дробової частини.' };

    const match = /^(\d+):(\d{2})$/.exec(raw);
    if (!match) return { error: 'Введіть час у форматі хв:сс, наприклад 35:25.' };

    const minutes = Number(match[1]);
    const seconds = Number(match[2]);
    if (!Number.isSafeInteger(minutes) || !Number.isSafeInteger(seconds)) {
      return { error: 'Вказана тривалість завелика для точного розрахунку.' };
    }
    if (seconds > 59) return { error: 'Кількість секунд має бути від 00 до 59.' };
    if (minutes > maximumDurationMinutes) return { error: 'Максимальна тривалість матчу — 300:00.' };

    const totalSeconds = minutes * 60 + seconds;
    if (!Number.isSafeInteger(totalSeconds)) {
      return { error: 'Вказана тривалість завелика для точного розрахунку.' };
    }
    if (totalSeconds < 1) return { error: 'Тривалість має бути щонайменше 1 секунда.' };
    if (totalSeconds > maximumDurationMinutes * 60) {
      return { error: 'Максимальна тривалість матчу — 300:00.' };
    }
    return { totalSeconds, roundedMinutes: Math.ceil(totalSeconds / 60) };
  }

  function showInvalidEstimate() {
    currentBalanceOutput.textContent = '—';
    packageTokens.textContent = '—';
    availableTokens.textContent = '—';
    packagePrice.textContent = '—';
    roundedMinutes.textContent = '—';
    analysisTokens.textContent = '—';
    analysisPrice.textContent = '—';
    balanceStatus.textContent = '—';
    balanceStatus.setAttribute('data-state', 'invalid');
  }

  function updateEstimate() {
    const packagesErrorMessage = validatePackages(packages.value);
    const balanceErrorMessage = validateBalance(existingBalance.value);
    const parsedDuration = parseDuration(duration.value);
    const rate = analysisRates.get(level.value);
    const durationErrorMessage = parsedDuration.error || '';
    const levelErrorMessage = rate === undefined ? 'Оберіть тип аналізу.' : '';

    balanceError.textContent = balanceErrorMessage;
    packagesError.textContent = packagesErrorMessage;
    durationError.textContent = durationErrorMessage;
    levelError.textContent = levelErrorMessage;

    packages.setAttribute('aria-invalid', String(Boolean(packagesErrorMessage)));
    existingBalance.setAttribute('aria-invalid', String(Boolean(balanceErrorMessage)));
    duration.setAttribute('aria-invalid', String(Boolean(durationErrorMessage)));
    level.setAttribute('aria-invalid', String(Boolean(levelErrorMessage)));

    if (packagesErrorMessage || balanceErrorMessage || durationErrorMessage || levelErrorMessage) {
      showInvalidEstimate();
      return;
    }

    const existingTokenCount = Number(existingBalance.value.trim());
    const packageCount = Number(packages.value.trim());
    const packageTokenCount = packageCount * tokensPerPackage;
    const totalAvailableTokens = existingTokenCount + packageTokenCount;
    const analysisTokenCost = parsedDuration.roundedMinutes * rate;
    const analysisHryvniaCost = analysisTokenCost * pricePerPackage / tokensPerPackage;

    currentBalanceOutput.textContent = `${tokenFormat.format(existingTokenCount)} токенів`;
    packageTokens.textContent = `${tokenFormat.format(packageTokenCount)} токенів`;
    availableTokens.textContent = `${tokenFormat.format(totalAvailableTokens)} токенів`;
    packagePrice.textContent = `${currencyFormat.format(packageCount * pricePerPackage)} грн`;
    roundedMinutes.textContent = `${tokenFormat.format(parsedDuration.roundedMinutes)} хв`;
    analysisTokens.textContent = `${tokenFormat.format(analysisTokenCost)} токенів`;
    analysisPrice.textContent = `${currencyFormat.format(analysisHryvniaCost)} грн`;

    if (analysisTokenCost > totalAvailableTokens) {
      const shortfall = analysisTokenCost - totalAvailableTokens;
      balanceStatus.textContent = `Недостатньо токенів: бракує ${tokenFormat.format(shortfall)}.`;
      balanceStatus.setAttribute('data-state', 'insufficient');
    } else {
      const remainingTokens = totalAvailableTokens - analysisTokenCost;
      balanceStatus.textContent = `Після розбору залишиться ${tokenFormat.format(remainingTokens)} токенів.`;
      balanceStatus.setAttribute('data-state', 'enough');
    }
  }

  estimateForm.addEventListener('input', updateEstimate);
  estimateForm.addEventListener('change', updateEstimate);
  estimateForm.addEventListener('submit', (event) => event.preventDefault());
  estimateForm.addEventListener('reset', () => {
    window.setTimeout(updateEstimate, 0);
  });
  updateEstimate();
}
