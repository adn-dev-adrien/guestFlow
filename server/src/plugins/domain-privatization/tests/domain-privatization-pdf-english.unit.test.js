// specs/reservations/domain-privatization.md rule 21 (Adrien, 2026-11-29) — the English devis PDF of a privatization translates the composer's
// document title, its property label and the default extra-bed label; the French PDF is unchanged.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateDevisPdf } = require('../../../utils/devisPdf');
const { labels } = require('../../../utils/devisPdfLabels');

const COMPOSITION = {
  plugin: 'domain-privatization',
  lines: [
    { kind: 'property', propertyId: 1, label: 'Estiva', nights: 2, amount: 400, status: 'Occupé' },
    { kind: 'extraBed', propertyName: 'Estiva', label: 'Couchage d’appoint', nights: 2, amount: 40 },
  ],
  subtotal: 440,
  display: { propertyLabel: 'Domaine entier', stayName: 'le domaine', documentTitle: 'Privatisation du domaine' },
};

async function summaryOf(pdfLanguage) {
  const events = [];
  const full = {
    id: 1, kind: 'devis', devisNumber: '2027-01-001', startDate: '2027-07-01', endDate: '2027-07-03', adults: 8, children: 0, babies: 0, // date-literal-ok — pure PDF builder
    totalPrice: 440, finalPrice: 440, touristTaxTotal: 0, client: { firstName: 'Jo', lastName: 'Ng' }, options: [], resources: [], nights: [],
    property: { id: 1, name: 'Estiva' }, pdfLanguage, __trace: (e) => events.push(e),
  };
  await generateDevisPdf(full, {}, { composition: COMPOSITION, finalPrice: 440, touristTaxTotal: 0 });
  return events[0];
}

test('rule 21 — an English devis PDF of a privatization prints the translated title, property label and extra-bed label', async () => {
  const summary = await summaryOf('en');
  assert.equal(summary.tableTitle, labels('en').composed('Privatisation du domaine'));
  assert.notEqual(summary.tableTitle, 'Privatisation du domaine');
  assert.equal(summary.propertyLabel, 'Entire estate');
  assert.match(summary.rows[1].desc, /^Extra bed \(Estiva\)/);
});

test('rule 21 — the French devis PDF keeps the composer\'s own wording', async () => {
  const summary = await summaryOf('fr');
  assert.equal(summary.tableTitle, 'Privatisation du domaine');
  assert.equal(summary.propertyLabel, 'Domaine entier');
  assert.match(summary.rows[1].desc, /^Couchage d’appoint \(Estiva\)/);
});
