/* My Assistant BETA Core — NLU RO, multi-intent, shopping parser, pendingSlot, tools, analytics */
(function () {
  'use strict';

  const MEMORY_KEY = 'mfa_assistant_memory_v1';
  const HISTORY_KEY = 'mfa_assistant_history_v1';
  const EXECUTED_PLANS_KEY = 'mfa_assistant_executed_plans_v1';
  const PLAN_TTL_MS = 10 * 60 * 1000;

  const ERROR_CODES = Object.freeze({
    INVALID_AMOUNT: 'INVALID_AMOUNT',
    INVALID_CURRENCY: 'INVALID_CURRENCY',
    MISSING_INFORMATION: 'MISSING_INFORMATION',
    ENTITY_NOT_FOUND: 'ENTITY_NOT_FOUND',
    INSUFFICIENT_DATA: 'INSUFFICIENT_DATA',
    INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE',
    DUPLICATE_ACTION: 'DUPLICATE_ACTION',
    STORAGE_ERROR: 'STORAGE_ERROR',
    UNSUPPORTED_ACTION: 'UNSUPPORTED_ACTION',
    PERMISSION_DENIED: 'PERMISSION_DENIED',
    EXECUTION_FAILED: 'EXECUTION_FAILED'
  });

  const ok = data => ({ success: true, data });
  const fail = (code, message) => ({ success: false, error: { code, message } });

  function normalizeText(raw) {
    const original = String(raw ?? '');
    const folded = original
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w\s.,€-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { original, folded };
  }

  const NUMBER_WORDS = {
    zero: 0, un: 1, una: 1, o: 1, doi: 2, doua: 2, trei: 3, patru: 4,
    cinci: 5, sase: 6, sapte: 7, opt: 8, noua: 9, zece: 10,
    douazeci: 20, treizeci: 30, cincizeci: 50, suta: 100, mie: 1000
  };

  function extractAmounts(folded) {
    const out = [];
    const re = /(\d+(?:[.,]\d+)?)\s*(eur|euro|€|ron|lei)?/gi;
    let m;
    while ((m = re.exec(folded)) !== null) {
      const val = Number(m[1].replace(',', '.'));
      if (Number.isFinite(val) && val > 0) {
        const cur = (m[2] || '').toLowerCase();
        const currency = (cur === 'ron' || cur === 'lei') ? 'RON' : (cur ? 'EUR' : null);
        out.push({ value: val, currency });
      }
    }
    if (!out.length) {
      for (const tok of folded.split(' ')) {
        if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, tok) && NUMBER_WORDS[tok] > 0) {
          out.push({ value: NUMBER_WORDS[tok], currency: null });
          break;
        }
      }
    }
    return out;
  }

  function extractCategory(folded) {
    if (/\b(mancare|alimente|masa|pranz|cina|mic dejun|lapte|paine|oua|orez|iaurt|skyr)\b/.test(folded)) return 'Alimente';
    if (/\b(transport|combustibil|benzina|motorina|metrou|autobuz|tren|taxi|uber)\b/.test(folded)) return 'Transport';
    if (/\b(chirie|locuinta|cazare|apartament)\b/.test(folded)) return 'Locuință';
    if (/\b(utilitati|curent|gaz|apa|internet|telefon)\b/.test(folded)) return 'Utilități';
    if (/\b(sanatate|farmacie|medic|medicamente)\b/.test(folded)) return 'Sănătate';
    if (/\b(abonament|netflix|spotify|gym|sala)\b/.test(folded)) return 'Produse personale';
    if (/\b(film|iesire|bar|cafea|distractie|divertisment)\b/.test(folded)) return 'Divertisment';
    return 'Altele';
  }

  function extractShoppingItems(folded) {
    const cleaned = folded
      .replace(/^.*?\b(am cumparat|cumpara|adauga|pune|scoate|sterge)\b/i, '')
      .replace(/\b(pe|in|la)\s+(lista(\s+de\s+cumparaturi)?|cumparaturi)\b/gi, '')
      .trim();
    if (!cleaned) return [];
    const chunks = cleaned
      .split(/(?:,|;|\bși\b|\bsi\b|&)/i)
      .map(s => s.replace(/^\s*(si|și)\s+/i, '').trim())
      .filter(Boolean);
    return chunks.map(chunk => {
      const m = chunk.match(/^(\d+)\s+(?:x\s*)?(.+)$/i);
      if (m) return { name: m[2].trim(), qty: Math.max(1, parseInt(m[1], 10) || 1) };
      return { name: chunk, qty: 1 };
    });
  }

  function splitOperationClauses(folded) {
    const normalized = folded.replace(/\b(si|și)\s+(pune|baga|plateste|achita|adauga|transfera|am\s+cheltuit|am\s+primit)\b/gi, ', $2');
    return normalized
      .split(/(?:[.!?]+|,)/)
      .map(s => s.trim())
      .filter(Boolean);
  }

  const MemoryManager = {
    defaults() {
      return { enabled: true, voiceEnabled: true, proactiveTips: true, defaultCurrency: 'EUR' };
    },
    load() {
      try {
        const raw = localStorage.getItem(MEMORY_KEY);
        return Object.assign(this.defaults(), raw ? JSON.parse(raw) : {});
      } catch { return this.defaults(); }
    },
    save(mem) {
      try { localStorage.setItem(MEMORY_KEY, JSON.stringify(mem)); return ok(mem); }
      catch { return fail(ERROR_CODES.STORAGE_ERROR, 'Nu am putut salva memoria locală.'); }
    },
    clear() {
      try { localStorage.removeItem(MEMORY_KEY); } catch {}
      return this.defaults();
    },
    loadHistory() {
      try { const a = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); return Array.isArray(a) ? a.slice(-80) : []; }
      catch { return []; }
    },
    saveHistory(items) {
      try { localStorage.setItem(HISTORY_KEY, JSON.stringify((items || []).slice(-80))); } catch {}
    },
    clearHistory() {
      try { localStorage.removeItem(HISTORY_KEY); } catch {}
    },
    loadExecutedPlans() {
      try { const a = JSON.parse(localStorage.getItem(EXECUTED_PLANS_KEY) || '[]'); return new Set(Array.isArray(a) ? a.slice(-200) : []); }
      catch { return new Set(); }
    },
    markPlanExecuted(id) {
      const s = this.loadExecutedPlans();
      s.add(id);
      try { localStorage.setItem(EXECUTED_PLANS_KEY, JSON.stringify([...s].slice(-200))); } catch {}
    }
  };

  const AnalyticsEngine = {
    overview(api) {
      const today = api.utils.todayISO();
      const ym = today.slice(0, 7);
      const prevYm = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
      const curM = api.read.getRangeStats(ym + '-01', ym + '-31');
      const prevM = api.read.getRangeStats(prevYm + '-01', prevYm + '-31');
      const wk = api.read.getWeekBounds(0);
      const wb = api.read.getWeekBudget(0);
      const ws = api.read.getRangeStats(wk.start, wk.end);
      const debts = api.read.getDebts();
      const savings = api.read.getSavingsGoals();
      const debtTotal = api.utils.r2(debts.reduce((s, d) => s + (Number(d.remainingAmount) || 0), 0));
      const savingsTotal = api.utils.r2(savings.reduce((s, g) => s + (Number(g.currentAmount) || 0), 0));
      const tips = [];
      if (ws.spend > wb.total) tips.push(`Bugetul săptămânal este depășit cu ${api.utils.fmtEUR(ws.spend - wb.total)}.`);
      if (debtTotal > 0) tips.push(`Ai datorii active de ${api.utils.fmtEUR(debtTotal)}.`);
      return {
        availableBalance: api.read.getAvailableBalance(),
        month: ym, prevMonth: prevYm, curM, prevM,
        week: wk, weekBudget: wb, weekRemaining: api.utils.r2(wb.total - ws.spend), weekStats: ws,
        debtTotal, savingsTotal, debts, savings, tips
      };
    },
    compareMonths(api) {
      const ov = this.overview(api);
      return {
        month: ov.month, prevMonth: ov.prevMonth,
        curExp: ov.curM.exp, prevExp: ov.prevM.exp,
        diffExp: api.utils.r2(ov.curM.exp - ov.prevM.exp),
        curInc: ov.curM.inc, prevInc: ov.prevM.inc
      };
    },
    simulateSavings(weeklyAmount, weeks, targetAmount, r2) {
      const w = Number(weeklyAmount) || 0;
      const n = Math.max(1, parseInt(weeks, 10) || 12);
      const weeksToTarget = w > 0 && targetAmount > 0 ? Math.ceil(targetAmount / w) : null;
      return { weeklyAmount: w, weeks: n, projected: r2(w * n), targetAmount, weeksToTarget };
    }
  };

  function createToolRegistry(getApi) {
    const tools = {
      'finance.getOverview': { permission: 'read', confirmationRequired: false, execute: () => ok(AnalyticsEngine.overview(getApi())) },
      'finance.compareMonths': { permission: 'read', confirmationRequired: false, execute: () => ok(AnalyticsEngine.compareMonths(getApi())) },
      'shopping.getList': { permission: 'read', confirmationRequired: false, execute: () => ok({ items: getApi().read.getShoppingList() }) },
      'nutrition.getDiary': {
        permission: 'read', confirmationRequired: false,
        execute: p => {
          const api = getApi();
          const date = p?.date || api.utils.todayISO();
          return ok({ date, entries: api.read.getJournalDay(date), totals: api.read.getDayNutrition(date) });
        }
      },
      'system.executeBatch': {
        permission: 'write', confirmationRequired: true,
        async execute(p) {
          const api = getApi();
          if (!api?.write?.executeBatch) return fail(ERROR_CODES.PERMISSION_DENIED, 'Contractul MFA nu este disponibil.');
          const res = await api.write.executeBatch(p?.ops || []);
          if (!res.ok) return fail(ERROR_CODES.EXECUTION_FAILED, res.error || 'Execuție eșuată.');
          return ok({ results: res.results, partial: Boolean(res.partial) });
        }
      }
    };
    return {
      has: name => Object.prototype.hasOwnProperty.call(tools, name),
      async call(name, params) {
        if (!this.has(name)) return fail(ERROR_CODES.UNSUPPORTED_ACTION, 'Instrument neînregistrat.');
        return await tools[name].execute(params || {});
      }
    };
  }

  function buildOpFromSlot(slot, amount, debtId, api) {
    const today = api.utils.todayISO();
    if (slot.intent === 'add_income') {
      return { type: 'add_income', payload: { title: slot.draft?.title || 'Salariu', amount, date: today } };
    }
    if (slot.intent === 'add_expense') {
      const cat = slot.draft?.category || 'Altele';
      return { type: 'add_expense', payload: { title: slot.draft?.title || cat, category: cat, amount, date: today } };
    }
    if (slot.intent === 'savings_transfer') {
      const goals = api.read.getSavingsGoals();
      const goal = goals.find(g => g.id === slot.draft?.goalId) || goals.find(g => g.kind === 'emergency') || goals[0];
      if (!goal) return null;
      return { type: 'savings_transfer', payload: { goalId: goal.id, goalName: goal.name, amount, date: today } };
    }
    if (slot.intent === 'debt_payment') {
      const debts = api.read.getDebts().filter(d => d.remainingAmount > 0);
      const deb = debts.find(d => d.id === debtId) || (debts.length === 1 ? debts[0] : null);
      if (!deb) return null;
      return { type: 'debt_payment', payload: { debtId: deb.id, creditor: deb.creditor, amount, date: today } };
    }
    return null;
  }

  function interpretMessage(rawText, api, pendingSlot) {
    const { original, folded } = normalizeText(rawText);
    const amounts = extractAmounts(folded);
    const today = api.utils.todayISO();

    if (amounts.some(a => a.currency === 'RON')) {
      return { intent: 'invalid_currency', confidence: 0.95, status: 'warning', message: 'Aplicația acceptă doar EUR (€). Nu fac conversii valutare din RON/lei.', ops: [], warnings: ['Monedă neacceptată.'], requiresConfirmation: false };
    }
    if (!folded) {
      return { intent: 'unknown_intent', confidence: 0, status: 'info', message: 'Scrie o întrebare sau o comandă.', ops: [], warnings: [], requiresConfirmation: false };
    }
    if (/^(salut|buna|hello|hei)\b/.test(folded)) {
      return { intent: 'greeting', confidence: 0.99, status: 'info', message: 'Salut! Îți pot arăta soldul, bugetul, datoriile, economiile, comparațiile sau pot pregăti operațiuni cu confirmare.', ops: [], warnings: [], requiresConfirmation: false };
    }
    if (/\b(ce poti face|ajutor|help)\b/.test(folded)) {
      return { intent: 'help', confidence: 0.99, status: 'info', message: 'Pot citi situația financiară, compara lunile, simula economii și pregăti venituri, cheltuieli, transferuri, plăți datorii, listă cumpărături și jurnal — mereu cu confirmare.', ops: [], warnings: [], requiresConfirmation: false };
    }

    const startsNewQuery = /\b(compara|buget|sold|situatia|jurnal|lista|ajutor)\b/.test(folded);
    if (pendingSlot && !startsNewQuery) {
      const debts = api.read.getDebts().filter(d => d.remainingAmount > 0);
      const matchedDebt = debts.find(d => folded.includes(normalizeText(d.creditor).folded));
      const amt = amounts[0]?.value ?? pendingSlot.draft?.amount;
      const dId = matchedDebt?.id ?? pendingSlot.draft?.debtId;

      if (pendingSlot.intent === 'debt_payment') {
        if (!amt) return { intent: 'clarification', confidence: 0.8, status: 'needs_clarification', message: 'Ce sumă (EUR) vrei să plătești?', pendingSlot, ops: [], warnings: [], requiresConfirmation: false };
        if (debts.length > 1 && !dId) {
          return { intent: 'clarification', confidence: 0.8, status: 'needs_clarification', message: 'Ai mai multe datorii active: ' + debts.map(d => d.creditor).join(', ') + '. Pe care o achiți?', pendingSlot: { intent: 'debt_payment', draft: { amount: amt } }, ops: [], warnings: [], requiresConfirmation: false };
        }
      }
      const op = buildOpFromSlot(pendingSlot, amt, dId, api);
      if (op) {
        return { intent: pendingSlot.intent, confidence: 0.93, status: 'needs_confirmation', message: 'Am completat operațiunea. Confirmă execuția:', ops: [op], warnings: [], requiresConfirmation: true };
      }
    }

    if (/\b(daca|simuleaza|cand ajung|estimare)\b/.test(folded)) {
      const weekly = amounts[0]?.value || 100;
      const targetMatch = folded.match(/(\d+(?:[.,]\d+)?)\s*(?:eur|euro|€)?\s*$/);
      const target = targetMatch ? Number(targetMatch[1].replace(',', '.')) : 3000;
      const sim = AnalyticsEngine.simulateSavings(weekly, 12, target, api.utils.r2);
      return {
        intent: 'forecast_request', confidence: 0.9, status: 'info',
        message: `Simulare (nu modifică datele): la ${api.utils.fmtEUR(sim.weeklyAmount)}/săpt., în ${sim.weeks} săpt. strângi ${api.utils.fmtEUR(sim.projected)}${sim.weeksToTarget ? ` (~${sim.weeksToTarget} săpt. până la ${api.utils.fmtEUR(target)})` : ''}.`,
        ops: [], warnings: ['Estimare ipotetică, nu garanție.'], requiresConfirmation: false
      };
    }

    if (/\b(compar|ultimele doua luni|luna trecuta)\b/.test(folded)) {
      return { intent: 'comparison_request', confidence: 0.95, status: 'query', tool: 'finance.compareMonths', message: 'Compar ultimele două luni.', ops: [], warnings: [], requiresConfirmation: false };
    }
    if (/\b(calorii|proteine|jurnal|consumat)\b/.test(folded) && !/\b(adauga|pune)\b/.test(folded)) {
      return { intent: 'nutrition_query', confidence: 0.94, status: 'query', tool: 'nutrition.getDiary', message: 'Verific jurnalul alimentar.', ops: [], warnings: [], requiresConfirmation: false };
    }
    if (/\b(situatia|sold|disponibil|cheltuit luna|datorii|economisit|buget)\b/.test(folded) && !/\b(am primit|mi au intrat|am cheltuit|am cumparat|pune|plateste|baga)\b/.test(folded)) {
      return { intent: 'get_financial_overview', confidence: 0.95, status: 'query', tool: 'finance.getOverview', message: 'Consult situația financiară.', ops: [], warnings: [], requiresConfirmation: false };
    }

    if (/\b(adauga|pune|am cumparat)\b/.test(folded) && (/\b(lista|cumparaturi)\b/.test(folded) || !/\b(salariu|venit|dator|urgenta|economii|euro|eur|€)\b/.test(folded))) {
      const items = extractShoppingItems(folded);
      if (items.length) {
        return {
          intent: 'shopping_add', confidence: 0.91, status: 'needs_confirmation',
          message: `Pregătesc adăugarea a ${items.length} produse în lista de cumpărături:`,
          ops: items.map(it => ({ type: 'shopping_add', payload: { name: it.name, qty: it.qty, price: 0 } })),
          warnings: [], requiresConfirmation: true
        };
      }
    }

    const clauses = splitOperationClauses(folded);
    const ops = [];
    const warnings = [];
    const goals = api.read.getSavingsGoals();
    const debts = api.read.getDebts().filter(d => d.remainingAmount > 0);

    for (const cl of clauses) {
      const clAmts = extractAmounts(cl);
      if (/\b(salariu|salariul|am primit|mi au intrat|incasat|venit)\b/.test(cl)) {
        if (!clAmts[0]) return { intent: 'clarification', confidence: 0.8, status: 'needs_clarification', message: 'Ce sumă (EUR) ai primit?', pendingSlot: { intent: 'add_income', draft: { title: 'Salariu' } }, ops: [], warnings: [], requiresConfirmation: false };
        ops.push({ type: 'add_income', payload: { title: 'Salariu', amount: clAmts[0].value, date: today } });
      } else if (/\b(fond|urgenta|urgente|siguranta|economii)\b/.test(cl) && !/\b(cat|cate|cât|câte)\b/.test(cl)) {
        const goal = goals.find(g => g.kind === 'emergency') || goals[0];
        if (!clAmts[0]) return { intent: 'clarification', confidence: 0.8, status: 'needs_clarification', message: 'Ce sumă (EUR) vrei să transferi la economii?', pendingSlot: { intent: 'savings_transfer', draft: { goalId: goal?.id } }, ops: [], warnings: [], requiresConfirmation: false };
        if (!goal) return { intent: 'entity_not_found', confidence: 0.9, status: 'error', message: 'Nu există un obiectiv de economii configurat.', ops: [], warnings: [], requiresConfirmation: false };
        ops.push({ type: 'savings_transfer', payload: { goalId: goal.id, goalName: goal.name, amount: clAmts[0].value, date: today } });
      } else if (/\b(dator|datorii|rate)\b/.test(cl)) {
        if (!clAmts[0]) return { intent: 'clarification', confidence: 0.8, status: 'needs_clarification', message: 'Ce sumă (EUR) vrei să plătești din datorii?', pendingSlot: { intent: 'debt_payment', draft: {} }, ops: [], warnings: [], requiresConfirmation: false };
        if (debts.length > 1) {
          return { intent: 'clarification', confidence: 0.78, status: 'needs_clarification', message: 'Există mai multe datorii active: ' + debts.map(d => d.creditor).join(', ') + '. Specifică creditorul.', pendingSlot: { intent: 'debt_payment', draft: { amount: clAmts[0].value } }, ops: [], warnings: [], requiresConfirmation: false };
        }
        if (!debts.length) {
          warnings.push('Nu există datorii active; plata datoriei a fost omisă.');
        } else {
          ops.push({ type: 'debt_payment', payload: { debtId: debts[0].id, creditor: debts[0].creditor, amount: clAmts[0].value, date: today } });
        }
      } else if (/\b(am cheltuit|am dat|am platit|cheltuiala)\b/.test(cl)) {
        const cat = extractCategory(cl);
        if (!clAmts[0]) return { intent: 'clarification', confidence: 0.8, status: 'needs_clarification', message: 'Ce sumă (EUR) ai cheltuit?', pendingSlot: { intent: 'add_expense', draft: { category: cat, title: cat } }, ops: [], warnings: [], requiresConfirmation: false };
        ops.push({ type: 'add_expense', payload: { title: cat, category: cat, amount: clAmts[0].value, date: today } });
      }
    }

    if (ops.length) {
      return {
        intent: ops.length > 1 ? 'financial_batch' : ops[0].type,
        confidence: 0.94,
        status: 'needs_confirmation',
        message: ops.length > 1 ? `Am pregătit ${ops.length} operațiuni. Confirmă execuția:` : 'Confirmă operațiunea:',
        ops,
        warnings,
        requiresConfirmation: true
      };
    }

    return { intent: 'unknown_intent', confidence: 0.3, status: 'info', message: `Nu am recunoscut clar „${original}”. Încearcă „Mi-au intrat 600 euro salariu, pune 50 la fondul de urgență și 200 la datorii.” sau „Ce poți face?”.`, ops: [], warnings: [], requiresConfirmation: false };
  }

  window.MFA_ASSISTANT_CORE = Object.freeze({
    ERROR_CODES, PLAN_TTL_MS, normalizeText, extractShoppingItems, splitOperationClauses,
    MemoryManager, AnalyticsEngine, createToolRegistry, interpretMessage
  });
})();
