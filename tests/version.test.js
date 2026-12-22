// Alle filer i index.html skal være i service workerens liste med samme version, ellers mangler de uden net.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
test('index.html og sw.js passer sammen', () => {
  const sw = read('sw.js'); const version = sw.match(/VERSION = '([^']+)'/)[1];
  const files = [...read('index.html').matchAll(/(?:src|href)="((?!https?:|icons|manifest)[^"]+\.(?:js|css)(?:\?v=[^"]*)?)"/g)].map((m) => m[1]);
  assert.ok(files.length >= 8);
  for (const f of files) {
    const [name, v] = f.split('?v=');
    assert.ok(fs.existsSync(path.join(__dirname, '..', name)), `${name} findes ikke`);
    if (v) { assert.equal(v, version, name); assert.ok(sw.includes(`v('${name}')`), `${name} mangler i sw.js`); } else assert.ok(sw.includes(`./${name}`), `${name} mangler i sw.js`);
  }
});
