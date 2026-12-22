// Datoer, gentagelse og smart skrivning. Kør: cd tests && node --test
process.env.TZ = 'Europe/Copenhagen';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../todo-logic.js');

test.beforeEach((t) => t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T10:00:00+01:00') })); // en tirsdag

const ctx = { people: ['Rune', 'Lærke', 'Filippa', 'William'], listId: 'h', lists: [{ id: 'h', name: 'Huset' }, { id: 'j', name: 'Jul' }], sections: [{ id: 'k', list_id: 'h', name: 'Køkken' }, { id: 'x', list_id: 'j', name: 'Gaver' }] };
const p = (s) => T.parse(s, ctx);
const cases = [
  // tekst, titel, dato, gentagelse, antal
  ['Ring til VVS i morgen', 'Ring til VVS', '2026-12-23'],
  ['Køb 1/2 l fløde', 'Køb 1/2 l fløde', null],
  ['Køb 3/4 tomme rør', 'Køb 3/4 tomme rør', null],
  ['Møde 1/2', 'Møde', '2027-02-01'],
  ['Køb juletræ 23/12', 'Køb juletræ', '2026-12-23'],
  ['Forny pas 19/12', 'Forny pas', '2027-12-19'],
  ['Møde d. 19.1', 'Møde', '2027-01-19'],
  ['Køb 1.5 l mælk', 'Køb 1.5 l mælk', null],
  ['Møde 31/2', 'Møde 31/2', null],
  ['Fest 29/2', 'Fest', '2028-02-29'],
  ['Send mail inden fredag', 'Send mail', '2026-12-25'],
  ['Aflever bog fre', 'Aflever bog', '2026-12-25'],
  ['Spørg hvad man skal', 'Spørg hvad man skal', null],
  ['Køb gave til søn', 'Køb gave til søn', null],
  ['Vask bil fredag kl. 14', 'Vask bil kl. 14', '2026-12-25'],
  ['Husk mad til fredag aften', 'Husk mad (aften)', '2026-12-25'],
  ['Ring til mor i aften', 'Ring til mor (aften)', '2026-12-22'],
  ['Ring i morgen tidlig', 'Ring (tidlig)', '2026-12-23'],
  ['Læs Weekendavisen i weekenden', 'Læs Weekendavisen', '2026-12-26'],
  ['Tøm postkasse i næste uge', 'Tøm postkasse', '2026-12-28'],
  ['Køb billet til den 5. januar', 'Køb billet', '2027-01-05'],
  ['Forny pas om et halvt år', 'Forny pas', '2027-06-22'],
  ['Betal regning den 1.', 'Betal regning', '2027-01-01'],
  ['Betal regning d. 1. hver måned', 'Betal regning', '2027-01-01', 'monthly', 1],
  ['Tøm filter hver 14. dag', 'Tøm filter', '2026-12-22', 'daily', 14],
  ['Vand planter hver 3 dage', 'Vand planter', '2026-12-22', 'daily', 3],
  ['Skift filter hver 3. måned', 'Skift filter', '2026-12-22', 'monthly', 3],
  ['Rengør hver anden uge', 'Rengør', '2026-12-22', 'weekly', 2],
  ['Vask op dagligt', 'Vask op', '2026-12-22', 'daily', 1],
  ['Støvsug hver mandag', 'Støvsug', '2026-12-28', 'weekly', 1],
  ['I dag', 'I dag', null],
];
for (const [text, title, due, repeat = null, every = 1] of cases) {
  test(`"${text}"`, () => { const r = p(text); assert.deepEqual([r.title, r.due, r.repeat, r.every], [title, due, repeat, every]); });
}

test('kendte navne og sektioner bruges, ukendte bliver stående', () => {
  let r = p('Ring til VVS @rune #køk'); assert.deepEqual([r.title, r.assignee, r.sectionId], ['Ring til VVS', 'Rune', 'k']);
  r = p('Skriv til @Mormor om gaver'); assert.deepEqual([r.title, r.assignee], ['Skriv til @Mormor om gaver', undefined]);
  r = p('Køb pære #E27'); assert.equal(r.title, 'Køb pære #E27');
  r = p('Pak ind #jul @fælles'); assert.deepEqual([r.title, r.listId, r.assignee], ['Pak ind', 'j', null]);
});
test('flere ugedage giver en dato pr. dag', () => {
  const r = p('Støvsug hver mandag og torsdag'); assert.deepEqual([r.title, r.dues, r.repeat], ['Støvsug', ['2026-12-24', '2026-12-28'], 'weekly']);
});

const next = (due, repeat, repeat_every = 1, more = {}) => T.nextDue({ due, repeat, repeat_every, ...more });
test('en forsinket gentagelse holder ugedag, dato og rytme', () => {
  assert.equal(next('2026-12-14', 'weekly'), '2026-12-28');
  assert.equal(next('2026-12-07', 'weekly', 2), '2027-01-04');
  assert.equal(next('2026-11-01', 'monthly'), '2027-01-01');
  assert.equal(next('2025-12-01', 'yearly'), '2027-12-01');
  assert.equal(next('2026-12-10', 'daily'), '2026-12-23');
});
test('klares den før tid, rykker den stadig én gang', () => assert.equal(next('2026-12-28', 'weekly'), '2027-01-04'));
test('den 31. kommer tilbage efter en kort måned', () => {
  const a = { due: '2027-01-31', repeat: 'monthly', repeat_every: 1, repeat_day: null };
  Object.assign(a, T.repeatPatch(a)); assert.deepEqual([a.due, a.repeat_day], ['2027-02-28', 31]);
  Object.assign(a, T.repeatPatch(a)); assert.equal(a.due, '2027-03-31');
});
test('repeat_day skrives kun, når databasen har kolonnen', () => assert.deepEqual(T.repeatPatch({ due: '2026-12-22', repeat: 'daily' }), { due: '2026-12-23' }));

test('grupper efter dato', () => {
  const g = (d) => T.bucket(d);
  assert.deepEqual([null, '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-27', '2026-12-28', '2027-01-03', '2027-01-04'].map(g), ['none', 'late', 'today', 'tomorrow', 'week', 'next', 'next', 'later']);
});
