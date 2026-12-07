'use strict';
/* Reisekasse – Gruppenausgaben teilen (offline-first, Sync via /api) */

// ---------- Konstanten ----------
const CATS = [
  { id: 'food', label: 'Essen', icon: '🍽️', kw: ['restaurant', 'ristorante', 'trattoria', 'osteria', 'taverna', 'bistro', 'pizz', 'essen', 'znacht', 'zmittag', 'lunch', 'dinner', 'frühstück', 'zmorge', 'burger', 'kebab', 'sushi', 'café', 'cafe', 'kaffee', 'glace', 'bäckerei'] },
  { id: 'drinks', label: 'Getränke', icon: '🍻', kw: ['bier', 'bar', 'wein', 'drinks', 'apéro', 'apero', 'cocktail', 'club', 'shots'] },
  { id: 'groceries', label: 'Einkauf', icon: '🛒', kw: ['coop', 'migros', 'lidl', 'aldi', 'denner', 'spar', 'carrefour', 'supermarkt', 'einkauf', 'rewe', 'edeka', 'mercadona', 'konsum', 'volg'] },
  { id: 'lodging', label: 'Unterkunft', icon: '🏠', kw: ['hotel', 'airbnb', 'hostel', 'unterkunft', 'ferienwohnung', 'camping', 'booking', 'hütte', 'huette'] },
  { id: 'transport', label: 'Transport', icon: '🚗', kw: ['benzin', 'diesel', 'tanken', 'taxi', 'uber', 'zug', 'sbb', 'flug', 'bus', 'fähre', 'faehre', 'maut', 'vignette', 'parking', 'parkplatz', 'mietauto', 'bahn', 'tram', 'metro'] },
  { id: 'activities', label: 'Aktivitäten', icon: '🎟️', kw: ['eintritt', 'ticket', 'museum', 'ski', 'skipass', 'tour', 'kino', 'konzert', 'bootsfahrt', 'miete', 'kurs'] },
  { id: 'other', label: 'Sonstiges', icon: '📦', kw: [] },
];
const CAT = Object.fromEntries(CATS.map(c => [c.id, c]));
const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP', 'AUD', 'BGN', 'BRL', 'CAD', 'CNY', 'CZK', 'DKK', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'ZAR'];
const KIND_LABEL = { expense: 'Ausgabe', transfer: 'Geldtransfer', income: 'Einnahme' };

// ---------- Helfer ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = (n = 16) => {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), x => a[x % 62]).join('');
};
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD lokal
const parseNum = v => { const n = parseFloat(String(v ?? '').replace(/'/g, '').replace(',', '.')); return isFinite(n) ? n : NaN; };
const fmtCache = {};
function money(cents, cur, signed = false) {
  const f = fmtCache[cur] ??= new Intl.NumberFormat('de-CH', { style: 'currency', currency: cur });
  const s = f.format(Math.abs(cents) / 100);
  if (cents < 0) return '−' + s;
  return (signed && cents > 0 ? '+' : '') + s;
}
function fmtAmount(v, cur) {
  return new Intl.NumberFormat('de-CH', { style: 'currency', currency: cur }).format(v);
}
function fmtDay(d) {
  const t = today();
  const y = new Date(Date.now() - 864e5).toLocaleDateString('sv-SE');
  if (d === t) return 'Heute';
  if (d === y) return 'Gestern';
  return new Date(d + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long', year: d.slice(0, 4) === t.slice(0, 4) ? undefined : 'numeric' });
}
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem(k); },
};

// ---------- Lokaler Speicher (IndexedDB) ----------
const IDB = (() => {
  let p;
  const open = () => p ??= new Promise((res, rej) => {
    const r = indexedDB.open('reisekasse', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', mode); const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => res(req?.result); tx.onerror = () => rej(tx.error);
    });
  };
  return {
    get: k => run('readonly', s => s.get(k)),
    set: (k, v) => run('readwrite', s => s.put(v, k)),
    del: k => run('readwrite', s => s.delete(k)),
  };
})();
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

const groupIds = () => LS.get('rk:groups', []);
function addGroupId(id) { const l = groupIds().filter(x => x !== id); l.unshift(id); LS.set('rk:groups', l); }
const getMe = gid => LS.get('rk:me:' + gid, null);
const setMe = (gid, id) => LS.set('rk:me:' + gid, id);

const states = new Map();
async function getState(gid) {
  if (!states.has(gid)) {
    const st = (await IDB.get('g:' + gid)) || { records: {}, cursor: 0, pending: {} };
    states.set(gid, st);
  }
  return states.get(gid);
}
async function persist(gid) {
  const st = states.get(gid);
  await IDB.set('g:' + gid, st);
  const m = model(st);
  if (m.meta) LS.set('rk:sum:' + gid, { name: m.meta.name, currency: m.meta.currency, members: m.members.map(x => x.name), total: m.total, count: m.expenses.length });
}
async function putRecord(gid, rec) {
  const st = await getState(gid);
  rec.updatedAt = Math.max(Date.now(), (st.records[rec.id]?.updatedAt || 0) + 1);
  st.records[rec.id] = rec;
  st.pending[rec.id] = 1;
  await persist(gid);
  scheduleSync(gid);
}

// ---------- Sync ----------
const syncInfo = {}; // gid -> {status, at}
const syncTimers = {};
const syncRunning = {};
function scheduleSync(gid, delay = 400) {
  clearTimeout(syncTimers[gid]);
  syncTimers[gid] = setTimeout(() => sync(gid), delay);
}
async function sync(gid) {
  if (syncRunning[gid]) { scheduleSync(gid, 800); return; }
  syncRunning[gid] = true;
  const st = await getState(gid);
  const pushed = Object.keys(st.pending).map(id => st.records[id]).filter(Boolean).map(r => ({ id: r.id, updatedAt: r.updatedAt }));
  const changes = pushed.map(p => st.records[p.id]);
  setSync(gid, 'busy');
  try {
    const res = await fetch(`/api/groups/${gid}/sync`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ since: st.cursor, changes }),
    });
    if (res.status === 404 || res.status === 405) { setSync(gid, 'local'); return; }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    let changed = false;
    for (const r of j.changes || []) {
      const local = st.records[r.id];
      if (!local || r.updatedAt >= local.updatedAt) {
        if (!local || JSON.stringify(local) !== JSON.stringify(r)) changed = true;
        st.records[r.id] = r;
        if (st.pending[r.id] && (!local || local.updatedAt <= r.updatedAt)) delete st.pending[r.id];
      }
    }
    for (const p of pushed) if (st.records[p.id]?.updatedAt === p.updatedAt) delete st.pending[p.id];
    if (typeof j.cursor === 'number' && j.cursor > st.cursor) st.cursor = j.cursor;
    await persist(gid);
    setSync(gid, Object.keys(st.pending).length ? 'pending' : 'ok');
    if (changed) onRemoteChange(gid);
    if (Object.keys(st.pending).length) scheduleSync(gid, 1500);
  } catch (e) {
    setSync(gid, navigator.onLine ? 'error' : 'offline');
  } finally {
    syncRunning[gid] = false;
    if (route().gid === gid && !model(st).meta) render();
  }
}
function setSync(gid, status) {
  syncInfo[gid] = { status, at: Date.now() };
  const el = $('#sync');
  if (el && el.dataset.gid === gid) { const [txt, cls] = syncLabel(gid); el.textContent = txt; el.className = 'sync ' + cls; }
}
function syncLabel(gid) {
  const s = syncInfo[gid]?.status;
  const n = Object.keys(states.get(gid)?.pending || {}).length;
  switch (s) {
    case 'busy': return ['⟳ Sync…', ''];
    case 'ok': return ['✓ Synchron', ''];
    case 'pending': return [`⟳ ${n} ausstehend`, ''];
    case 'offline': return [`⚡ Offline${n ? ' · ' + n + ' ausstehend' : ''}`, 'err'];
    case 'error': return [`⚠ Server nicht erreichbar${n ? ' · ' + n : ''}`, 'err'];
    case 'local': return ['Nur lokal', 'err'];
    default: return ['', ''];
  }
}
function onRemoteChange(gid) {
  const r = route();
  if (r.gid === gid && (r.view === 'group' || r.view === 'join')) render();
}
window.addEventListener('online', () => { const r = route(); if (r.gid) scheduleSync(r.gid, 0); });
document.addEventListener('visibilitychange', () => { const r = route(); if (r.gid && !document.hidden) scheduleSync(r.gid, 0); });
setInterval(() => { const r = route(); if (r.gid && !document.hidden) sync(r.gid); }, 15000);

// ---------- Rechenlogik ----------
function distribute(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return weights.map(() => 0);
  const raw = weights.map(w => total * w / sum);
  const fl = raw.map(Math.floor);
  const rest = total - fl.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - fl[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; k < rest; k++) fl[order[k % order.length][1]]++;
  return fl;
}
function splitOf(e) {
  const ids = Object.keys(e.split?.parts || {}).filter(id => e.split.parts[id] > 0);
  const w = ids.map(id => e.split.mode === 'equal' ? 1 : Number(e.split.parts[id]));
  const alloc = distribute(e.total, w);
  return Object.fromEntries(ids.map((id, i) => [id, alloc[i]]));
}
function model(st) {
  const recs = Object.values(st.records);
  const meta = st.records.meta && !st.records.meta.deleted ? st.records.meta : null;
  const allMembers = recs.filter(r => r.type === 'member');
  const members = allMembers.filter(r => !r.deleted).sort((a, b) => a.createdAt - b.createdAt);
  const names = Object.fromEntries(allMembers.map(m => [m.id, m.name]));
  const expenses = recs.filter(r => r.type === 'expense' && !r.deleted)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const bal = Object.fromEntries(members.map(m => [m.id, 0]));
  const paid = Object.fromEntries(members.map(m => [m.id, 0]));
  const consumed = Object.fromEntries(members.map(m => [m.id, 0]));
  const byCat = {};
  let total = 0;
  for (const e of expenses) {
    const sh = splitOf(e);
    const sign = e.kind === 'income' ? -1 : 1;
    bal[e.paidBy] = (bal[e.paidBy] || 0) + sign * e.total;
    for (const [id, c] of Object.entries(sh)) bal[id] = (bal[id] || 0) - sign * c;
    if (e.kind === 'expense') {
      total += e.total;
      paid[e.paidBy] = (paid[e.paidBy] || 0) + e.total;
      for (const [id, c] of Object.entries(sh)) consumed[id] = (consumed[id] || 0) + c;
      byCat[e.category || 'other'] = (byCat[e.category || 'other'] || 0) + e.total;
    } else if (e.kind === 'income') {
      for (const [id, c] of Object.entries(sh)) consumed[id] = (consumed[id] || 0) - c;
      total -= e.total;
    }
  }
  return { meta, members, names, expenses, bal, paid, consumed, byCat, total };
}
function settle(bal) {
  const cr = [], dr = [];
  for (const [id, v] of Object.entries(bal)) { if (v > 0) cr.push([id, v]); else if (v < 0) dr.push([id, -v]); }
  cr.sort((a, b) => b[1] - a[1]); dr.sort((a, b) => b[1] - a[1]);
  const out = []; let i = 0, j = 0;
  while (i < dr.length && j < cr.length) {
    const amt = Math.min(dr[i][1], cr[j][1]);
    if (amt > 0) out.push({ from: dr[i][0], to: cr[j][0], amount: amt });
    dr[i][1] -= amt; cr[j][1] -= amt;
    if (dr[i][1] === 0) i++;
    if (cr[j][1] === 0) j++;
  }
  return out;
}
function guessCategory(title) {
  const t = title.toLowerCase();
  for (const c of CATS) if (c.kw.some(k => t.includes(k))) return c.id;
  return null;
}

// ---------- Wechselkurse (EZB via frankfurter) ----------
async function fetchRate(from, to) {
  if (from === to) return { rate: 1 };
  const key = `rk:rate:${from}:${to}`;
  const c = LS.get(key);
  if (c && c.day === today()) return c;
  const urls = [
    `https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`,
    `https://api.frankfurter.app/latest?from=${from}&to=${to}`,
  ];
  for (const u of urls) {
    try {
      const r = await fetch(u); if (!r.ok) continue;
      const j = await r.json();
      if (j.rates?.[to]) { const v = { rate: j.rates[to], date: j.date, day: today() }; LS.set(key, v); return v; }
    } catch { /* nächste Quelle */ }
  }
  return c || null; // ggf. alter Kurs
}

// ---------- Bild komprimieren ----------
function compressImage(file, max = 1100, q = 0.62) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      res(c.toDataURL('image/jpeg', q));
    };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

// ---------- Routing ----------
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const p = h.split('/').filter(Boolean);
  if (p[0] === 'new') return { view: 'new' };
  if (p[0] === 'g' && p[1]) {
    const gid = p[1];
    if (p[2] === 'e') return { view: 'edit', gid, eid: p[3] || 'new' };
    if (p[2] === 'settings') return { view: 'settings', gid };
    return { view: 'group', gid, tab: p[2] || 'list' };
  }
  return { view: 'home' };
}
const go = h => { location.hash = h; };
window.addEventListener('hashchange', () => render());

const app = $('#app');
let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const r = route();
  let html;
  if (r.view === 'home') html = viewHome();
  else if (r.view === 'new') html = viewNew();
  else {
    const st = await getState(r.gid);
    if (seq !== renderSeq) return;
    const m = model(st);
    if (!syncInfo[r.gid] && m.meta) scheduleSync(r.gid, 0);
    if (!m.meta) html = viewLoading(r.gid);
    else if (!getMe(r.gid) && r.view !== 'settings') html = viewWho(r.gid, m);
    else if (r.view === 'group') html = viewGroup(r, m);
    else if (r.view === 'edit') html = viewEdit(r, m);
    else if (r.view === 'settings') html = viewSettings(r.gid, m);
    if (groupIds().includes(r.gid) === false && m.meta) addGroupId(r.gid);
  }
  if (seq !== renderSeq) return;
  const y = window.scrollY;
  app.innerHTML = html;
  if (r.view === 'group') window.scrollTo(0, y);
  afterRender?.(); afterRender = null;
}
let afterRender = null;

// ---------- Views ----------
const LOGO = '<img class="logo" src="/icon.svg" alt="">';

function viewHome() {
  const ids = groupIds();
  const items = ids.map(id => {
    const s = LS.get('rk:sum:' + id);
    if (!s) return `<button class="item" data-go="#/g/${id}"><div class="ico">⏳</div><div class="grow"><div class="title">Gruppe wird geladen…</div></div></button>`;
    return `<button class="item" data-go="#/g/${id}">
      <div class="ico">🧳</div>
      <div class="grow"><div class="title ellipsis">${esc(s.name)}</div>
      <div class="sub ellipsis">${esc(s.members.join(', '))}</div></div>
      <div class="amt">${money(s.total, s.currency)}<div class="sub">${s.count} Einträge</div></div>
    </button>`;
  }).join('');
  return `
  <header class="top"><h1>Reisekasse</h1></header>
  <main>
    ${ids.length ? '' : `<div class="hero">${LOGO}<h2>Gemeinsam reisen,<br>fair abrechnen.</h2>
      <p>Ausgaben erfassen – auch offline –, in jeder Währung, und am Schluss mit möglichst wenigen Zahlungen ausgleichen.</p></div>`}
    ${ids.length ? `<div class="section-title">Deine Gruppen</div><div class="list">${items}</div>` : ''}
    <div style="display:grid;gap:10px;margin-top:18px">
      <button class="btn block" data-go="#/new">＋ Neue Gruppe</button>
      <button class="btn secondary block" data-act="join">Mit Link beitreten</button>
    </div>
  </main>`;
}

function viewNew() {
  afterRender = () => $('#ng-name').focus();
  return `
  <header class="top"><button class="icon-btn" data-go="#/" aria-label="Zurück">←</button><h1>Neue Gruppe</h1></header>
  <main>
    <form id="new-form" autocomplete="off">
      <label class="field"><span>Name der Reise</span><input id="ng-name" class="input" required maxlength="60" placeholder="z.B. Sardinien 2027"></label>
      <label class="field"><span>Hauptwährung (Abrechnung)</span>
        <select id="ng-cur" class="input">${CURRENCIES.map(c => `<option ${c === 'CHF' ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="field"><span>Dein Name</span><input id="ng-me" class="input" required maxlength="30" placeholder="Du"></label>
      <div class="field"><span class="small muted" style="display:block;margin-bottom:6px">Weitere Teilnehmende</span>
        <div id="ng-members">${[0, 1].map(() => memberInput()).join('')}</div>
        <button type="button" class="btn ghost small" data-act="add-member-input">＋ Person hinzufügen</button>
      </div>
      <p class="small muted">Du kannst später jederzeit weitere Personen hinzufügen. Alle mit dem Link können mitschreiben – ganz ohne Konto.</p>
      <button class="btn block" type="submit">Gruppe erstellen</button>
    </form>
  </main>`;
}
const memberInput = (v = '') => `<div class="member-edit"><input class="input" maxlength="30" placeholder="Name" value="${esc(v)}"></div>`;

function viewLoading(gid) {
  const s = syncInfo[gid]?.status;
  if (!syncInfo[gid]) { syncInfo[gid] = { status: 'busy' }; sync(gid); }
  const failed = s && s !== 'busy';
  return `
  <header class="top"><button class="icon-btn" data-go="#/" aria-label="Zurück">←</button><h1>Gruppe</h1></header>
  <main><div class="empty">
    ${failed ? `<div class="em">🔍</div><p>${s === 'ok' || s === 'pending' ? 'Diese Gruppe wurde nicht gefunden. Prüfe den Link.' : 'Die Gruppe konnte nicht geladen werden – bist du online?'}</p>
      <button class="btn secondary" data-act="retry" data-gid="${gid}">Erneut versuchen</button>`
      : `<div class="em">⏳</div><p>Gruppe wird geladen…</p>`}
  </div></main>`;
}

function viewWho(gid, m) {
  return `
  <header class="top"><button class="icon-btn" data-go="#/" aria-label="Zurück">←</button><h1>${esc(m.meta.name)}</h1></header>
  <main>
    <div class="hero"><div style="font-size:48px">👋</div><h2>Wer bist du?</h2><p>So sehen wir, was du schuldest oder zugute hast.</p></div>
    <div class="list">${m.members.map(x => `<button class="item" data-act="pick-me" data-id="${x.id}"><div class="ico">${esc(initials(x.name))}</div><div class="grow title">${esc(x.name)}</div></button>`).join('')}</div>
    <div style="display:grid;gap:8px;margin-top:14px">
      <button class="btn secondary block" data-act="pick-me-new">Ich bin nicht in der Liste</button>
      <button class="btn ghost block" data-act="pick-me" data-id="-">Nur ansehen</button>
    </div>
  </main>`;
}
const initials = n => n.trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

function groupHeader(gid, m, back = '#/') {
  const [txt, cls] = syncLabel(gid);
  return `<header class="top">
    <button class="icon-btn" data-go="${back}" aria-label="Zurück">←</button>
    <h1>${esc(m.meta.name)}</h1>
    <span id="sync" data-gid="${gid}" class="sync ${cls}">${txt}</span>
    <button class="icon-btn" data-go="#/g/${gid}/settings" aria-label="Einstellungen">⚙️</button>
  </header>`;
}

function viewGroup(r, m) {
  const gid = r.gid, cur = m.meta.currency, me = getMe(gid);
  const meBal = m.bal[me];
  const tab = r.tab;
  let body = '';
  if (tab === 'list') body = tabList(gid, m);
  else if (tab === 'balance') body = tabBalance(gid, m);
  else body = tabStats(gid, m);
  return `
  ${groupHeader(gid, m)}
  <main>
    <div class="summary">
      <div class="card"><div class="kpi-label">Gruppenausgaben</div><div class="big">${money(m.total, cur)}</div></div>
      <div class="card">${me && me !== '-' && meBal !== undefined
        ? `<div class="kpi-label">Mein Saldo</div><div class="big ${meBal > 0 ? 'pos' : meBal < 0 ? 'neg' : ''}">${money(meBal, cur, true)}</div>`
        : `<div class="kpi-label">Teilnehmende</div><div class="big">${m.members.length}</div>`}</div>
    </div>
    <nav class="tabs">
      <button class="${tab === 'list' ? 'on' : ''}" data-go="#/g/${gid}">Ausgaben</button>
      <button class="${tab === 'balance' ? 'on' : ''}" data-go="#/g/${gid}/balance">Salden</button>
      <button class="${tab === 'stats' ? 'on' : ''}" data-go="#/g/${gid}/stats">Statistik</button>
    </nav>
    ${body}
  </main>
  <button class="fab" data-go="#/g/${gid}/e/new" aria-label="Ausgabe hinzufügen">＋</button>`;
}

let listFilter = '';
function tabList(gid, m) {
  if (!m.expenses.length) return `<div class="empty"><div class="em">🧾</div><p>Noch keine Ausgaben.<br>Tippe auf ＋, um die erste zu erfassen.</p></div>`;
  const cur = m.meta.currency, me = getMe(gid);
  const q = listFilter.trim().toLowerCase();
  const list = q ? m.expenses.filter(e => (e.title + ' ' + (m.names[e.paidBy] || '') + ' ' + (CAT[e.category]?.label || '')).toLowerCase().includes(q)) : m.expenses;
  let out = `<input class="input search" type="search" id="search" placeholder="🔎 Suchen" value="${esc(listFilter)}">`;
  let day = null, open = false;
  for (const e of list) {
    if (e.date !== day) {
      if (open) out += '</div>';
      day = e.date; out += `<div class="day">${esc(fmtDay(day))}</div><div class="list">`; open = true;
    }
    const sh = splitOf(e);
    const icon = e.kind === 'transfer' ? '💸' : e.kind === 'income' ? '💰' : (CAT[e.category]?.icon || '📦');
    let sub;
    if (e.kind === 'transfer') sub = `${esc(m.names[e.paidBy])} → ${esc(m.names[Object.keys(sh)[0]])}`;
    else if (e.kind === 'income') sub = `erhalten von ${esc(m.names[e.paidBy])}`;
    else sub = `bezahlt von ${esc(m.names[e.paidBy])}${e.photo ? ' · 📎' : ''}`;
    let mine = '';
    if (me && me !== '-' && e.kind !== 'transfer') {
      const sign = e.kind === 'income' ? -1 : 1;
      const d = sign * ((e.paidBy === me ? e.total : 0) - (sh[me] || 0));
      if (d) mine = `<div class="sub ${d > 0 ? 'pos' : 'neg'}">Du: ${money(d, cur, true)}</div>`;
      else if (sh[me] || e.paidBy === me) mine = `<div class="sub">Du: ausgeglichen</div>`;
    }
    const orig = e.currency !== cur ? `<div class="sub">${esc(fmtAmount(e.amount, e.currency))}</div>` : '';
    out += `<button class="item" data-go="#/g/${gid}/e/${e.id}">
      <div class="ico">${icon}</div>
      <div class="grow"><div class="title ellipsis">${esc(e.title)}</div><div class="sub ellipsis">${sub}</div></div>
      <div class="amt">${e.kind === 'income' ? '−' : ''}${money(e.total, cur)}${orig}${mine}</div>
    </button>`;
  }
  if (open) out += '</div>';
  if (!list.length) out += `<p class="center muted">Keine Treffer.</p>`;
  return out;
}

function tabBalance(gid, m) {
  const cur = m.meta.currency, me = getMe(gid);
  const max = Math.max(1, ...Object.values(m.bal).map(Math.abs));
  const rows = m.members.map(x => {
    const v = m.bal[x.id] || 0;
    const w = Math.max(v ? 2 : 0, Math.abs(v) / max * 50);
    return `<div class="bal-row">
      <div class="bal-name">${esc(x.name)}${x.id === me ? '<span class="me-tag">Du</span>' : ''}</div>
      <div class="bal-bar"><div class="axis"></div><div class="bar ${v >= 0 ? 'p' : 'n'}" style="width:${w}%"></div></div>
      <div class="bal-val ${v > 0 ? 'pos' : v < 0 ? 'neg' : 'muted'}">${money(v, cur, true)}</div>
    </div>`;
  }).join('');
  const tr = settle(m.bal);
  const trHtml = tr.length ? tr.map((t, i) => `<div class="settle">
      <div class="grow"><b>${esc(m.names[t.from])}</b> <span class="muted">zahlt an</span> <b>${esc(m.names[t.to])}</b>
        <div class="big" style="font-size:18px">${money(t.amount, cur)}</div></div>
      <button class="btn secondary small" data-act="settle" data-i="${i}">Erledigt</button>
    </div>`).join('')
    : `<p class="center muted" style="margin:8px 0">🎉 Alles ausgeglichen!</p>`;
  return `
    <div class="card"><h2>Wer steht wo?</h2>${rows}
      <p class="small muted" style="margin:6px 0 0">Positiv = bekommt Geld zurück, negativ = schuldet der Gruppe.</p></div>
    <div class="card"><h2>So wird ausgeglichen</h2>${trHtml}
      ${tr.length ? `<p class="small muted" style="margin:10px 0 0">Minimale Anzahl Zahlungen. «Erledigt» erfasst die Zahlung als Geldtransfer.</p>` : ''}</div>
    ${tr.length ? `<button class="btn secondary block" data-act="share-settle">Ausgleich teilen</button>` : ''}`;
}

function tabStats(gid, m) {
  const cur = m.meta.currency, me = getMe(gid);
  const exp = m.expenses.filter(e => e.kind === 'expense');
  if (!exp.length) return `<div class="empty"><div class="em">📊</div><p>Noch keine Daten für eine Statistik.</p></div>`;
  const dates = exp.map(e => e.date).sort();
  const days = Math.max(1, Math.round((new Date(dates.at(-1)) - new Date(dates[0])) / 864e5) + 1);
  const cats = Object.entries(m.byCat).sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...cats.map(c => c[1]));
  const ppl = m.members.map(x => [x, m.consumed[x.id] || 0, m.paid[x.id] || 0]).sort((a, b) => b[1] - a[1]);
  const maxP = Math.max(1, ...ppl.map(p => Math.max(p[1], p[2])));
  return `
    <div class="summary">
      <div class="card"><div class="kpi-label">Ø pro Tag (${days} T.)</div><div class="big">${money(Math.round(m.total / days), cur)}</div></div>
      <div class="card"><div class="kpi-label">Ø pro Person</div><div class="big">${money(Math.round(m.total / Math.max(1, m.members.length)), cur)}</div></div>
    </div>
    ${me && me !== '-' ? `<div class="card"><h2>Deine Kosten</h2><div class="row"><div class="grow">Dein Anteil an allen Ausgaben</div><b>${money(m.consumed[me] || 0, cur)}</b></div>
      <div class="row small muted" style="margin-top:4px"><div class="grow">Von dir bezahlt</div><span>${money(m.paid[me] || 0, cur)}</span></div></div>` : ''}
    <div class="card"><h2>Nach Kategorie</h2>${cats.map(([c, v]) => `
      <div style="margin-bottom:10px"><div class="row"><div class="grow">${CAT[c]?.icon || ''} ${esc(CAT[c]?.label || c)}</div>
      <b>${money(v, cur)}</b><span class="small muted" style="width:42px;text-align:right">${Math.round(v / Math.max(1, m.total) * 100)}%</span></div>
      <div class="hbar"><div style="width:${v / maxCat * 100}%"></div></div></div>`).join('')}</div>
    <div class="card"><h2>Pro Person</h2>${ppl.map(([x, c, p]) => `
      <div style="margin-bottom:12px"><div class="row"><div class="grow"><b>${esc(x.name)}</b></div>
      <span class="small muted">Anteil</span> <b>${money(c, cur)}</b></div>
      <div class="hbar"><div style="width:${Math.max(0, c) / maxP * 100}%"></div></div>
      <div class="row small muted" style="margin-top:3px"><div class="grow">bezahlt</div>${money(p, cur)}</div>
      <div class="hbar"><div style="width:${p / maxP * 100}%;background:var(--muted)"></div></div></div>`).join('')}</div>`;
}

// ---------- Editor ----------
let draft = null;
function viewEdit(r, m) {
  const gid = r.gid, cur = m.meta.currency;
  const me = getMe(gid);
  const existing = r.eid !== 'new' ? (states.get(gid).records[r.eid]) : null;
  if (r.eid !== 'new' && (!existing || existing.deleted)) return `${groupHeader(gid, m, '#/g/' + gid)}<main><div class="empty"><div class="em">🗑️</div><p>Dieser Eintrag existiert nicht mehr.</p></div></main>`;
  if (!draft || draft._gid !== gid || draft._eid !== r.eid) {
    const memberIds = m.members.map(x => x.id);
    if (existing) {
      const parts = existing.split.parts;
      draft = { ...structuredClone(existing), _gid: gid, _eid: r.eid, _catManual: true,
        ui: { mode: existing.split.mode, inc: {}, shares: {}, amounts: {}, to: existing.kind === 'transfer' ? Object.keys(parts)[0] : null } };
      for (const id of memberIds) {
        draft.ui.inc[id] = parts[id] > 0;
        draft.ui.shares[id] = existing.split.mode === 'shares' && parts[id] > 0 ? parts[id] : 1;
        draft.ui.amounts[id] = existing.split.mode === 'amounts' && parts[id] > 0 ? parts[id] : '';
      }
    } else {
      const lastCur = LS.get('rk:lastcur:' + gid, cur);
      draft = { _gid: gid, _eid: 'new', id: uid(12), type: 'expense', kind: 'expense', title: '', amount: '', currency: lastCur,
        rate: lastCur === cur ? 1 : (LS.get(`rk:rate:${lastCur}:${cur}`)?.rate || ''), paidBy: memberIds.includes(me) ? me : memberIds[0],
        category: null, date: today(), note: '', photo: null, createdAt: Date.now(),
        ui: { mode: 'equal', inc: Object.fromEntries(memberIds.map(id => [id, true])), shares: Object.fromEntries(memberIds.map(id => [id, 1])), amounts: {}, to: memberIds.find(id => id !== me) || null } };
      if (lastCur !== cur) refreshRate();
    }
  }
  afterRender = () => { updateDerived(); if (r.eid === 'new') $('#e-amount')?.focus(); };
  return editHtml(m);
}

function editHtml(m) {
  const d = draft, cur = m.meta.currency, k = d.kind;
  const memberChips = (field, val, excl) => `<div class="chips">${m.members.filter(x => x.id !== excl).map(x =>
    `<button type="button" class="chip ${val === x.id ? 'on' : ''}" data-act="pick" data-field="${field}" data-id="${x.id}">${esc(x.name)}</button>`).join('')}</div>`;
  return `
  <header class="top"><button class="icon-btn" data-act="cancel-edit" aria-label="Abbrechen">✕</button>
    <h1>${d._eid === 'new' ? 'Neuer Eintrag' : 'Eintrag bearbeiten'}</h1></header>
  <main>
    <div class="seg">${Object.entries(KIND_LABEL).map(([id, l]) => `<button type="button" class="${k === id ? 'on' : ''}" data-act="kind" data-kind="${id}">${l}</button>`).join('')}</div>
    <label class="field"><span>Betrag</span>
      <div class="amount-row"><input id="e-amount" class="input amount-input" inputmode="decimal" placeholder="0.00" value="${esc(d.amount)}">
      <select id="e-cur" class="input">${CURRENCIES.map(c => `<option ${c === d.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
    </label>
    <div id="rate-box" class="field" style="margin-bottom:16px;${d.currency === cur ? 'display:none' : ''}">
      <div class="row"><span class="small muted grow">Kurs: 1 <span id="rate-from">${esc(d.currency)}</span> =</span>
      <input id="e-rate" class="input" style="width:120px;min-height:38px;text-align:right" inputmode="decimal" value="${esc(d.rate)}"> <span class="small muted">${cur}</span></div>
      <div id="rate-info" class="small muted" style="margin-top:4px"></div>
    </div>
    ${k !== 'transfer' ? `<label class="field"><span>Titel</span><input id="e-title" class="input" maxlength="80" placeholder="${k === 'income' ? 'z.B. Rückerstattung Kaution' : 'z.B. Pizza am Strand'}" value="${esc(d.title)}"></label>` : ''}
    <div class="field"><span class="small muted" style="display:block;margin-bottom:6px">${k === 'transfer' ? 'Von' : k === 'income' ? 'Erhalten von' : 'Bezahlt von'}</span>
      ${memberChips('paidBy', d.paidBy)}</div>
    ${k === 'transfer'
      ? `<div class="field"><span class="small muted" style="display:block;margin-bottom:6px">An</span>${memberChips('to', d.ui.to, d.paidBy)}</div>`
      : `<div class="card" style="padding:12px 14px">
          <div class="row" style="margin-bottom:6px"><h2 class="grow" style="margin:0">${k === 'income' ? 'Gehört' : 'Aufteilen auf'}</h2>
            <button type="button" class="btn ghost small" data-act="toggle-all">Alle/keine</button></div>
          <div class="seg" style="margin-bottom:6px">${[['equal', 'Gleich'], ['shares', 'Anteile'], ['amounts', 'Beträge']].map(([id, l]) =>
            `<button type="button" class="${d.ui.mode === id ? 'on' : ''}" data-act="mode" data-mode="${id}">${l}</button>`).join('')}</div>
          <div id="split-rows">${m.members.map(x => `
            <div class="split-row" data-id="${x.id}">
              <button type="button" class="check ${d.ui.inc[x.id] ? 'on' : ''}" data-act="inc" data-id="${x.id}" aria-label="${esc(x.name)} beteiligt">${d.ui.inc[x.id] ? '✓' : ''}</button>
              <div class="name ellipsis" data-act="inc" data-id="${x.id}">${esc(x.name)}</div>
              ${d.ui.mode === 'shares' ? `<input class="input" inputmode="decimal" data-share="${x.id}" value="${esc(d.ui.shares[x.id] ?? 1)}">` : ''}
              ${d.ui.mode === 'amounts' ? `<input class="input" inputmode="decimal" placeholder="0.00" data-amt="${x.id}" value="${esc(d.ui.amounts[x.id] ?? '')}">` : ''}
              <div class="share" data-shareof="${x.id}"></div>
            </div>`).join('')}</div>
          <div id="rest" class="rest"></div>
        </div>`}
    ${k === 'expense' ? `<div class="field"><span class="small muted" style="display:block;margin-bottom:6px">Kategorie</span><div class="chips">${CATS.map(c =>
      `<button type="button" class="chip ${d.category === c.id ? 'on' : ''}" data-act="cat" data-id="${c.id}">${c.icon} ${c.label}</button>`).join('')}</div></div>` : ''}
    <label class="field"><span>Datum</span><input id="e-date" type="date" class="input" value="${esc(d.date)}"></label>
    <label class="field"><span>Notiz (optional)</span><textarea id="e-note" class="input" maxlength="500">${esc(d.note)}</textarea></label>
    <div class="field"><span class="small muted" style="display:block;margin-bottom:6px">Beleg</span>
      ${d.photo ? `<div class="photo-prev"><img src="${d.photo}" alt="Beleg" data-act="view-photo"><button type="button" class="btn danger small" data-act="rm-photo">Entfernen</button></div>`
        : `<label class="btn secondary small" style="display:inline-flex">📷 Foto hinzufügen<input id="e-photo" type="file" accept="image/*" hidden></label>`}
    </div>
    ${d._eid !== 'new' ? `<button type="button" class="btn danger block" data-act="delete">Eintrag löschen</button>
      <p class="small muted center">Zuletzt geändert: ${new Date(d.updatedAt).toLocaleString('de-CH')}</p>` : ''}
  </main>
  <div class="savebar"><div><button class="btn block" id="save-btn" data-act="save">Speichern</button></div></div>`;
}

function readEditor() {
  const d = draft; if (!d) return;
  const v = id => $('#' + id)?.value;
  if ($('#e-amount')) d.amount = v('e-amount');
  if ($('#e-title')) d.title = v('e-title');
  if ($('#e-rate')) d.rate = v('e-rate');
  if ($('#e-date')) d.date = v('e-date');
  if ($('#e-note')) d.note = v('e-note');
  $$('[data-share]').forEach(i => { d.ui.shares[i.dataset.share] = i.value; });
  $$('[data-amt]').forEach(i => { d.ui.amounts[i.dataset.amt] = i.value; });
}

function buildRecord(m) {
  const d = draft, base = m.meta.currency;
  const amount = parseNum(d.amount);
  const rate = d.currency === base ? 1 : parseNum(d.rate);
  const errors = [];
  if (!(amount > 0)) errors.push('Betrag fehlt');
  if (!(rate > 0)) errors.push('Wechselkurs fehlt');
  const total = Math.round(amount * rate * 100);
  let split;
  if (d.kind === 'transfer') {
    if (!d.ui.to || d.ui.to === d.paidBy) errors.push('Empfänger wählen');
    split = { mode: 'equal', parts: { [d.ui.to]: 1 } };
  } else {
    const ids = m.members.map(x => x.id).filter(id => d.ui.inc[id]);
    const parts = {};
    if (d.ui.mode === 'equal') ids.forEach(id => parts[id] = 1);
    else if (d.ui.mode === 'shares') ids.forEach(id => { const s = parseNum(d.ui.shares[id]); if (s > 0) parts[id] = s; });
    else {
      ids.forEach(id => { const s = parseNum(d.ui.amounts[id]); if (s > 0) parts[id] = Math.round(s * 100) / 100; });
      const sum = Object.values(parts).reduce((a, b) => a + b, 0);
      if (amount > 0 && Math.abs(sum - amount) > 0.005) errors.push('Beträge ergeben nicht die Summe');
    }
    if (!Object.keys(parts).length) errors.push('Mindestens eine Person wählen');
    split = { mode: d.ui.mode, parts };
  }
  if (!d.paidBy) errors.push('Zahlende Person wählen');
  if (!d.date) errors.push('Datum fehlt');
  const title = d.kind === 'transfer' ? 'Geldtransfer' : (d.title || '').trim();
  if (!title) errors.push('Titel fehlt');
  const rec = {
    id: d.id, type: 'expense', kind: d.kind, title, amount: Math.round(amount * 100) / 100, currency: d.currency, rate,
    total, paidBy: d.paidBy, split, category: d.kind === 'expense' ? (d.category || 'other') : null,
    date: d.date, note: (d.note || '').trim(), photo: d.photo || null, createdAt: d.createdAt,
  };
  return { rec, errors };
}

function updateDerived() {
  if (!draft) return;
  readEditor();
  const st = states.get(draft._gid); const m = model(st);
  const base = m.meta.currency;
  const { rec, errors } = buildRecord(m);
  // geteilte Beträge anzeigen
  if (draft.kind !== 'transfer') {
    const sh = rec.total > 0 ? splitOf(rec) : {};
    $$('[data-shareof]').forEach(el => {
      const id = el.dataset.shareof;
      el.textContent = sh[id] ? money(sh[id], base) : '–';
      el.closest('.split-row').classList.toggle('off', !draft.ui.inc[id]);
    });
    const rest = $('#rest');
    if (rest) {
      if (draft.ui.mode === 'amounts') {
        const amount = parseNum(draft.amount) || 0;
        const sum = m.members.filter(x => draft.ui.inc[x.id]).reduce((a, x) => a + (parseNum(draft.ui.amounts[x.id]) || 0), 0);
        const diff = Math.round((amount - sum) * 100) / 100;
        rest.textContent = diff === 0 ? '✓ Summe stimmt' : diff > 0 ? `Noch zu verteilen: ${fmtAmount(diff, draft.currency)}` : `Zu viel verteilt: ${fmtAmount(-diff, draft.currency)}`;
        rest.className = 'rest ' + (diff === 0 ? 'pos' : 'bad');
      } else rest.textContent = '';
    }
  }
  const ri = $('#rate-info');
  if (ri && draft.currency !== base) ri.textContent = rec.total > 0 ? `= ${money(rec.total, base)}${draft._rateDate ? ` · EZB-Kurs vom ${draft._rateDate}` : ''}` : (draft._rateDate ? `EZB-Kurs vom ${draft._rateDate}` : '');
  const btn = $('#save-btn');
  if (btn) { btn.disabled = errors.length > 0; btn.title = errors.join(', '); btn.textContent = errors.length && rec.amount > 0 ? errors[0] : 'Speichern'; }
}

async function refreshRate() {
  const d = draft; const m = model(states.get(d._gid)); const base = m.meta.currency;
  if (d.currency === base) { d.rate = 1; return; }
  const ri = $('#rate-info'); if (ri) ri.textContent = 'Kurs wird geladen…';
  const cur = d.currency;
  const r = await fetchRate(cur, base);
  if (draft !== d || d.currency !== cur) return;
  if (r) {
    d.rate = +r.rate.toFixed(6); d._rateDate = r.date;
    const inp = $('#e-rate'); if (inp) inp.value = d.rate;
  } else if (ri) ri.textContent = 'Kein Kurs verfügbar (offline?) – bitte manuell eintragen.';
  updateDerived();
}

// ---------- Settings ----------
function viewSettings(gid, m) {
  const me = getMe(gid);
  const link = shareLink(gid);
  const locked = m.expenses.length > 0;
  return `
  ${groupHeader(gid, m, '#/g/' + gid).replace(/<button class="icon-btn" data-go="#\/g\/[^"]+\/settings"[^>]*>⚙️<\/button>/, '')}
  <main>
    <div class="card"><h2>Gruppe teilen</h2>
      <p class="small muted" style="margin-top:0">Wer den Link hat, kann die Gruppe sehen und Einträge erfassen – ohne Konto.</p>
      <input class="input small" readonly value="${esc(link)}" onclick="this.select()">
      <div class="row" style="margin-top:10px"><button class="btn block" data-act="share">Link teilen</button></div>
    </div>
    <div class="card"><h2>Gruppe</h2>
      <label class="field"><span>Name</span><input id="s-name" class="input" maxlength="60" value="${esc(m.meta.name)}"></label>
      <label class="field" style="margin-bottom:0"><span>Hauptwährung</span>
        <select id="s-cur" class="input" ${locked ? 'disabled' : ''}>${CURRENCIES.map(c => `<option ${c === m.meta.currency ? 'selected' : ''}>${c}</option>`).join('')}</select>
        ${locked ? '<span class="small muted">Kann nach der ersten Ausgabe nicht mehr geändert werden.</span>' : ''}</label>
    </div>
    <div class="card"><h2>Teilnehmende</h2>
      ${m.members.map(x => `<div class="member-edit"><input class="input" data-member="${x.id}" maxlength="30" value="${esc(x.name)}">
        <button class="icon-btn" data-act="rm-member" data-id="${x.id}" aria-label="${esc(x.name)} entfernen">🗑️</button></div>`).join('')}
      <div class="member-edit"><input id="s-newmember" class="input" maxlength="30" placeholder="Neue Person"><button class="btn secondary" data-act="add-member">＋</button></div>
    </div>
    <div class="card"><h2>Ich bin</h2>
      <select id="s-me" class="input">${['<option value="-">– nur ansehen –</option>', ...m.members.map(x => `<option value="${x.id}" ${x.id === me ? 'selected' : ''}>${esc(x.name)}</option>`)].join('')}</select>
    </div>
    <div class="card"><h2>Daten</h2>
      <div style="display:grid;gap:8px">
        <button class="btn secondary block" data-act="export">Als CSV exportieren (Excel)</button>
        <button class="btn secondary block" data-act="sync-now">Jetzt synchronisieren</button>
        <button class="btn danger block" data-act="leave">Gruppe von diesem Gerät entfernen</button>
      </div>
      <p class="small muted">Entfernen löscht die Gruppe nur auf diesem Gerät. Über den Link kannst du jederzeit wieder beitreten.</p>
    </div>
  </main>`;
}
function shareLink(gid) { return `${location.origin}/#/g/${gid}`; }

// ---------- Aktionen ----------
async function shareText(title, text, url) {
  if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText([text, url].filter(Boolean).join('\n')); toast('In die Zwischenablage kopiert'); }
  catch { prompt('Kopieren:', [text, url].filter(Boolean).join('\n')); }
}

function exportCsv(gid, m) {
  const cur = m.meta.currency;
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Datum', 'Typ', 'Titel', 'Kategorie', 'Betrag', 'Währung', 'Kurs', `Betrag ${cur}`, 'Bezahlt von', ...m.members.map(x => `Anteil ${x.name}`), 'Notiz'];
  const rows = [...m.expenses].reverse().map(e => {
    const sh = splitOf(e); const sign = e.kind === 'income' ? -1 : 1;
    return [e.date, KIND_LABEL[e.kind], e.title, CAT[e.category]?.label || '', e.amount.toFixed(2), e.currency, e.rate, (sign * e.total / 100).toFixed(2),
      m.names[e.paidBy], ...m.members.map(x => ((sign * (sh[x.id] || 0)) / 100).toFixed(2)), e.note];
  });
  rows.push([]);
  rows.push(['Saldo', '', '', '', '', '', '', '', '', ...m.members.map(x => ((m.bal[x.id] || 0) / 100).toFixed(2))]);
  const csv = '﻿' + [head, ...rows].map(r => r.map(q).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${m.meta.name.replace(/[^\w\-äöüÄÖÜ ]+/g, '').trim() || 'reisekasse'}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

app.addEventListener('click', async e => {
  const t = e.target.closest('[data-go],[data-act]');
  if (!t) return;
  if (t.dataset.go) { e.preventDefault(); if (t.dataset.go === location.hash || (t.dataset.go === '#/' && !location.hash)) render(); else go(t.dataset.go); return; }
  const act = t.dataset.act;
  const r = route();
  const gid = r.gid;
  const st = gid ? await getState(gid) : null;
  const m = st ? model(st) : null;

  switch (act) {
    case 'join': {
      const v = prompt('Link oder Gruppen-Code einfügen:');
      if (!v) return;
      const mt = v.match(/#\/g\/([A-Za-z0-9_-]{16,64})/) || v.trim().match(/^([A-Za-z0-9_-]{16,64})$/);
      if (!mt) { toast('Ungültiger Link'); return; }
      go('#/g/' + mt[1]); return;
    }
    case 'add-member-input': $('#ng-members').insertAdjacentHTML('beforeend', memberInput()); $$('#ng-members input').at(-1).focus(); return;
    case 'retry': syncInfo[t.dataset.gid] = undefined; render(); return;
    case 'pick-me': setMe(gid, t.dataset.id); addGroupId(gid); render(); return;
    case 'pick-me-new': {
      const name = prompt('Dein Name:'); if (!name?.trim()) return;
      const id = uid(10);
      await putRecord(gid, { id, type: 'member', name: name.trim().slice(0, 30), createdAt: Date.now() });
      setMe(gid, id); addGroupId(gid); render(); return;
    }
    // Editor
    case 'cancel-edit': draft = null; go('#/g/' + gid); return;
    case 'kind': readEditor(); draft.kind = t.dataset.kind; if (draft.kind === 'transfer' && (!draft.ui.to || draft.ui.to === draft.paidBy)) draft.ui.to = m.members.find(x => x.id !== draft.paidBy)?.id; rerenderEditor(m); return;
    case 'pick': readEditor();
      if (t.dataset.field === 'paidBy') { draft.paidBy = t.dataset.id; if (draft.ui.to === draft.paidBy) draft.ui.to = m.members.find(x => x.id !== draft.paidBy)?.id; }
      else draft.ui.to = t.dataset.id;
      rerenderEditor(m); return;
    case 'mode': readEditor(); draft.ui.mode = t.dataset.mode;
      if (draft.ui.mode === 'amounts') {
        const amt = parseNum(draft.amount);
        const ids = m.members.filter(x => draft.ui.inc[x.id]).map(x => x.id);
        if (amt > 0 && ids.every(id => !(parseNum(draft.ui.amounts[id]) > 0))) {
          const al = distribute(Math.round(amt * 100), ids.map(() => 1));
          ids.forEach((id, i) => draft.ui.amounts[id] = (al[i] / 100).toFixed(2));
        }
      }
      rerenderEditor(m); return;
    case 'inc': readEditor(); draft.ui.inc[t.dataset.id] = !draft.ui.inc[t.dataset.id]; rerenderEditor(m); return;
    case 'toggle-all': { readEditor(); const all = m.members.every(x => draft.ui.inc[x.id]); m.members.forEach(x => draft.ui.inc[x.id] = !all); rerenderEditor(m); return; }
    case 'cat': readEditor(); draft.category = draft.category === t.dataset.id ? null : t.dataset.id; draft._catManual = true; rerenderEditor(m); return;
    case 'rm-photo': readEditor(); draft.photo = null; rerenderEditor(m); return;
    case 'view-photo': showPhoto(draft.photo); return;
    case 'save': {
      readEditor();
      const { rec, errors } = buildRecord(m);
      if (errors.length) { toast(errors[0]); return; }
      LS.set('rk:lastcur:' + gid, rec.currency);
      await putRecord(gid, rec);
      draft = null; toast('Gespeichert'); go('#/g/' + gid); return;
    }
    case 'delete': {
      if (!confirm('Diesen Eintrag wirklich löschen?')) return;
      const rec = { ...st.records[draft.id], deleted: true, photo: null };
      await putRecord(gid, rec); draft = null; toast('Gelöscht'); go('#/g/' + gid); return;
    }
    // Salden
    case 'settle': {
      const tr = settle(m.bal)[+t.dataset.i]; if (!tr) return;
      if (!confirm(`${m.names[tr.from]} hat ${money(tr.amount, m.meta.currency)} an ${m.names[tr.to]} bezahlt?`)) return;
      await putRecord(gid, { id: uid(12), type: 'expense', kind: 'transfer', title: 'Ausgleich', amount: tr.amount / 100, currency: m.meta.currency, rate: 1, total: tr.amount,
        paidBy: tr.from, split: { mode: 'equal', parts: { [tr.to]: 1 } }, category: null, date: today(), note: '', photo: null, createdAt: Date.now() });
      toast('Zahlung erfasst'); render(); return;
    }
    case 'share-settle': {
      const cur = m.meta.currency;
      const txt = `${m.meta.name} – Ausgleich:\n` + settle(m.bal).map(x => `• ${m.names[x.from]} → ${m.names[x.to]}: ${money(x.amount, cur)}`).join('\n');
      shareText(m.meta.name, txt, shareLink(gid)); return;
    }
    // Settings
    case 'share': shareText(m.meta.name, `Trag deine Ausgaben für «${m.meta.name}» hier ein:`, shareLink(gid)); return;
    case 'add-member': {
      const inp = $('#s-newmember'); const name = inp.value.trim(); if (!name) return;
      await putRecord(gid, { id: uid(10), type: 'member', name: name.slice(0, 30), createdAt: Date.now() });
      render(); return;
    }
    case 'rm-member': {
      const id = t.dataset.id;
      const used = m.expenses.some(e => e.paidBy === id || e.split.parts[id] > 0);
      if (used) { toast('Person ist an Einträgen beteiligt – nur umbenennen möglich'); return; }
      if (!confirm(`${m.names[id]} entfernen?`)) return;
      await putRecord(gid, { ...st.records[id], deleted: true });
      if (getMe(gid) === id) LS.del('rk:me:' + gid);
      render(); return;
    }
    case 'export': exportCsv(gid, m); return;
    case 'sync-now': await sync(gid); toast(syncLabel(gid)[0]); return;
    case 'leave': {
      if (Object.keys(st.pending).length && !confirm('Es gibt noch nicht synchronisierte Änderungen, die verloren gehen. Trotzdem entfernen?')) return;
      if (!confirm('Gruppe von diesem Gerät entfernen?')) return;
      LS.set('rk:groups', groupIds().filter(x => x !== gid)); LS.del('rk:me:' + gid); LS.del('rk:sum:' + gid);
      states.delete(gid); await IDB.del('g:' + gid); go('#/'); return;
    }
  }
});

function rerenderEditor(m) {
  const y = window.scrollY;
  app.innerHTML = editHtml(m);
  window.scrollTo(0, y);
  updateDerived();
}
function showPhoto(src) {
  const v = document.createElement('div'); v.className = 'viewer'; v.innerHTML = `<img src="${src}" alt="Beleg">`;
  v.onclick = () => v.remove(); document.body.appendChild(v);
}

app.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'search') {
    listFilter = t.value;
    const pos = t.selectionStart;
    render().then(() => { const s = $('#search'); if (s) { s.focus(); s.setSelectionRange(pos, pos); } });
    return;
  }
  if (!draft || route().view !== 'edit') return;
  if (t.id === 'e-title' && !draft._catManual && draft.kind === 'expense') {
    const g = guessCategory(t.value);
    if (g !== draft.category) { draft.category = g; $$('[data-act="cat"]').forEach(c => c.classList.toggle('on', c.dataset.id === g)); }
  }
  updateDerived();
});

app.addEventListener('change', async e => {
  const t = e.target; const r = route();
  if (r.view === 'edit' && draft) {
    if (t.id === 'e-cur') {
      readEditor(); draft.currency = t.value; draft._rateDate = null;
      const m = model(states.get(r.gid));
      $('#rate-box').style.display = draft.currency === m.meta.currency ? 'none' : '';
      $('#rate-from').textContent = draft.currency;
      refreshRate();
    }
    if (t.id === 'e-photo' && t.files[0]) {
      readEditor();
      try { draft.photo = await compressImage(t.files[0]); } catch { toast('Bild konnte nicht gelesen werden'); }
      rerenderEditor(model(states.get(r.gid)));
    }
    return;
  }
  if (r.view === 'settings') {
    const st = await getState(r.gid);
    if (t.id === 's-name' && t.value.trim()) { await putRecord(r.gid, { ...st.records.meta, name: t.value.trim().slice(0, 60) }); toast('Gespeichert'); }
    if (t.id === 's-cur') { await putRecord(r.gid, { ...st.records.meta, currency: t.value }); toast('Gespeichert'); }
    if (t.dataset.member && t.value.trim()) { await putRecord(r.gid, { ...st.records[t.dataset.member], name: t.value.trim().slice(0, 30) }); toast('Gespeichert'); }
    if (t.id === 's-me') { setMe(r.gid, t.value); toast('Gespeichert'); }
  }
});

app.addEventListener('submit', async e => {
  if (e.target.id !== 'new-form') return;
  e.preventDefault();
  const name = $('#ng-name').value.trim(), cur = $('#ng-cur').value, meName = $('#ng-me').value.trim();
  const others = $$('#ng-members input').map(i => i.value.trim()).filter(Boolean);
  if (!name || !meName) return;
  const gid = uid(22); const now = Date.now();
  const st = await getState(gid);
  const recs = [{ id: 'meta', type: 'group', name: name.slice(0, 60), currency: cur, createdAt: now }];
  const meId = uid(10);
  recs.push({ id: meId, type: 'member', name: meName.slice(0, 30), createdAt: now });
  others.forEach((n, i) => recs.push({ id: uid(10), type: 'member', name: n.slice(0, 30), createdAt: now + i + 1 }));
  for (const r of recs) { r.updatedAt = now; st.records[r.id] = r; st.pending[r.id] = 1; }
  await persist(gid);
  addGroupId(gid); setMe(gid, meId);
  LS.set('rk:lastcur:' + gid, cur);
  scheduleSync(gid, 0);
  go('#/g/' + gid);
});

// ---------- Start ----------
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
render();
{ const r = route(); if (r.gid) scheduleSync(r.gid, 0); }
