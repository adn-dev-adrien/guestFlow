// specs/site/site-outside-resource-booking.md rule 36 (reading of 2026-11-28, loop r1 R9) — the settings payload carries the whole sentence of each listed row:
// « Retirer pour enregistrer. » only on a row whose save the server refuses, and a row whose article is gone from the catalogue is named « Article supprimé ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const suggested = require('../domains/emails/utils/suggestedArticles');
const model = require('../domains/emails/models/suggestedArticlesModel');
const sales = require('../domains/payments/models/standaloneSalesModel');

const option = (title, price, { priceType = 'per_stay', sellable = 1, archived = false } = {}) => Number(db.prepare('INSERT INTO options (title, price, priceType, sellableExternally, vatClass, archivedAt) VALUES (?, ?, ?, ?, ?, ?)')
  // date-literal-ok: an archive stamp nothing compares with today.
  .run(title, price, priceType, sellable, 'drinks', archived ? '2026-11-01 10:00:00' : null).lastInsertRowid);
sales.setExternalRate('drinks', 20);
const beer = option('Bière locale', 6.5);
const towels = option('Torchon', 5, { priceType: 'per_person' });
const cider = option('Cidre', 4, { archived: true });
const propertyId = Number(db.prepare("INSERT INTO properties (name, maxGuests) VALUES ('Gîte', 4)").run().lastInsertRowid);
const bath = Number(db.prepare("INSERT INTO resources (name, quantity, price, priceType, showsPlanningCard) VALUES ('Bain', 1, 30, 'per_hour', 1)").run().lastInsertRowid);

registry.configure({ isActive: () => true, allows: () => true });
createContext('hourly-resources', {}).suggestionContexts({ kind: 'resource', label: 'Ressources à l’heure', list: () => [{ id: bath, label: 'Bain' }] });

const ref = (id) => `option:${id}`;
const rowsOf = (kind, id) => suggested.settingsView().kinds.find((k) => k.kind === kind).contexts.find((c) => String(c.id) === String(id)).articles;
const byRef = (rows) => Object.fromEntries(rows.map((r) => [r.articleRef, r]));
const REMOVE = 'Retirer pour enregistrer.';
const NEEDS_STAY = 'Le prix « par personne » a besoin d’un séjour : il ne se vend pas seul.';

test('rule 36 — an archived article in a resource list says it is not offered, with no « Retirer pour enregistrer. »: the save accepts it', () => {
  model.replace('resource', bath, [ref(beer), ref(cider)]);
  const rows = byRef(rowsOf('resource', bath));
  assert.equal(rows[ref(beer)].reason, null);
  assert.equal(rows[ref(cider)].reason, 'Prix introuvable : l’article n’est pas proposé.');
  assert.equal(rows[ref(cider)].reason.includes(REMOVE), false);
  assert.equal(suggested.save('resource', bath, [ref(beer), ref(cider)]).status, 200, 'the sentence matches what the save does');
});

test('rule 36 — the same archived article in a property list: no suffix either, and the save accepts it', () => {
  model.replace('property', propertyId, [ref(cider)]);
  assert.equal(byRef(rowsOf('property', propertyId))[ref(cider)].reason.includes(REMOVE), false);
  assert.equal(suggested.save('property', propertyId, [ref(cider)]).status, 200);
});

test('rule 36 — an article the engine refuses outside a stay carries its reason AND the suffix, as the save\'s sentence does', () => {
  model.replace('resource', bath, [ref(towels)]);
  const row = rowsOf('resource', bath)[0];
  assert.equal(row.reason, `${NEEDS_STAY} ${REMOVE}`);
  assert.equal(suggested.save('resource', bath, [ref(towels)]).body.error, row.reason);
});

test('rule 36 — a listed article that no longer exists is named « Article supprimé » (never its raw reference) and must be removed to save', () => {
  model.replace('property', propertyId, ['resource:424242']);
  const [row] = rowsOf('property', propertyId);
  assert.equal(row.label, 'Article supprimé');
  assert.equal(row.reason, `L’article n’existe plus dans le catalogue. ${REMOVE}`);
  assert.equal(suggested.save('property', propertyId, ['resource:424242']).status, 400);
});
