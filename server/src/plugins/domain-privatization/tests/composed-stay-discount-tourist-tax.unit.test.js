// specs/reservations/composed-stay-solo-parity.md rule 13 + specs/devis/devis-discount-line.md rule 19 (loop Dec r2 privatization-6 = finance-devis-12, Adrien 2026-12-09):
// the stay discount lowers a composed stay's PERCENTAGE tourist tax exactly like it lowers each property's own fiche — by the nights' part only, the extra-guest
// surcharge never discounted. The stored tax, the per-property rows and the saved parts follow.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
  const { detailOf, negotiatedShares } = require('../pricing');

  test.afterEach(fx.unregister);

  const seedPercentage = (mode) => {
    const db = fx.seed();
    db.prepare("UPDATE properties SET basePriceIncludedGuests = 3, extraGuestPrice = 25, extraGuestPriceUnit = 'per_night', touristTaxMode = ?, touristTaxPerDayPerPerson = 1.1, touristTaxPercentage = 5, defaultCheckIn='16:00', defaultCheckOut='10:00'").run(mode);
    fx.register(db);
    return db;
  };
  const comp = (mode) => ({ plugin: fx.ID, mode, properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: true, adults: 4 }], extraBeds: [] });
  const cents = (euros) => Math.round(euros * 100);

  const EXPECTED = [
    { sd: null, tax: 27.33 },
    { sd: { mode: 'percent', value: 50 }, tax: 13.59 },
    // 150 € off 825: the nights' part is 150 x 600 / 825 = 109,09 (the 225 € of surcharge keep their share), spread over the two properties' nights.
    { sd: { mode: 'amount', value: 150 }, tax: 22.26 },
  ];
  for (const mode of ['multi', 'privatization']) {
    for (const { sd, tax } of EXPECTED) {
      test(`rule 13 — ${mode}, stay discount ${JSON.stringify(sd)}: the percentage tax is ${tax} (the nights' part only)`, () => {
        const db = seedPercentage('percentage_accommodation');
        const extra = sd ? { stayDiscount: sd } : {};
        const quote = fx.quoteOf(db, comp(mode), { adults: 9, kind: 'reservation', ...extra });
        assert.equal(quote.touristTaxTotal, tax, 'stored tax');
        assert.equal(quote.composition.touristTax.total, tax, 'the card');
        assert.equal(cents(quote.composition.touristTax.perProperty.reduce((sum, r) => sum + r.share, 0)), cents(tax), 'the per-property rows');
        const saved = detailOf(quote.composition);
        assert.equal(cents(saved.parts.reduce((sum, p) => sum + p.touristTax, 0)), cents(tax), 'the parts the save stores');
        assert.deepEqual(saved.parts.map((p) => p.touristTax), quote.composition.touristTax.perProperty.map((r) => r.share));
      });
    }

    test(`rule 13 — ${mode}: the composed stay equals the sum of the single fiches with the same stay discount (percent)`, () => {
      const db = seedPercentage('percentage_accommodation');
      const sd = { mode: 'percent', value: 50 };
      const quote = fx.quoteOf(db, comp(mode), { adults: 9, kind: 'reservation', stayDiscount: sd });
      const alone = (propertyId, adults) => calculateReservationQuote({ ...fx.FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', kind: 'reservation', stayDiscount: sd });
      const g = alone(fx.GRANJA, 5);
      const a = alone(fx.AVENTURA, 4);
      assert.equal(quote.finalPrice, Math.round((g.finalPrice + a.finalPrice) * 100) / 100);
      assert.deepEqual(quote.composition.touristTax.perProperty.map((r) => r.share), [g.touristTaxTotal, a.touristTaxTotal]);
    });

    test(`rule 13 — ${mode}: the composed stay equals the sum of the single fiches sharing the amount by their price (amount)`, () => {
      const db = seedPercentage('percentage_accommodation');
      const quote = fx.quoteOf(db, comp(mode), { adults: 9, kind: 'reservation', stayDiscount: { mode: 'amount', value: 150 } });
      const alone = (propertyId, adults, stayDiscount) => calculateReservationQuote({ ...fx.FICHE, db, propertyId, adults, children: 0, teens: 0, babies: 0, platform: 'direct', kind: 'reservation', stayDiscount });
      const g0 = alone(fx.GRANJA, 5);
      const a0 = alone(fx.AVENTURA, 4);
      const gShare = Math.round(15000 * g0.finalPrice / (g0.finalPrice + a0.finalPrice)) / 100;
      const g = alone(fx.GRANJA, 5, { mode: 'amount', value: gShare });
      const a = alone(fx.AVENTURA, 4, { mode: 'amount', value: Math.round((150 - gShare) * 100) / 100 });
      assert.equal(quote.finalPrice, Math.round((g.finalPrice + a.finalPrice) * 100) / 100);
      assert.deepEqual(quote.composition.touristTax.perProperty.map((r) => r.share), [g.touristTaxTotal, a.touristTaxTotal]);
    });

    test(`rule 13 — ${mode}: a per-person tax ignores the stay discount`, () => {
      const db = seedPercentage('per_day_per_person');
      const none = fx.quoteOf(db, comp(mode), { adults: 9, kind: 'reservation' });
      const off = fx.quoteOf(db, comp(mode), { adults: 9, kind: 'reservation', stayDiscount: { mode: 'percent', value: 50 } });
      assert.equal(off.touristTaxTotal, none.touristTaxTotal);
    });
  }

  // loop Dec r3 pricing-r3-1 — a priced but unoccupied property weighs in the proration of the discount's nights part; its share is dropped, never handed to the occupied ones.
  const blockedComp = { plugin: fx.ID, mode: 'privatization', properties: [{ propertyId: fx.GRANJA, occupied: true, adults: 5 }, { propertyId: fx.AVENTURA, occupied: false, adults: 0 }], extraBeds: [] };
  for (const sd of [null, { mode: 'percent', value: 50 }, { mode: 'percent', value: 20 }]) {
    test(`rule 13 — a blocked property: the occupied one's tax equals its own fiche with the same stay discount ${JSON.stringify(sd)}`, () => {
      const db = seedPercentage('percentage_accommodation');
      const extra = sd ? { stayDiscount: sd } : {};
      const quote = fx.quoteOf(db, blockedComp, { adults: 5, kind: 'reservation', ...extra });
      const g = calculateReservationQuote({ ...fx.FICHE, db, propertyId: fx.GRANJA, adults: 5, children: 0, teens: 0, babies: 0, platform: 'direct', kind: 'reservation', ...extra });
      assert.ok(g.touristTaxTotal > 0);
      assert.equal(quote.touristTaxTotal, g.touristTaxTotal);
    });
  }

  // loop Dec r3 pricing-r3-1 (second pass) — under a negotiated price each property takes the discount on its own SHARE of that price, blocked or not: every occupied row equals
  // its single fiche (customPrice = its negotiated share, same discount) to the cent.
  const everyone = (mode) => comp(mode);
  const negotiatedCases = [
    ['blocked privatization', () => blockedComp, [[fx.GRANJA, 5]]],
    ['privatization, all occupied', () => everyone('privatization'), [[fx.GRANJA, 5], [fx.AVENTURA, 4]]],
    ['multi, all occupied', () => everyone('multi'), [[fx.GRANJA, 5], [fx.AVENTURA, 4]]],
  ];
  for (const [label, compOf, occupied] of negotiatedCases) {
    for (const price of [700, 1000, 1200]) {
      for (const sd of [{ mode: 'percent', value: 50 }, { mode: 'amount', value: 150 }]) {
        test(`rule 13 — negotiated ${price} + ${sd.mode} ${sd.value}, ${label}: each occupied row equals its single fiche sold at its share of the negotiated nights`, () => {
          const db = seedPercentage('percentage_accommodation');
          const stay = compOf();
          const adults = occupied.reduce((sum, [, n]) => sum + n, 0);
          const plain = fx.quoteOf(db, stay, { adults, kind: 'reservation' });
          // Rule 4 (amended 2026-12-09): the negotiated price replaces the NIGHTS, the extra-guest surcharge stays what it is — the single fiche is the property sold at a manual price
          // on its nights (its share of what the negotiated price holds beyond the surcharges), the stay discount taken on its whole price.
          const parts = detailOf(plain.composition).parts;
          const nightsOf = parts.map((part) => part.nights.reduce((sum, n) => sum + cents(n.price), 0));
          const surcharges = parts.map((part, index) => cents(part.price) - nightsOf[index]);
          const shares = negotiatedShares(nightsOf, Math.max(0, cents(price) - surcharges.reduce((a, b) => a + b, 0)) / 100);
          const discountShares = sd.mode === 'amount' ? negotiatedShares(shares.map((share, index) => share + surcharges[index]), sd.value) : null;
          const quote = fx.quoteOf(db, stay, { adults, kind: 'reservation', customPrice: price, stayDiscount: sd });
          const rows = quote.composition.touristTax.perProperty;
          let singles = 0;
          stay.properties.forEach((row, index) => {
            if (!row.occupied) return;
            const single = calculateReservationQuote({
              ...fx.FICHE, db, propertyId: row.propertyId, adults: row.adults, children: 0, teens: 0, babies: 0, platform: 'direct', kind: 'reservation',
              customPrice: shares[index] / 100, stayDiscount: discountShares ? { mode: 'amount', value: discountShares[index] / 100 } : sd,
            });
            const own = rows.find((r) => r.propertyId === row.propertyId);
            assert.equal(own.share, single.touristTaxTotal, `row of property ${row.propertyId}`);
            singles += cents(single.touristTaxTotal);
          });
          assert.equal(cents(quote.touristTaxTotal), singles, 'the stored tax');
          assert.equal(cents(detailOf(quote.composition).parts.reduce((sum, p) => sum + p.touristTax, 0)), singles, 'the saved parts');
        });
      }
    }
  }

  // loop Dec r3 pricing-r3-2 — once the tax is frozen (solde paid) the per-property rows and the saved parts still follow the stay discount; the frozen total is kept.
  for (const mode of ['multi', 'privatization']) {
    test(`rule 13 — ${mode}: a frozen tax keeps its total and the per-property rows and parts add up to it`, () => {
      const db = seedPercentage('percentage_accommodation');
      const sd = { mode: 'percent', value: 50 };
      const quote = fx.quoteOf(db, comp(mode), {
        adults: 9, kind: 'reservation', stayDiscount: sd, freezeTouristTax: true, frozenTouristTaxTotal: 13.59, frozenTouristTaxRate: 5,
      });
      assert.equal(quote.touristTaxTotal, 13.59, 'the frozen total');
      assert.equal(cents(quote.composition.touristTax.perProperty.reduce((sum, r) => sum + r.share, 0)), cents(13.59), 'the rows');
      assert.equal(cents(detailOf(quote.composition).parts.reduce((sum, p) => sum + p.touristTax, 0)), cents(13.59), 'the parts');
    });
  }

  // pricing-r3-2 (second pass) — a frozen total that differs from the live figure (a gesture after the freeze): the rows and parts are scaled to it, to the cent.
  for (const mode of ['multi', 'privatization']) {
    for (const [sd, frozenTotal] of [[{ mode: 'amount', value: 300 }, 44.54], [{ mode: 'amount', value: 150 }, 49.54], [null, 31.07], [{ mode: 'percent', value: 50 }, 20]]) {
      test(`rule 13 — ${mode}: frozen ${frozenTotal} under ${JSON.stringify(sd)} (not the live figure): rows = parts = the frozen total`, () => {
        const db = seedPercentage('percentage_accommodation');
        const quote = fx.quoteOf(db, comp(mode), {
          adults: 9, kind: 'reservation', ...(sd ? { stayDiscount: sd } : {}), freezeTouristTax: true, frozenTouristTaxTotal: frozenTotal, frozenTouristTaxRate: 5,
        });
        assert.equal(quote.touristTaxTotal, frozenTotal, 'the frozen total');
        assert.equal(cents(quote.composition.touristTax.total), cents(frozenTotal), 'the card');
        assert.equal(cents(quote.composition.touristTax.perProperty.reduce((sum, r) => sum + r.share, 0)), cents(frozenTotal), 'the rows');
        assert.equal(cents(detailOf(quote.composition).parts.reduce((sum, p) => sum + p.touristTax, 0)), cents(frozenTotal), 'the parts');
      });
    }
  }
}
