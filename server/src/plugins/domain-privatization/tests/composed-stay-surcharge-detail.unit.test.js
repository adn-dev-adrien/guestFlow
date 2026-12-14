// specs/reservations/composed-stay-solo-parity.md rules 5bis, 5ter, 5quater — the extra-guest surcharge of a composed fiche reads like a one-property devis's, one row per
// property (caption from the server, no « dont X € pers. sup. » on the property's line), printed in the PDF in French and English, offered per property (stored in
// `privatization_properties.extraGuestSurchargeOffered`, idempotent migration).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { generateDevisPdf } = require('../../../domains/devis/utils/devisPdf');
  const { compositionRows } = require('../../../domains/devis/utils/devisPdf').__test;
  const { MIGRATIONS } = require('../migrations');

  test.afterEach(fx.unregister);

  function seed() {
    const db = fx.seed();
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 4, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night' WHERE id = ?").run(fx.GRANJA);
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 15, extraGuestPriceUnit = 'per_night' WHERE id = ?").run(fx.AVENTURA);
    db.prepare('UPDATE pricing_rules SET extraGuestTiers = ? WHERE propertyId = ?').run(JSON.stringify([{ fromNight: 1, price: 15 }, { fromNight: 2, price: 8 }]), fx.AVENTURA);
    return db;
  }
  const estate = (granja, aventura, offered = {}) => ({
    plugin: fx.ID,
    mode: 'privatization',
    properties: [
      { propertyId: fx.GRANJA, occupied: true, adults: granja, ...(offered.granja ? { extraGuestSurchargeOffered: true } : {}) },
      { propertyId: fx.AVENTURA, occupied: true, adults: aventura, ...(offered.aventura ? { extraGuestSurchargeOffered: true } : {}) },
    ],
    extraBeds: [],
  });

  test('rule 5bis — the property line carries its nights only, the surcharge is a row of its own with the one-property caption', () => {
    const db = seed();
    fx.register(db);
    const quote = fx.quoteOf(db, estate(5, 4), { adults: 9 });
    const lines = quote.composition.lines;
    assert.deepEqual(lines.map((l) => [l.kind, l.propertyName || l.label]), [
      ['property', 'La Granja'], ['extraGuests', 'La Granja'], ['property', 'Aventura'], ['extraGuests', 'Aventura'],
    ].map(([kind, name]) => [kind, name]));
    const [granjaLine, granja, , aventura] = lines;
    assert.doesNotMatch(granjaLine.detail, /pers\. sup/);
    assert.equal(granjaLine.amount, 300);
    const plain = (text) => text.replace(/\s/g, ' ');
    assert.deepEqual([granja.label, plain(granja.detail), granja.amount, granja.count, granja.offered], [
      'Surcoût voyageurs — La Granja', '1 pers. au-delà de 4 incluses × 25,00 €/nuit × 3 nuits', 75, 1, false,
    ]);
    assert.equal(plain(aventura.detail), '2 pers. au-delà de 2 incluses — 15,00 € la 1ʳᵉ nuit, puis 8,00 €/nuit');
    assert.equal(aventura.amount, 2 * (15 + 8 + 8));
    assert.equal(quote.composition.subtotal, 300 + 75 + 300 + 62);
  });

  test('rule 5bis — nobody above the included count: no surcharge row', () => {
    const db = seed();
    fx.register(db);
    const quote = fx.quoteOf(db, estate(4, 2), { adults: 6 });
    assert.equal(quote.composition.lines.filter((l) => l.kind === 'extraGuests').length, 0);
  });

  test('rule 5quater — an offered surcharge stays on its row, struck, and bills nothing', () => {
    const db = seed();
    fx.register(db);
    const quote = fx.quoteOf(db, estate(5, 4, { granja: true }), { adults: 9 });
    const granja = quote.composition.lines.find((l) => l.kind === 'extraGuests' && l.propertyId === fx.GRANJA);
    assert.deepEqual([granja.offered, granja.amount], [true, 75], 'the real amount stays visible');
    assert.equal(quote.composition.subtotal, 300 + 300 + 62, 'only the Aventura surcharge is billed');
    assert.equal(quote.composition.accommodationTotal, 300 + 300 + 62);
    const other = quote.composition.lines.find((l) => l.kind === 'extraGuests' && l.propertyId === fx.AVENTURA);
    assert.equal(other.offered, false, 'offered property by property');
  });

  test('rule 5quater — the migration is idempotent and existing rows read 0', () => {
    const db = seed();
    const migration = MIGRATIONS.find((m) => m.name === 'extra_guest_surcharge_offered_v1');
    assert.ok(migration);
    db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Jo', 'Ng')").run();
    db.prepare("INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, kind) VALUES (1, ?, 1, ?, ?, 'devis')").run(fx.GRANJA, fx.D0, fx.D3);
    db.prepare('INSERT INTO privatization_properties (reservationId, propertyId) VALUES (1, ?)').run(fx.GRANJA);
    migration.up(db);
    migration.up(db);
    assert.equal(db.prepare('SELECT extraGuestSurchargeOffered AS v FROM privatization_properties').get().v, 0);
    assert.equal(db.prepare('PRAGMA table_info(privatization_properties)').all().filter((c) => c.name === 'extraGuestSurchargeOffered').length, 1);
  });

  const COMPOSITION = {
    plugin: 'domain-privatization',
    lines: [
      { kind: 'property', propertyId: 1, label: 'Granja', detail: '2 nuits', nights: 2, amount: 400, status: 'Occupé' },
      { kind: 'extraGuests', propertyId: 1, propertyName: 'Granja', label: 'Surcoût voyageurs — Granja', count: 3, nights: 2, amount: 50, offered: false },
      { kind: 'property', propertyId: 2, label: 'Estiva', detail: '2 nuits', nights: 2, amount: 300, status: 'Occupé' },
      { kind: 'extraGuests', propertyId: 2, propertyName: 'Estiva', label: 'Surcoût voyageurs — Estiva', count: 2, nights: 2, amount: 69, offered: true },
    ],
    subtotal: 750,
    display: { propertyLabel: 'Domaine entier', documentTitle: 'Privatisation du domaine', propertyLabelEn: 'Entire estate', documentTitleEn: 'Estate privatization' },
  };

  test('rule 5ter — the PDF rows: « Surcoût voyageurs (N pers. au-delà du tarif de base) — Property », quantity N, French and English', () => {
    const fr = compositionRows(COMPOSITION, 'fr').filter((r) => !r.offered);
    assert.equal(fr[1].desc, 'Surcoût voyageurs (3 pers. au-delà du tarif de base) — Granja');
    assert.deepEqual([fr[1].qty, fr[1].amount], [3, 50]);
    const en = compositionRows(COMPOSITION, 'en');
    assert.equal(en[1].desc, 'Extra-guest supplement (3 guests above the base rate) — Granja');
    assert.equal(en[3].offered, true);
  });

  async function summaryOf(pdfLanguage, extra = {}) {
    const events = [];
    const full = {
      id: 1, kind: 'devis', devisNumber: '2027-01-001', startDate: fx.D0, endDate: fx.D3, adults: 8, children: 0, babies: 0,
      totalPrice: 750, finalPrice: 750, touristTaxTotal: 0, client: { firstName: 'Jo', lastName: 'Ng' }, options: [], resources: [], nights: [],
      property: { id: 1, name: 'Granja' }, pdfLanguage, __trace: (e) => events.push(e), ...extra,
    };
    await generateDevisPdf(full, {}, { composition: COMPOSITION, finalPrice: 750, touristTaxTotal: 0 });
    return events[0];
  }

  test('rule 5ter — the printed rows follow each property row, an offered surcharge leaves the rows for the « Offert » block', async () => {
    const summary = await summaryOf('fr');
    const descs = summary.rows.map((r) => r.desc);
    assert.ok(descs.some((d) => d === 'Surcoût voyageurs (3 pers. au-delà du tarif de base) — Granja'), JSON.stringify(descs));
    assert.ok(!summary.rows.some((r) => r.amount === 69), 'the offered surcharge is not a billed row');
    assert.ok(summary.rows.some((r) => r.amount === 0 && r.desc.includes('— Estiva')), 'it is named in the « Offert » group');
    const english = await summaryOf('en');
    assert.ok(english.rows.some((r) => r.desc === 'Extra-guest supplement (3 guests above the base rate) — Granja'));
  });

  test('rule 5ter (amended 2026-12-09) — a discount takes nothing off the surcharge rows: drawn whole, no badge, like on a one-property devis', async () => {
    const summary = await summaryOf('fr', { discountPercent: 10, totalPrice: 675, finalPrice: 675 });
    const row = summary.rows.find((r) => r.desc.startsWith('Surcoût voyageurs'));
    assert.equal(row.amount, 50);
    assert.ok(!row.originalTtc, JSON.stringify(row));
  });

  test('rule 5quater — the offered flag is stored with the part and comes back in the fiche payload', () => {
    const db = seed();
    fx.register(db);
    const quote = fx.quoteOf(db, estate(5, 4, { granja: true }), { adults: 9 });
    const part = quote.composition && require('../pricing').detailOf(quote.composition);
    assert.equal(part.parts.find((p) => p.propertyId === fx.GRANJA).extraGuestSurchargeOffered, true);
    assert.equal(part.parts.find((p) => p.propertyId === fx.AVENTURA).extraGuestSurchargeOffered, false);
    db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Jo', 'Ng')").run();
    db.prepare("INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, kind) VALUES (1, ?, 1, ?, ?, 'devis')").run(fx.GRANJA, fx.D0, fx.D3);
    const model = require('../privatizationModel').createModel(db);
    model.replace(db, 1, { parts: part.parts, extraBeds: [] });
    assert.deepEqual(model.stored(1).properties.map((p) => [p.propertyId, p.extraGuestSurchargeOffered]), [[fx.GRANJA, true], [fx.AVENTURA, false]]);
    db.prepare("INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, kind) VALUES (2, ?, 1, ?, ?, 'reservation')").run(fx.GRANJA, fx.D0, fx.D3);
    model.carry(1, 2);
    assert.equal(model.stored(2).properties[0].extraGuestSurchargeOffered, true, 'a conversion carries the flag');
  });
}
