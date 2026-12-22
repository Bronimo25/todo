// Todo — familiens lister (todo.bronimo.dk). Samme Supabase og login som dashboardet.
// Tabeller: todo_lists, todo_sections, todo_items. Årshjulets opgaver (aarshjul_tasks/aarshjul_done)
// vises som listen "Årshjulet" og krydses af samme sted som på dashboardet.
'use strict';

const SUPABASE_URL = 'https://vydqkefzithnugprzreo.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ubP8EKZk5cqaVYPHC4970Q_oTpKVAor';
const ORDER = ['Rune', 'Lærke', 'Filippa', 'William']; // Runes ønskede rækkefølge
// Datoer, gentagelse og smart skrivning ligger i todo-logic.js (fælles med dashboardet)
const { MONTHS, DAYS, iso, fromIso, addDays, today0, nextWeekday, bucket } = TodoLogic;
const REPEATS = [['daily', 'Dagligt', 'dag', 'dage'], ['weekly', 'Ugentligt', 'uge', 'uger'], ['monthly', 'Månedligt', 'måned', 'måneder'], ['yearly', 'Årligt', 'år', 'år']];
const CHECK = '<svg viewBox="0 0 24 24"><path d="m6 12.5 4 4L18 8"/></svg>';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* fuld */ } },
};

let sb = null;
const state = {
  me: '', tab: 'todo', cur: ls.get('todo-cur', 'all'), who: ls.get('todo-who', 'alle'),
  lists: [], sections: [], items: [], people: [], aarTasks: [], aarDone: [], aarReady: true,
  loaded: false, online: false, justDone: new Set(), showDone: new Set(), addList: ls.get('todo-add-list', null), addSection: ls.get('todo-add-section', {}), addWho: null,
};

// ---------- Datoer ----------
const todayIso = () => iso(new Date());
function dueInfo(due) {
  if (!due) return null;
  const diff = Math.round((fromIso(due) - today0()) / 86400000);
  const d = fromIso(due);
  let text;
  if (diff === 0) text = 'i dag'; else if (diff === 1) text = 'i morgen'; else if (diff === -1) text = 'i går';
  else if (diff < 0) text = `${-diff} dage siden`;
  else if (diff < 7) text = DAYS[d.getDay()].slice(0, 3);
  else text = `${d.getDate()}/${d.getMonth() + 1}${d.getFullYear() !== new Date().getFullYear() ? `-${String(d.getFullYear()).slice(2)}` : ''}`;
  return { diff, text, cls: diff < 0 ? 'late' : diff === 0 ? 'today' : '' };
}
const repeatText = (it) => {
  const r = REPEATS.find((x) => x[0] === it.repeat); if (!r) return '';
  return it.repeat_every > 1 ? `hver ${it.repeat_every}. ${r[2]}` : r[1].toLowerCase();
};

// ---------- Personer ----------
// Familiens faste farver, de samme som på dashboardet (--p-… i dets styles.css)
const FAMILY_COLORS = { Rune: '#90d083', 'Lærke': '#f48fae', Filippa: '#c79df0', William: '#86b9f6' };
const person = (name) => state.people.find((p) => p.name === name);
const personColor = (name) => FAMILY_COLORS[name] || (person(name) || {}).color || '#9a958a';
function avatar(name, cls = '') {
  if (!name) return `<span class="av all ${cls}" title="Fælles">👪</span>`;
  return `<span class="av ${FAMILY_COLORS[name] ? 'fam' : ''} ${cls}" style="background:${esc(personColor(name))}" title="${esc(name)}">${esc(name.slice(0, 1).toUpperCase())}</span>`;
}
const whoMatch = (assignee) => {
  const w = state.who;
  if (w === 'alle') return true;
  if (w === 'mine') return assignee === state.me;
  if (w === 'faelles') return !assignee;
  return assignee === w;
};

// ---------- Årshjulet ----------
const occursIn = (t, y) => (t.years_interval === 0 ? y === t.start_year : y >= t.start_year && (y - t.start_year) % (t.years_interval || 1) === 0);
function aarItems() {
  const now = new Date(); const out = [];
  for (let back = 2; back >= 0; back--) {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const y = d.getFullYear(); const m = d.getMonth() + 1;
    for (const t of state.aarTasks) {
      if (!t.active || !(t.months || []).includes(m) || !occursIn(t, y)) continue;
      const done = state.aarDone.find((x) => x.task_id === t.id && x.year === y && x.month === m);
      if (back > 0 && (done || (t.created_at && new Date(t.created_at) >= new Date(y, m, 1)))) continue; // kun forsinkede fra tidligere måneder
      out.push({ id: `aar:${t.id}:${y}:${m}`, aar: true, task: t, year: y, month: m, late: back > 0, title: `${t.emoji || ''} ${t.title}`.trim(), note: t.note, assignee: t.assignee || null, done_at: done ? done.created_at : null, done_by: done && done.done_by });
    }
  }
  return out;
}

// ---------- Data ----------
// Opgaver og årshjulets afkrydsninger går gennem udbakken (store.js), så de også virker uden net.
// Lister og sektioner kræver forbindelse (run).
const KEYS = ['me', 'lists', 'sections', 'items', 'people', 'aarTasks', 'aarDone', 'aarReady'];
const DONE_DAYS = 30; // så længe vises klarede opgaver under "Vis færdige"
const timeLimit = (q) => (window.AbortSignal && AbortSignal.timeout ? q.abortSignal(AbortSignal.timeout(15000)) : q);
let uid = null;
const outbox = TodoStore.createOutbox({
  send: async (o) => {
    // Uden login svarer databasen "ok" uden at gemme noget, så vent, til der er et gyldigt login.
    const { data } = await sb.auth.getSession(); if (!data.session || data.session.user.id !== uid) return { error: { message: 'Ikke logget ind' }, status: 0 };
    const t = sb.from(o.table);
    if (o.op === 'insert') return timeLimit(t.upsert(o.values, { onConflict: Object.keys(o.match).join(','), ignoreDuplicates: true }));
    if (o.op === 'update') return timeLimit(t.update(o.values).match(o.match));
    return timeLimit(t.delete().match(o.match));
  },
  onChange: () => renderSync(),
  onError: (_o, e) => { toast(`Kunne ikke gemme: ${e.message}`, 5000); scheduleReload(); },
});
const saveCache = () => { if (uid && state.loaded) TodoStore.cache.write(uid, Object.fromEntries(KEYS.map((k) => [k, state[k]]))); };
function change(table, op, match, values) {
  const done = outbox.push({ table, op, match, values });
  saveCache();
  return done;
}
const changeItem = (id, values) => change('todo_items', 'update', { id }, { ...values, updated_at: new Date().toISOString() });
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)));

async function fetchAll() {
  const since = new Date(Date.now() - DONE_DAYS * 86400000).toISOString();
  const [l, s, i, k, at, ad] = await Promise.all([
    sb.from('todo_lists').select('*').order('position').order('created_at'),
    sb.from('todo_sections').select('*').order('position').order('created_at'),
    sb.from('todo_items').select('*').or(`done_at.is.null,done_at.gt.${since}`).order('position').order('created_at'),
    sb.from('chores_kids').select('name,color,position,adult').order('position'),
    sb.from('aarshjul_tasks').select('*').order('position'),
    sb.from('aarshjul_done').select('*').gte('year', new Date().getFullYear() - 1),
  ].map(timeLimit));
  for (const r of [l, s, i]) if (r.error) throw new Error(r.error.message);
  return { l, s, i, k, at, ad };
}
async function loadAll() {
  const { data } = await sb.auth.getSession();
  if (!data.session) throw new Error('Ingen forbindelse');
  const owner = uid; let r; let before;
  // Er noget blevet gemt, mens vi hentede, kan svaret være ældre end det gemte. Så hentes der igen.
  let tries = 0;
  do { before = outbox.sent; r = await fetchAll(); } while (outbox.sent !== before && ++tries < 4);
  if (uid !== owner) return;
  state.lists = r.l.data; state.sections = r.s.data; state.items = outbox.apply(r.i.data, 'todo_items');
  if (r.k.data && r.k.data.length) state.people = r.k.data.filter((p) => p.name).sort((a, b) => {
    const ia = ORDER.indexOf(a.name), ib = ORDER.indexOf(b.name);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.position - b.position;
  });
  if (!state.people.length) state.people = ORDER.map((name) => ({ name, color: FAMILY_COLORS[name] }));
  if (!r.at.error && !r.ad.error) { state.aarTasks = r.at.data; state.aarDone = outbox.apply(r.ad.data, 'aarshjul_done'); state.aarReady = true; } else if (!state.aarTasks.length) state.aarReady = false;
  if (state.cur !== 'all' && !state.lists.some((x) => x.id === state.cur)) state.cur = 'all';
  state.loaded = true; state.online = true; saveCache();
}
async function sync() {
  try { await outbox.flush(); await loadAll(); render(); } catch { state.online = false; if (!state.loaded) render(); }
  renderSync();
}
let reloadTimer = null;
function scheduleReload() { clearTimeout(reloadTimer); if (uid) reloadTimer = setTimeout(sync, 350); }
const isOffline = (r) => !r.status;
const offlineText = 'Ingen forbindelse. Prøv igen, når du har net.';
const errText = (r) => (isOffline(r) ? offlineText : r.error.message);
async function run(promise, okMsg) {
  const r = await promise;
  if (r.error) { toast(`Ikke gemt. ${errText(r)}`, 5000); scheduleReload(); return false; }
  if (okMsg) toast(okMsg);
  return true;
}
function renderSync() {
  const n = outbox.pending; const off = !state.online;
  $('syncDot').classList.toggle('offline', off);
  $('syncDot').title = off ? 'Ingen forbindelse' : 'Synkroniseret';
  $('syncMsg').textContent = off ? (n ? `Venter på net (${n})` : state.loaded ? 'Offline' : '') : '';
}

const listById = (id) => state.lists.find((l) => l.id === id);
const userLists = () => state.lists.filter((l) => l.kind !== 'template');
const visibleLists = () => userLists().filter((l) => l.visible);
const templates = () => state.lists.filter((l) => l.kind === 'template');
const plainLists = () => state.lists.filter((l) => l.kind === 'list');
const sectionsOf = (listId) => state.sections.filter((s) => s.list_id === listId);
const openItems = (listId) => state.items.filter((i) => i.list_id === listId && !i.done_at);
function countOpen(l) {
  if (l.kind === 'aarshjul') return aarItems().filter((i) => !i.done_at).length;
  return openItems(l.id).length;
}
const sortItems = (a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0) || a.position - b.position || a.created_at.localeCompare(b.created_at);

// ---------- Visning ----------
function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  render();
  window.scrollTo(0, 0);
}
function render() {
  const todo = state.tab === 'todo';
  $('listChips').classList.toggle('off', !todo); $('whoBtn').classList.toggle('hidden', !todo);
  $('quick').classList.toggle('hidden', !todo || !state.loaded);
  if (!state.loaded) { $('title').textContent = 'Todo'; $('view').innerHTML = loadingHtml(); return; }
  renderChips();
  if (todo) renderTodo(); else renderLists();
  renderQuickTarget();
}
const loadingHtml = () => (state.online === false && state.tried
  ? '<div class="empty"><b>📡</b>Ingen forbindelse.<br>Listerne kommer, når du har net.<br><button class="btn soft" data-act="retry" style="margin-top:1rem">Prøv igen</button></div>'
  : '<div class="empty">Henter listerne…</div>');

const whoLabel = () => ({ alle: 'Alle', mine: 'Mine', faelles: 'Fælles' }[state.who] || state.who);
function renderChips() {
  const shown = visibleLists();
  const cur = listById(state.cur);
  if (cur && !shown.includes(cur)) shown.push(cur);
  const allN = shown.filter((l) => l.visible).reduce((n, l) => n + countOpen(l), 0);
  $('listChips').innerHTML = `<button class="chip ${state.cur === 'all' ? 'on' : ''}" data-list="all">Alle lister<span class="n">${allN}</span></button>` +
    shown.map((l) => `<button class="chip ${state.cur === l.id ? 'on' : ''}" data-list="${l.id}">${esc(l.emoji)} ${esc(l.name)}<span class="n">${countOpen(l)}</span></button>`).join('');
  const w = state.who;
  const faces = w === 'alle' ? state.people.map((p) => avatar(p.name)).join('') : avatar(w === 'mine' ? state.me : w === 'faelles' ? null : w);
  $('whoBtn').classList.toggle('on', w !== 'alle');
  $('whoBtn').innerHTML = `<span class="faces">${faces}</span><span>${esc(whoLabel())}</span>`;
  $('whoBtn').setAttribute('aria-label', `Vis opgaver for: ${whoLabel()}`);
}
function pickFilter() {
  const mine = person(state.me);
  const opts = [['alle', '', 'Alle'], ...(mine ? [['mine', avatar(state.me), 'Mine']] : []), ['faelles', avatar(null), 'Fælles'], ...state.people.filter((p) => p.name !== state.me).map((p) => [p.name, avatar(p.name), p.name])];
  openSheet(`<h2>Vis opgaver for</h2><div class="seg">${opts.map(([k, a, t]) => `<button data-who="${esc(k)}" class="${state.who === k ? 'on' : ''}">${a}${esc(t)}</button>`).join('')}</div>`);
  $('sheetBody').onclick = (e) => { const b = e.target.closest('[data-who]'); if (!b) return; state.who = b.dataset.who; ls.set('todo-who', state.who); closeSheet(); render(); };
}

// where: vis liste og sektion under titlen (i "Alle lister"). pill: vis datomærket.
function itemHtml(it, { where = false, pill = true } = {}) {
  const done = !!it.done_at;
  const di = pill && !it.aar && !done ? dueInfo(it.due) : null;
  const sub = [];
  if (it.aar && it.late) sub.push(`📆 Årshjul · fra ${MONTHS[it.month - 1]}`);
  if (where && !it.aar) {
    const l = listById(it.list_id); const s = state.sections.find((x) => x.id === it.section_id);
    if (l) sub.push(esc(`${l.emoji} ${l.name}${s ? ` · ${s.name}` : ''}`));
  }
  if (it.repeat) sub.push(`🔁 ${repeatText(it)}`);
  if (it.note) sub.push(esc(it.note.slice(0, 80)));
  if (done && it.done_by) sub.push(`Klaret af ${esc(it.done_by)}`);
  return `<div class="item ${done ? 'done' : ''}" data-id="${esc(it.id)}">
    <button class="cb" data-act="check" aria-label="${done ? 'Fortryd' : 'Klaret'}: ${esc(it.title)}">${CHECK}</button>
    <button class="it" data-act="open"><b>${esc(it.title)}</b>${sub.length ? `<small>${sub.join(' · ')}</small>` : ''}</button>
    ${di ? `<span class="due ${di.cls}">${esc(di.text)}</span>` : ''}<button class="avb" data-act="who" aria-label="Ansvarlig: ${esc(it.assignee || 'Fælles')}. Skift">${avatar(it.assignee)}</button></div>`;
}
const visibleNow = (it) => !it.done_at || state.justDone.has(it.id);

function renderTodo() {
  renderChips();
  const cur = listById(state.cur);
  $('title').textContent = cur ? `${cur.emoji} ${cur.name}` : 'Todo';
  let html = '';
  if (!cur) {
    // Alle lister: efter dato, så det næste, der skal ske, altid står øverst
    const lists = visibleLists();
    const pos = new Map(lists.map((l, i) => [l.id, i])); const secPos = new Map(state.sections.map((s) => [s.id, s.position + 1]));
    const all = state.items.filter((i) => pos.has(i.list_id) && whoMatch(i.assignee) && visibleNow(i));
    const aar = lists.some((l) => l.kind === 'aarshjul') ? aarItems().filter((i) => whoMatch(i.assignee)) : [];
    const byList = (a, b) => pos.get(a.list_id) - pos.get(b.list_id) || (secPos.get(a.section_id) || 0) - (secPos.get(b.section_id) || 0) || sortItems(a, b);
    const month = aar.filter((i) => !i.late); const G = {};
    for (const i of all) (G[bucket(i.due)] ||= []).push(i);
    const late = [...(G.late || []).sort(sortItems), ...aar.filter((i) => i.late && !i.done_at)];
    const sec = (label, items, cls = '', pill = true) => (items && items.length ? group(label, items, cls, String(items.filter((i) => !i.done_at).length || ''), { where: true, pill }) : '');
    html += sec('⚠️ Forsinket', late, 'late') + sec('📌 I dag', (G.today || []).sort(byList), 'now', false) + sec('I morgen', (G.tomorrow || []).sort(byList), '', false)
      + sec('Denne uge', (G.week || []).sort(sortItems)) + sec('Næste uge', (G.next || []).sort(sortItems));
    if (month.length) html += group(`📆 Årshjulet · ${MONTHS[new Date().getMonth()]}`, month, '', `${month.filter((i) => i.done_at).length}/${month.length}`);
    html += sec('Uden dato', (G.none || []).sort(byList)) + sec('Senere', (G.later || []).sort(sortItems));
    if (!html) html = `<div class="empty"><b>🎉</b>${state.who === 'alle' ? 'Intet på listerne lige nu.' : `Intet til ${esc(whoLabel().toLowerCase() === 'mine' ? 'dig' : whoLabel())} lige nu.`}<br>Skriv en opgave nederst.</div>`;
    html += starterHtml();
  } else if (cur.kind === 'aarshjul') {
    if (!state.aarReady) html = '<div class="empty">Kunne ikke hente årshjulet.</div>';
    const aar = aarItems().filter((i) => whoMatch(i.assignee));
    const late = aar.filter((i) => i.late);
    const month = aar.filter((i) => !i.late);
    if (late.length) html += group('⚠️ Forsinket', late, 'late');
    html += group(`📆 ${MONTHS[new Date().getMonth()]}`, month, '', `${month.filter((i) => i.done_at).length}/${month.length}`);
    if (!aar.length) html = '<div class="empty"><b>📆</b>Ingen årshjulsopgaver denne måned.</div>';
    html += '<p class="muted small" style="text-align:center;margin-top:1rem">Opgaverne redigeres på dashboardets Årshjul-fane. Tryk på en opgave for at sætte en ansvarlig.</p>';
  } else {
    const items = state.items.filter((i) => i.list_id === cur.id && whoMatch(i.assignee));
    const open = items.filter(visibleNow);
    const done = items.filter((i) => i.done_at && !state.justDone.has(i.id));
    html += open.length ? sectioned(cur, open, true) : `<div class="empty"><b>${esc(cur.emoji)}</b>${cur.kind === 'template' ? 'Skabelonen er tom. Tilføj punkter nederst.' : 'Ingen åbne opgaver.'}</div>`;
    if (cur.kind === 'list') html += starterHtml();
    if (cur.kind === 'template') html = '<p class="muted small" style="text-align:center">Skabelon. Brug den under Lister → "Ny liste fra skabelon".</p>' + html;
    if (done.length) {
      if (state.showDone.has(cur.id)) html += group(`✓ Færdige (seneste ${DONE_DAYS} dage)`, done.sort((a, b) => b.done_at.localeCompare(a.done_at))) + `<button class="more" data-act="cleardone">🗑️ Ryd ${done.length} færdige</button>`;
      html += `<button class="more" data-act="toggledone">${state.showDone.has(cur.id) ? 'Skjul færdige' : `Vis færdige (${done.length})`}</button>`;
    }
  }
  $('view').innerHTML = html;
}
function group(label, items, cls = '', right = `${items.length}`, opts = {}) {
  return `<div class="glabel ${cls}">${esc(label)}<span class="r">${esc(right)}</span></div>` + items.map((i) => itemHtml(i, opts)).join('');
}
function sectioned(list, items, showEmpty = false) {
  let html = '';
  const loose = items.filter((i) => !i.section_id || !state.sections.some((s) => s.id === i.section_id)).sort(sortItems);
  html += loose.map((i) => itemHtml(i)).join('');
  for (const s of sectionsOf(list.id)) {
    const its = items.filter((i) => i.section_id === s.id).sort(sortItems);
    if (!its.length && !showEmpty) continue;
    html += `<div class="glabel">${esc(s.name)}<span class="r">${its.filter((i) => !i.done_at).length || ''}</span></div>` + its.map((i) => itemHtml(i)).join('');
  }
  return html;
}

// ---------- Forslag, når listerne er tomme ----------
const STARTERS = ['Skift filter i emhætten hver 3. måned', 'Afkalk kaffemaskinen hver 2. måned', 'Vask sengetøj hver 2. uge', 'Rens opvaskemaskinens filter hver måned', 'Ryd op i køleskabet hver søndag'];
function starterHtml() {
  if (state.who !== 'alle' || ls.get('todo-no-starters', false) || !addTarget()) return '';
  const open = state.items.filter((i) => !i.done_at && (listById(i.list_id) || {}).kind === 'list');
  if (open.length >= 3) return '';
  const have = new Set(state.items.map((i) => i.title.toLowerCase()));
  const left = STARTERS.filter((s) => !have.has(parseQuick(s).title.toLowerCase()));
  if (!left.length) return '';
  return `<div class="starters"><div class="glabel">💡 Forslag at starte med<button class="x" data-act="nostart">Skjul</button></div>
    ${left.map((s) => `<button class="starter" data-act="starter" data-text="${esc(s)}"><span>＋</span>${esc(s)}</button>`).join('')}
    <p class="muted small">Tilføjes til ${esc(addTarget().emoji)} ${esc(addTarget().name)}. Du kan rette dem bagefter.</p></div>`;
}

// ---------- Afkrydsning ----------
// Beskeden siger til, når ændringen kun er gemt på telefonen
const savedText = (t) => (state.online ? t : `${t} Sendes, når du har net.`);
function toggleItem(id) {
  if (id.startsWith('aar:')) return toggleAar(id);
  const it = state.items.find((i) => i.id === id); if (!it) return;
  if (it.done_at) { // fortryd afkrydsning
    Object.assign(it, { done_at: null, done_by: null }); render();
    changeItem(id, { done_at: null, done_by: null }); return;
  }
  const back = (prev) => () => { const x = state.items.find((i) => i.id === id); if (!x) return; Object.assign(x, prev); state.justDone.delete(id); render(); changeItem(id, prev); };
  if (it.repeat) {
    const patch = { ...TodoLogic.repeatPatch(it), done_by: state.me };
    const prev = Object.fromEntries(Object.keys(patch).map((k) => [k, it[k] ?? null]));
    Object.assign(it, patch); flash(id); render();
    changeItem(id, patch);
    toast(savedText(`Klaret ✓ Næste gang ${dueInfo(patch.due).text}.`), 5000, back(prev)); return;
  }
  const patch = { done_at: new Date().toISOString(), done_by: state.me };
  Object.assign(it, patch);
  state.justDone.add(id); render();
  setTimeout(() => { if (state.justDone.delete(id)) render(); }, 2500);
  changeItem(id, patch);
  toast(savedText('Klaret ✓'), 5000, back({ done_at: null, done_by: null }));
}
function toggleAar(id) {
  const [, taskId, y, m] = id.split(':'); const key = { task_id: taskId, year: +y, month: +m };
  const row = state.aarDone.find((d) => d.task_id === taskId && d.year === +y && d.month === +m);
  if (row) { state.aarDone = state.aarDone.filter((d) => d !== row); render(); change('aarshjul_done', 'delete', key); return; }
  const values = { ...key, done_by: state.me, created_at: new Date().toISOString() };
  state.aarDone.push(values); render();
  change('aarshjul_done', 'insert', key, values);
  toast(savedText('Klaret ✓ (også i årshjulet)'), 5000, () => toggleAar(id));
}
function flash(id) { setTimeout(() => { const el = document.querySelector(`.item[data-id="${CSS.escape(id)}"]`); if (el) el.classList.add('flash'); }, 0); }

// ---------- Smart skrivning ----------
const parseQuick = (text, listId = (addTarget() || {}).id) => TodoLogic.parse(text, { people: state.people.map((p) => p.name), lists: plainLists(), sections: state.sections, listId });

// ---------- Hurtig tilføj ----------
function addTarget() {
  const cur = listById(state.cur);
  if (cur && cur.kind !== 'aarshjul') return cur;
  return listById(state.addList) && listById(state.addList).kind === 'list' ? listById(state.addList) : plainLists()[0];
}
function renderQuickTarget() {
  const l = addTarget();
  const text = $('qText').value.trim();
  $('qAdd').disabled = !text || !l;
  if (!l) { $('qTarget').textContent = 'Opret en liste under Lister først'; return; }
  const p = text ? parseQuick(text, l.id) : {};
  const list = listById(p.listId) || l;
  const secId = p.sectionId !== undefined ? p.sectionId : state.addSection[list.id];
  const sec = state.sections.find((s) => s.id === secId && s.list_id === list.id);
  const who = p.assignee !== undefined ? p.assignee : state.addWho;
  $('qWho').innerHTML = avatar(who);
  const bits = [`→ ${list.emoji} ${list.name}${sec ? ` · ${sec.name}` : ''} ▾`];
  if (p.due) bits.push(`📅 ${p.dues.map((d) => dueInfo(d).text).join(' + ')}`);
  if (p.repeat) bits.push(`🔁 ${repeatText({ repeat: p.repeat, repeat_every: p.every })}`);
  if (who) bits.push(`👤 ${who}`);
  $('qTarget').innerHTML = bits.map((b) => `<span>${esc(b)}</span>`).join('');
}
// Tilføjer en skrevet opgave. "Hver mandag og torsdag" giver en opgave pr. ugedag.
function addFromText(raw) {
  const l = addTarget(); if (!raw || !l) return false;
  const p = parseQuick(raw, l.id);
  const list = listById(p.listId) || l;
  const secId = p.sectionId !== undefined ? p.sectionId : state.addSection[list.id];
  let position = Math.max(0, ...state.items.filter((i) => i.list_id === list.id).map((i) => i.position));
  const rows = (p.dues.length ? p.dues : [null]).map((due) => ({
    id: newId(), list_id: list.id, title: p.title,
    section_id: state.sections.some((s) => s.id === secId && s.list_id === list.id) ? secId : null,
    note: null, assignee: p.assignee !== undefined ? p.assignee : state.addWho,
    due, repeat: p.repeat, repeat_every: p.every || 1, done_at: null, done_by: null,
    position: ++position, created_by: state.me, created_at: new Date().toISOString(),
  }));
  state.items.push(...rows); state.addWho = null; render();
  rows.forEach((r) => { flash(r.id); change('todo_items', 'insert', { id: r.id }, r); });
  const hidden = !whoMatch(rows[0].assignee) || (state.cur === 'all' ? !list.visible : state.cur !== list.id);
  if (hidden) toast(savedText(`Tilføjet til ${list.emoji} ${list.name}.`)); else if (!state.online) toast(savedText('Tilføjet.'));
  return true;
}
function quickAdd(e) {
  e.preventDefault();
  if (addFromText($('qText').value.trim())) { $('qText').value = ''; renderQuickTarget(); }
}
// Linjen med liste, dato og ansvarlig vises først, når man skriver, så der er plads til flere opgaver.
const quickOpen = (on) => $('quick').classList.toggle('open', on || !!$('qText').value.trim());
function pickWho() {
  const opts = [[null, 'Fælles'], ...state.people.map((p) => [p.name, p.name])];
  openSheet(`<h2>Hvem er ansvarlig?</h2><div class="seg">${opts.map(([n, t]) => `<button data-who="${esc(n ?? '')}" class="${(state.addWho ?? '') === (n ?? '') ? 'on' : ''}">${avatar(n)}${esc(t)}</button>`).join('')}</div>
    <p class="muted small" style="margin-top:1rem">Tip: skriv @navn i opgaven, fx "Rive blade på lørdag @William".</p>`);
  $('sheetBody').onclick = (e) => { const b = e.target.closest('[data-who]'); if (!b) return; state.addWho = b.dataset.who || null; closeSheet(); renderQuickTarget(); quickOpen(true); $('qText').focus(); };
}
function pickTarget() {
  const cur = addTarget();
  const lists = plainLists();
  const draw = (lid) => {
    const secs = sectionsOf(lid);
    openSheet(`<h2>Tilføj til</h2>
      ${listById(state.cur) && listById(state.cur).kind !== 'aarshjul' ? '' : `<div class="lbl">Liste</div><div class="seg">${lists.map((l) => `<button data-l="${l.id}" class="${l.id === lid ? 'on' : ''}">${esc(l.emoji)} ${esc(l.name)}</button>`).join('')}</div>`}
      <div class="lbl">Sektion</div><div class="seg"><button data-s="" class="${!state.addSection[lid] ? 'on' : ''}">Ingen</button>${secs.map((s) => `<button data-s="${s.id}" class="${state.addSection[lid] === s.id ? 'on' : ''}">${esc(s.name)}</button>`).join('')}</div>
      <p class="muted small" style="margin-top:1rem">Tip: skriv #sektion eller #liste i opgaven.</p>`);
    $('sheetBody').onclick = (e) => {
      const lb = e.target.closest('[data-l]'); const sbn = e.target.closest('[data-s]');
      if (lb) { state.addList = lb.dataset.l; ls.set('todo-add-list', state.addList); draw(state.addList); renderQuickTarget(); }
      if (sbn) { state.addSection[lid] = sbn.dataset.s || null; ls.set('todo-add-section', state.addSection); closeSheet(); renderQuickTarget(); quickOpen(true); }
    };
  };
  if (cur) draw(cur.id);
}

// ---------- Ret opgave ----------
const whoButtons = (cur) => [[null, 'Fælles'], ...state.people.map((p) => [p.name, p.name])].map(([n, t]) => `<button data-v="${esc(n ?? '')}" class="${(cur ?? '') === (n ?? '') ? 'on' : ''}">${avatar(n)}${esc(t)}</button>`).join('');
// Tryk på personcirklen: skift ansvarlig uden at åbne hele opgaven
function pickAssignee(id) {
  if (id.startsWith('aar:')) return openAar(id);
  const it = state.items.find((i) => i.id === id); if (!it) return;
  openSheet(`<h2>Hvem er ansvarlig?</h2><p class="muted">${esc(it.title)}</p><div class="seg">${whoButtons(it.assignee)}</div>`);
  $('sheetBody').onclick = (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const v = b.dataset.v || null; const prev = it.assignee ?? null; closeSheet(); if (v === prev) return;
    const set = (a) => { const x = state.items.find((i) => i.id === id); if (!x) return; x.assignee = a; render(); changeItem(id, { assignee: a }); };
    set(v); BronimoSheet.saved(() => set(prev));
  };
}
function openItem(id) {
  if (id.startsWith('aar:')) return openAar(id);
  const it = state.items.find((i) => i.id === id); if (!it) return;
  const d = { ...it }; let open = '';
  // Gentagelse, liste og sektion fylder én linje hver og foldes ud ved tryk
  const fold = (key, label, value, body) => `<div class="fold ${open === key ? 'open' : ''}"><button class="fold-h" data-fold="${key}" aria-expanded="${open === key}"><span>${label}</span><b>${esc(value)}</b><i>▾</i></button>${open === key ? `<div class="fold-b">${body}</div>` : ''}</div>`;
  // Rækkefølgen kan ændres for opgaver uden dato (de andre står efter dato)
  const siblings = () => state.items.filter((i) => i.list_id === it.list_id && (i.section_id || null) === (it.section_id || null) && !i.due && !i.done_at).sort(sortItems);
  const draw = () => {
    const secs = sectionsOf(d.list_id); const l = listById(d.list_id); const sec = secs.find((s) => s.id === d.section_id);
    const quick = [['', 'Ingen'], [todayIso(), 'I dag'], [iso(addDays(today0(), 1)), 'I morgen'], [iso(nextWeekday(6, true)), 'Lørdag'], [iso(addDays(today0(), 7)), 'Om en uge']].filter(([v], i, a) => a.findIndex((x) => x[0] === v) === i);
    const sib = siblings(); const at = sib.indexOf(it);
    openSheet(`<textarea class="input title-in" id="eTitle" rows="1" aria-label="Titel" enterkeyhint="done">${esc(d.title)}</textarea>
      <div class="lbl">Ansvarlig</div><div class="seg" data-f="assignee">${whoButtons(d.assignee)}</div>
      <div class="lbl">Forfalder</div><div class="seg" data-f="due">${quick.map(([v, t]) => `<button data-v="${v}" class="${(d.due || '') === v ? 'on' : ''}">${t}</button>`).join('')}<input type="date" id="eDue" value="${esc(d.due || '')}" aria-label="Dato"></div>
      <div class="folds">
      ${fold('repeat', 'Gentag', repeatText(d) || 'aldrig', `<div class="seg" data-f="repeat"><button data-v="" class="${!d.repeat ? 'on' : ''}">Aldrig</button>${REPEATS.map(([k, t]) => `<button data-v="${k}" class="${d.repeat === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        ${d.repeat ? `<div class="seg" style="margin-top:.4rem;align-items:center"><span class="muted">Hver</span>${[...new Set([1, 2, 3, 4, 6, d.repeat_every])].sort((a, b) => a - b).map((n) => `<button data-every="${n}" class="${d.repeat_every === n ? 'on' : ''}">${n}.</button>`).join('')}<span class="muted">${REPEATS.find((r) => r[0] === d.repeat)[2]}</span></div>` : ''}`)}
      ${fold('list', 'Liste', l ? `${l.emoji} ${l.name}` : '', `<div class="seg" data-f="list_id">${plainLists().concat(templates()).map((x) => `<button data-v="${x.id}" class="${d.list_id === x.id ? 'on' : ''}">${esc(x.emoji)} ${esc(x.name)}</button>`).join('')}</div>`)}
      ${secs.length ? fold('section', 'Sektion', sec ? sec.name : 'ingen', `<div class="seg" data-f="section_id"><button data-v="" class="${!d.section_id ? 'on' : ''}">Ingen</button>${secs.map((s) => `<button data-v="${s.id}" class="${d.section_id === s.id ? 'on' : ''}">${esc(s.name)}</button>`).join('')}</div>`) : ''}
      </div>
      <div class="lbl">Note</div><textarea class="input" id="eNote" placeholder="Fx hvor tingene ligger">${esc(d.note || '')}</textarea>
      ${at >= 0 && sib.length > 1 ? `<div class="move"><span class="muted">Plads på listen: ${at + 1} af ${sib.length}</span><button class="mini" data-move="-1" aria-label="Flyt op" ${at ? '' : 'disabled'}>↑</button><button class="mini" data-move="1" aria-label="Flyt ned" ${at < sib.length - 1 ? '' : 'disabled'}>↓</button></div>` : ''}
      <p class="muted small">${it.created_by ? `Oprettet af ${esc(it.created_by)}` : ''}${it.done_at ? ` · klaret af ${esc(it.done_by || '?')}` : ''}</p>
      <div class="btn-row"><button class="btn ghost danger" id="eDel">Slet</button></div>`, save);
    const ti = $('eTitle'); const grow = () => { ti.style.height = 'auto'; ti.style.height = `${ti.scrollHeight + 2}px`; };
    grow(); ti.oninput = grow; ti.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ti.blur(); } };
    const keep = () => { d.title = $('eTitle').value; d.note = $('eNote').value; };
    const redraw = () => { keep(); const y = $('sheet').scrollTop; draw(); $('sheet').scrollTop = y; };
    $('sheetBody').onclick = (e) => {
      const b = e.target.closest('[data-v]'); const ev = e.target.closest('[data-every]'); const fo = e.target.closest('[data-fold]'); const mv = e.target.closest('[data-move]');
      if (b) {
        const f = b.parentElement.dataset.f; d[f] = b.dataset.v || null;
        if (f === 'list_id') d.section_id = null;
        if (f === 'repeat' && d.repeat && !d.due) d.due = todayIso();
        if (f === 'repeat' && !d.repeat) d.repeat_every = 1;
        redraw();
      } else if (ev) { d.repeat_every = +ev.dataset.every; redraw(); }
      else if (fo) { open = open === fo.dataset.fold ? '' : fo.dataset.fold; redraw(); }
      else if (mv) {
        const a = siblings(); const i = a.indexOf(it); const j = i + +mv.dataset.move; if (i < 0 || !a[j]) return;
        [a[i], a[j]] = [a[j], a[i]];
        a.forEach((x, n) => { if (x.position !== n + 1) { x.position = n + 1; changeItem(x.id, { position: n + 1 }); } });
        render(); redraw();
      } else if (e.target.id === 'eDel') {
        if (!e.target.dataset.sure) { e.target.dataset.sure = '1'; e.target.textContent = 'Tryk igen for at slette'; return; }
        const row = { ...it }; state.items = state.items.filter((i) => i.id !== id); closeSheet(true); render();
        change('todo_items', 'delete', { id });
        toast(savedText('Slettet.'), 5000, () => { state.items.push(row); render(); change('todo_items', 'insert', { id }, row); });
      }
    };
    $('eDue').onchange = (e) => { d.due = e.target.value || null; redraw(); };
  };
  // Gemmes, når arket lukkes. Fortryd sætter de gamle værdier tilbage.
  const FIELDS = ['title', 'note', 'assignee', 'due', 'repeat', 'repeat_every', 'list_id', 'section_id'];
  const save = () => {
    if ($('eTitle')) { d.title = $('eTitle').value; d.note = $('eNote').value; }
    const now = { title: d.title.replace(/\s+/g, ' ').trim() || it.title, note: (d.note || '').trim() || null, assignee: d.assignee, due: d.due, repeat: d.repeat, repeat_every: d.repeat_every || 1, list_id: d.list_id, section_id: d.section_id };
    // Kun det, der er rettet her, sendes, så en andens ændring af fx datoen ikke bliver overskrevet
    const patch = {}; const prev = {};
    FIELDS.forEach((k) => { const a = it[k] ?? null, b = now[k] ?? null; if (a !== b) { patch[k] = b; prev[k] = a; } });
    if (!Object.keys(patch).length) return;
    if ('repeat_day' in it && ('due' in patch || 'repeat' in patch)) { patch.repeat_day = null; prev.repeat_day = it.repeat_day; }
    const set = (v) => { const x = state.items.find((i) => i.id === id); if (!x) return; Object.assign(x, v); render(); changeItem(id, v); };
    set(patch); BronimoSheet.saved(() => set(prev));
  };
  draw();
}
function openAar(id) {
  const it = aarItems().find((i) => i.id === id); if (!it) return;
  openSheet(`<h2>${esc(it.title)}</h2>
    <p class="muted">Fra årshjulet · ${MONTHS[it.month - 1]} ${it.year}${it.note ? `<br>${esc(it.note)}` : ''}</p>
    <div class="lbl">Ansvarlig (gælder opgaven hele året)</div>
    <div class="seg">${whoButtons(it.assignee)}</div>
    <p class="muted small" style="margin-top:1rem">Måneder og tekst rettes på dashboardets Årshjul-fane.</p>`);
  $('sheetBody').onclick = async (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const v = b.dataset.v || null; const prev = it.task.assignee ?? null; closeSheet(); if (v === prev) return;
    const set = async (a, back) => { it.task.assignee = a; render(); if (await run(sb.from('aarshjul_tasks').update({ assignee: a }).eq('id', it.task.id))) { scheduleReload(); return true; } it.task.assignee = back; render(); return false; };
    if (await set(v, prev)) BronimoSheet.saved(() => set(prev, v));
  };
}

// ---------- Lister ----------
// Færdige skabeloner, der altid kan vælges ved "Ny liste"
const STD_TEMPLATES = [
  { id: 'std:ferie', emoji: '🏖️', name: 'Sommerferie', sections: { Pakkes: ['Badetøj', 'Solcreme', 'Regntøj', 'Medicin og plastre', 'Opladere', 'Legetøj til turen'], Papirer: ['Pas', 'Sygesikring', 'Billetter'], 'Før vi kører': ['Tøm køleskabet', 'Vand planter', 'Luk vinduer', 'Tag skraldet ud'] } },
  { id: 'std:fest', emoji: '🎂', name: 'Fødselsdag', sections: { Planlægning: ['Lav gæsteliste', 'Send invitationer', 'Køb gave'], Indkøb: ['Kage', 'Drikkevarer', 'Lys og servietter'], 'På dagen': ['Pynt op', 'Dæk bord', 'Hæng flaget op'] } },
];
const templateById = (id) => STD_TEMPLATES.find((t) => t.id === id) || listById(id);
function renderLists() {
  $('title').textContent = 'Lister';
  const row = (l) => `<div class="lrow" data-l="${l.id}"><span class="em">${esc(l.emoji)}</span>
    <button class="ln" data-act="goto"><b>${esc(l.name)}</b><small>${l.kind === 'template' ? `${state.items.filter((i) => i.list_id === l.id).length} punkter` : l.kind === 'aarshjul' ? `${countOpen(l)} denne måned` : `${countOpen(l)} åbne`}</small></button>
    <button class="mini" data-act="edit" aria-label="Ret">✏️</button>
    ${l.kind === 'template' ? '' : `<button class="sw ${l.visible ? 'on' : ''}" data-act="vis" aria-label="Vis listen"></button>`}</div>`;
  const tpl = templates();
  $('view').innerHTML = `<div class="glabel">Dine lister<span class="r">Vis</span></div>${userLists().map(row).join('')}
    <button class="btn soft" data-act="new" style="margin-top:.6rem">＋ Ny liste</button>
    <p class="muted small" style="margin:.6rem .3rem">Skjulte lister vises ikke under "Alle" og på dashboardet. Du kan stadig åbne dem her.</p>
    <div class="glabel" style="margin-top:1.6rem">Skabeloner</div>
    ${tpl.length ? tpl.map(row).join('') : '<p class="muted small" style="margin:.2rem .3rem">Fx en pakkeliste til ferien. Lav en liste og tryk ✏️ → "Gem som skabelon", eller opret en ny skabelon.</p>'}
    <button class="btn ghost" data-act="newtpl" style="margin-top:.6rem">＋ Ny skabelon</button>
    <div class="glabel" style="margin-top:1.6rem">Grundindstillinger<span class="r">ens i alle familiens apps</span></div>
    <div class="card pad" id="baseSettings"></div>
    <p class="muted small" style="margin:.6rem .3rem;text-align:center">Logget ind som <b>${esc(state.me)}</b></p>`;
  if (window.BronimoSettings) BronimoSettings.mount($('baseSettings'), { sb });
}
async function listsClick(e) {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const l = listById(b.closest('[data-l]') && b.closest('[data-l]').dataset.l);
  const act = b.dataset.act;
  if (act === 'goto' && l) { state.cur = l.id; ls.set('todo-cur', l.id); setTab('todo'); }
  else if (act === 'vis' && l) { l.visible = !l.visible; render(); if (!await run(sb.from('todo_lists').update({ visible: l.visible }).eq('id', l.id))) { l.visible = !l.visible; render(); } }
  else if (act === 'edit' && l) editList(l);
  else if (act === 'new') newList('list');
  else if (act === 'newtpl') newList('template');
}
function newList(kind) {
  const tpl = kind === 'list' ? [...templates(), ...STD_TEMPLATES] : [];
  let from = '';
  const draw = () => {
    openSheet(`<h2>${kind === 'template' ? 'Ny skabelon' : 'Ny liste'}</h2>
      <div class="namerow"><input class="input emoji-in" id="nEmoji" value="${kind === 'template' ? '🧳' : '📝'}" aria-label="Emoji"><input class="input" id="nName" placeholder="Navn, fx Jul 2026" aria-label="Navn"></div>
      ${tpl.length ? `<div class="lbl">Start fra skabelon</div><div class="seg"><button data-t="" class="${!from ? 'on' : ''}">Tom liste</button>${tpl.map((t) => `<button data-t="${t.id}" class="${from === t.id ? 'on' : ''}">${esc(t.emoji)} ${esc(t.name)}</button>`).join('')}</div>` : ''}
      <div class="btn-row"><button class="btn" id="nSave">Tilføj</button></div>`, () => {
      // Luk = gem: har man skrevet et navn, oprettes listen også ved luk
      const name = $('nName').value.trim(); if (!name) return;
      copyList(from || null, { name, emoji: $('nEmoji').value.trim() || '📝', kind }).then((id) => { if (id) { scheduleReload(); BronimoSheet.toast(`Tilføjet: ${name}`); } });
    });
    $('sheetBody').onclick = async (e) => {
      const t = e.target.closest('[data-t]');
      if (t) {
        from = t.dataset.t; const src = templateById(from);
        const name = $('nName').value; draw();
        $('nName').value = name || (src ? src.name : ''); if (src) $('nEmoji').value = src.emoji;
      } else if (e.target.id === 'nSave') {
        const name = $('nName').value.trim(); if (!name) { $('nName').focus(); return; }
        e.target.disabled = true;
        const id = await copyList(from || null, { name, emoji: $('nEmoji').value.trim() || '📝', kind });
        if (id) { closeSheet(true); await sync(); state.cur = listById(id) ? id : 'all'; ls.set('todo-cur', state.cur); setTab('todo'); }
        else e.target.disabled = false;
      }
    };
  };
  draw();
}
// Opretter en ny liste, evt. som kopi af en anden (sektioner og punkter, alt uafkrydset)
async function copyList(srcId, { name, emoji, kind }) {
  let secs = []; let its = []; const std = STD_TEMPLATES.find((t) => t.id === srcId);
  if (std) {
    Object.entries(std.sections).forEach(([n, titles], i) => { secs.push({ id: n, name: n, position: i }); titles.forEach((title) => its.push({ section_id: n, title, position: its.length + 1 })); });
  } else if (srcId) {
    // Hentes frisk, så også punkter, der blev klaret for længe siden, kommer med
    await outbox.flush();
    const r = await sb.from('todo_items').select('*').eq('list_id', srcId).order('position');
    if (r.error) { toast(`Ikke oprettet. ${errText(r)}`, 5000); return null; }
    secs = sectionsOf(srcId); its = r.data;
  }
  const r = await sb.from('todo_lists').insert({ name, emoji, kind, visible: true, position: state.lists.length, created_by: state.me }).select().single();
  if (r.error) { toast(`Ikke oprettet. ${errText(r)}`, 5000); return null; }
  const id = r.data.id; const map = {};
  if (secs.length) {
    const rows = secs.map((s) => ({ id: (map[s.id] = newId()), list_id: id, name: s.name, position: s.position }));
    if (!await run(sb.from('todo_sections').insert(rows))) return id;
  }
  if (its.length) await run(sb.from('todo_items').insert(its.map((i) => ({ list_id: id, section_id: map[i.section_id] || null, title: i.title, note: i.note || null, assignee: i.assignee || null, position: i.position, created_by: state.me }))));
  return id;
}
function editList(l) {
  let secs = sectionsOf(l.id).map((s) => ({ ...s }));
  const draw = () => {
    openSheet(`<h2>${l.kind === 'template' ? 'Ret skabelon' : 'Ret liste'}</h2>
      <div class="namerow"><input class="input emoji-in" id="lEmoji" value="${esc(l.emoji)}" aria-label="Emoji"><input class="input" id="lName" value="${esc(l.name)}" aria-label="Navn"></div>
      ${l.kind === 'aarshjul' ? '<p class="muted small" style="margin-top:.8rem">Viser månedens opgaver fra årshjulet. Opgaverne rettes på dashboardets Årshjul-fane.</p>' : `
      <div class="lbl">Sektioner</div>
      ${secs.map((s, i) => `<div class="secrow"><input class="input" data-sec="${i}" value="${esc(s.name)}" aria-label="Sektion"><button class="mini" data-up="${i}" aria-label="Flyt op">↑</button><button class="mini" data-rm="${i}" aria-label="Fjern">✕</button></div>`).join('')}
      <button class="link-btn" id="lAddSec">＋ Tilføj sektion</button>`}
      ${l.kind === 'list' ? '<button class="btn ghost" id="lTpl" style="margin-bottom:.5rem">🧳 Gem som skabelon</button>' : ''}
      ${l.kind === 'template' ? '<button class="btn ghost" id="lUse" style="margin-bottom:.5rem">＋ Ny liste fra skabelonen</button>' : ''}
      ${l.kind === 'aarshjul' ? '' : '<button class="btn ghost danger" id="lDel">Slet</button>'}`, () => { keep(); saveListUndoable(l, secs); });
    const keep = () => { document.querySelectorAll('[data-sec]').forEach((inp) => { secs[+inp.dataset.sec].name = inp.value; }); };
    $('sheetBody').onclick = async (e) => {
      const t = e.target;
      if (t.dataset.rm) { keep(); secs.splice(+t.dataset.rm, 1); draw(); }
      else if (t.dataset.up) { keep(); const i = +t.dataset.up; if (i > 0) [secs[i - 1], secs[i]] = [secs[i], secs[i - 1]]; draw(); }
      else if (t.id === 'lAddSec') { keep(); secs.push({ name: '' }); draw(); const ins = document.querySelectorAll('[data-sec]'); ins[ins.length - 1].focus(); }
      else if (t.id === 'lTpl') { keep(); if (!await saveList(l, secs)) return; const id = await copyList(l.id, { name: l.name, emoji: l.emoji, kind: 'template' }); if (id) { closeSheet(true); toast('Gemt som skabelon'); scheduleReload(); } }
      else if (t.id === 'lUse') { keep(); if (!await saveList(l, secs)) return; closeSheet(true); newListFrom(l); }
      else if (t.id === 'lDel') {
        if (t.dataset.sure) { closeSheet(true); if (await run(sb.from('todo_lists').delete().eq('id', l.id), 'Slettet')) { state.lists = state.lists.filter((x) => x.id !== l.id); if (state.cur === l.id) state.cur = 'all'; saveCache(); render(); } }
        else { t.dataset.sure = '1'; t.textContent = `Tryk igen: slet "${l.name}" og alle punkter`; }
      }
    };
  };
  draw();
}
function newListFrom(tpl) {
  newList('list');
  const b = document.querySelector(`[data-t="${tpl.id}"]`); if (b) b.click();
}
// Luk = gem for "Ret liste": gemmer kun, hvis noget er ændret, og tilbyder Fortryd for navn, emoji og sektionernes navne/rækkefølge.
// Er en sektion fjernet, kan den ikke fortrydes (punkterne i den mister deres sektion), så vises kun "Gemt ✓".
function saveListUndoable(l, secs) {
  const name = ($('lName') ? $('lName').value.trim() : '') || l.name, emoji = ($('lEmoji') ? $('lEmoji').value.trim() : '') || l.emoji;
  const old = sectionsOf(l.id).map((s) => ({ ...s }));
  const norm = (arr) => arr.filter((s) => (s.name || '').trim()).map((s) => [s.id || null, s.name.trim()]);
  if (name === l.name && emoji === l.emoji && BronimoSheet.same(norm(old), norm(secs))) return;
  const before = { name: l.name, emoji: l.emoji };
  const removed = old.some((o) => !secs.some((s) => s.id === o.id && (s.name || '').trim()));
  saveList(l, secs, { name, emoji }).then((ok) => { if (ok) BronimoSheet.saved(removed ? null : () => saveList(l, old, before)); });
}
// Stopper ved den første fejl. run() har da fortalt om den.
async function saveList(l, secs, given) {
  const name = given ? given.name : ($('lName').value.trim() || l.name); const emoji = given ? given.emoji : ($('lEmoji').value.trim() || l.emoji);
  if (name !== l.name || emoji !== l.emoji) {
    if (!await run(sb.from('todo_lists').update({ name, emoji }).eq('id', l.id))) return false;
    l.name = name; l.emoji = emoji;
  }
  if (l.kind === 'aarshjul') { render(); return true; }
  const old = sectionsOf(l.id); const named = secs.filter((s) => (s.name || '').trim()); const keepIds = new Set(named.map((s) => s.id));
  for (const s of old) if (!keepIds.has(s.id) && !await run(sb.from('todo_sections').delete().eq('id', s.id))) return false;
  for (const [i, s] of named.entries()) {
    const nm = s.name.trim(); const o = old.find((x) => x.id === s.id);
    if (o && o.name === nm && o.position === i) continue;
    const q = s.id ? sb.from('todo_sections').update({ name: nm, position: i }).eq('id', s.id) : sb.from('todo_sections').insert({ list_id: l.id, name: nm, position: i });
    if (!await run(q)) return false;
  }
  await sync();
  return true;
}

// ---------- Ark og toast ----------
// Luk = gem (fælles regel, bronimo-sheet.js): onClose kører, når arket lukkes med træk ned, tryk udenfor eller ✕.
// closeSheet(true) lukker uden at gemme (fx efter Slet eller når en handling selv har gemt).
let sheetOnClose = null;
function openSheet(html, onClose = null) { sheetOnClose = onClose; $('sheetBody').innerHTML = html; $('sheet').classList.remove('hidden'); $('sheetBg').classList.remove('hidden'); }
function closeSheet(skipSave = false) {
  if ($('sheet').classList.contains('hidden')) return;
  const f = sheetOnClose; sheetOnClose = null;
  if (!skipSave && f) { try { f(); } catch (e) { toast(`Kunne ikke gemme: ${e.message}`, 5000); } }
  $('sheet').classList.add('hidden'); $('sheetBg').classList.add('hidden'); $('sheetBody').onclick = null;
}
let toastTimer = null; let undoFn = null;
function toast(msg, ms = 2500, undo = null) {
  $('toastMsg').textContent = msg; undoFn = undo;
  $('toastUndo').classList.toggle('hidden', !undo);
  $('toast').classList.add('show'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').classList.remove('show'); undoFn = null; }, ms);
}

// ---------- Hændelser ----------
function wire() {
  $('tabbar').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); });
  $('listChips').addEventListener('click', (e) => { const b = e.target.closest('[data-list]'); if (!b) return; state.cur = b.dataset.list; ls.set('todo-cur', state.cur); setTab('todo'); });
  $('whoBtn').addEventListener('click', pickFilter);
  $('view').addEventListener('click', (e) => {
    if (e.target.closest('[data-act="retry"]')) { location.reload(); return; }
    if (state.tab === 'lists') return listsClick(e);
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.closest('.item') && b.closest('.item').dataset.id;
    if (b.dataset.act === 'check' && id) toggleItem(id);
    else if (b.dataset.act === 'open' && id) openItem(id);
    else if (b.dataset.act === 'who' && id) pickAssignee(id);
    else if (b.dataset.act === 'starter') addFromText(b.dataset.text);
    else if (b.dataset.act === 'nostart') { ls.set('todo-no-starters', true); render(); }
    else if (b.dataset.act === 'toggledone') { const c = state.cur; state.showDone.has(c) ? state.showDone.delete(c) : state.showDone.add(c); render(); }
    else if (b.dataset.act === 'cleardone') {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tryk igen for at slette de færdige'; return; }
      const ids = state.items.filter((i) => i.list_id === state.cur && i.done_at).map((i) => i.id);
      state.items = state.items.filter((i) => !ids.includes(i.id)); render();
      ids.forEach((x) => change('todo_items', 'delete', { id: x })); toast(savedText('Ryddet.'));
    }
  });
  $('quick').addEventListener('submit', quickAdd);
  $('qText').addEventListener('input', () => { renderQuickTarget(); quickOpen(true); });
  $('qText').addEventListener('focus', () => quickOpen(true));
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#quick, #sheet, #sheetBg')) quickOpen(false); });
  // Beskeder lægger sig lige over tilføjfeltet, uanset hvor højt det er
  if (window.ResizeObserver) new ResizeObserver(() => { const h = $('quick').offsetHeight; if (h) document.documentElement.style.setProperty('--quick-h', `${h}px`); }).observe($('quick'));
  $('qWho').addEventListener('click', pickWho);
  $('qTarget').addEventListener('click', pickTarget);
  $('sheetBg').addEventListener('click', () => closeSheet());
  if (window.BronimoSheet) BronimoSheet.drag($('sheet'), () => closeSheet());
  $('toastUndo').addEventListener('click', () => { const f = undoFn; undoFn = null; $('toast').classList.remove('show'); if (f) f(); });
}

// ---------- Opstart og login ----------
function showAuth(msg) { $('auth').classList.remove('hidden'); $('app').classList.add('hidden'); $('authError').textContent = msg || ''; }
function showApp() { $('auth').classList.add('hidden'); $('app').classList.remove('hidden'); }

// Er der et login på telefonen? Bruges til at åbne straks og til at skelne "uden net" fra "logget ud".
const AUTH_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
const storedUser = () => { const t = ls.get(AUTH_KEY, null); return (t && t.user && t.user.id) || null; };

// Åbner appen med det, telefonen husker fra sidst. Friske data hentes bagefter.
function open(id) {
  if (uid !== id) {
    Object.assign(state, { me: '', lists: [], sections: [], items: [], people: [], aarTasks: [], aarDone: [], loaded: false });
    uid = id; outbox.open(id); const c = TodoStore.cache.read(id);
    if (c) {
      KEYS.forEach((k) => { if (c[k] !== undefined) state[k] = c[k]; }); state.loaded = true;
      state.items = outbox.apply(state.items, 'todo_items'); state.aarDone = outbox.apply(state.aarDone, 'aarshjul_done');
    }
    if (state.cur !== 'all' && !listById(state.cur)) state.cur = 'all';
    if (!state.loaded) setTimeout(() => { if (uid === id && !state.loaded) { state.tried = true; render(); } }, 6000); // vis noget, mens der stadig prøves
  }
  if ($('app').classList.contains('hidden')) { showApp(); setTab(state.tab); }
}
function signedOut(msg) { uid = null; started = false; outbox.open(null); TodoStore.cache.clear(); state.loaded = false; closeSheet(true); showAuth(msg); }

let started = false; let live = null;
async function start(id) {
  if (uid !== id) started = false;
  if (started) return; started = true;
  open(id);
  const [who] = await Promise.all([timeLimit(sb.rpc('my_display_name')), sync()]);
  if (uid !== id) return;
  // Kun et rigtigt svar fra serveren om, at kontoen ikke er med, logger ud. En netfejl gør ikke.
  if (!who.error && !who.data) { await sb.auth.signOut({ scope: 'local' }); signedOut('Din konto har ikke adgang. Bed om at blive tilføjet.'); return; }
  if (who.data) { state.me = who.data; saveCache(); render(); } else started = false; // prøves igen, når der er net
  state.tried = true; if (!state.loaded) render();
  if (window.BronimoPasskey && who.data) BronimoPasskey.offer(sb);
  if (window.BronimoSettings) BronimoSettings.init(sb);
  if (live) return;
  live = sb.channel('todo');
  for (const t of ['todo_lists', 'todo_sections', 'todo_items', 'aarshjul_tasks', 'aarshjul_done']) live.on('postgres_changes', { event: '*', schema: 'public', table: t }, scheduleReload);
  live.subscribe((s) => { if (s === 'SUBSCRIBED') scheduleReload(); });
}
// Tilbage på nettet eller tilbage i appen: send det ventende og hent nyt
async function resume() {
  if (!uid || document.hidden) return;
  if (started) { scheduleReload(); return; }
  const { data } = await sb.auth.getSession();
  if (data.session) start(data.session.user.id);
}

wire();
if (!window.supabase || typeof window.supabase.createClient !== 'function') {
  showAuth('Kunne ikke indlæse. Tjek internetforbindelsen og genindlæs siden.');
} else {
  const known = storedUser(); if (known) open(known);
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { experimental: { passkey: true } } });
  sb.auth.onAuthStateChange((ev, session) => {
    if (session) setTimeout(() => start(session.user.id), 0);
    else if (ev === 'SIGNED_OUT' || !storedUser()) signedOut();
    else { state.tried = true; state.online = false; render(); renderSync(); } // login findes, men kan ikke fornyes uden net
  });
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('online', resume);
  window.addEventListener('offline', () => { state.online = false; renderSync(); });
  setInterval(() => { if (!state.online || outbox.pending) resume(); }, 20000);
  let day = todayIso(); setInterval(() => { if (day !== todayIso()) { day = todayIso(); if (uid) render(); } }, 60000); // dato skifter
  const doLogin = async () => {
    const email = $('authEmail').value.trim(), password = $('authPassword').value;
    if (!email || !password) { $('authError').textContent = 'Udfyld e-mail og adgangskode.'; return; }
    $('authError').textContent = 'Logger ind…';
    const { error } = await sb.auth.signInWithPassword({ email, password });
    $('authError').textContent = error ? (error.message === 'Invalid login credentials' ? 'Forkert e-mail eller adgangskode.' : error.message) : '';
  };
  $('authLoginBtn').addEventListener('click', doLogin);
  if (window.BronimoPasskey) BronimoPasskey.attachLogin(sb, { after: $('authLoginBtn'), msg: (t) => { $('authError').textContent = t; } });
  $('authPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
