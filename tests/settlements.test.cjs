const test = require('node:test');
const assert = require('node:assert/strict');
const {findSettlements} = require('../navcore.js');
const rows = require('../bg-settlements.json');

test('EKATTE towns and villages are searchable by Cyrillic and Latin names', () => {
  assert.equal(rows.length, 5256);
  for (const q of ['Абланица', 'Ablanitsa', 'с. Абланица']) {
    const matches = findSettlements(rows, q);
    assert.ok(matches.length >= 2);
    assert.equal(new Set(matches.map(r => r.sub)).size, matches.length);
    assert.ok(matches.every(r => r.main === 'с. Абланица'));
  }
  assert.equal(findSettlements(rows, 'град София')[0].main, 'гр. София');
  const sameMunicipality = findSettlements(rows, 'Лакатник').filter(r => r.raw === 'Лакатник');
  assert.equal(sameMunicipality.length, 2);
  assert.notEqual(sameMunicipality[0].sub, sameMunicipality[1].sub);
});
