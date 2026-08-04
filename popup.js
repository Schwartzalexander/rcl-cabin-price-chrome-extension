const defaults = {
  guestMode: "auto",
  manualGuests: 2,
  showPersonNight: false,
  convertUsdToEur: false,
  usdEurRateMode: "auto",
  manualUsdEurRate: null
};
const USD_EUR_RATE_KEY = "rclcpUsdEurRate";
const USD_EUR_RATE_MAX_AGE = 12 * 60 * 60 * 1000;

const radios = [...document.querySelectorAll('input[name="guestMode"]')];
const rateModeRadios = [...document.querySelectorAll('input[name="usdEurRateMode"]')];
const manualGuests = document.getElementById("manualGuests");
const showPersonNight = document.getElementById("showPersonNight");
const convertUsdToEur = document.getElementById("convertUsdToEur");
const currencySettings = document.getElementById("currencySettings");
const manualUsdEurRate = document.getElementById("manualUsdEurRate");
const rateStatus = document.getElementById("rateStatus");
const status = document.getElementById("status");
let currentSettings = { ...defaults };

chrome.storage.sync.get(defaults, (settings) => {
  currentSettings = settings;
  const selected = radios.find((radio) => radio.value === settings.guestMode) || radios[0];
  const selectedRateMode = rateModeRadios.find((radio) => radio.value === settings.usdEurRateMode) || rateModeRadios[0];
  selected.checked = true;
  selectedRateMode.checked = true;
  manualGuests.value = settings.manualGuests;
  showPersonNight.checked = Boolean(settings.showPersonNight);
  convertUsdToEur.checked = Boolean(settings.convertUsdToEur);
  manualUsdEurRate.value = Number.isFinite(Number(settings.manualUsdEurRate)) ? settings.manualUsdEurRate : "";
  updateDisabledState();
  updateRateStatus();
});

radios.forEach((radio) => radio.addEventListener("change", save));
rateModeRadios.forEach((radio) => radio.addEventListener("change", save));
manualGuests.addEventListener("change", save);
manualGuests.addEventListener("input", updateDisabledState);
showPersonNight.addEventListener("change", save);
convertUsdToEur.addEventListener("change", save);
manualUsdEurRate.addEventListener("change", save);

function updateDisabledState() {
  const manual = document.querySelector('input[name="guestMode"]:checked')?.value === "manual";
  const convert = convertUsdToEur.checked;
  const manualRate = document.querySelector('input[name="usdEurRateMode"]:checked')?.value === "manual";
  manualGuests.disabled = !manual;
  currencySettings.hidden = !convert;
  manualUsdEurRate.disabled = !convert || !manualRate;
}

function save() {
  updateDisabledState();
  const guestMode = document.querySelector('input[name="guestMode"]:checked')?.value || "auto";
  const usdEurRateMode = document.querySelector('input[name="usdEurRateMode"]:checked')?.value || "auto";
  const guests = Math.min(12, Math.max(1, Number.parseInt(manualGuests.value, 10) || 2));
  const manualRate = normalizeRate(manualUsdEurRate.value);
  manualGuests.value = guests;
  if (manualRate) manualUsdEurRate.value = manualRate;

  currentSettings = {
    guestMode,
    manualGuests: guests,
    showPersonNight: showPersonNight.checked,
    convertUsdToEur: convertUsdToEur.checked,
    usdEurRateMode,
    manualUsdEurRate: manualRate
  };

  chrome.storage.sync.set(currentSettings, () => {
    status.textContent = "Saved";
    window.setTimeout(() => { status.textContent = ""; }, 1000);
    updateRateStatus();
  });
}

async function updateRateStatus() {
  updateDisabledState();
  if (!currentSettings.convertUsdToEur) {
    rateStatus.textContent = "";
    return;
  }

  if (currentSettings.usdEurRateMode === "manual") {
    const rate = normalizeRate(manualUsdEurRate.value);
    rateStatus.textContent = rate ? `Manual rate active: 1 USD = ${rate} EUR.` : "Enter a manual USD/EUR rate.";
    return;
  }

  rateStatus.textContent = "Loading automatic USD/EUR rate ...";
  try {
    const cached = await readCachedRate();
    const rate = cached || await fetchRate();
    rateStatus.textContent = `Automatic rate active: 1 USD = ${formatRate(rate)} EUR.`;
  } catch (error) {
    rateStatus.textContent = `Automatic lookup failed: ${error.message}. Switch to manual rate if needed.`;
  }
}

function readCachedRate() {
  return new Promise((resolve) => {
    chrome.storage.local.get(USD_EUR_RATE_KEY, (value) => {
      const cached = value?.[USD_EUR_RATE_KEY];
      const rate = Number(cached?.rate);
      const timestamp = Number(cached?.timestamp);
      const fresh = Number.isFinite(timestamp) && Date.now() - timestamp < USD_EUR_RATE_MAX_AGE;
      resolve(Number.isFinite(rate) && rate > 0 && fresh ? rate : null);
    });
  });
}

async function fetchRate() {
  try {
    const response = await fetch("https://api.frankfurter.app/latest?from=USD&to=EUR");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const rate = Number(data?.rates?.EUR);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error("Invalid USD/EUR rate");
    chrome.storage.local.set({ [USD_EUR_RATE_KEY]: { rate, timestamp: Date.now(), error: null } });
    return rate;
  } catch (error) {
    chrome.storage.local.set({ [USD_EUR_RATE_KEY]: { rate: null, timestamp: Date.now(), error: error.message } });
    throw error;
  }
}

function normalizeRate(value) {
  const rate = Number.parseFloat(String(value || "").replace(",", "."));
  return Number.isFinite(rate) && rate > 0 ? Number(rate.toFixed(6)) : null;
}

function formatRate(rate) {
  return new Intl.NumberFormat(navigator.language || "en-US", { maximumFractionDigits: 4 }).format(rate);
}
