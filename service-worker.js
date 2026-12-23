// --- READY-MADE MEAL PLANNER (STRICT ONLINE, ZERO FALLBACK) ---
const RM_STORE_FILTERS = {
  'Lidl NL': ['lidl', 'milbona', 'chef select', 'nixe'],
  'Jumbo NL': ['jumbo'],
  'Aldi NL': ['aldi', 'milsani'],
  'Albert Heijn': ['albert heijn', 'ah ', 'ah.']
};

const RM_SEARCH_TERMS = {
  'Lidl NL': [
    { q: 'maaltijdsalade lidl', cat: 'lunch' },
    { q: 'sandwich lidl', cat: 'lunch' },
    { q: 'wrap lidl', cat: 'lunch' },
    { q: 'stoommaaltijd lidl', cat: 'dinner' },
    { q: 'kant en klaar lidl', cat: 'dinner' },
    { q: 'soep lidl', cat: 'dinner' },
    { q: 'skyr lidl', cat: 'breakfast' },
    { q: 'protein pudding lidl', cat: 'snack' }
  ],
  'Jumbo NL': [
    { q: 'maaltijdsalade jumbo', cat: 'lunch' },
    { q: 'sandwich jumbo', cat: 'lunch' },
    { q: 'wrap jumbo', cat: 'lunch' },
    { q: 'stoommaaltijd jumbo', cat: 'dinner' },
    { q: 'maaltijd jumbo', cat: 'dinner' },
    { q: 'soep jumbo', cat: 'dinner' },
    { q: 'skyr jumbo', cat: 'breakfast' },
    { q: 'protein pudding jumbo', cat: 'snack' }
  ],
  'Aldi NL': [
    { q: 'maaltijdsalade aldi', cat: 'lunch' },
    { q: 'sandwich aldi', cat: 'lunch' },
    { q: 'wrap aldi', cat: 'lunch' },
    { q: 'maaltijd aldi', cat: 'dinner' },
    { q: 'soep aldi', cat: 'dinner' },
    { q: 'skyr aldi', cat: 'breakfast' },
    { q: 'protein pudding aldi', cat: 'snack' }
  ],
  'Albert Heijn': [
    { q: 'ah maaltijdsalade', cat: 'lunch' },
    { q: 'ah sandwich', cat: 'lunch' },
    { q: 'ah wrap', cat: 'lunch' },
    { q: 'ah stoommaaltijd', cat: 'dinner' },
    { q: 'ah maaltijd', cat: 'dinner' },
    { q: 'ah soep', cat: 'dinner' },
    { q: 'ah skyr', cat: 'breakfast' },
    { q: 'ah protein pudding', cat: 'snack' }
  ]
};

function parsePackGrams(qtyStr) {
  if (!qtyStr) return null;
  const m = String(qtyStr).toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)\b/);
  if (!m) return null;
  const val = parseFloat(m[1].replace(',', '.'));
  return (m[2] === 'kg' || m[2] === 'l') ? Math.round(val * 1000) : Math.round(val);
}

function detectPrepMode(name) {
  const s = (name || '').toLowerCase();
  if (/stoommaaltijd|magnetron|lasagne|pasta|curry|chili|nasi|bami|soep|soup|risotto|maaltijd\b/.test(s)) {
    return 'microwave';
  }
  return 'ready';
}

function matchesStore(raw, store) {
  const hay = ((raw.product_name || '') + ' ' + (raw.brands || '') + ' ' + (raw.stores || '')).toLowerCase();
  const tokens = RM_STORE_FILTERS[store] || [store.toLowerCase()];
  return tokens.some(t => hay.includes(t));
}

function findLocalPrice(productName, store) {
  const key = (productName || '').toLowerCase().slice(0, 14);
  const sMatch = state.shoppingList.find(x => x.store === store && x.name.toLowerCase().includes(key));
  if (sMatch && Number(sMatch.price) > 0) return { price: r2(sMatch.actualPrice ?? sMatch.price), status: 'local-verified' };
  const cMatch = state.catalog.find(x => (!x.store || x.store === store) && x.name.toLowerCase().includes(key));
  if (cMatch && Number(cMatch.price) > 0) return { price: r2(cMatch.price), status: 'local-verified' };
  return { price: null, status: 'unverified' };
}

function verifyAndNormalizeProduct(raw, store, fallbackCat, checkedAt) {
  const n = raw.nutriments || {};
  const kcal100 = Number(n['energy-kcal_100g']);
  if (!raw.product_name || !Number.isFinite(kcal100) || kcal100 <= 0) return null;
  if (!matchesStore(raw, store)) return null;

  const packG = parsePackGrams(raw.quantity);
  if (!packG) return null; // Fără gramaj real verificat online, nu inventăm.

  const name = raw.product_name.trim();
  const prep = detectPrepMode(name);
  const lp = findLocalPrice(name, store);
  const factor = packG / 100;

  return {
    id: 'rm-' + (raw.code || uid('p')),
    name,
    brand: (raw.brands || '').split(',')[0].trim() || store,
    store,
    category: fallbackCat,
    prep,
    packG,
    servings: 1,
    unitPrice: lp.price, // null dacă nu există preț local verificat
    priceStatus: lp.status,
    nutritionStatus: 'verified-online',
    kcalPack: Math.round(kcal100 * factor),
    pPack: r1((Number(n.proteins_100g) || 0) * factor),
    cPack: r1((Number(n.carbohydrates_100g) || 0) * factor),
    fPack: r1((Number(n.fat_100g) || 0) * factor),
    source: raw.url || ('https://world.openfoodfacts.org/product/' + raw.code),
    checkedAt
  };
}

async function searchReadyMadeOnline(store, prepMode) {
  const terms = RM_SEARCH_TERMS[store] || RM_SEARCH_TERMS['Lidl NL'];
  const checkedAt = new Date().toLocaleString('ro-RO');
  const seen = new Set();
  const items = [];
  let failedRequests = 0;

  for (const t of terms) {
    try {
      const url = 'https://world.openfoodfacts.org/cgi/search.pl?search_terms=' +
        encodeURIComponent(t.q) +
        '&search_simple=1&action=process&json=1&page_size=10&fields=code,product_name,brands,stores,quantity,nutriments,url';
      const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!resp.ok) { failedRequests++; continue; }
      const data = await resp.json();
      for (const p of (data.products || [])) {
        if (!p.code || seen.has(p.code)) continue;
        const item = verifyAndNormalizeProduct(p, store, t.cat, checkedAt);
        if (!item) continue;
        if (prepMode === 'ready' && item.prep === 'microwave') continue;
        seen.add(p.code);
        items.push(item);
      }
    } catch {
      failedRequests++;
    }
  }

  return { items, checkedAt, failedRequests, totalQueries: terms.length };
}

function optimizeReadyMadePlan(store, days, kcalTarget, budget, prepMode, offResult) {
  const pools = {
    breakfast: offResult.items.filter(x => x.category === 'breakfast'),
    lunch: offResult.items.filter(x => x.category === 'lunch'),
    dinner: offResult.items.filter(x => x.category === 'dinner'),
    snack: offResult.items.filter(x => x.category === 'snack')
  };

  // Fallback strict doar din produsele online găsite (fără RM_FALLBACK)
  const allOnline = offResult.items;
  if (!pools.breakfast.length) pools.breakfast = allOnline.slice();
  if (!pools.lunch.length) pools.lunch = allOnline.slice();
  if (!pools.dinner.length) pools.dinner = allOnline.slice();
  if (!pools.snack.length) pools.snack = allOnline.slice();

  const daysList = [];
  const usedBreakfast = new Set(), usedLunch = new Set(), usedDinner = new Set();

  const pickDistinct = (pool, usedSet, dayIdx) => {
    const fresh = pool.filter(p => !usedSet.has(p.id));
    const list = fresh.length ? fresh : pool;
    const chosen = list[dayIdx % list.length];
    usedSet.add(chosen.id);
    return chosen;
  };

  for (let d = 0; d < days; d++) {
    const b = pickDistinct(pools.breakfast, usedBreakfast, d);
    const l = pickDistinct(pools.lunch, usedLunch, d);
    const dn = pickDistinct(pools.dinner, usedDinner, d);
    const snacks = [];

    let kcal = b.kcalPack + l.kcalPack + dn.kcalPack;
    let prot = r1(b.pPack + l.pPack + dn.pPack);
    let carbs = r1(b.cPack + l.cPack + dn.cPack);
    let fat = r1(b.fPack + l.fPack + dn.fPack);
    const hasPrice = [b, l, dn].every(x => x.unitPrice !== null);
    let dayCost = hasPrice ? r2(b.unitPrice + l.unitPrice + dn.unitPrice) : null;

    let guard = 0;
    while (kcal < kcalTarget * 0.95 && guard < 3 && pools.snack.length) {
      const sn = pools.snack[(d + guard) % pools.snack.length];
      snacks.push(sn);
      kcal += sn.kcalPack;
      prot = r1(prot + sn.pPack);
      carbs = r1(carbs + sn.cPack);
      fat = r1(fat + sn.fPack);
      if (dayCost !== null && sn.unitPrice !== null) dayCost = r2(dayCost + sn.unitPrice);
      else dayCost = null;
      guard++;
    }

    daysList.push({
      day: d + 1,
      kcal: Math.round(kcal),
      kcalDiff: Math.round(kcal - kcalTarget),
      protein: r1(prot),
      carbs: r1(carbs),
      fat: r1(fat),
      dayCost,
      breakfast: b,
      lunch: l,
      dinner: dn,
      snacks
    });
  }

  const cartMap = new Map();
  daysList.forEach(day => {
    [day.breakfast, day.lunch, day.dinner, ...day.snacks].forEach(p => {
      const prev = cartMap.get(p.id) || { product: p, packs: 0 };
      prev.packs += 1;
      cartMap.set(p.id, prev);
    });
  });

  const cart = [...cartMap.values()].map(({ product, packs }) => ({
    id: product.id,
    name: product.name,
    brand: product.brand,
    store,
    packG: product.packG,
    packs,
    unitPrice: product.unitPrice,
    cartTotal: product.unitPrice !== null ? r2(product.unitPrice * packs) : null,
    priceStatus: product.priceStatus,
    source: product.source
  }));

  const allPriced = cart.every(x => x.cartTotal !== null);
  const cartTotal = allPriced ? r2(cart.reduce((s, x) => s + x.cartTotal, 0)) : null;
  const avgKcal = Math.round(daysList.reduce((s, x) => s + x.kcal, 0) / days);
  const avgProt = r1(daysList.reduce((s, x) => s + x.protein, 0) / days);
  const avgCarbs = r1(daysList.reduce((s, x) => s + x.carbs, 0) / days);
  const avgFat = r1(daysList.reduce((s, x) => s + x.fat, 0) / days);

  return {
    store,
    days,
    kcalTarget,
    budget,
    prepMode,
    onlineFoundCount: offResult.items.length,
    checkedAt: offResult.checkedAt,
    avgKcal,
    avgProt,
    avgCarbs,
    avgFat,
    cartTotal,
    budgetDiff: cartTotal !== null ? r2(budget - cartTotal) : null,
    kcalWithin5: Math.abs(avgKcal - kcalTarget) <= kcalTarget * 0.05,
    daysList,
    cart
  };
}

function renderReadyMadeItem(slotLabel, p) {
  const priceTxt = p.unitPrice !== null
    ? `<strong>${fmtEUR(p.unitPrice)}</strong> <span class="tag tag-ok">Preț local</span>`
    : '<span class="tag tag-warn">Preț lipsă online</span>';
  const prepTag = p.prep === 'microwave'
    ? '<span class="tag tag-info">Microunde</span>'
    : '<span class="tag tag-ok">Gata de consum</span>';
  return `
    <div class="meal-block">
      <div class="meal-name">${esc(slotLabel)} ${prepTag}</div>
      <div class="item-name" style="font-size:0.88rem;">${esc(p.name)}</div>
      <div class="item-meta">
        ${esc(p.brand)} · ${p.packG} g · <strong>${p.kcalPack} kcal</strong> · ${p.pPack} g P · ${p.cPack} g C · ${p.fPack} g G · ${priceTxt}
        · <a href="${esc(p.source)}" target="_blank" rel="noopener" style="color:var(--accent-2);">Sursă ↗</a>
      </div>
    </div>`;
}

function renderPlan(plan) {
  const out = document.getElementById('gen-output');
  if (!plan || !plan.daysList) { out.innerHTML = ''; return; }

  const warns = [];
  if (plan.cartTotal === null) warns.push('Open Food Facts nu furnizează prețuri; totalul coșului este indisponibil fără prețuri locale.');
  else if (plan.budgetDiff < 0) warns.push(`Buget depășit cu ${fmtEUR(Math.abs(plan.budgetDiff))}.`);
  if (!plan.kcalWithin5) warns.push(`Media calorică (${plan.avgKcal} kcal) este în afara marjei ±5% față de ${plan.kcalTarget} kcal.`);

  const summaryHtml = `
    <div class="callout ${warns.length ? 'warn' : 'ok'}">
      <strong>${esc(plan.store)}</strong> · ${plan.days} zile · Strict online: ${esc(plan.checkedAt)} (${plan.onlineFoundCount} produse OFF)<br>
      Medie/zi: <strong>${plan.avgKcal} kcal</strong> (țintă ${plan.kcalTarget}) · <strong>${plan.avgProt} g P</strong> · ${plan.avgCarbs} g C · ${plan.avgFat} g G<br>
      Total coș: <strong>${plan.cartTotal !== null ? fmtEUR(plan.cartTotal) : 'Indisponibil'}</strong> · Buget: ${fmtEUR(plan.budget)}
      ${warns.length ? `<br><em>${warns.join(' ')}</em>` : ''}
    </div>
    <button type="button" class="btn btn-primary" style="margin-top:0;margin-bottom:12px;" id="btn-gen-add">
      + Transferă lista în Cumpărături (${plan.cart.length} produse online)
    </button>`;

  const daysHtml = plan.daysList.map(d => `
    <div class="card">
      <div class="card-header">
        <span class="card-title">ZIUA ${d.day} — ${d.kcal} kcal · ${d.protein} g P</span>
        <span class="card-sub">C: ${d.carbs} g · G: ${d.fat} g · Abatere: ${d.kcalDiff >= 0 ? '+' : ''}${d.kcalDiff} kcal</span>
      </div>
      ${renderReadyMadeItem('MIC DEJUN', d.breakfast)}
      ${renderReadyMadeItem('PRÂNZ', d.lunch)}
      ${renderReadyMadeItem('CINĂ', d.dinner)}
      ${d.snacks.map((sn, i) => renderReadyMadeItem('GUSTARE ' + (i + 1), sn)).join('')}
    </div>`).join('');

  const cartHtml = `
    <div class="card">
      <div class="card-header"><span class="card-title">Coș consolidat (strict online)</span></div>
      ${plan.cart.map(c => `
        <div class="item-row" style="justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border);gap:8px;">
          <div class="item-main">
            <div class="item-name">${esc(c.name)}</div>
            <div class="item-meta">${c.packs} buc × ${c.packG} g · <a href="${esc(c.source)}" target="_blank" rel="noopener" style="color:var(--accent-2);">Sursă ↗</a></div>
          </div>
          <strong>${c.cartTotal !== null ? fmtEUR(c.cartTotal) : 'Fără preț'}</strong>
        </div>`).join('')}
    </div>`;

  out.innerHTML = summaryHtml + daysHtml + cartHtml;

  document.getElementById('btn-gen-add').addEventListener('click', async () => {
    plan.cart.forEach(g => {
      const existing = state.shoppingList.find(s => s.name === g.name && s.store === g.store);
      if (existing) existing.qty = Math.max(existing.qty, g.packs);
      else state.shoppingList.unshift({ id: uid('sl'), name: g.name, store: g.store, qty: g.packs, price: g.unitPrice ?? 0, checked: false });
    });
    document.getElementById('shop-filter-store').value = plan.store;
    await saveState();
    renderAll();
    switchLifeSub('shopping');
    toast('Produsele online au fost transferate în Cumpărături.');
  });
}

document.getElementById('btn-gen-run').addEventListener('click', async () => {
  const store = document.getElementById('gen-store').value;
  const days = parseInt(document.getElementById('gen-days').value, 10) || 7;
  const kcalTarget = Math.max(1200, parseInt(document.getElementById('gen-kcal').value, 10) || 1850);
  const budget = Math.max(10, parseFloat(document.getElementById('gen-budget').value) || 65);
  const prepMode = document.getElementById('gen-prep').value;

  const statusEl = document.getElementById('gen-status');
  const outEl = document.getElementById('gen-output');
  outEl.innerHTML = '';
  statusEl.innerHTML = `<div class="callout">Căutare strict online pe Open Food Facts pentru ${esc(store)}...</div>`;

  const offResult = await searchReadyMadeOnline(store, prepMode);
  if (!offResult.items.length) {
    statusEl.innerHTML = `<div class="callout danger">Nu s-au găsit produse online verificabile pentru <strong>${esc(store)}</strong> (cereri eșuate: ${offResult.failedRequests}/${offResult.totalQueries}). Nu s-a folosit niciun catalog local de rezervă.</div>`;
    return;
  }

  statusEl.innerHTML = '';
  const plan = optimizeReadyMadePlan(store, days, kcalTarget, budget, prepMode, offResult);
  state.lastGeneratedPlan = plan;
  await saveState();
  renderPlan(plan);
  toast('Plan strict online generat.');
});
