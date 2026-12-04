(() => {
  "use strict";

  const PRICE_SELECTOR = '[data-testid^="cruise-price-label-"]';
  const NEW_PRICE_SELECTOR = '[data-testid="price-amount"]';
  const AVG_LABEL_SELECTOR = '[data-testid^="cruise-price-avg-label-"]';
  const CARD_SELECTOR = '[data-testid^="cruise-card-container_"], [id^="cruise-card_"], article[data-testid="itinerary-card"]';
  const SORT_PANEL_ID = "rclcp-sort-panel";
  const PRICE_BOX_CLASS = "rclcp-price-box";
  const DEFAULT_SETTINGS = {
    guestMode: "auto",
    manualGuests: 2,
    showPersonNight: false,
    convertUsdToEur: false,
    usdEurRateMode: "auto",
    manualUsdEurRate: null
  };
  const USD_EUR_RATE_KEY = "rclcpUsdEurRate";
  const USD_EUR_RATE_MAX_AGE = 12 * 60 * 60 * 1000;
  const USD_PRICE_PATTERN = /(^|[^\w])(?:US\s*\$|\$|USD\s*\$?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)(?:\s*USD\b)?/g;
  const USD_SUFFIX_PRICE_PATTERN = /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*USD\b/g;

  let settings = { ...DEFAULT_SETTINGS };
  let scheduled = false;
  let originalSequence = 0;
  let currentSortMode = "cabinNightAsc";
  let defaultSortApplied = false;
  let loadAllActive = false;
  let loadAllMissingAttempts = 0;
  let usdEurRate = null;
  let appliedUsdEurRate = null;

  const i18n = getUiText();

  init();

  async function init() {
    settings = await loadSettings();
    await ensureUsdEurRate();
    scheduleProcess();

    const observer = new MutationObserver(scheduleProcess);
    observer.observe(document.documentElement, { childList: true, subtree: true });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[USD_EUR_RATE_KEY] && settings.usdEurRateMode === "auto") {
        const rate = Number(changes[USD_EUR_RATE_KEY].newValue?.rate);
        usdEurRate = Number.isFinite(rate) && rate > 0 ? rate : null;
        document.querySelectorAll(`.${PRICE_BOX_CLASS}`).forEach((node) => node.remove());
        scheduleProcess();
        return;
      }

      if (area !== "sync") return;
      if (changes.guestMode) settings.guestMode = changes.guestMode.newValue;
      if (changes.manualGuests) settings.manualGuests = changes.manualGuests.newValue;
      if (changes.showPersonNight) settings.showPersonNight = changes.showPersonNight.newValue;
      if (changes.convertUsdToEur) settings.convertUsdToEur = changes.convertUsdToEur.newValue;
      if (changes.usdEurRateMode) settings.usdEurRateMode = changes.usdEurRateMode.newValue;
      if (changes.manualUsdEurRate) settings.manualUsdEurRate = changes.manualUsdEurRate.newValue;
      document.querySelectorAll(`.${PRICE_BOX_CLASS}`).forEach((node) => node.remove());
      ensureUsdEurRate().finally(scheduleProcess);
    });
  }

  function loadSettings() {
    return new Promise((resolve) => {
      chrome.storage.sync.get(DEFAULT_SETTINGS, (value) => resolve(value));
    });
  }

  function scheduleProcess() {
    if (scheduled) return;
    scheduled = true;
    window.setTimeout(() => {
      scheduled = false;
      processPageUsdPrices();
      processCards();
      ensureSortPanel();
      applyDefaultSort();
      updateSortCount();
    }, 250);
  }

  function processCards() {
    getPriceElements().forEach((priceElement) => {
      try {
        enhancePrice(priceElement);
      } catch (error) {
        console.debug("Cruise Cabin Price: unable to process card", error);
      }
    });
  }

  function enhancePrice(priceElement) {
    const detailsRoot = findDetailsRoot(priceElement);
    if (!detailsRoot) return;

    const sortableUnit = findSortableUnit(detailsRoot, priceElement);
    if (!sortableUnit) return;

    if (!sortableUnit.dataset.rclcpOriginalIndex) {
      sortableUnit.dataset.rclcpOriginalIndex = String(originalSequence++);
    }

    const price = readPrice(priceElement, detailsRoot);
    const nights = readNights(priceElement, sortableUnit);
    const guestInfo = determineGuestInfo(detailsRoot);

    if (!price || !nights || !guestInfo || guestInfo.count < 1) return;

    const displayedPrice = convertPriceForDisplay(price);
    const cabinTotal = displayedPrice.amount * guestInfo.count;
    const cabinPerNight = cabinTotal / nights;
    const personPerNight = displayedPrice.amount / nights;

    sortableUnit.dataset.rclcpPricePerson = String(displayedPrice.amount);
    sortableUnit.dataset.rclcpCabinTotal = String(cabinTotal);
    sortableUnit.dataset.rclcpCabinNight = String(cabinPerNight);
    sortableUnit.dataset.rclcpPersonNight = String(personPerNight);
    sortableUnit.dataset.rclcpNights = String(nights);

    let box = detailsRoot.querySelector(`.${PRICE_BOX_CLASS}`);
    if (!box) {
      box = document.createElement("div");
      box.className = `${PRICE_BOX_CLASS} ${priceElement.dataset.rclcpFallbackPrice === "true" ? "rclcp-price-box--fallback" : ""}`.trim();
      placePriceBox(box, detailsRoot, priceElement);
    }

    const warning = guestInfo.assumed
      ? `<div class="rclcp-warning">${escapeHtml(i18n.assumedGuests.replace("{count}", guestInfo.count))}</div>`
      : "";

    const personNight = settings.showPersonNight
      ? `<div class="rclcp-person-night">${escapeHtml(formatMoney(personPerNight, displayedPrice.currencyCode, displayedPrice.symbol))} ${escapeHtml(i18n.perPersonNight)}</div>`
      : "";

    const conversionNote = displayedPrice.converted
      ? `<div class="rclcp-details">${escapeHtml(i18n.convertedUsd.replace("{rate}", formatRate(displayedPrice.rate)))}</div>`
      : "";

    box.innerHTML = `
      <div class="rclcp-total">${escapeHtml(formatMoney(cabinTotal, displayedPrice.currencyCode, displayedPrice.symbol))} ${escapeHtml(i18n.perCabin)}</div>
      <div class="rclcp-night">${escapeHtml(formatMoney(cabinPerNight, displayedPrice.currencyCode, displayedPrice.symbol))} ${escapeHtml(i18n.perCabinNight)}</div>
      ${personNight}
      ${conversionNote}
      ${warning}
    `;

    box.title = displayedPrice.converted
      ? [
        `${formatMoney(price.amount * guestInfo.count, price.currencyCode, price.symbol)} ${i18n.perCabin}`,
        `${formatMoney((price.amount * guestInfo.count) / nights, price.currencyCode, price.symbol)} ${i18n.perCabinNight}`,
        ...(settings.showPersonNight ? [`${formatMoney(price.amount / nights, price.currencyCode, price.symbol)} ${i18n.perPersonNight}`] : [])
      ].join("\n")
      : "";
  }

  async function ensureUsdEurRate() {
    if (!shouldConvertUsdToEur()) {
      usdEurRate = null;
      return;
    }

    if (settings.usdEurRateMode === "manual") {
      const manualRate = Number(settings.manualUsdEurRate);
      usdEurRate = Number.isFinite(manualRate) && manualRate > 0 ? manualRate : null;
      return;
    }

    const cached = await readCachedUsdEurRate();
    if (cached) {
      usdEurRate = cached;
      return;
    }

    try {
      const response = await fetch("https://api.frankfurter.app/latest?from=USD&to=EUR");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const rate = Number(data?.rates?.EUR);
      if (!Number.isFinite(rate) || rate <= 0) throw new Error("Invalid USD/EUR rate");
      usdEurRate = rate;
      chrome.storage.local.set({ [USD_EUR_RATE_KEY]: { rate, timestamp: Date.now(), error: null } });
    } catch (error) {
      console.debug("Cruise Cabin Price: unable to load USD/EUR rate", error);
      usdEurRate = null;
      chrome.storage.local.set({ [USD_EUR_RATE_KEY]: { rate: null, timestamp: Date.now(), error: error.message } });
    }
  }

  function readCachedUsdEurRate() {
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

  function convertPriceForDisplay(price) {
    if (!shouldConvertUsdToEur() || price.currencyCode !== "USD" || !usdEurRate) return price;
    return { amount: price.amount * usdEurRate, symbol: "€", currencyCode: "EUR", converted: true, rate: usdEurRate };
  }

  function processPageUsdPrices() {
    if (!shouldConvertUsdToEur() || !usdEurRate) {
      restoreConvertedUsdPrices();
      appliedUsdEurRate = null;
      return;
    }

    if (appliedUsdEurRate !== usdEurRate) {
      restoreConvertedUsdPrices();
      appliedUsdEurRate = usdEurRate;
    }

    convertRoyalSplitPriceElements(document.body);
    convertSplitUsdElements(document.body);
    convertUsdTextNodes(document.body);
  }

  function restoreConvertedUsdPrices() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (node.rclcpOriginalUsdText) {
        node.nodeValue = node.rclcpOriginalUsdText;
        delete node.rclcpOriginalUsdText;
        restoreTitle(node.parentElement);
      }
      node = walker.nextNode();
    }

    document.querySelectorAll("[data-rclcp-original-usd-text]").forEach((node) => {
      if (node.dataset.rclcpOriginalUsdHtml) {
        node.innerHTML = node.dataset.rclcpOriginalUsdHtml;
        delete node.dataset.rclcpOriginalUsdHtml;
      } else {
        node.textContent = node.dataset.rclcpOriginalUsdText;
      }
      restoreTitle(node);
      delete node.dataset.rclcpOriginalUsdText;
    });
  }

  function convertUsdTextNodes(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !containsUsdPrice(node.nodeValue)) return NodeFilter.FILTER_REJECT;
        return shouldSkipUsdConversionNode(node.parentElement) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });

    let node = walker.nextNode();
    while (node) {
      const original = node.rclcpOriginalUsdText || node.nodeValue;
      const converted = convertUsdPriceText(original);
      if (converted !== original) {
        node.rclcpOriginalUsdText = original;
        node.nodeValue = converted;
        setOriginalPriceTitle(node.parentElement, original);
      }
      node = walker.nextNode();
    }
  }

  function convertSplitUsdElements(root) {
    root.querySelectorAll("span, p, div, strong, b").forEach((node) => {
      if (node.querySelector?.('[data-testid^="cruise-price-label-"]')) return;
      if (node.dataset.rclcpOriginalUsdText || shouldSkipUsdConversionNode(node)) return;
      if (!isCompactPriceElement(node)) return;

      const original = normalizeText(node.textContent);
      const converted = convertUsdPriceText(original);
      if (converted === original) return;

      node.dataset.rclcpOriginalUsdText = original;
      setOriginalPriceTitle(node, original);
      node.textContent = converted;
    });
  }

  function convertRoyalSplitPriceElements(root) {
    root.querySelectorAll('[data-testid^="cruise-price-label-"]').forEach((node) => {
      if (node.dataset.rclcpOriginalUsdText || shouldSkipUsdConversionNode(node)) return;

      const text = normalizeText(node.textContent);
      const match = text.match(/^(?:US\s*\$|\$|USD\s*\$?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)$/);
      if (!match) return;

      const convertedAmount = parseLocalizedNumber(match[1]) * usdEurRate;
      const spans = node.querySelectorAll("span");
      node.dataset.rclcpOriginalUsdText = text;
      node.dataset.rclcpOriginalUsdHtml = node.innerHTML;
      setOriginalPriceTitle(node, text);

      if (spans.length >= 2) {
        spans[0].textContent = "€";
        spans[1].textContent = formatNumber(convertedAmount);
        return;
      }

      node.textContent = formatMoney(convertedAmount, "EUR", "€");
    });
  }

  function isCompactPriceElement(node) {
    const text = normalizeText(node.textContent);
    if (text.length < 2 || text.length > 80 || !containsUsdPrice(text)) return false;
    const children = [...node.children];
    if (!children.length) return false;
    return children.every((child) => ["SPAN", "SUP", "SUB", "STRONG", "B"].includes(child.tagName));
  }

  function shouldSkipUsdConversionNode(node) {
    return !node || node.closest(`script, style, noscript, textarea, input, select, option, svg, canvas, .${PRICE_BOX_CLASS}, #${SORT_PANEL_ID}`);
  }

  function setOriginalPriceTitle(node, originalText) {
    if (!node || node.dataset.rclcpOriginalTitle !== undefined) return;
    node.dataset.rclcpOriginalTitle = node.getAttribute("title") || "";
    node.title = `${i18n.originalPrice}: ${normalizeText(originalText)}`;
  }

  function restoreTitle(node) {
    if (node.dataset.rclcpOriginalTitle === undefined) return;
    if (node.dataset.rclcpOriginalTitle) {
      node.title = node.dataset.rclcpOriginalTitle;
    } else {
      node.removeAttribute("title");
    }
    delete node.dataset.rclcpOriginalTitle;
  }

  function containsUsdPrice(text) {
    USD_PRICE_PATTERN.lastIndex = 0;
    USD_SUFFIX_PRICE_PATTERN.lastIndex = 0;
    return USD_PRICE_PATTERN.test(text) || USD_SUFFIX_PRICE_PATTERN.test(text);
  }

  function convertUsdPriceText(text) {
    USD_PRICE_PATTERN.lastIndex = 0;
    USD_SUFFIX_PRICE_PATTERN.lastIndex = 0;
    return text
      .replace(USD_PRICE_PATTERN, (_match, prefix, amount) => `${prefix}${formatMoney(parseLocalizedNumber(amount) * usdEurRate, "EUR", "€")}`)
      .replace(USD_SUFFIX_PRICE_PATTERN, (_match, amount) => formatMoney(parseLocalizedNumber(amount) * usdEurRate, "EUR", "€"));
  }

  function shouldConvertUsdToEur() {
    return Boolean(settings.convertUsdToEur) && isUsCruiseSite();
  }

  function isUsCruiseSite() {
    const host = location.hostname.toLowerCase();
    return host === "royalcaribbean.com" || host.endsWith(".royalcaribbean.com") ||
      host === "celebritycruises.com" || host.endsWith(".celebritycruises.com") ||
      host === "celebrity.com" || host.endsWith(".celebrity.com");
  }

  function placePriceBox(box, detailsRoot, priceElement) {
    if (detailsRoot.matches('article[data-testid="itinerary-card"]')) {
      const actions = detailsRoot.querySelector('[data-testid="view-itinerary-link"]')?.parentElement;
      if (actions) actions.classList.add("rclcp-itinerary-actions");
    }

    const buttons = findCardButtons(detailsRoot);
    if (priceElement.dataset.rclcpFallbackPrice === "true" && buttons) {
      buttons.insertAdjacentElement("afterend", box);
      return;
    }

    (priceElement.parentElement || priceElement).append(box);
  }

  function findCardButtons(detailsRoot) {
    return [...detailsRoot.querySelectorAll("div")].find((node) => {
      const text = normalizeText(node.textContent);
      if (text.length > 120) return false;
      return /view\s+itinerary/i.test(text) && /view\s+\d+\s+dates?/i.test(text);
    });
  }

  function findDetailsRoot(priceElement) {
    return priceElement.closest(CARD_SELECTOR) || priceElement.closest('[class*="RefinedCruiseCardDetails"]') || climbUntil(priceElement, (node) => {
      return node.querySelector?.('[data-testid^="cruise-ship-label-"]') &&
        node.querySelector?.('[data-testid^="cruise-view-dates-button-"]');
    }) || climbUntil(priceElement, looksLikeCruiseCard);
  }

  function looksLikeCruiseCard(node) {
    const text = normalizeText(node.textContent);
    if (text.length > 2500) return false;
    return /avg\s+per\s+person/i.test(text) &&
      /(view\s+(?:itinerary|\d+\s+dates?|dates?)|select|book)/i.test(text) &&
      /(\d{1,3})\s*(?:nächte|nacht|nights?|nuits?|noches?|notti?|noites?)/i.test(text) &&
      /(?:US\$|A\$|C\$|R\$|[$€£]|\b(?:USD|EUR|GBP|AUD|CAD|BRL|SGD)\b)\s*\d|\d[\d.,]*\s*(?:USD|EUR|GBP|AUD|CAD|BRL|SGD)\b/i.test(text);
  }

  function getPriceElements() {
    const elements = new Set(document.querySelectorAll(`${PRICE_SELECTOR}, ${NEW_PRICE_SELECTOR}`));

    document.querySelectorAll("p, span, div").forEach((node) => {
      const text = normalizeText(node.textContent);
      if (!/^avg\s+per\s+person\*?\s+for$/i.test(text)) return;
      if (!findDetailsRoot(node)) return;
      node.dataset.rclcpFallbackPrice = "true";
      elements.add(node);
    });

    return [...elements];
  }

  function findSortableUnit(detailsRoot, priceElement) {
    if (priceElement.dataset.rclcpFallbackPrice === "true" || detailsRoot.matches(CARD_SELECTOR)) return detailsRoot;

    let current = detailsRoot;
    let best = detailsRoot;

    while (current.parentElement && current.parentElement !== document.body) {
      const parent = current.parentElement;
      const priceCount = parent.querySelectorAll(`${PRICE_SELECTOR}, ${NEW_PRICE_SELECTOR}`).length;

      if (priceCount !== 1) break;
      best = parent;
      current = parent;

      if (current.matches("article, li")) break;
    }

    // Avoid selecting a huge page-level wrapper when only one card is loaded.
    if (best.getBoundingClientRect().height > window.innerHeight * 2.5) return detailsRoot;
    return best;
  }

  function climbUntil(start, predicate) {
    let current = start.parentElement;
    while (current && current !== document.body) {
      if (predicate(current)) return current;
      current = current.parentElement;
    }
    return null;
  }

  function readPrice(priceElement, detailsRoot) {
    if (priceElement.matches(NEW_PRICE_SELECTOR)) {
      return readPriceFromText(priceElement.textContent || "");
    }

    const spans = priceElement.querySelectorAll("span");
    if (spans.length >= 2) {
      const symbol = spans[0].textContent.trim();
      const amount = parseLocalizedNumber(spans[1].textContent);
      if (Number.isFinite(amount)) return { amount, symbol, currencyCode: detectCurrencyCode(symbol) };
    }

    return readPriceFromText(detailsRoot.textContent || priceElement.textContent || "");
  }

  function readPriceFromText(text) {
    const afterAverageLabel = normalizeText(text).split(/(?:avg\s+per\s+person|durchschn\.\s*pro\s*person)\*?\s+für/i).pop() || text;
    const symbolMatch = afterAverageLabel.match(/(US\$|A\$|C\$|R\$|[$€£])\s*([\d.,]+)(?:\s*(USD|EUR|GBP|AUD|CAD|BRL|SGD))?/i);
    if (symbolMatch) {
      const amount = parseLocalizedNumber(symbolMatch[2]);
      if (Number.isFinite(amount)) return { amount, symbol: symbolMatch[1], currencyCode: symbolMatch[3] || detectCurrencyCode(symbolMatch[1]) };
    }

    const codeMatch = afterAverageLabel.match(/([\d.,]+)\s*(USD|EUR|GBP|AUD|CAD|BRL|SGD)\b/i);
    if (!codeMatch) return null;

    const amount = parseLocalizedNumber(codeMatch[1]);
    const currencyCode = codeMatch[2].toUpperCase();
    return Number.isFinite(amount) ? { amount, symbol: symbolForCurrency(currencyCode), currencyCode } : null;
  }

  function readNights(priceElement, card) {
    const packageCode = card.getAttribute("data-package-code") || "";
    const packageNights = packageCode.match(/^[A-Z]{2}(\d{1,3})[A-Z]/i);
    if (packageNights) {
      const result = Number.parseInt(packageNights[1], 10);
      if (result > 0 && result < 200) return result;
    }

    const startDate = Date.parse(card.getAttribute("data-start-date") || "");
    const endDate = Date.parse(card.getAttribute("data-end-date") || "");
    if (Number.isFinite(startDate) && Number.isFinite(endDate) && endDate > startDate) {
      return Math.round((endDate - startDate) / 86400000);
    }

    const testId = priceElement.getAttribute("data-testid") || "";
    const itineraryCode = testId.replace(/^cruise-price-label-/, "").split("-")[0];
    const codeMatch = itineraryCode.match(/^[A-Z]{2}(\d{2,3})[A-Z]{3}/i);
    if (codeMatch) {
      const result = Number.parseInt(codeMatch[1], 10);
      if (result > 0 && result < 200) return result;
    }

    const textMatch = card.textContent.match(/(\d{1,3})\s*(?:nächte|nacht|nights?|nuits?|noches?|notti?|noites?)/i);
    return textMatch ? Number.parseInt(textMatch[1], 10) : null;
  }

  function determineGuestInfo(detailsRoot) {
    if (settings.guestMode === "manual") {
      return { count: clampGuestCount(settings.manualGuests), source: "manual", assumed: false };
    }

    const occupancyText = detailsRoot.querySelector('[data-testid="guest-count-label"]')?.textContent?.trim() ||
      detailsRoot.querySelector(AVG_LABEL_SELECTOR)?.nextElementSibling?.textContent?.trim() || "";
    const fromCard = parseGuestCount(occupancyText);
    if (fromCard) return { count: fromCard, source: "card", assumed: false };

    const fromCardText = parseGuestCount(detailsRoot.textContent || "");
    if (fromCardText) return { count: fromCardText, source: "card", assumed: false };

    const fromUrl = readGuestCountFromUrl();
    if (fromUrl) return { count: fromUrl, source: "url", assumed: false };

    const fromFilter = readGuestCountFromVisibleFilter();
    if (fromFilter) return { count: fromFilter, source: "filter", assumed: false };

    // The US search HTML currently has show-number-of-guests=false and empty occupancy labels.
    // Royal Caribbean's search cards then use the standard double-occupancy price.
    return { count: 2, source: "default", assumed: true };
  }

  function parseGuestCount(text) {
    if (!text) return null;
    const adults = firstInt(text, [/(\d+)\s*(?:erwachsene[nr]?|adult(?:e|s)?|adultes?|adultos?|adulti)/i]);
    const children = firstInt(text, [/(\d+)\s*(?:kinder?|kind|children|child|kids?|enfants?|niños?|niñas?|bambini?|crianças?)/i]);
    const infants = firstInt(text, [/(\d+)\s*(?:babys?|babies|infants?)/i]);
    if (adults !== null) return adults + (children || 0) + (infants || 0);

    const direct = text.match(/(\d+)\s*(?:gäste|guests|personen|people|travelers|travellers)/i);
    return direct ? Number.parseInt(direct[1], 10) : null;
  }

  function firstInt(text, patterns) {
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) return Number.parseInt(match[1], 10);
    }
    return null;
  }

  function readGuestCountFromUrl() {
    const params = new URLSearchParams(location.search);
    for (const key of ["guests", "guestCount", "numberOfGuests", "pax", "travelers", "travellers"]) {
      const value = positiveInt(params.get(key));
      if (value) return value;
    }

    const adults = readParam(params, ["adults", "adultCount", "numberOfAdults"]);
    const children = readParam(params, ["children", "childCount", "numberOfChildren", "kids"]);
    const infants = readParam(params, ["infants", "infantCount"]);
    return adults ? adults + (children || 0) + (infants || 0) : null;
  }

  function readParam(params, keys) {
    for (const key of keys) {
      const value = positiveInt(params.get(key));
      if (value) return value;
    }
    return null;
  }

  function readGuestCountFromVisibleFilter() {
    const candidates = document.querySelectorAll('[data-testid*="guest" i], [data-testid*="occupancy" i], button, [role="button"]');
    for (const node of candidates) {
      if (node.closest(`.${PRICE_BOX_CLASS}`)) continue;
      const text = node.textContent?.replace(/\s+/g, " ").trim() || "";
      if (text.length > 100) continue;
      const parsed = parseGuestCount(text);
      if (parsed && /(guest|gäste|personen|people|traveler|traveller)/i.test(text)) return parsed;
    }
    return null;
  }

  function ensureSortPanel() {
    if (!getPriceElements().length) return;

    let panel = document.getElementById(SORT_PANEL_ID);
    if (!panel) {
      panel = document.createElement("div");
      panel.id = SORT_PANEL_ID;
      panel.className = "rclcp-sort-panel";
      panel.innerHTML = `
      <label for="rclcp-sort-select">${escapeHtml(i18n.sortLabel)}</label>
      <select id="rclcp-sort-select"></select>
      <button type="button" class="rclcp-sort-button" data-rclcp-action="load-more">${escapeHtml(i18n.loadMore)}</button>
      <button type="button" class="rclcp-sort-button" data-rclcp-action="load-all">${escapeHtml(i18n.loadAll)}</button>
      <button type="button" class="rclcp-sort-button" data-rclcp-action="resort">${escapeHtml(i18n.resort)}</button>
      <span class="rclcp-sort-count"></span>
    `;

      panel.querySelector("select").addEventListener("change", (event) => {
        currentSortMode = event.target.value;
        sortLoadedCards(currentSortMode);
      });
      panel.querySelector('[data-rclcp-action="load-more"]').addEventListener("click", loadMoreCruises);
      panel.querySelector('[data-rclcp-action="load-all"]').addEventListener("click", loadAllCruises);
      panel.querySelector('[data-rclcp-action="resort"]').addEventListener("click", resortLoadedCards);
    }

    updateSortOptions(panel);
    placeSortPanel(panel);
    updateLoadMoreState();
  }

  function updateSortOptions(panel) {
    const select = panel.querySelector("select");
    const selected = currentSortMode;
    const options = [
      ["original", i18n.original],
      ["cabinNightAsc", i18n.cabinNightAsc],
      ["cabinNightDesc", i18n.cabinNightDesc],
      ...(settings.showPersonNight ? [["personNightAsc", i18n.personNightAsc], ["personNightDesc", i18n.personNightDesc]] : []),
      ["cabinTotalAsc", i18n.cabinTotalAsc],
      ["cabinTotalDesc", i18n.cabinTotalDesc],
      ["nightsAsc", i18n.nightsAsc],
      ["nightsDesc", i18n.nightsDesc]
    ];
    const valid = options.some(([value]) => value === selected);
    const signature = options.map(([value]) => value).join("|");
    if (select.dataset.rclcpOptions === signature) return;

    select.innerHTML = options.map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join("");
    select.dataset.rclcpOptions = signature;
    currentSortMode = valid ? selected : "cabinNightAsc";
    select.value = currentSortMode;
  }

  function applyDefaultSort() {
    if (defaultSortApplied) return;
    if (getSortableUnits().length < 2) return;
    defaultSortApplied = true;
    sortLoadedCards(currentSortMode);
  }

  function placeSortPanel(panel) {
    const newLayoutCard = document.querySelector('article[data-testid="itinerary-card"]');
    if (newLayoutCard?.parentElement) {
      if (panel.nextElementSibling !== newLayoutCard) newLayoutCard.parentElement.insertBefore(panel, newLayoutCard);
      panel.classList.add("rclcp-sort-panel--itinerary");
      return;
    }

    const heading = findResultsHeading();
    const titleRow = heading?.closest('[data-testid="number-results-label"]');
    if (titleRow) {
      if (panel.previousElementSibling === titleRow) return;
      titleRow.insertAdjacentElement("afterend", panel);
      return;
    }
    if (heading) {
      if (panel.previousElementSibling === heading) return;
      heading.insertAdjacentElement("afterend", panel);
      return;
    }
    const nativeSort = findNativeSortControl();
    const firstPrice = getPriceElements()[0];
    const insertionTarget = nativeSort?.parentElement || firstPrice?.closest("main") || document.body;
    if (nativeSort?.parentElement) {
      if (panel.previousElementSibling !== nativeSort.parentElement) nativeSort.parentElement.insertAdjacentElement("afterend", panel);
    } else if (insertionTarget.firstElementChild !== panel) {
      insertionTarget.insertAdjacentElement("afterbegin", panel);
    }
  }

  function resortLoadedCards() {
    sortLoadedCards(currentSortMode);
  }

  function loadMoreCruises() {
    const button = findLoadMoreButton();
    const statusNode = document.querySelector(`#${SORT_PANEL_ID} .rclcp-sort-count`);
    if (!button) {
      updateLoadMoreState();
      if (statusNode) statusNode.textContent = i18n.allLoaded;
      return;
    }

    button.click();
    if (statusNode) statusNode.textContent = i18n.loadingMore;
    window.setTimeout(() => {
      scheduleProcess();
      resortLoadedCards();
      updateLoadMoreState();
    }, 1200);
  }

  function loadAllCruises() {
    if (loadAllActive) return;
    loadAllActive = true;
    loadAllMissingAttempts = 0;
    updateLoadMoreState();
    loadNextCruisePage();
  }

  function loadNextCruisePage() {
    const button = findLoadMoreButton();
    const statusNode = document.querySelector(`#${SORT_PANEL_ID} .rclcp-sort-count`);
    if (!button) {
      if (loadAllMissingAttempts < 3) {
        loadAllMissingAttempts += 1;
        if (statusNode) statusNode.textContent = i18n.loadingAll;
        window.setTimeout(loadNextCruisePage, 900);
        return;
      }

      loadAllActive = false;
      scheduleProcess();
      window.setTimeout(() => {
        resortLoadedCards();
        updateLoadMoreState();
        if (statusNode) statusNode.textContent = i18n.allLoaded;
      }, 300);
      return;
    }

    loadAllMissingAttempts = 0;
    button.click();
    if (statusNode) statusNode.textContent = i18n.loadingAll;
    window.setTimeout(() => {
      scheduleProcess();
      resortLoadedCards();
      loadNextCruisePage();
    }, 1400);
  }

  function updateLoadMoreState() {
    const loadMoreButton = document.querySelector(`#${SORT_PANEL_ID} [data-rclcp-action="load-more"]`);
    const loadAllButton = document.querySelector(`#${SORT_PANEL_ID} [data-rclcp-action="load-all"]`);
    if (!loadMoreButton || !loadAllButton) return;

    const nativeButton = findLoadMoreButton();
    const disabled = !nativeButton || loadAllActive;
    const loadMoreText = nativeButton ? i18n.loadMore : i18n.allLoaded;
    const loadAllText = loadAllActive ? i18n.loadingAll : nativeButton ? i18n.loadAll : i18n.allLoaded;
    const hideLoadAll = !nativeButton && !loadAllActive;
    if (loadMoreButton.disabled !== disabled) loadMoreButton.disabled = disabled;
    if (loadMoreButton.textContent !== loadMoreText) loadMoreButton.textContent = loadMoreText;
    if (loadAllButton.disabled !== disabled) loadAllButton.disabled = disabled;
    if (loadAllButton.textContent !== loadAllText) loadAllButton.textContent = loadAllText;
    if (loadAllButton.hidden !== hideLoadAll) loadAllButton.hidden = hideLoadAll;
  }

  function findLoadMoreButton() {
    const controls = [...document.querySelectorAll('button, [role="button"]')];
    return controls.find((node) => {
      if (node.closest(`#${SORT_PANEL_ID}`)) return false;
      if (node.disabled || node.getAttribute("aria-disabled") === "true") return false;
      if (!isVisible(node)) return false;
      return /(mehr laden|load more|show more|voir plus|cargar más|carica altro)/i.test(node.textContent || node.getAttribute("aria-label") || "");
    });
  }

  function isVisible(node) {
    const style = window.getComputedStyle(node);
    return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
  }

  function findNativeSortControl() {
    const controls = [...document.querySelectorAll("select, button, [role=button]")];
    return controls.find((node) => /(sortieren|sort by|ordenar|trier|ordina)/i.test(node.textContent || node.getAttribute("aria-label") || ""));
  }

  function findResultsHeading() {
    return [...document.querySelectorAll("h1, h2, h3")].find((node) => /(suchergebnisse|search results|cruises \()/i.test(node.textContent || ""));
  }

  function getSortableUnits() {
    const units = [];
    const seen = new Set();
    getPriceElements().forEach((priceElement) => {
      const details = findDetailsRoot(priceElement);
      const unit = details && findSortableUnit(details, priceElement);
      if (unit && unit.dataset.rclcpCabinNight && !seen.has(unit)) {
        seen.add(unit);
        units.push(unit);
      }
    });
    return units;
  }

  function sortLoadedCards(mode) {
    const units = getSortableUnits();
    if (units.length < 2) return;

    const groups = groupByParent(units);
    groups.forEach((groupUnits, parent) => {
      const sorted = [...groupUnits].sort(makeComparator(mode));
      sorted.forEach((unit) => parent.appendChild(unit));
    });
    updateSortCount();
  }

  function groupByParent(units) {
    const groups = new Map();
    units.forEach((unit) => {
      const parent = unit.parentElement;
      if (!parent) return;
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(unit);
    });
    return groups;
  }

  function makeComparator(mode) {
    const map = {
      original: ["rclcpOriginalIndex", 1],
      cabinNightAsc: ["rclcpCabinNight", 1],
      cabinNightDesc: ["rclcpCabinNight", -1],
      personNightAsc: ["rclcpPersonNight", 1],
      personNightDesc: ["rclcpPersonNight", -1],
      cabinTotalAsc: ["rclcpCabinTotal", 1],
      cabinTotalDesc: ["rclcpCabinTotal", -1],
      nightsAsc: ["rclcpNights", 1],
      nightsDesc: ["rclcpNights", -1]
    };
    const [key, direction] = map[mode] || map.original;
    return (a, b) => ((Number(a.dataset[key]) || 0) - (Number(b.dataset[key]) || 0)) * direction;
  }

  function updateSortCount() {
    const countNode = document.querySelector(`#${SORT_PANEL_ID} .rclcp-sort-count`);
    if (countNode) {
      const text = i18n.loadedCount.replace("{count}", getSortableUnits().length);
      if (countNode.textContent !== text) countNode.textContent = text;
    }
    updateLoadMoreState();
  }

  function parseLocalizedNumber(input) {
    let value = String(input).replace(/\s/g, "").replace(/[^\d.,]/g, "");
    const comma = value.lastIndexOf(",");
    const dot = value.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) {
      value = comma > dot ? value.replace(/\./g, "").replace(",", ".") : value.replace(/,/g, "");
    } else if (comma >= 0) {
      value = normalizeSeparator(value, ",");
    } else if (dot >= 0) {
      value = normalizeSeparator(value, ".");
    }
    return Number.parseFloat(value);
  }

  function normalizeText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function symbolForCurrency(currencyCode) {
    return { USD: "$", EUR: "€", GBP: "£", AUD: "A$", CAD: "C$", BRL: "R$", SGD: "$" }[currencyCode] || currencyCode;
  }

  function normalizeSeparator(value, separator) {
    const parts = value.split(separator);
    return parts.length === 2 && parts[1].length === 2 ? `${parts[0]}.${parts[1]}` : parts.join("");
  }

  function positiveInt(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  function clampGuestCount(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? Math.min(12, Math.max(1, parsed)) : 2;
  }

  function detectLocale() {
    const lang = document.documentElement.lang || document.querySelector('meta[http-equiv="content-language"]')?.content || navigator.language || "en-US";
    return lang.replace("_", "-");
  }

  function detectCurrencyCode(symbol) {
    const host = location.hostname.toLowerCase();
    const explicit = { "€": "EUR", "£": "GBP", "US$": "USD", "A$": "AUD", "C$": "CAD", "R$": "BRL" };
    if (explicit[symbol]) return explicit[symbol];
    if (symbol === "$") {
      if (host.endsWith(".com.au")) return "AUD";
      if (host.endsWith(".com.sg")) return "SGD";
      return "USD";
    }
    return null;
  }

  function formatMoney(amount, currencyCode, fallbackSymbol) {
    const options = { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 };
    if (currencyCode) Object.assign(options, { style: "currency", currency: currencyCode });
    const formatted = new Intl.NumberFormat(detectLocale(), options).format(amount);
    return currencyCode ? formatted : `${formatted} ${fallbackSymbol}`;
  }

  function formatNumber(amount) {
    return new Intl.NumberFormat(detectLocale(), { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount);
  }

  function formatRate(rate) {
    return new Intl.NumberFormat(detectLocale(), { maximumFractionDigits: 4 }).format(rate);
  }

  function getUiText() {
    return {
      perCabin: "per cabin", perCabinNight: "per cabin/night", perPersonNight: "per person/night",
      guests: "guests", nights: "nights", assumedGuests: "Occupancy not shown – calculated for {count} guests.",
      sortLabel: "Extra sorting:", original: "Original order",
      cabinNightAsc: "Cabin price/night – lowest first", cabinNightDesc: "Cabin price/night – highest first",
      personNightAsc: "Price per person/night – lowest first", personNightDesc: "Price per person/night – highest first",
      cabinTotalAsc: "Total cabin price – lowest first", cabinTotalDesc: "Total cabin price – highest first",
      nightsAsc: "Nights – shortest first", nightsDesc: "Nights – longest first", loadedCount: "{count} loaded cruises",
      loadMore: "Load more", loadAll: "Load all", resort: "Sort again", allLoaded: "All cruises are loaded",
      loadingMore: "Loading more cruises ...", loadingAll: "Loading all cruises ...", convertedUsd: "Converted from USD at 1 USD = {rate} EUR.",
      originalPrice: "Original price"
    };
  }

  function escapeHtml(value) {
    return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  }
})();
