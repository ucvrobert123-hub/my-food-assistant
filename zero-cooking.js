/* My Assistant — Zero Cooking: ready-made meal planner.
   This file is loaded by index.html and deliberately does not create recipes.
   It selects complete, commercially prepared products only. */
(function (global) {
  'use strict';

  const STORE_CONFIG = {
    'Lidl NL': {
      tokens: ['lidl', 'milbona', 'chef select', 'nixe'],
      queries: [
        { q: 'brands:"xx:milbona" countries:"en:netherlands" skyr', slot: 'breakfast' },
        { q: 'brands:"xx:milbona" countries:"en:netherlands" kwark', slot: 'breakfast' },
        { q: 'brands:"xx:milbona" countries:"en:netherlands" pudding', slot: 'snack' },
        { q: 'brands:"xx:chef-select" countries:"en:netherlands" maaltijdsalade', slot: 'lunch' },
        { q: 'brands:"xx:lidl" countries:"en:netherlands" maaltijdsalade', slot: 'lunch' },
        { q: 'brands:"xx:chef-select" countries:"en:netherlands" wrap', slot: 'lunch' },
        { q: 'brands:"xx:chef-select" countries:"en:netherlands" bami', slot: 'dinner' },
        { q: 'brands:"xx:lidl" countries:"en:netherlands" risotto', slot: 'dinner' }
      ]
    },
    'Jumbo NL': {
      tokens: ['jumbo', 'la place'],
      queries: [
        { q: 'brands:"xx:jumbo" countries:"en:netherlands" skyr', slot: 'breakfast' },
        { q: 'brands:"xx:jumbo" countries:"en:netherlands" kwark', slot: 'breakfast' },
        { q: 'brands:"xx:jumbo" countries:"en:netherlands" pudding', slot: 'snack' },
        { q: 'brands:"xx:jumbo" countries:"en:netherlands" maaltijdsalade', slot: 'lunch' },
        { q: 'brands:"xx:jumbo" countries:"en:netherlands" lasagne', slot: 'dinner' },
        { q: 'brands:"xx:jumbo" countries:"en:netherlands" bami', slot: 'dinner' }
      ]
    },
    'Aldi NL': {
      tokens: ['aldi', 'milsani'],
      queries: [
        { q: 'brands:"xx:milsani" countries:"en:netherlands" kwark', slot: 'breakfast' },
        { q: 'stores:"aldi" countries:"en:netherlands" pudding', slot: 'snack' },
        { q: 'brands:"xx:aldi" countries:"en:netherlands" salade', slot: 'lunch' },
        { q: 'brands:"xx:aldi" countries:"en:netherlands" lasagne', slot: 'dinner' },
        { q: 'brands:"xx:aldi" countries:"en:netherlands" maaltijd', slot: 'dinner' }
      ]
    },
    'Albert Heijn': {
      tokens: ['albert heijn', 'ah excellent', 'ah'],
      queries: [
        { q: 'brands:"xx:albert-heijn" countries:"en:netherlands" skyr', slot: 'breakfast' },
        { q: 'brands:"xx:albert-heijn" countries:"en:netherlands" kwark', slot: 'breakfast' },
        { q: 'brands:"xx:albert-heijn" countries:"en:netherlands" pudding', slot: 'snack' },
        { q: 'brands:"xx:albert-heijn" countries:"en:netherlands" maaltijdsalade', slot: 'lunch' },
        { q: 'brands:"xx:albert-heijn" countries:"en:netherlands" stoommaaltijd', slot: 'dinner' },
        { q: 'brands:"xx:albert-heijn" countries:"en:netherlands" lasagne', slot: 'dinner' }
      ]
    }
  };

  const OFF_FIELDS = [
    'code', 'product_name', 'product_name_nl', 'product_name_en', 'brands', 'stores', 'stores_tags', 'quantity',
    'product_quantity', 'product_quantity_unit', 'nutriments', 'url'
  ].join(',');

  const clean = value => String(value == null ? '' : value)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');

  // Community data occasionally contains HTML entities in product names; decode once, then escape for HTML.
  function decodeEntities(value) {
    const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
    return String(value == null ? '' : value).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
      if (body[0] === '#') {
        const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10FFFF) { try { return String.fromCodePoint(code); } catch (error) { return match; } }
        return match;
      }
      const key = body.toLowerCase();
      return Object.prototype.hasOwnProperty.call(named, key) ? named[key] : match;
    });
  }

  // Canonical product-name form used only for matching user data (prices, duplicates).
  // It makes "450 g", "450g", "450 gr" and "0,45 kg" comparable without dropping the size.
  function canonicalName(value) {
    let text = String(value == null ? '' : value)
      .replace(/(\d+)[.,](\d+)\s*(kg|l)\b/gi, (_, whole, fraction, unit) => {
        const amount = Number(whole + '.' + fraction);
        return unit.toLowerCase() === 'kg' ? `${Math.round(amount * 1000)} g` : `${Math.round(amount * 1000)} ml`;
      });
    return clean(text)
      .replace(/\b(\d+)\s+(kg|g|gr|grams?|grammen|ml|l|cl|stuks?|pieces?)\b/g, '$1$2')
      .replace(/\b(\d+)kg\b/g, (_, amount) => `${Number(amount) * 1000}g`)
      .replace(/\b(\d+)(?:gr|grams?|grammen)\b/g, '$1g')
      .replace(/\b(\d+)cl\b/g, (_, amount) => `${Number(amount) * 10}ml`)
      .replace(/\b(\d+)l\b/g, (_, amount) => `${Number(amount) * 1000}ml`);
  }

  // Only http(s) links are ever emitted into the page.
  function safeSource(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return /^https?:\/\//i.test(text) ? text : '';
  }

  const asNum = value => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(String(value).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };

  const nutrient = value => {
    const n = asNum(value);
    return n !== null && n >= 0 ? n : null;
  };

  const round = (n, decimals = 1) => {
    const f = 10 ** decimals;
    return Math.round(Number(n) * f) / f;
  };

  function parsePackGrams(product) {
    const unit = clean(product.product_quantity_unit);
    // Structured total quantity is more reliable than free text (e.g. multipacks).
    const number = asNum(product.product_quantity);
    if (number && number > 0 && (unit === 'g' || unit === 'gr' || unit === 'kg')) {
      return Math.round(unit === 'kg' ? number * 1000 : number);
    }
    const text = String(product.quantity || '').toLowerCase();
    const sizeToGrams = (value, sizeUnit) => Math.round(Number(String(value).replace(',', '.')) * (sizeUnit === 'kg' ? 1000 : 1));
    // Multipack text such as "6 x 125 g" means six units, not one 125 g pack.
    const multipack = text.match(/(\d+)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(kg|grams?|grammen|gr|g)\b/);
    if (multipack) return Number(multipack[1]) * sizeToGrams(multipack[2], multipack[3] === 'kg' ? 'kg' : 'g');
    const match = text.match(/(\d+(?:[.,]\d+)?)\s*(kg|grams?|grammen|gr|g)\b/);
    if (match) return sizeToGrams(match[1], match[2] === 'kg' ? 'kg' : 'g');
    return null;
  }

  function storeEvidence(raw, store) {
    const config = STORE_CONFIG[store];
    if (!config) return 'unconfirmed';
    const stores = Array.isArray(raw.stores) ? raw.stores.join(' ') : (raw.stores || '');
    const storeTags = Array.isArray(raw.stores_tags) ? raw.stores_tags.join(' ') : (raw.stores_tags || '');
    const storeText = clean(`${stores} ${storeTags}`);
    const brands = Array.isArray(raw.brands) ? raw.brands.join(' ') : (raw.brands || '');
    const brandText = clean(brands);
    const matchesToken = (text, token) => {
      const needle = clean(token);
      if (needle === 'ah') return new RegExp('(^|\\s)ah($|\\s)').test(text);
      return text.includes(needle);
    };
    if (config.tokens.some(token => matchesToken(storeText, token))) return 'store-tag';
    if (config.tokens.some(token => matchesToken(brandText, token))) return 'retailer-brand';
    return 'unconfirmed';
  }

  // Strictly recognises retail-ready packaged foods. Raw ingredients are not meals.
  function classifyReadyProduct(name, requestedSlot) {
    const n = clean(name);
    // Meal kits, dry mixes, raw pasta sheets and airfryer snacks are ingredients/side products, not ready meals.
    const ingredientOnly = /\b(tortilla wraps?|wraps? naturel|wraps? original|hummus|tonijn in water|tonijn naturel|kipfilet naturel|havermout|rijst droog|sla mix|salade mix|eieren|bananen|noten mix|pasta ongekookt|verspakket|maaltijdmix|kruidenmix|airfryer|lasagnebladen|lasagne (bladen|vellen|sheets|all uovo)|nasi bami groente)\b/.test(n);
    if (ingredientOnly) return null;

    const compoundPudding = /proteinpudding|proteinepudding|eiwitpudding/.test(n);
    const proteinPudding = /\b(pudding|puddingen)\b/.test(n) && (/\b(protein|proteine|proteines|proteina|eiwit|eiwithoudend|high protein)\b/.test(n) || compoundPudding);
    const proteinBar = /\b(protein bars?|proteinbars?|protein reep|proteinreep|eiwitreep|eiwitbar|eiwit bar|eiwit reep|kwark ?bars?|kwarkbar)\b/.test(n);
    const breakfastStaple = /\b(skyr|kwark|yoghurt|yogurt|overnight oats)\b/.test(n);
    const lunch = /\b(maaltijdsalade|salade bowl|salad bowl|sandwich|belegd broodje|broodje kip|broodje tonijn|wrap (kip|chicken|tonijn|tuna|caesar|falafel)|chicken wrap|tuna wrap|sushi box|pastasalade|boeren salade)\b/.test(n);
    const dinner = /\b(stoommaaltijd|maaltijd|kant en klaar|ready meal|prepared meal|lasagne|nasi|bami|curry|risotto|soep|soup|maaltijdpasta)\b/.test(n);

    // The nature of the product decides its slot, never the search query that found it.
    // This keeps cached/local products stable and puts puddings/bars in snacks, skyr/yoghurt in breakfast.
    if (proteinPudding || proteinBar) return 'snack';
    if (breakfastStaple) return 'breakfast';
    if (lunch) return 'lunch';
    if (dinner) return 'dinner';
    return null;
  }

  function preparationMode(name, slot) {
    const n = clean(name);
    if (slot === 'lunch' || slot === 'breakfast' || slot === 'snack') return 'ready';
    return /\b(stoommaaltijd|magnetron|lasagne|maaltijd|kant en klaar|ready meal|prepared meal|nasi|bami|curry|risotto|soep|soup)\b/.test(n)
      ? 'microwave' : 'ready';
  }

  function sameProduct(a, b) {
    const na = canonicalName(a);
    const nb = canonicalName(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const ta = new Set(na.split(' ').filter(x => x.length > 2));
    const tb = new Set(nb.split(' ').filter(x => x.length > 2));
    if (!ta.size || !tb.size) return false;
    let common = 0;
    ta.forEach(token => { if (tb.has(token)) common++; });
    return common / Math.max(ta.size, tb.size) >= 0.9;
  }

  function localPriceFor(name, store, catalog, shoppingList) {
    const shopping = (shoppingList || []).find(item =>
      item.store === store && sameProduct(item.name, name) &&
      (asNum(item.actualPrice) > 0 || (!item.priceUnknown && asNum(item.price) > 0))
    );
    if (shopping) {
      // A real price typed by the user is trustworthy even before the item is ticked off.
      if (asNum(shopping.actualPrice) > 0) {
        return { value: round(shopping.actualPrice, 2), status: 'user-confirmed' };
      }
      return { value: round(shopping.price, 2), status: 'shopping-estimate' };
    }
    const saved = (catalog || []).find(item =>
      item.store === store && sameProduct(item.name, name) && asNum(item.price) > 0
    );
    if (saved) return { value: round(saved.price, 2), status: 'catalog-saved' };
    return { value: null, status: 'missing' };
  }

  function normaliseOffProduct(raw, store, requestedSlot, catalog, shoppingList, checkedAt) {
    if (!raw || !raw.code) return null;
    const name = decodeEntities(raw.product_name || raw.product_name_nl || raw.product_name_en || '').replace(/\s+/g, ' ').trim();
    const code = String(raw.code).trim();
    if (!name || !code) return null;
    const storeStatus = storeEvidence(raw, store);
    if (storeStatus === 'unconfirmed') return null;

    const slot = classifyReadyProduct(name, requestedSlot);
    if (!slot) return null;

    const packG = parsePackGrams(raw);
    if (!packG || packG < 20) return null; // Never invent a default pack size; sub-20 g ready meals are data errors.

    const nutriments = raw.nutriments && typeof raw.nutriments === 'object' ? raw.nutriments : {};
    let kcal100 = nutrient(nutriments['energy-kcal_100g']);
    if (kcal100 === null || kcal100 <= 0) {
      const kj100 = nutrient(nutriments['energy_100g']);
      if (kj100 !== null && kj100 > 0) kcal100 = kj100 / 4.184;
    }
    if (kcal100 === null || kcal100 <= 0) return null;

    const protein100 = nutrient(nutriments.proteins_100g);
    const carbs100 = nutrient(nutriments.carbohydrates_100g);
    const fat100 = nutrient(nutriments.fat_100g);
    const price = localPriceFor(name, store, catalog, shoppingList);
    const source = safeSource(decodeEntities(raw.url)) || `https://world.openfoodfacts.org/product/${encodeURIComponent(code)}`;
    const brands = decodeEntities(Array.isArray(raw.brands) ? raw.brands.join(', ') : String(raw.brands || ''));

    return {
      id: `off-${code}`,
      code,
      name,
      brand: brands.split(',')[0].trim(),
      store,
      slot,
      prep: preparationMode(name, slot),
      packG,
      kcalPack: round(kcal100 * packG / 100, 0),
      proteinPack: protein100 === null ? null : round(protein100 * packG / 100, 1),
      carbsPack: carbs100 === null ? null : round(carbs100 * packG / 100, 1),
      fatPack: fat100 === null ? null : round(fat100 * packG / 100, 1),
      kcal100: round(kcal100, 1),
      protein100: protein100 === null ? null : round(protein100, 1),
      unitPrice: price.value,
      priceStatus: price.status,
      storeStatus,
      source,
      sourceStatus: 'online-off',
      checkedAt
    };
  }

  function normaliseLocalProduct(item, store, sourceStatus) {
    if (!item || item.store !== store || !item.name) return null;
    const slot = classifyReadyProduct(item.name, null);
    if (!slot) return null;
    const packG = parsePackGrams({ quantity: item.name });
    const kcal100 = nutrient(item.kcal);
    if (!packG || packG < 20 || kcal100 === null || kcal100 <= 0) return null;
    const protein100 = nutrient(item.protein);
    return {
      id: item.id || `local-${clean(item.name).replace(/ /g, '-')}`,
      code: item.barcode || null,
      name: item.name,
      brand: item.brand || '',
      store,
      slot,
      prep: preparationMode(item.name, slot),
      packG,
      kcalPack: round(kcal100 * packG / 100, 0),
      proteinPack: protein100 === null ? null : round(protein100 * packG / 100, 1),
      carbsPack: null,
      fatPack: null,
      kcal100: round(kcal100, 1),
      protein100,
      unitPrice: asNum(item.price) > 0 ? round(item.price, 2) : null,
      priceStatus: asNum(item.price) > 0 ? 'catalog-saved' : 'missing',
      storeStatus: 'user-store-selected',
      source: safeSource(item.source) || '',
      sourceStatus: sourceStatus || 'local-catalog',
      checkedAt: item.checkedAt || null
    };
  }

  async function fetchWithTimeout(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 8000);
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function searchOnline(store, prepMode, catalog, shoppingList) {
    const config = STORE_CONFIG[store];
    if (!config) return { products: [], failed: 0, total: 0, checkedAt: new Date().toISOString() };
    const checkedAt = new Date().toISOString();
    const requests = config.queries.map(async query => {
      // Open Food Facts' legacy world/cgi search endpoint now answers anonymous browser calls with HTTP 503.
      // Search-a-licious is the public full-text search service recommended by Open Food Facts; it sends CORS headers.
      const url = 'https://search.openfoodfacts.org/search?q=' + encodeURIComponent(query.q) +
        '&page_size=30&fields=' + encodeURIComponent(OFF_FIELDS);
      const data = await fetchWithTimeout(url, 8500);
      const rawProducts = data && Array.isArray(data.hits) ? data.hits : (data && Array.isArray(data.products) ? data.products : []);
      // One malformed community record must not discard the other results of the same query.
      return rawProducts.map(raw => {
        try { return normaliseOffProduct(raw, store, query.slot, catalog, shoppingList, checkedAt); }
        catch (error) { return null; }
      }).filter(Boolean);
    });
    const settled = await Promise.allSettled(requests);
    const products = [];
    let failed = 0;
    for (const result of settled) {
      if (result.status === 'rejected') { failed++; continue; }
      products.push(...result.value);
    }
    const unique = new Map();
    for (const product of products) {
      const key = product.code || clean(product.name);
      const existing = unique.get(key);
      if (!existing || (existing.unitPrice === null && product.unitPrice !== null)) unique.set(key, product);
    }
    return { products: [...unique.values()], failed, total: requests.length, checkedAt };
  }

  function mergeCandidates(online, cached, catalog, store, prepMode, shoppingList) {
    const merged = new Map();
    const aliases = new Map();
    const add = product => {
      if (!product || product.store !== store || !product.name || !product.packG || !product.kcalPack) return;
      if (prepMode === 'zero' && product.prep === 'microwave') return;
      const nameKey = canonicalName(product.name);
      const ownKey = product.code ? `code:${String(product.code)}` : `name:${nameKey}`;
      const existingKey = merged.has(ownKey) ? ownKey : (aliases.has(nameKey) ? aliases.get(nameKey) : null);
      if (!existingKey) {
        merged.set(ownKey, product);
        aliases.set(nameKey, ownKey);
        return;
      }
      const old = merged.get(existingKey);
      // Prefer a fresh online record over cache/catalog; never drop a known price for an unknown one.
      const freshOnline = old.sourceStatus !== 'online-off' && product.sourceStatus === 'online-off';
      const fillsUnknownPrice = old.unitPrice === null && product.unitPrice !== null;
      if (freshOnline || fillsUnknownPrice) {
        merged.set(existingKey, product);
        aliases.set(nameKey, existingKey);
      }
    };
    (cached || []).forEach(p => {
      if (!p || typeof p !== 'object') return;
      const copy = Object.assign({}, p, { sourceStatus: 'cached-last-search' });
      if (typeof copy.name === 'string') copy.name = decodeEntities(copy.name).trim();
      // Cached candidates keep their nutrition facts, but prices always come from the current local data.
      const price = localPriceFor(copy.name, store, catalog, shoppingList);
      copy.unitPrice = price.value;
      copy.priceStatus = price.status;
      add(copy);
    });
    (catalog || []).map(p => normaliseLocalProduct(p, store, 'local-catalog')).filter(Boolean).forEach(add);
    (online || []).forEach(add);
    return [...merged.values()];
  }

  function productScore(product, targetCalories, usedCounts, usedToday, dailyBudget) {
    const repeatsToday = usedToday.has(product.id) ? 1000 : 0;
    const repeatedBefore = (usedCounts.get(product.id) || 0) * 55;
    const calorieError = Math.abs(product.kcalPack - targetCalories) / Math.max(1, targetCalories) * 100;
    const pricePenalty = product.unitPrice === null ? 10 : (dailyBudget > 0 ? product.unitPrice / dailyBudget * 8 : product.unitPrice);
    const dataPenalty = product.proteinPack === null ? 3 : 0;
    return repeatsToday + repeatedBefore + calorieError + pricePenalty + dataPenalty;
  }

  function choose(pool, targetCalories, usedCounts, usedToday, dailyBudget) {
    if (!pool.length) return null;
    return pool.slice().sort((a, b) => productScore(a, targetCalories, usedCounts, usedToday, dailyBudget) - productScore(b, targetCalories, usedCounts, usedToday, dailyBudget))[0];
  }

  function generateFromProducts(products, options, sourceMeta) {
    const { store, days, kcalTarget, budget, prepMode } = options;
    const pools = {
      breakfast: products.filter(p => p.slot === 'breakfast'),
      lunch: products.filter(p => p.slot === 'lunch'),
      dinner: products.filter(p => p.slot === 'dinner'),
      snack: products.filter(p => p.slot === 'snack')
    };
    if (!pools.breakfast.length) pools.breakfast = pools.snack;
    const missingSlots = [];
    if (!pools.breakfast.length) missingSlots.push('mic dejun');
    if (!pools.lunch.length) missingSlots.push('prânz');
    if (!pools.dinner.length) missingSlots.push('cină');
    if (missingSlots.length) {
      throw new Error(`Lipsesc produse gata făcute validate pentru: ${missingSlots.join(', ')}. Adaugă produse potrivite în Catalog sau încearcă alt magazin/mod de preparare.`);
    }

    const usedCounts = new Map();
    const daysList = [];
    const dailyBudget = budget / days;
    const proteinTarget = Math.round(kcalTarget * 0.30 / 4);

    for (let dayIndex = 0; dayIndex < days; dayIndex++) {
      const usedToday = new Set();
      const breakfast = choose(pools.breakfast, kcalTarget * 0.22, usedCounts, usedToday, dailyBudget);
      usedToday.add(breakfast.id);
      const lunch = choose(pools.lunch, kcalTarget * 0.34, usedCounts, usedToday, dailyBudget);
      usedToday.add(lunch.id);
      const dinner = choose(pools.dinner, kcalTarget * 0.34, usedCounts, usedToday, dailyBudget);
      usedToday.add(dinner.id);
      const snacks = [];
      let kcal = breakfast.kcalPack + lunch.kcalPack + dinner.kcalPack;
      let protein = [breakfast, lunch, dinner].reduce((sum, p) => sum + (p.proteinPack || 0), 0);
      let carbs = [breakfast, lunch, dinner].reduce((sum, p) => sum + (p.carbsPack || 0), 0);
      let fat = [breakfast, lunch, dinner].reduce((sum, p) => sum + (p.fatPack || 0), 0);

      for (let count = 0; kcal < kcalTarget * 0.95 && count < 4 && pools.snack.length; count++) {
        // Never serve the exact same snack twice in one day; stop when the available snacks are exhausted.
        const unusedSnacks = pools.snack.filter(p => !usedToday.has(p.id));
        if (!unusedSnacks.length) break;
        const snack = choose(unusedSnacks, Math.max(80, kcalTarget - kcal), usedCounts, usedToday, dailyBudget);
        if (!snack) break;
        snacks.push(snack);
        usedToday.add(snack.id);
        kcal += snack.kcalPack;
        protein += snack.proteinPack || 0;
        carbs += snack.carbsPack || 0;
        fat += snack.fatPack || 0;
      }

      const selected = [breakfast, lunch, dinner, ...snacks];
      selected.forEach(p => usedCounts.set(p.id, (usedCounts.get(p.id) || 0) + 1));
      const allPriced = selected.every(p => p.unitPrice !== null);
      const dayCost = allPriced ? round(selected.reduce((sum, p) => sum + p.unitPrice, 0), 2) : null;
      daysList.push({
        day: dayIndex + 1,
        kcal: Math.round(kcal),
        protein: round(protein, 1),
        carbs: round(carbs, 1),
        fat: round(fat, 1),
        macroIncomplete: selected.some(p => p.proteinPack === null || p.carbsPack === null || p.fatPack === null),
        dayCost,
        breakfast, lunch, dinner, snacks
      });
    }

    const cartMap = new Map();
    daysList.forEach(day => [day.breakfast, day.lunch, day.dinner, ...day.snacks].forEach(product => {
      const item = cartMap.get(product.id) || { product, packs: 0 };
      item.packs++;
      cartMap.set(product.id, item);
    }));
    const cart = [...cartMap.values()].map(({ product, packs }) => ({
      id: product.id, code: product.code, name: product.name, brand: product.brand,
      store, packG: product.packG, packs, unitPrice: product.unitPrice,
      cartTotal: product.unitPrice === null ? null : round(product.unitPrice * packs, 2),
      priceStatus: product.priceStatus, source: product.source
    }));
    const unknownPriceCount = cart.filter(p => p.unitPrice === null).length;
    const knownSubtotal = round(cart.reduce((sum, p) => sum + (p.cartTotal || 0), 0), 2);
    const cartTotal = unknownPriceCount === 0 ? knownSubtotal : null;
    const avgKcal = Math.round(daysList.reduce((sum, d) => sum + d.kcal, 0) / days);
    const avgProtein = round(daysList.reduce((sum, d) => sum + d.protein, 0) / days, 1);
    // Keep every validated candidate so the next offline generation can reuse the whole pool.
    const candidateProducts = products.slice();

    return {
      plannerVersion: 'ready-meals-1', store, days, kcalTarget, budget, prepMode,
      checkedAt: sourceMeta.checkedAt, onlineFoundCount: sourceMeta.onlineFoundCount,
      onlineFailedRequests: sourceMeta.failedRequests, totalSearchRequests: sourceMeta.totalRequests,
      sourceStatus: sourceMeta.sourceStatus, candidateProducts,
      avgKcal, avgProtein, avgCarbs: round(daysList.reduce((sum, d) => sum + d.carbs, 0) / days, 1),
      avgFat: round(daysList.reduce((sum, d) => sum + d.fat, 0) / days, 1),
      kcalWithin5: daysList.every(d => Math.abs(d.kcal - kcalTarget) <= kcalTarget * 0.05),
      knownSubtotal, cartTotal, unknownPriceCount,
      budgetDiff: cartTotal === null ? null : round(budget - cartTotal, 2),
      budgetStatus: cartTotal === null ? 'incomplete' : (cartTotal <= budget ? 'within' : 'exceeded'),
      daysList, cart, proteinTarget
    };
  }

  async function generate(options) {
    options = options || {};
    const catalog = Array.isArray(options.catalog) ? options.catalog : [];
    const shoppingList = Array.isArray(options.shoppingList) ? options.shoppingList : [];
    const cached = Array.isArray(options.cachedProducts) ? options.cachedProducts : [];
    let online = { products: [], failed: 0, total: 0, checkedAt: new Date().toISOString() };
    try {
      online = await searchOnline(options.store, options.prepMode, catalog, shoppingList);
    } catch (error) {
      online.failed = online.total || 1;
      online.error = String(error && error.message || error);
    }
    const products = mergeCandidates(online.products, cached, catalog, options.store, options.prepMode, shoppingList);
    if (!products.length) {
      const reason = online.failed ? 'Căutarea online nu a putut furniza produse, iar Catalogul local nu conține suficiente produse gata făcute cu gramaj și calorii.' : 'Căutarea online nu a găsit produse gata făcute validate, iar Catalogul local nu conține suficiente produse eligibile.';
      throw new Error(reason);
    }
    const onlineCount = products.filter(p => p.sourceStatus === 'online-off').length;
    const cachedCount = products.filter(p => p.sourceStatus === 'cached-last-search').length;
    const localCount = products.filter(p => p.sourceStatus === 'local-catalog').length;
    const sourceStatus = onlineCount
      ? (cachedCount ? 'online-plus-cache' : 'online')
      : (cachedCount || localCount ? 'local-fallback' : 'online-empty');
    const plan = generateFromProducts(products, options, {
      checkedAt: online.checkedAt,
      onlineFoundCount: onlineCount,
      failedRequests: online.failed,
      totalRequests: online.total,
      sourceStatus
    });
    return plan;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function eur(value) {
    return value === null || value === undefined ? 'Preț necunoscut' : Number(value).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  }

  function render(plan, onAdd) {
    const out = document.getElementById('gen-output');
    if (!out || !plan || plan.plannerVersion !== 'ready-meals-1') return;
    const status = plan.sourceStatus === 'online' ? 'Căutare online reușită' :
      plan.sourceStatus === 'online-plus-cache' ? 'Online + produse salvate anterior' : 'Catalog local / cache';
    const budgetText = plan.cartTotal === null
      ? `Subtotal cu preț cunoscut: ${eur(plan.knownSubtotal)} · ${plan.unknownPriceCount} produse fără preț`
      : `Coș total: ${eur(plan.cartTotal)} · Buget: ${eur(plan.budget)}`;
    const notes = [];
    if (!plan.kcalWithin5) notes.push('Unele zile nu ating ținta calorică în limita ±5%.');
    if (plan.cartTotal === null) notes.push('Bugetul total nu poate fi confirmat până la completarea prețurilor lipsă.');
    else if (plan.budgetStatus === 'exceeded') notes.push(`Buget depășit cu ${eur(Math.abs(plan.budgetDiff))}.`);
    if (plan.onlineFailedRequests) notes.push(`${plan.onlineFailedRequests} căutări online nu au răspuns.`);

    const summary = `<div class="callout ${notes.length ? 'warn' : 'ok'}">
      <strong>${esc(plan.store)}</strong> · ${plan.days} zile · ${esc(status)}<br>
      Medie: <strong>${plan.avgKcal} kcal/zi</strong> · <strong>${plan.avgProtein} g proteine/zi</strong><br>
      ${esc(budgetText)}<br><span class="card-sub">Produse online găsite: ${plan.onlineFoundCount} · Verificat: ${esc(new Date(plan.checkedAt).toLocaleString('ro-RO'))}</span>
      ${notes.length ? `<br><em>${notes.map(esc).join(' ')}</em>` : ''}
    </div>`;

    const sourceLink = (value, label) => {
      const url = safeSource(value);
      return url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-2);">${esc(label)}</a>` : '';
    };

    const productHtml = (label, product) => `<div class="meal-block">
      <div class="meal-name">${esc(label)} · ${product.prep === 'microwave' ? 'Microunde' : 'Gata de consum'}</div>
      <div class="item-name">${esc(decodeEntities(product.name))}</div>
      <div class="item-meta">${product.packG} g · ${product.kcalPack} kcal · ${product.proteinPack === null ? 'P —' : product.proteinPack + ' g P'} · ${eur(product.unitPrice)}
      ${sourceLink(product.source, 'Sursă ↗')}</div>
    </div>`;

    const daysHtml = plan.daysList.map(day => `<div class="card">
      <div class="card-header"><span class="card-title">Ziua ${day.day} — ${day.kcal} kcal · ${day.protein} g proteine</span>
      <span class="card-sub">C: ${day.carbs} g · G: ${day.fat} g</span></div>
      ${productHtml('MIC DEJUN', day.breakfast)}
      ${productHtml('PRÂNZ', day.lunch)}
      ${productHtml('CINĂ', day.dinner)}
      ${day.snacks.map((p, i) => productHtml('GUSTARE ' + (i + 1), p)).join('')}
      ${day.macroIncomplete ? '<p class="card-sub">Unele valori de macronutrienți lipsesc din sursa produsului.</p>' : ''}
    </div>`).join('');

    const cartHtml = `<div class="card"><div class="card-header"><span class="card-title">Coș consolidat</span></div>
      ${plan.cart.map(item => `<div class="item-row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);gap:8px;">
        <div class="item-main"><div class="item-name">${esc(decodeEntities(item.name))}</div>
        <div class="item-meta">${item.packs} × ${item.packG} g · ${esc(item.store)}${sourceLink(item.source, 'Sursă')}</div></div>
        <strong>${eur(item.cartTotal)}</strong></div>`).join('')}
    </div>`;
    out.innerHTML = summary + `<button type="button" class="btn btn-primary" id="btn-gen-add" style="margin-top:0;margin-bottom:12px;">+ Transferă lista în Cumpărături (${plan.cart.length} produse)</button>` + daysHtml + cartHtml;
    const addButton = document.getElementById('btn-gen-add');
    if (addButton && typeof onAdd === 'function') addButton.addEventListener('click', () => onAdd(plan.cart));
  }

  global.ZeroCookingPlanner = { generate, render, generateFromProducts, classifyReadyProduct };
})(window);
