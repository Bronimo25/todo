// Udbakken: ændringer uden net må hverken gå tabt eller blive sendt i forkert rækkefølge.
const test = require('node:test');
const assert = require('node:assert/strict');
const mem = new Map();
global.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
const { overlay, createOutbox } = require('../store.js');
const upd = (id, values) => ({ table: 'todo_items', op: 'update', match: { id }, values });
test.beforeEach(() => mem.clear());

test('overlay lægger ventende ændringer oven på serverens rækker', () => {
  const rows = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }];
  const ops = [upd('a', { title: 'A2' }), { table: 'todo_items', op: 'delete', match: { id: 'b' } }, { table: 'todo_items', op: 'insert', match: { id: 'c' }, values: { id: 'c', title: 'C' } }, { table: 'andet', op: 'delete', match: { id: 'a' } }];
  assert.deepEqual(overlay(rows, ops, 'todo_items'), [{ id: 'a', title: 'A2' }, { id: 'c', title: 'C' }]);
});
test('uden net bliver ændringer liggende, overlever genstart og sendes i rækkefølge', async () => {
  let net = false; const got = [];
  const send = async (o) => { if (!net) return { error: { message: 'Failed to fetch' }, status: 0 }; got.push(o.values.title); return { error: null, status: 204 }; };
  const a = createOutbox({ send }); a.open('u'); await a.push(upd('a', { title: '1' })); await a.push(upd('a', { title: '2' }));
  assert.equal(a.pending, 2);
  const b = createOutbox({ send }); b.open('u'); assert.equal(b.pending, 2);
  net = true; assert.equal(await b.flush(), true); assert.deepEqual(got, ['1', '2']); assert.equal(b.pending, 0);
});
test('en afvist ændring fjernes og meldes, og resten sendes', async () => {
  const bad = []; const send = async (o) => (o.values.title === 'x' ? { error: { message: 'nej' }, status: 400 } : { error: null, status: 204 });
  const a = createOutbox({ send, onError: (o, e) => bad.push(e.message) }); a.open('u');
  await Promise.all([a.push(upd('a', { title: 'x' })), a.push(upd('a', { title: 'y' }))]);
  assert.deepEqual([bad, a.pending], [['nej'], 0]);
});
test('en anden brugers udbakke sendes ikke', async () => {
  const send = async () => ({ error: {}, status: 0 });
  const a = createOutbox({ send }); a.open('u1'); await a.push(upd('a', {}));
  const b = createOutbox({ send }); b.open('u2'); assert.equal(b.pending, 0);
});
