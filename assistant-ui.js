/* My Assistant BETA UI — drawer/bottom sheet, multi-turn, persistent idempotency, voice, settings */
(function () {
  'use strict';
  const Core = window.MFA_ASSISTANT_CORE;
  if (!Core) return;

  const getApi = () => window.MFA || null;
  const registry = Core.createToolRegistry(getApi);

  let memory = Core.MemoryManager.load();
  let messages = Core.MemoryManager.loadHistory();
  let pendingSlot = null;
  let activePlan = null;
  let activeTab = 'chat';
  let recognition = null;
  let isListening = false;

  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const uidPlan = () => 'plan-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);

  function buildShell() {
    if (document.getElementById('ma-fab')) return;
    const fab = document.createElement('button');
    fab.type = 'button'; fab.id = 'ma-fab'; fab.className = 'ma-fab';
    fab.setAttribute('aria-label', 'Deschide My Assistant'); fab.textContent = 'AI';
    fab.hidden = !memory.enabled;

    const backdrop = document.createElement('div');
    backdrop.id = 'ma-backdrop'; backdrop.className = 'ma-backdrop'; backdrop.hidden = true;

    const panel = document.createElement('aside');
    panel.id = 'ma-panel'; panel.className = 'ma-panel';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'My Assistant'); panel.hidden = true;
    panel.innerHTML = `
      <div class="ma-head">
        <div class="ma-title-wrap">
          <div class="ma-title">My Assistant BETA</div>
          <div class="ma-sub">Local • Fără API extern • Confirmare obligatorie</div>
        </div>
        <div class="ma-head-actions">
          <button type="button" class="ma-btn" id="ma-new-chat">Nou</button>
          <button type="button" class="ma-btn" id="ma-close" aria-label="Închide">✕</button>
        </div>
      </div>
      <div class="ma-tabs">
        <button type="button" class="ma-tab active" data-matab="chat">Chat</button>
        <button type="button" class="ma-tab" data-matab="memory">Memorie</button>
        <button type="button" class="ma-tab" data-matab="settings">Setări</button>
      </div>
      <div class="ma-body" id="ma-body"></div>
      <form class="ma-composer" id="ma-composer">
        <input class="ma-input" id="ma-input" type="text" placeholder="Scrie o întrebare sau comandă..." autocomplete="off">
        <button type="button" class="ma-btn" id="ma-mic" aria-label="Dictare vocală">🎤</button>
        <button type="submit" class="ma-btn ma-btn-gold" id="ma-send">Trimite</button>
      </form>`;

    document.body.append(fab, backdrop, panel);
    fab.addEventListener('click', openPanel);
    backdrop.addEventListener('click', closePanel);
    panel.querySelector('#ma-close').addEventListener('click', closePanel);
    panel.querySelector('#ma-new-chat').addEventListener('click', () => {
      pendingSlot = null; activePlan = null;
      messages = [{ role: 'bot', text: 'Conversație nouă. Datele financiare nu au fost modificate.' }];
      Core.MemoryManager.saveHistory(messages);
      renderBody();
    });
    panel.querySelectorAll('.ma-tab').forEach(btn => btn.addEventListener('click', () => {
      activeTab = btn.dataset.matab;
      panel.querySelectorAll('.ma-tab').forEach(b => b.classList.toggle('active', b === btn));
      panel.querySelector('#ma-composer').hidden = activeTab !== 'chat';
      renderBody();
    }));
    panel.querySelector('#ma-composer').addEventListener('submit', async e => {
      e.preventDefault();
      const inp = panel.querySelector('#ma-input');
      const txt = inp.value.trim();
      if (!txt) return;
      inp.value = '';
      await handleUserMessage(txt);
    });
    setupVoice(panel);
    if (!messages.length) {
      messages.push({ role: 'bot', text: 'Salut! Îți pot arăta soldul, bugetul, datoriile, economiile sau pot pregăti operațiuni cu confirmare.' });
    }
  }

  function openPanel() {
    document.getElementById('ma-backdrop').hidden = false;
    document.getElementById('ma-panel').hidden = false;
    renderBody();
    document.getElementById('ma-input').focus();
  }
  function closePanel() {
    stopVoice();
    document.getElementById('ma-backdrop').hidden = true;
    document.getElementById('ma-panel').hidden = true;
  }
  function pushMsg(role, text, extra) {
    messages.push(Object.assign({ role, text, at: new Date().toISOString() }, extra || {}));
    Core.MemoryManager.saveHistory(messages);
  }
  function describeOp(op) {
    const fmt = getApi()?.utils.fmtEUR || (v => `${v} €`);
    const p = op.payload || {};
    if (op.type === 'add_income') return `Venit: ${p.title} — ${fmt(p.amount)}`;
    if (op.type === 'add_expense') return `Cheltuială: ${p.title} (${p.category}) — ${fmt(p.amount)}`;
    if (op.type === 'savings_transfer') return `Transfer economii: ${p.goalName} — ${fmt(p.amount)}`;
    if (op.type === 'debt_payment') return `Plată datorie: ${p.creditor} — ${fmt(p.amount)}`;
    if (op.type === 'shopping_add') return `Listă cumpărături: ${p.qty}x ${p.name}`;
    return op.type;
  }
  function formatQuery(intent, d) {
    const fmt = getApi()?.utils.fmtEUR || (v => `${v} €`);
    if (intent === 'get_financial_overview') {
      const tip = d.tips?.length ? '\nSugestii: ' + d.tips.join(' ') : '';
      return `Sold disponibil: ${fmt(d.availableBalance)}\nBuget săpt. rămas: ${fmt(d.weekRemaining)}\nLuna ${d.month}: venit ${fmt(d.curM.inc)}, cheltuieli ${fmt(d.curM.exp)} (include plăți datorii), economisit ${fmt(d.curM.saved)}\nDatorii rămase: ${fmt(d.debtTotal)} • Economii: ${fmt(d.savingsTotal)}${tip}`;
    }
    if (intent === 'comparison_request') {
      return `Comparație ${d.month} vs ${d.prevMonth}:\nCheltuieli: ${fmt(d.curExp)} vs ${fmt(d.prevExp)} (${d.diffExp >= 0 ? '+' : ''}${fmt(d.diffExp)})\nVenituri: ${fmt(d.curInc)} vs ${fmt(d.prevInc)}`;
    }
    if (intent === 'nutrition_query') return `Jurnal ${d.date}: ${d.totals.kcal} kcal, ${d.totals.protein} g proteine (${d.entries.length} intrări).`;
    return 'OK';
  }

  async function handleUserMessage(text) {
    const api = getApi();
    if (!api) { pushMsg('bot', 'Contractul MFA nu este disponibil.'); renderBody(); return; }
    pushMsg('user', text);
    const norm = Core.normalizeText(text).folded;
    if (activePlan && /^(da|confirm|confirma|ok|executa)\b/.test(norm)) { await executeActivePlan(); return; }
    if (activePlan && /^(nu|anuleaza|renunta|cancel)\b/.test(norm)) {
      activePlan = null; pendingSlot = null;
      pushMsg('bot', 'Planul a fost anulat. Nu s-a modificat nicio dată.');
      renderBody(); return;
    }
    const interp = Core.interpretMessage(text, api, pendingSlot);
    pendingSlot = interp.pendingSlot || null;
    if (interp.status === 'query' && interp.tool) {
      const res = await registry.call(interp.tool, interp.params || {});
      pushMsg('bot', res.success ? formatQuery(interp.intent, res.data) : res.error.message);
      renderBody(); return;
    }
    if (interp.requiresConfirmation && interp.ops?.length) {
      activePlan = { id: uidPlan(), expiresAt: Date.now() + Core.PLAN_TTL_MS, message: interp.message, ops: interp.ops, warnings: interp.warnings || [] };
      pushMsg('bot', interp.message, { plan: activePlan });
      renderBody(); return;
    }
    pushMsg('bot', interp.message, { warnings: interp.warnings || [] });
    renderBody();
  }

  async function executeActivePlan() {
    const plan = activePlan;
    if (!plan) return;
    if (Core.MemoryManager.loadExecutedPlans().has(plan.id)) {
      activePlan = null; pushMsg('bot', 'Acest plan a fost deja executat.'); renderBody(); return;
    }
    if (Date.now() > plan.expiresAt) {
      activePlan = null; pushMsg('bot', 'Planul a expirat. Te rog să repeți comanda.'); renderBody(); return;
    }
    activePlan = null;
    const res = await registry.call('system.executeBatch', { ops: plan.ops });
    if (!res.success) {
      pushMsg('bot', `Execuția a eșuat: ${res.error.message}`, { error: res.error.message });
      renderBody(); return;
    }
    Core.MemoryManager.markPlanExecuted(plan.id);
    const note = res.data.partial ? ' (Atenție: salvare parțială între localStorage și IndexedDB.)' : '';
    const bal = getApi()?.utils.fmtEUR(getApi().read.getAvailableBalance()) || '';
    pushMsg('bot', `Executat (${res.data.results.length} operațiuni). Sold disponibil: ${bal}${note}`);
    renderBody();
  }

  function renderBody() {
    const body = document.getElementById('ma-body');
    if (!body) return;
    if (activeTab === 'memory') {
      body.innerHTML = `<div class="ma-section"><h3>Memorie locală</h3><div class="ma-row"><span>Mesaje în istoric</span><strong>${messages.length}</strong></div><div class="ma-plan-actions"><button type="button" class="ma-btn ma-btn-danger" id="ma-ch">Șterge istoricul</button><button type="button" class="ma-btn ma-btn-danger" id="ma-cm">Resetează memoria</button></div></div>`;
      body.querySelector('#ma-ch').onclick = () => { Core.MemoryManager.clearHistory(); messages = [{ role: 'bot', text: 'Istoric șters.' }]; renderBody(); };
      body.querySelector('#ma-cm').onclick = () => { memory = Core.MemoryManager.clear(); renderBody(); };
      return;
    }
    if (activeTab === 'settings') {
      body.innerHTML = `<div class="ma-section"><h3>Setări</h3><label class="ma-row"><input type="checkbox" id="ma-en" ${memory.enabled ? 'checked' : ''}> Buton plutitor activ</label><label class="ma-row"><input type="checkbox" id="ma-vo" ${memory.voiceEnabled ? 'checked' : ''}> Dictare vocală (Web Speech)</label><div class="ma-plan-meta">Datele rămân local. Web Speech poate folosi serviciul browserului.</div></div>`;
      body.querySelector('#ma-en').onchange = e => { memory.enabled = e.target.checked; Core.MemoryManager.save(memory); document.getElementById('ma-fab').hidden = !memory.enabled; };
      body.querySelector('#ma-vo').onchange = e => { memory.voiceEnabled = e.target.checked; Core.MemoryManager.save(memory); };
      return;
    }
    body.innerHTML = messages.map(m => {
      let h = `<div class="ma-msg ma-msg-${m.role === 'user' ? 'user' : 'bot'}">${esc(m.text)}</div>`;
      if (m.warnings?.length) h += `<div class="ma-warn">${esc(m.warnings.join(' '))}</div>`;
      if (m.error) h += `<div class="ma-err">${esc(m.error)}</div>`;
      if (m.plan && activePlan && activePlan.id === m.plan.id) {
        h += `<div class="ma-plan-card"><div class="ma-plan-title">Previzualizare plan</div><ul class="ma-plan-list">${m.plan.ops.map(op => `<li>• ${esc(describeOp(op))}</li>`).join('')}</ul><div class="ma-plan-actions"><button type="button" class="ma-btn ma-btn-gold" data-ma-confirm="${esc(m.plan.id)}">Confirmă</button><button type="button" class="ma-btn" data-ma-cancel="${esc(m.plan.id)}">Anulează</button></div></div>`;
      }
      return h;
    }).join('');
    body.querySelectorAll('[data-ma-confirm]').forEach(b => b.onclick = async () => { if (activePlan?.id === b.dataset.maConfirm) await executeActivePlan(); });
    body.querySelectorAll('[data-ma-cancel]').forEach(b => b.onclick = () => { activePlan = null; pushMsg('bot', 'Plan anulat.'); renderBody(); });
    body.scrollTop = body.scrollHeight;
  }

  function stopVoice() { isListening = false; try { recognition?.stop?.(); } catch {} }
  function setupVoice(panel) {
    const mic = panel.querySelector('#ma-mic');
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      mic.onclick = () => { pushMsg('bot', 'Web Speech indisponibil; folosește dictarea tastaturii.'); renderBody(); };
      return;
    }
    mic.onclick = () => {
      if (!memory.voiceEnabled) { pushMsg('bot', 'Dictarea este dezactivată.'); renderBody(); return; }
      if (isListening) { stopVoice(); return; }
      recognition = new SR(); recognition.lang = 'ro-RO'; recognition.interimResults = false; isListening = true; mic.textContent = '⏹';
      recognition.onresult = async ev => { const t = ev.results?.[0]?.[0]?.transcript || ''; if (t) { panel.querySelector('#ma-input').value = t; await handleUserMessage(t); } };
      recognition.onend = recognition.onerror = () => { isListening = false; mic.textContent = '🎤'; };
      try { recognition.start(); } catch { isListening = false; mic.textContent = '🎤'; }
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildShell);
  else buildShell();
})();
