// specs/reservations/composed-stay-solo-parity.md rule 11 — the devis PDF row of a composed stay's early arrival / late departure prints each property's own amount,
// never a « (N h suppl.) » suffix read from the lead property's default times; a one-property stay keeps its suffix.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateDevisPdf } = require('../../../domains/devis/utils/devisPdf');
const { DISPLAY } = require('../pricing');

const COMPOSITION = {
  plugin: 'domain-privatization',
  lines: [
    { kind: 'property', propertyId: 1, label: 'Granja', nights: 2, amount: 400, status: 'Occupé' },
    { kind: 'property', propertyId: 2, label: 'Estiva', nights: 2, amount: 300, status: 'Occupé' },
  ],
  subtotal: 700,
  display: DISPLAY,
};
const PER_PROPERTY = [{ propertyId: 1, propertyName: 'Granja', amount: 111.33 }, { propertyId: 2, propertyName: 'Estiva', amount: 59.67 }];
const LINE = (extra = {}) => ({
  optionId: 40, title: 'Arrivée anticipée', titleEn: 'Early arrival', autoOptionType: 'early_check_in', quantity: 1, billedUnits: 1, unitPrice: 171, totalPrice: 171, priceType: 'per_stay', ...extra,
});

async function earlyRow(pdfLanguage, { composed = true } = {}) {
  const events = [];
  const full = {
    id: 1, kind: 'devis', devisNumber: '2027-01-001', startDate: '2027-07-01', endDate: '2027-07-03', adults: 8, children: 0, babies: 0, checkInTime: '12:00', // date-literal-ok — pure PDF builder
    totalPrice: 871, finalPrice: 871, touristTaxTotal: 0, client: { firstName: 'Jo', lastName: 'Ng' }, options: [LINE()], resources: [], nights: [],
    property: { id: 1, name: 'Granja', checkInTime: '15:00' }, pdfLanguage, __trace: (e) => events.push(e),
  };
  const quote = { finalPrice: 871, touristTaxTotal: 0, optionLines: [LINE(composed ? { perProperty: PER_PROPERTY } : {})], ...(composed ? { composition: COMPOSITION } : {}) };
  await generateDevisPdf(full, {}, quote);
  return events[0].rows.find((row) => /Arrivée anticipée|Early arrival/.test(row.desc)).desc;
}

test('rule 11 — FR: the early arrival names each property\'s own amount and no single « suppl. » suffix', async () => {
  const desc = await earlyRow('fr');
  assert.match(desc, /^Arrivée anticipée — Granja 111,33\s€ · Estiva 59,67\s€/);
  assert.doesNotMatch(desc, /suppl\./);
});

test('rule 11 — EN: the same row in English', async () => {
  const desc = await earlyRow('en');
  assert.match(desc, /^Early arrival — Granja .*111[.,]33.* · Estiva .*59[.,]67/);
  assert.doesNotMatch(desc, /extra\)/);
});

test('a one-property stay keeps its « (N h suppl.) » suffix', async () => {
  assert.match(await earlyRow('fr', { composed: false }), /^Arrivée anticipée \(3h suppl\.\)/);
});
