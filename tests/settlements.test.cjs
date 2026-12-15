const test = require('node:test');
const assert = require('node:assert/strict');
const {findSettlements} = require('../navcore.js');
const rows = require('../bg-settlements.json');

test('EKATTE towns and villages are searchable by Cyrillic and Latin names', () => {
  assert.equal(rows.length, 5256);
  for (const q of ['Абланица', 'Ablanitsa', 'с. Абланица']) {
    const matches = findSettlements(rows, q).filter(r => r.raw === 'Абланица');
    assert.ok(matches.length >= 2);
    assert.equal(new Set(matches.map(r => r.sub)).size, matches.length);
    assert.ok(matches.every(r => r.main === 'с. Абланица'));
  }
  assert.equal(findSettlements(rows, 'град София')[0].main, 'гр. София');
  const sameMunicipality = findSettlements(rows, 'Лакатник').filter(r => r.raw === 'Лакатник');
  assert.equal(sameMunicipality.length, 2);
  assert.notEqual(sameMunicipality[0].sub, sameMunicipality[1].sub);
});

test('a fragment anywhere in the name returns every matching settlement', () => {
  for (const q of ['баня', 'град', 'banya']) {
    const expected = rows.filter(r => [r[0], r[1]].some(name => name.toLowerCase().includes(q)));
    const results = findSettlements(rows, q);
    assert.deepEqual(results.map(r => r.p.join()).sort(), expected.map(r => r.slice(5, 7).join()).sort());
  }
  assert.ok(findSettlements(rows, 'град').length > 15);
  assert.equal(findSettlements(rows, 'баня')[0].raw, 'Баня');
  assert.ok(findSettlements(rows, 'баня').some(r => r.raw === 'Долна баня'));
});
