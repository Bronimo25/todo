// Lokal kopi og udbakke, så todo-appen åbner straks og virker uden net.
// Ændringer af opgaver lægges i udbakken, vises med det samme og sendes, når der er forbindelse.
(() => {
  'use strict';
  const CACHE = 'todo-cache'; const OUTBOX = 'todo-outbox';
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const matches = (row, m) => Object.keys(m).every((k) => row[k] === m[k]);

  // Lægger ventende ændringer oven på rækker fra serveren
  function overlay(rows, ops, table) {
    let out = rows;
    for (const o of ops) {
      if (o.table !== table) continue;
      if (o.op === 'insert') { if (!out.some((r) => matches(r, o.match))) out = [...out, { ...o.values }]; }
      else if (o.op === 'update') out = out.map((r) => (matches(r, o.match) ? { ...r, ...o.values } : r));
      else out = out.filter((r) => !matches(r, o.match));
    }
    return out;
  }
  // Ingen forbindelse, udløbet login eller en server, der er nede: prøv igen senere.
  const temporary = (r) => !r.status || r.status === 401 || r.status === 408 || r.status === 429 || r.status >= 500;

  // send(op) → { error, status }. onError(op, error) kaldes, når serveren afviser en ændring for alvor.
  function createOutbox({ send, onChange = () => {}, onError = () => {} }) {
    let uid = null; let ops = []; let busy = null; let sent = 0;
    const save = () => { write(OUTBOX, { uid, ops }); onChange(); };
    async function run() {
      while (ops.length) {
        const op = ops[0]; const owner = uid; let r;
        try { r = await send(op); } catch (e) { r = { error: e, status: 0 }; }
        if (uid !== owner) return false;
        if (r.error && temporary(r)) { onChange(); return false; }
        ops = ops.filter((o) => o !== op); sent++; save();
        if (r.error) onError(op, r.error);
      }
      return true;
    }
    return {
      // Udbakken hører til en bruger. En anden brugers ventende ændringer sendes ikke.
      open(id) { if (uid === id) return; uid = id; const s = read(OUTBOX); ops = s && s.uid === id && Array.isArray(s.ops) ? s.ops : []; onChange(); },
      push(op) { ops = [...ops, op]; save(); return this.flush(); },
      flush() { if (!busy) busy = run().finally(() => { busy = null; }); return busy; },
      apply: (rows, table) => overlay(rows, ops, table),
      get pending() { return ops.length; },
      get sent() { return sent; },
    };
  }

  const api = {
    overlay, createOutbox,
    cache: {
      read(uid) { const c = read(CACHE); return c && c.uid === uid ? c : null; },
      write(uid, data) { write(CACHE, { uid, ...data }); },
      clear() { try { localStorage.removeItem(CACHE); } catch { /* ingen adgang */ } },
    },
  };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.TodoStore = api;
})();
