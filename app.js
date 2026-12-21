// Todo — familiens lister (todo.bronimo.dk). Samme Supabase og login som dashboardet.
// Tabeller: todo_lists, todo_sections, todo_items. Årshjulets opgaver (aarshjul_tasks/aarshjul_done)
// vises som listen "Årshjulet" og krydses af samme sted som på dashboardet.
'use strict';

const SUPABASE_URL = 'https://vydqkefzithnugprzreo.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ubP8EKZk5cqaVYPHC4970Q_oTpKVAor';
const ORDER = ['Rune', 'Lærke', 'Filippa', 'William']; // Runes ønskede rækkefølge
const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const DAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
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
  justDone: new Set(), showDone: new Set(), addList: ls.get('todo-add-list', null), addSection: ls.get('todo-add-section', {}), addWho: null,
};

// ---------- Datoer ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const today0 = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const todayIso = () => iso(new Date());
function addMonthsClamp(d, n) {
  const day = d.getDate(); const x = new Date(d.getFullYear(), d.getMonth() + n, 1);
  x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); return x;
}
function addRepeat(d, repeat, every) {
  const n = every || 1;
  if (repeat === 'daily') return addDays(d, n);
  if (repeat === 'weekly') return addDays(d, 7 * n);
  if (repeat === 'monthly') return addMonthsClamp(d, n);
  if (repeat === 'yearly') return addMonthsClamp(d, 12 * n);
  return d;
}
function nextDue(it) {
  let next = addRepeat(it.due ? fromIso(it.due) : today0(), it.repeat, it.repeat_every);
  if (next <= today0()) next = addRepeat(today0(), it.repeat, it.repeat_every);
  return iso(next);
}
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
async function loadAll() {
  const [l, s, i, k] = await Promise.all([
    sb.from('todo_lists').select('*').order('position').order('created_at'),
    sb.from('todo_sections').select('*').order('position').order('created_at'),
    sb.from('todo_items').select('*').order('position').order('created_at'),
    sb.from('chores_kids').select('name,color,position,adult').order('position'),
  ]);
  for (const r of [l, s, i]) if (r.error) throw new Error(r.error.message);
  state.lists = l.data; state.sections = s.data; state.items = i.data;
  state.people = (k.data || []).filter((p) => p.name).sort((a, b) => {
    const ia = ORDER.indexOf(a.name), ib = ORDER.indexOf(b.name);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.position - b.position;
  });
  if (!state.people.length) state.people = ORDER.map((name) => ({ name, color: FAMILY_COLORS[name] }));
  const [at, ad] = await Promise.all([sb.from('aarshjul_tasks').select('*').order('position'), sb.from('aarshjul_done').select('*')]);
  state.aarReady = !at.error && !ad.error;
  state.aarTasks = at.data || []; state.aarDone = ad.data || [];
  if (state.cur !== 'all' && !state.lists.some((x) => x.id === state.cur)) state.cur = 'all';
  $('syncDot').classList.remove('offline');
}
let reloadTimer = null;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => { try { await loadAll(); render(); } catch (e) { $('syncDot').classList.add('offline'); } }, 350);
}
async function run(promise, okMsg) {
  const { error } = await promise;
  if (error) { toast(`Kunne ikke gemme: ${error.message}`, 5000); scheduleReload(); return false; }
  if (okMsg) toast(okMsg);
  return true;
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
  $('listChips').classList.toggle('hidden', !todo); $('whoChips').classList.toggle('hidden', !todo);
  $('quick').classList.toggle('hidden', !todo);
  if (todo) renderTodo(); else renderLists();
  renderQuickTarget();
}

function renderChips() {
  const shown = visibleLists();
  const cur = listById(state.cur);
  if (cur && !shown.includes(cur)) shown.push(cur);
  const allN = shown.filter((l) => l.visible).reduce((n, l) => n + countOpen(l), 0);
  $('listChips').innerHTML = `<button class="chip ${state.cur === 'all' ? 'on' : ''}" data-list="all">Alle<span class="n">${allN}</span></button>` +
    shown.map((l) => `<button class="chip ${state.cur === l.id ? 'on' : ''}" data-list="${l.id}">${esc(l.emoji)} ${esc(l.name)}<span class="n">${countOpen(l)}</span></button>`).join('');
  const whoOpts = [['alle', 'Alle'], ...(person(state.me) ? [['mine', 'Mine']] : []), ['faelles', '👪 Fælles'], ...state.people.filter((p) => p.name !== state.me).map((p) => [p.name, p.name])];
  $('whoChips').innerHTML = whoOpts.map(([k, t]) => `<button class="chip ${state.who === k ? 'on' : ''}" data-who="${esc(k)}">${person(k) ? `<span class="dot" style="background:${esc(personColor(k))}"></span>` : ''}${esc(t)}</button>`).join('');
}

function itemHtml(it) {
  const done = !!it.done_at;
  const di = !it.aar && !done ? dueInfo(it.due) : null;
  const sub = [];
  if (it.aar) sub.push(it.late ? `Fra ${MONTHS[it.month - 1]}` : `Årshjul · ${MONTHS[it.month - 1]}`);
  if (it.repeat) sub.push(`🔁 ${repeatText(it)}`);
  if (it.note) sub.push(esc(it.note).slice(0, 80));
  if (done && it.done_by) sub.push(`Klaret af ${esc(it.done_by)}`);
  return `<div class="item ${done ? 'done' : ''}" data-id="${esc(it.id)}">
    <button class="cb" data-act="check" aria-label="${done ? 'Fortryd' : 'Klaret'}">${CHECK}</button>
    <button class="it" data-act="open"><b>${esc(it.title)}</b>${sub.length ? `<small>${sub.join(' · ')}</small>` : ''}</button>
    ${di ? `<span class="due ${di.cls}">${esc(di.text)}</span>` : ''}${avatar(it.assignee)}</div>`;
}
const visibleNow = (it) => !it.done_at || state.justDone.has(it.id);

function renderTodo() {
  renderChips();
  const cur = listById(state.cur);
  $('title').textContent = cur ? `${cur.emoji} ${cur.name}` : 'Todo';
  let html = '';
  if (!cur) {
    // Alle: Forsinket og I dag øverst, derefter hver viste liste
    const lists = visibleLists();
    const ids = new Set(lists.filter((l) => l.kind === 'list').map((l) => l.id));
    const all = state.items.filter((i) => ids.has(i.list_id) && whoMatch(i.assignee) && visibleNow(i));
    const aarOn = lists.some((l) => l.kind === 'aarshjul');
    const aar = aarOn ? aarItems().filter((i) => whoMatch(i.assignee)) : [];
    const late = [...all.filter((i) => i.due && i.due < todayIso()), ...aar.filter((i) => i.late && !i.done_at)].sort(sortItems2);
    const now = all.filter((i) => i.due === todayIso());
    const used = new Set([...late, ...now].map((i) => i.id));
    if (late.length) html += group('⚠️ Forsinket', late, 'late');
    if (now.length) html += group('📌 I dag', now.sort(sortItems));
    for (const l of lists) {
      if (l.kind === 'aarshjul') {
        const rest = aar.filter((i) => !used.has(i.id) && !i.late);
        if (rest.length) html += `<div class="glabel list">${esc(l.emoji)} ${esc(l.name)} · ${MONTHS[new Date().getMonth()]}<span class="r">${rest.filter((i) => i.done_at).length}/${rest.length}</span></div>` + rest.map(itemHtml).join('');
        continue;
      }
      const rest = all.filter((i) => i.list_id === l.id && !used.has(i.id));
      if (!rest.length) continue;
      html += `<div class="glabel list">${esc(l.emoji)} ${esc(l.name)}</div>` + sectioned(l, rest);
    }
    if (!html) html = `<div class="empty"><b>🎉</b>${state.who === 'alle' ? 'Intet på listerne lige nu.' : 'Intet her lige nu.'}<br>Skriv en opgave nederst.</div>`;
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
    html += open.length ? sectioned(cur, open, true) : `<div class="empty"><b>${esc(cur.emoji)}</b>${cur.kind === 'template' ? 'Skabelonen er tom. Tilføj punkter nederst.' : 'Alt er klaret.'}</div>`;
    if (cur.kind === 'template') html = '<p class="muted small" style="text-align:center">Skabelon. Brug den under Lister → "Ny liste fra skabelon".</p>' + html;
    if (done.length) {
      if (state.showDone.has(cur.id)) html += group(`✓ Færdige`, done.sort((a, b) => b.done_at.localeCompare(a.done_at))) + `<button class="more" data-act="cleardone">🗑️ Ryd ${done.length} færdige</button>`;
      html += `<button class="more" data-act="toggledone">${state.showDone.has(cur.id) ? 'Skjul færdige' : `Vis færdige (${done.length})`}</button>`;
    }
  }
  $('view').innerHTML = html;
}
const sortItems2 = (a, b) => (a.due || '9').localeCompare(b.due || '9');
function group(label, items, cls = '', right = `${items.length}`) {
  return `<div class="glabel ${cls}">${esc(label)}<span class="r">${esc(right)}</span></div>` + items.map(itemHtml).join('');
}
function sectioned(list, items, showEmpty = false) {
  let html = '';
  const loose = items.filter((i) => !i.section_id || !state.sections.some((s) => s.id === i.section_id)).sort(sortItems);
  html += loose.map(itemHtml).join('');
  for (const s of sectionsOf(list.id)) {
    const its = items.filter((i) => i.section_id === s.id).sort(sortItems);
    if (!its.length && !showEmpty) continue;
    html += `<div class="glabel">${esc(s.name)}<span class="r">${its.filter((i) => !i.done_at).length || ''}</span></div>` + its.map(itemHtml).join('');
  }
  return html;
}

// ---------- Afkrydsning ----------
async function toggleItem(id) {
  if (id.startsWith('aar:')) return toggleAar(id);
  const it = state.items.find((i) => i.id === id); if (!it) return;
  if (it.done_at) { // fortryd afkrydsning
    it.done_at = null; it.done_by = null; render();
    return run(sb.from('todo_items').update({ done_at: null, done_by: null, updated_at: new Date().toISOString() }).eq('id', id));
  }
  if (it.repeat) {
    const prev = it.due; const next = nextDue(it);
    it.due = next; flash(id); render();
    const ok = await run(sb.from('todo_items').update({ due: next, done_by: state.me, updated_at: new Date().toISOString() }).eq('id', id));
    if (ok) toast(`Klaret ✓ Næste gang ${dueInfo(next).text}`, 5000, async () => { it.due = prev; render(); await run(sb.from('todo_items').update({ due: prev }).eq('id', id)); });
    return;
  }
  it.done_at = new Date().toISOString(); it.done_by = state.me;
  state.justDone.add(id); render();
  setTimeout(() => { state.justDone.delete(id); render(); }, 2500);
  const ok = await run(sb.from('todo_items').update({ done_at: it.done_at, done_by: state.me, updated_at: it.done_at }).eq('id', id));
  if (ok) toast('Klaret ✓', 5000, async () => { it.done_at = null; it.done_by = null; state.justDone.delete(id); render(); await run(sb.from('todo_items').update({ done_at: null, done_by: null }).eq('id', id)); });
}
async function toggleAar(id) {
  const [, taskId, y, m] = id.split(':'); const year = +y, month = +m;
  const row = state.aarDone.find((d) => d.task_id === taskId && d.year === year && d.month === month);
  if (row) {
    state.aarDone = state.aarDone.filter((d) => d !== row); render();
    return run(sb.from('aarshjul_done').delete().eq('task_id', taskId).eq('year', year).eq('month', month));
  }
  const fake = { task_id: taskId, year, month, done_by: state.me, created_at: new Date().toISOString() };
  state.aarDone.push(fake); render();
  const ok = await run(sb.from('aarshjul_done').insert({ task_id: taskId, year, month, done_by: state.me }));
  if (ok) toast('Klaret ✓ (også i årshjulet)', 5000, () => toggleAar(id));
}
function flash(id) { setTimeout(() => { const el = document.querySelector(`.item[data-id="${CSS.escape(id)}"]`); if (el) el.classList.add('flash'); }, 0); }

// ---------- Smart skrivning ----------
// "Ring til VVS i morgen @Rune #Køkken" → titel, dato, ansvarlig og sektion.
const WS = '(^|\\s)'; const WE = '(?=\\s|$|[,.!?])';
const NUMS = { en: 1, et: 1, to: 2, tre: 3, fire: 4, fem: 5, seks: 6, anden: 2, andet: 2, tredje: 3 };
const numOf = (s) => (NUMS[s] || parseInt(s, 10) || 1);
const UNIT = (u) => (/^dag/.test(u) ? 'daily' : /^uge/.test(u) ? 'weekly' : /^måned/.test(u) ? 'monthly' : 'yearly');
function parseQuick(text, listId) {
  let t = ` ${text} `; const out = { assignee: undefined, due: null, repeat: null, every: 1, sectionId: undefined, listId };
  const take = (re, fn) => { const m = t.match(re); if (m) { t = t.replace(m[0], m[1] ?? ' ').replace(/^\s*/, ' '); fn(m); } };
  // @person
  take(/(\s)@(\S+)/, (m) => {
    const q = m[2].toLowerCase();
    if (/^(fælles|faelles|alle)/.test(q)) out.assignee = null;
    else { const p = state.people.find((x) => x.name.toLowerCase().startsWith(q)); if (p) out.assignee = p.name; }
  });
  // #liste eller #sektion
  take(/(\s)#(\S+)/, (m) => {
    const q = m[2].toLowerCase();
    const l = plainLists().find((x) => x.name.toLowerCase().startsWith(q));
    const s = sectionsOf(out.listId).find((x) => x.name.toLowerCase().startsWith(q));
    if (s) out.sectionId = s.id; else if (l) out.listId = l.id;
  });
  // Gentagelse
  const dayRe = DAYS.join('|');
  take(new RegExp(`${WS}hver (${dayRe})${WE}`, 'i'), (m) => { out.repeat = 'weekly'; out.due = iso(nextWeekday(DAYS.indexOf(m[2].toLowerCase()), true)); });
  take(new RegExp(`${WS}(?:hver|hvert) (\\d+|anden|andet|tredje)\\.? (dag|uge|måned|år)${WE}`, 'i'), (m) => { out.repeat = UNIT(m[3].toLowerCase()); out.every = numOf(m[2].toLowerCase()); });
  take(new RegExp(`${WS}(?:hver|hvert) (dag|uge|måned|år)${WE}`, 'i'), (m) => { out.repeat = UNIT(m[2].toLowerCase()); });
  take(new RegExp(`${WS}(dagligt|ugentligt|månedligt|årligt)${WE}`, 'i'), (m) => { out.repeat = UNIT(m[2].toLowerCase().replace('ugentligt', 'uge').replace('dagligt', 'dag').replace('månedligt', 'måned').replace('årligt', 'år')); });
  // Datoer
  take(new RegExp(`${WS}(i dag|idag)${WE}`, 'i'), () => { out.due = todayIso(); });
  take(new RegExp(`${WS}i overmorgen${WE}`, 'i'), () => { out.due = iso(addDays(today0(), 2)); });
  take(new RegExp(`${WS}(i morgen|imorgen)${WE}`, 'i'), () => { out.due = iso(addDays(today0(), 1)); });
  take(new RegExp(`${WS}(?:i )?(weekend|weekenden)${WE}`, 'i'), () => { out.due = iso(nextWeekday(6, false)); });
  take(new RegExp(`${WS}næste uge${WE}`, 'i'), () => { out.due = iso(nextWeekday(1, true)); });
  take(new RegExp(`${WS}om (\\d+|en|et|to|tre|fire|fem|seks) (dage?|uger?|måneder?|måned|år)${WE}`, 'i'), (m) => {
    const n = numOf(m[2].toLowerCase()); out.due = iso(addRepeat(today0(), UNIT(m[3].toLowerCase()), n));
  });
  take(new RegExp(`${WS}(?:på |til )?(${dayRe})${WE}`, 'i'), (m) => { out.due = iso(nextWeekday(DAYS.indexOf(m[2].toLowerCase()), false)); });
  take(new RegExp(`${WS}(?:d\\.? ?|den )?(\\d{1,2})\\.? (${MONTHS.join('|')}|jan|feb|mar|apr|jun|jul|aug|sep|okt|nov|dec)\\.?(?: (\\d{4}))?${WE}`, 'i'), (m) => {
    const mi = MONTHS.findIndex((x) => x.startsWith(m[3].toLowerCase().slice(0, 3)));
    out.due = futureDate(+m[2], mi, m[4] && +m[4]);
  });
  // 19/12 eller d. 19.12 (punktum kun med "d."/"den", så "1.5 l" ikke bliver en dato)
  take(new RegExp(`${WS}(?:(?:d\\.? ?|den )(\\d{1,2})[/.]|(\\d{1,2})/)(\\d{1,2})(?:[/.-](\\d{2,4}))?${WE}`, 'i'), (m) => {
    m = [m[0], m[1], m[2] || m[3], m[4], m[5]];
    const y = m[4] ? (m[4].length === 2 ? 2000 + +m[4] : +m[4]) : null;
    out.due = futureDate(+m[2], +m[3] - 1, y);
  });
  if (out.repeat && !out.due) out.due = todayIso();
  let title = t.replace(/\s+/g, ' ').trim().replace(/^(til|på)\s+/i, '');
  title = title.charAt(0).toUpperCase() + title.slice(1);
  out.title = title;
  return out;
}
function nextWeekday(dow, strictlyAfterToday) {
  const t = today0(); let diff = (dow - t.getDay() + 7) % 7;
  if (diff === 0 && strictlyAfterToday) diff = 7;
  return addDays(t, diff);
}
function futureDate(day, monthIdx, year) {
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
  const t = today0(); let d = new Date(year || t.getFullYear(), monthIdx, day);
  if (!year && d < t) d = new Date(t.getFullYear() + 1, monthIdx, day);
  return iso(d);
}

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
  if (p.due) bits.push(`📅 ${dueInfo(p.due).text}`);
  if (p.repeat) bits.push(`🔁 ${repeatText({ repeat: p.repeat, repeat_every: p.every })}`);
  if (who) bits.push(`👤 ${who}`);
  $('qTarget').textContent = bits.join('   ');
}
async function quickAdd(e) {
  e.preventDefault();
  const raw = $('qText').value.trim(); const l = addTarget();
  if (!raw || !l) return;
  const p = parseQuick(raw, l.id);
  if (!p.title) return;
  const list = listById(p.listId) || l;
  const secId = p.sectionId !== undefined ? p.sectionId : state.addSection[list.id];
  const row = {
    list_id: list.id, title: p.title,
    section_id: state.sections.some((s) => s.id === secId && s.list_id === list.id) ? secId : null,
    assignee: p.assignee !== undefined ? p.assignee : state.addWho,
    due: p.due, repeat: p.repeat, repeat_every: p.every || 1,
    position: Math.max(0, ...state.items.filter((i) => i.list_id === list.id).map((i) => i.position)) + 1,
    created_by: state.me,
  };
  $('qText').value = ''; state.addWho = null; renderQuickTarget();
  const { data, error } = await sb.from('todo_items').insert(row).select().single();
  if (error) { toast(`Kunne ikke tilføje: ${error.message}`, 5000); $('qText').value = raw; renderQuickTarget(); return; }
  if (!state.items.some((i) => i.id === data.id)) state.items.push(data);
  render(); flash(data.id);
  if (state.cur !== 'all' && state.cur !== list.id) toast(`Tilføjet til ${list.emoji} ${list.name}`);
}
function pickWho() {
  const opts = [[null, 'Fælles'], ...state.people.map((p) => [p.name, p.name])];
  openSheet(`<h2>Hvem er ansvarlig?</h2><div class="seg">${opts.map(([n, t]) => `<button data-who="${esc(n ?? '')}" class="${(state.addWho ?? '') === (n ?? '') ? 'on' : ''}">${avatar(n)}${esc(t)}</button>`).join('')}</div>
    <p class="muted small" style="margin-top:1rem">Tip: skriv @navn i opgaven, fx "Rive blade på lørdag @William".</p>`);
  $('sheetBody').onclick = (e) => { const b = e.target.closest('[data-who]'); if (!b) return; state.addWho = b.dataset.who || null; closeSheet(); renderQuickTarget(); $('qText').focus(); };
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
      if (sbn) { state.addSection[lid] = sbn.dataset.s || null; ls.set('todo-add-section', state.addSection); closeSheet(); renderQuickTarget(); }
    };
  };
  if (cur) draw(cur.id);
}

// ---------- Ret opgave ----------
function openItem(id) {
  if (id.startsWith('aar:')) return openAar(id);
  const it = state.items.find((i) => i.id === id); if (!it) return;
  const d = { ...it };
  const draw = () => {
    const secs = sectionsOf(d.list_id);
    const tm = iso(addDays(today0(), 1));
    openSheet(`<input class="input" id="eTitle" value="${esc(d.title)}" aria-label="Titel" style="font-weight:600;font-size:17px">
      <div class="lbl">Ansvarlig</div><div class="seg" data-f="assignee">${[[null, 'Fælles'], ...state.people.map((p) => [p.name, p.name])].map(([n, t]) => `<button data-v="${esc(n ?? '')}" class="${(d.assignee ?? '') === (n ?? '') ? 'on' : ''}">${avatar(n)}${esc(t)}</button>`).join('')}</div>
      <div class="lbl">Forfalder</div><div class="seg" data-f="due"><button data-v="" class="${!d.due ? 'on' : ''}">Ingen dato</button><button data-v="${todayIso()}" class="${d.due === todayIso() ? 'on' : ''}">I dag</button><button data-v="${tm}" class="${d.due === tm ? 'on' : ''}">I morgen</button><input type="date" id="eDue" value="${esc(d.due || '')}" aria-label="Dato"></div>
      <div class="lbl">Gentag</div><div class="seg" data-f="repeat"><button data-v="" class="${!d.repeat ? 'on' : ''}">Aldrig</button>${REPEATS.map(([k, t]) => `<button data-v="${k}" class="${d.repeat === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      ${d.repeat ? `<div class="seg" style="margin-top:.4rem;align-items:center"><span class="muted">Hver</span>${[1, 2, 3, 4, 6].map((n) => `<button data-every="${n}" class="${d.repeat_every === n ? 'on' : ''}">${n}.</button>`).join('')}<span class="muted">${REPEATS.find((r) => r[0] === d.repeat)[2]}</span></div>` : ''}
      <div class="lbl">Liste</div><div class="seg" data-f="list_id">${userLists().concat(templates()).filter((l) => l.kind !== 'aarshjul').map((l) => `<button data-v="${l.id}" class="${d.list_id === l.id ? 'on' : ''}">${esc(l.emoji)} ${esc(l.name)}</button>`).join('')}</div>
      ${secs.length ? `<div class="lbl">Sektion</div><div class="seg" data-f="section_id"><button data-v="" class="${!d.section_id ? 'on' : ''}">Ingen</button>${secs.map((s) => `<button data-v="${s.id}" class="${d.section_id === s.id ? 'on' : ''}">${esc(s.name)}</button>`).join('')}</div>` : ''}
      <div class="lbl">Note</div><textarea class="input" id="eNote" placeholder="Fx hvor tingene ligger">${esc(d.note || '')}</textarea>
      <p class="muted small">${it.created_by ? `Oprettet af ${esc(it.created_by)}` : ''}${it.done_at ? ` · klaret af ${esc(it.done_by || '?')}` : ''}</p>
      <div class="btn-row"><button class="btn ghost danger" id="eDel">Slet</button></div>`, save);
    const keep = () => { d.title = $('eTitle').value; d.note = $('eNote').value; };
    $('sheetBody').onclick = async (e) => {
      const b = e.target.closest('[data-v]'); const ev = e.target.closest('[data-every]');
      if (b) {
        keep(); const f = b.parentElement.dataset.f; d[f] = b.dataset.v || null;
        if (f === 'list_id') d.section_id = null;
        if (f === 'repeat' && d.repeat && !d.due) d.due = todayIso();
        if (f === 'repeat' && !d.repeat) d.repeat_every = 1;
        draw();
      } else if (ev) { keep(); d.repeat_every = +ev.dataset.every; draw(); }
      else if (e.target.id === 'eDel') {
        if (e.target.dataset.sure) { state.items = state.items.filter((i) => i.id !== id); closeSheet(true); render(); run(sb.from('todo_items').delete().eq('id', id), 'Slettet'); }
        else { e.target.dataset.sure = '1'; e.target.textContent = 'Tryk igen for at slette'; }
      }
    };
    $('eDue').onchange = (e) => { keep(); d.due = e.target.value || null; draw(); };
  };
  // Gemmes, når arket lukkes. Fortryd sætter de gamle værdier tilbage.
  const FIELDS = ['title', 'note', 'assignee', 'due', 'repeat', 'repeat_every', 'list_id', 'section_id'];
  const save = () => {
    if ($('eTitle')) { d.title = $('eTitle').value; d.note = $('eNote').value; }
    const patch = { title: d.title.trim() || it.title, note: (d.note || '').trim() || null, assignee: d.assignee, due: d.due, repeat: d.repeat, repeat_every: d.repeat_every || 1, list_id: d.list_id, section_id: d.section_id };
    const prev = {}; FIELDS.forEach((k) => { prev[k] = it[k] ?? null; });
    if (FIELDS.every((k) => BronimoSheet.same(prev[k], patch[k] ?? null))) return;
    Object.assign(it, patch); render();
    run(sb.from('todo_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id));
    BronimoSheet.saved(async () => { Object.assign(it, prev); render(); await run(sb.from('todo_items').update({ ...prev, updated_at: new Date().toISOString() }).eq('id', id)); });
  };
  draw();
}
function openAar(id) {
  const it = aarItems().find((i) => i.id === id); if (!it) return;
  openSheet(`<h2>${esc(it.title)}</h2>
    <p class="muted">Fra årshjulet · ${MONTHS[it.month - 1]} ${it.year}${it.note ? `<br>${esc(it.note)}` : ''}</p>
    <div class="lbl">Ansvarlig (gælder opgaven hele året)</div>
    <div class="seg">${[[null, 'Fælles'], ...state.people.map((p) => [p.name, p.name])].map(([n, t]) => `<button data-v="${esc(n ?? '')}" class="${(it.assignee ?? '') === (n ?? '') ? 'on' : ''}">${avatar(n)}${esc(t)}</button>`).join('')}</div>
    <p class="muted small" style="margin-top:1rem">Måneder og tekst rettes på dashboardets Årshjul-fane.</p>`);
  $('sheetBody').onclick = (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const v = b.dataset.v || null; it.task.assignee = v; closeSheet(); render();
    run(sb.from('aarshjul_tasks').update({ assignee: v }).eq('id', it.task.id));
  };
}

// ---------- Lister ----------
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
  else if (act === 'vis' && l) { l.visible = !l.visible; render(); run(sb.from('todo_lists').update({ visible: l.visible }).eq('id', l.id)); }
  else if (act === 'edit' && l) editList(l);
  else if (act === 'new') newList('list');
  else if (act === 'newtpl') newList('template');
}
function newList(kind) {
  const tpl = kind === 'list' ? templates() : [];
  let from = '';
  const draw = () => {
    openSheet(`<h2>${kind === 'template' ? 'Ny skabelon' : 'Ny liste'}</h2>
      <div class="namerow"><input class="input emoji-in" id="nEmoji" value="${kind === 'template' ? '🧳' : '📝'}" aria-label="Emoji"><input class="input" id="nName" placeholder="Navn, fx Jul 2026" aria-label="Navn"></div>
      ${tpl.length ? `<div class="lbl">Start fra skabelon</div><div class="seg"><button data-t="" class="${!from ? 'on' : ''}">Tom liste</button>${tpl.map((t) => `<button data-t="${t.id}" class="${from === t.id ? 'on' : ''}">${esc(t.emoji)} ${esc(t.name)}</button>`).join('')}</div>` : ''}
      <div class="btn-row"><button class="btn" id="nSave">Tilføj</button></div>`, () => {
      // Luk = gem: har man skrevet et navn, oprettes listen også ved luk
      const name = $('nName').value.trim(); if (!name) return;
      copyList(from || null, { name, emoji: $('nEmoji').value.trim() || '📝', kind }).then((id) => { if (id) { scheduleReload(); BronimoSheet.saved(null, `Tilføjet: ${name}`); } });
    });
    $('sheetBody').onclick = async (e) => {
      const t = e.target.closest('[data-t]');
      if (t) {
        from = t.dataset.t; const src = listById(from);
        const name = $('nName').value; draw();
        $('nName').value = name || (src ? src.name : ''); if (src) $('nEmoji').value = src.emoji;
      } else if (e.target.id === 'nSave') {
        const name = $('nName').value.trim(); if (!name) { $('nName').focus(); return; }
        e.target.disabled = true;
        const id = await copyList(from || null, { name, emoji: $('nEmoji').value.trim() || '📝', kind });
        if (id) { closeSheet(true); await loadAll(); state.cur = id; ls.set('todo-cur', id); setTab('todo'); }
        else e.target.disabled = false;
      }
    };
  };
  draw();
}
// Opretter en ny liste, evt. som kopi af en anden (sektioner og punkter, alt uafkrydset)
async function copyList(srcId, { name, emoji, kind }) {
  const { data: l, error } = await sb.from('todo_lists').insert({ name, emoji, kind, visible: true, position: state.lists.length, created_by: state.me }).select().single();
  if (error) { toast(`Kunne ikke oprette: ${error.message}`, 5000); return null; }
  if (srcId) {
    const secs = sectionsOf(srcId); const map = {};
    if (secs.length) {
      const { data: ns, error: e2 } = await sb.from('todo_sections').insert(secs.map((s) => ({ list_id: l.id, name: s.name, position: s.position }))).select();
      if (e2) { toast(`Kunne ikke kopiere sektioner: ${e2.message}`, 5000); return l.id; }
      secs.forEach((s) => { const n = ns.find((x) => x.name === s.name && x.position === s.position); if (n) map[s.id] = n.id; });
    }
    const its = state.items.filter((i) => i.list_id === srcId);
    if (its.length) {
      const { error: e3 } = await sb.from('todo_items').insert(its.map((i) => ({ list_id: l.id, section_id: map[i.section_id] || null, title: i.title, note: i.note, assignee: i.assignee, position: i.position, created_by: state.me })));
      if (e3) toast(`Kunne ikke kopiere punkter: ${e3.message}`, 5000);
    }
  }
  return l.id;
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
      else if (t.id === 'lTpl') { keep(); await saveList(l, secs); const id = await copyList(l.id, { name: l.name, emoji: l.emoji, kind: 'template' }); if (id) { closeSheet(true); toast('Gemt som skabelon'); scheduleReload(); } }
      else if (t.id === 'lUse') { keep(); await saveList(l, secs); closeSheet(true); newListFrom(l); }
      else if (t.id === 'lDel') {
        if (t.dataset.sure) { closeSheet(true); state.lists = state.lists.filter((x) => x !== l); if (state.cur === l.id) state.cur = 'all'; render(); run(sb.from('todo_lists').delete().eq('id', l.id), 'Slettet'); }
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
  saveList(l, secs, { name, emoji }).then(() => {
    BronimoSheet.saved(removed ? null : async () => { await saveList(l, old, before); });
  });
}
async function saveList(l, secs, given) {
  const name = given ? given.name : ($('lName').value.trim() || l.name); const emoji = given ? given.emoji : ($('lEmoji').value.trim() || l.emoji);
  if (name !== l.name || emoji !== l.emoji) { l.name = name; l.emoji = emoji; await run(sb.from('todo_lists').update({ name, emoji }).eq('id', l.id)); }
  if (l.kind === 'aarshjul') { render(); return; }
  const old = sectionsOf(l.id); const keepIds = new Set(secs.filter((s) => s.id).map((s) => s.id));
  for (const s of old) if (!keepIds.has(s.id)) await run(sb.from('todo_sections').delete().eq('id', s.id));
  for (const [i, s] of secs.entries()) {
    const nm = s.name.trim(); if (!nm) { if (s.id) await run(sb.from('todo_sections').delete().eq('id', s.id)); continue; }
    if (s.id) { const o = old.find((x) => x.id === s.id); if (o && (o.name !== nm || o.position !== i)) await run(sb.from('todo_sections').update({ name: nm, position: i }).eq('id', s.id)); }
    else await run(sb.from('todo_sections').insert({ list_id: l.id, name: nm, position: i }));
  }
  scheduleReload();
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
  $('listChips').addEventListener('click', (e) => { const b = e.target.closest('[data-list]'); if (!b) return; state.cur = b.dataset.list; ls.set('todo-cur', state.cur); render(); });
  $('whoChips').addEventListener('click', (e) => { const b = e.target.closest('[data-who]'); if (!b) return; state.who = b.dataset.who; ls.set('todo-who', state.who); render(); });
  $('view').addEventListener('click', (e) => {
    if (state.tab === 'lists') return listsClick(e);
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.closest('.item') && b.closest('.item').dataset.id;
    if (b.dataset.act === 'check' && id) toggleItem(id);
    else if (b.dataset.act === 'open' && id) openItem(id);
    else if (b.dataset.act === 'toggledone') { const c = state.cur; state.showDone.has(c) ? state.showDone.delete(c) : state.showDone.add(c); render(); }
    else if (b.dataset.act === 'cleardone') {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tryk igen for at slette de færdige'; return; }
      const ids = state.items.filter((i) => i.list_id === state.cur && i.done_at).map((i) => i.id);
      state.items = state.items.filter((i) => !ids.includes(i.id)); render();
      run(sb.from('todo_items').delete().in('id', ids), 'Ryddet');
    }
  });
  $('quick').addEventListener('submit', quickAdd);
  $('qText').addEventListener('input', renderQuickTarget);
  $('qWho').addEventListener('click', pickWho);
  $('qTarget').addEventListener('click', pickTarget);
  $('sheetBg').addEventListener('click', () => closeSheet());
  if (window.BronimoSheet) BronimoSheet.drag($('sheet'), () => closeSheet());
  $('toastUndo').addEventListener('click', () => { const f = undoFn; undoFn = null; $('toast').classList.remove('show'); if (f) f(); });
}

// ---------- Opstart og login ----------
function showAuth(msg) { $('auth').classList.remove('hidden'); $('app').classList.add('hidden'); $('authError').textContent = msg || ''; }
function showApp() { $('auth').classList.add('hidden'); $('app').classList.remove('hidden'); }

let booted = false;
async function boot() {
  if (booted) return; booted = true;
  const { data: name, error } = await sb.rpc('my_display_name');
  if (error || !name) { await sb.auth.signOut({ scope: 'local' }); booted = false; showAuth('Din konto har ikke adgang. Bed om at blive tilføjet.'); return; }
  state.me = name;
  showApp();
  if (window.BronimoPasskey) BronimoPasskey.offer(sb);
  if (window.BronimoSettings) BronimoSettings.init(sb);
  setTab('todo');
  try { await loadAll(); render(); } catch (e) { $('syncDot').classList.add('offline'); $('view').innerHTML = `<div class="empty"><b>⚠️</b>Kunne ikke hente listerne.<br><small>${esc(e.message)}</small></div>`; }
  const ch = sb.channel('todo');
  for (const t of ['todo_lists', 'todo_sections', 'todo_items', 'aarshjul_tasks', 'aarshjul_done']) ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, scheduleReload);
  ch.subscribe((s) => $('syncDot').classList.toggle('offline', s !== 'SUBSCRIBED'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleReload(); });
  setInterval(() => { if (!document.hidden && state.tab === 'todo') render(); }, 60 * 60 * 1000); // dato skifter
}

wire();
if (!window.supabase || typeof window.supabase.createClient !== 'function') {
  showAuth('Kunne ikke indlæse. Tjek internetforbindelsen og genindlæs siden.');
} else {
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { experimental: { passkey: true } } });
  sb.auth.onAuthStateChange((_e, session) => { if (session) setTimeout(boot, 0); else { booted = false; showAuth(); } });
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
