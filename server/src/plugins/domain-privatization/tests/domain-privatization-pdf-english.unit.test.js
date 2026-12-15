// specs/reservations/domain-privatization.md rule 21 (Adrien, 2026-11-29) — the English devis PDF of a privatization translates the composer's
// document title, its property label and the default extra-bed label from the plugin's own English words (`documentTitleEn`, `propertyLabelEn`, line `labelEn`), never from a map in core; the French PDF is unchanged.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateDevisPdf } = require('../../../domains/devis/utils/devisPdf');
const { DISPLAY } = require('../pricing');
const placementRules = require('../placement');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

const COMPOSITION = {
  plugin: 'domain-privatization',
  lines: [
    { kind: 'property', propertyId: 1, label: 'Estiva', nights: 2, amount: 400, status: 'Occupé' },
    { kind: 'extraBed', propertyName: 'Estiva', label: placementRules.DEFAULT_BED_LABEL, labelEn: placementRules.DEFAULT_BED_LABEL_EN, nights: 2, amount: 40 },
    { kind: 'extraBed', propertyName: 'Estiva', label: 'Lit bébé', nights: 2, amount: 0 },
  ],
  subtotal: 440,
  display: DISPLAY,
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
  assert.equal(summary.tableTitle, DISPLAY.documentTitleEn);
  assert.equal(summary.propertyLabel, DISPLAY.propertyLabelEn);
  assert.match(summary.rows[1].desc, /^Extra bed \(Estiva\)/);
  assert.match(summary.rows[2].desc, /^Lit bébé \(Estiva\)/, 'a label the operator typed is never translated');
});

test('rule 21 — the French devis PDF keeps the composer\'s own wording', async () => {
  const summary = await summaryOf('fr');
  assert.equal(summary.tableTitle, DISPLAY.documentTitle);
  assert.equal(summary.propertyLabel, DISPLAY.propertyLabel);
  assert.match(summary.rows[1].desc, /^Couchage d’appoint \(Estiva\)/);
});


test('rule 21 — core prints the composer\'s own English words, whatever they are (no map in core)', async () => {
  const own = {
    plugin: 'domain-privatization',
    lines: [
      { kind: 'property', propertyId: 1, label: 'Estiva', nights: 2, amount: 400 },
      { kind: 'extraBed', propertyName: 'Estiva', label: 'Fr', labelEn: 'Z-en', nights: 2, amount: 40 },
    ],
    subtotal: 440,
    display: { ...DISPLAY, documentTitle: 'X', documentTitleEn: 'Y-en', propertyLabel: 'P', propertyLabelEn: 'Q-en' },
  };
  const events = [];
  const full = {
    id: 1, kind: 'devis', devisNumber: '2027-01-001', startDate: '2027-07-01', endDate: '2027-07-03', adults: 8, children: 0, babies: 0, // date-literal-ok — pure PDF builder
    totalPrice: 440, finalPrice: 440, touristTaxTotal: 0, client: { firstName: 'Jo', lastName: 'Ng' }, options: [], resources: [], nights: [],
    property: { id: 1, name: 'Estiva' }, pdfLanguage: 'en', __trace: (e) => events.push(e),
  };
  await generateDevisPdf(full, {}, { composition: own, finalPrice: 440, touristTaxTotal: 0 });
  assert.equal(events[0].tableTitle, 'Y-en');
  assert.equal(events[0].propertyLabel, 'Q-en');
  assert.match(events[0].rows[1].desc, /^Z-en \(Estiva\)/);
});

// A bed created through the UI is saved with a default label already filled in: the client's new-bed row (« Couchage d'appoint », straight
// apostrophe) and the addExtraBed suggestion. Saved, read back and composed again, it must still print « Extra bed » in an English PDF.
if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
  const { todayIso } = require('../../../shared/localDate');
  const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
  const plugin = require('../index');
  const { createModel } = require('../privatizationModel');
  const { EXTRA_BED_LABEL } = require('../placementView');

  const ID = 'domain-privatization';
  const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
  const RANGE = JSON.stringify([{ startDate: addDaysToIsoDate(todayIso(), -365), endDate: addDaysToIsoDate(todayIso(), 730) }]);

  const CLIENT_NEW_BED = "Couchage d'appoint";

  for (const [name, label] of [['the client new-bed row', CLIENT_NEW_BED], ['the addExtraBed suggestion', EXTRA_BED_LABEL], ['an empty label', '']]) {
    test(`rule 21 — a saved extra bed from ${name} is composed again and prints « Extra bed » in the English PDF`, async () => {
      const db = new Database(':memory:');
      db.exec(SCHEMA);
      db.prepare(`INSERT INTO properties (id, name, maxGuests, maxBabies, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, touristTaxMode,
        touristTaxPerDayPerPerson, touristTaxPercentage, depositPercent) VALUES (1, 'Estiva', 6, 1, 4, 20, 'per_stay', 'per_day_per_person', 1.5, 0, 50)`).run();
      db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges, minNights) VALUES (1, 1, 200, ?, 1)').run(RANGE);
      applyPluginSchema(db, ID);
      registry.configure({ isActive: (id) => id === ID, allows: () => true });
      plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
      try {
        const [start, end] = [addDaysToIsoDate(todayIso(), 60), addDaysToIsoDate(todayIso(), 62)];
        const model = createModel(db);
        db.pragma('foreign_keys = OFF');
        model.replace(db, 900, { parts: [{ propertyId: 1, occupied: true, adults: 3, children: 0, babies: 0, price: 400, touristTax: 0, nights: [] }], extraBeds: [{ propertyId: 1, label, beds: 2, adults: 2, children: 0, pricePerPersonNight: 10 }] });
        const quote = calculateReservationQuote({
          startDate: start, endDate: end, checkInTime: '16:00', checkOutTime: '10:00', adults: 5, children: 0, babies: 0, selectedOptions: [], customOptions: [],
          selectedResources: [], discountPercent: 0, customPrice: '', kind: 'devis', propertyId: 1, db, bookingId: 900,
        });
        const events = [];
        const full = {
          id: 1, kind: 'devis', devisNumber: '2027-01-001', startDate: start, endDate: end, adults: 5, children: 0, babies: 0,
          totalPrice: quote.totalPrice, finalPrice: quote.totalPrice, touristTaxTotal: 0, client: { firstName: 'Jo', lastName: 'Ng' }, options: [], resources: [], nights: [],
          property: { id: 1, name: 'Estiva' }, pdfLanguage: 'en', __trace: (e) => events.push(e),
        };
        await generateDevisPdf(full, {}, { composition: quote.composition, finalPrice: quote.totalPrice, touristTaxTotal: 0 });
        assert.ok(events[0].rows.some((r) => /^Extra bed \(Estiva\)/.test(r.desc)), JSON.stringify(events[0].rows.map((r) => r.desc)));
      } finally { registry.discard(ID); registry.reset(); }
    });
  }
}
