// specs/platforms/airbnb-scheduled-messages.md rule 13 (platforms-5) — a template change that makes a copied message out of date
// is one line in the home's « À traiter »; a message never copied, or copied and unchanged, asks nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const sm = require('../scheduledMessages');
const { summarizeStaleMessages } = require('../attention');

function fixture(text) {
  const db = new Database(':memory:');
  sm.copyMigrations[0].up(db);
  const state = { text };
  const deps = {
    properties: () => [{ id: 1, name: 'Gîte' }, { id: 2, name: 'Moulin' }],
    render: () => ({ ok: true, text: state.text, leftOut: [] }),
    link: null,
    copies: sm.copiesTable(db),
  };
  const copy = (propertyId, key) => sm.markCopied({ propertyId, key, textHash: sm.build(deps).properties.find((p) => p.propertyId === propertyId).messages.find((m) => m.key === key).textHash, ...deps });
  return { deps, state, copy };
}

test('nothing is counted before a first copy, nor while the copied text is unchanged', () => {
  const { deps, copy } = fixture('Bonjour');
  assert.equal(sm.staleMessages(deps).count, 0);
  assert.equal(summarizeStaleMessages(sm.staleMessages(deps)), null);
  assert.equal(copy(1, 'j2').ok, true);
  assert.equal(sm.staleMessages(deps).count, 0);
});

test('a changed template counts each copied message of each property, and the line names them', () => {
  const { deps, state, copy } = fixture('Bonjour');
  copy(1, 'j2'); copy(1, 'j7'); copy(2, 'j2');
  state.text = 'Bonjour, nouveau texte';
  const stale = sm.staleMessages(deps);
  assert.equal(stale.count, 3);
  assert.deepEqual(stale.properties.map((p) => [p.name, p.titles]), [['Gîte', ['J-7', 'J-2']], ['Moulin', ['J-2']]]);
  assert.deepEqual(summarizeStaleMessages(stale), { count: 3, title: 'Messages Airbnb à recopier : 3', detail: 'Gîte : J-7, J-2 · Moulin : J-2', severity: 'todo' });
  copy(1, 'j2'); copy(1, 'j7'); copy(2, 'j2');
  assert.equal(sm.staleMessages(deps).count, 0, 'recopying clears the line');
});
