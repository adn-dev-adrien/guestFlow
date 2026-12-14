// specs/reservations/multi-property-stays.md rule 13 — « Forfait privatisation » is a mandatory catalogue option: created once by the plugin's install, priced per
// night on the Options page, pre-added to every privatization (and re-added by the save), never on a multi fiche, an option and not accommodation.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { FEE_TAG } = require('../feeOption');

  const { db } = fx;
  fx.install();

  const feeRows = () => db.prepare('SELECT * FROM options WHERE autoOptionType = ?').all(FEE_TAG);
  const linesOf = (id) => db.prepare('SELECT * FROM reservation_options WHERE reservationId = ?').all(id);
  const MULTI = {
    adults: 8, children: 0, babies: 0,
    stayComposition: { plugin: fx.ID, mode: 'multi', properties: [{ propertyId: 1, occupied: true, adults: 5 }, { propertyId: 2, occupied: true, adults: 3 }] },
  };

  test('rule 13 — the install creates the option once: per night, price 0, tagged, linked to no property; a reinstall never duplicates it', () => {
    const record = fx.registry.get(fx.ID);
    record.onInstall.forEach((fn) => fn());
    record.onInstall.forEach((fn) => fn());
    const [fee, ...rest] = feeRows();
    assert.equal(rest.length, 0);
    assert.deepEqual([fee.title, fee.priceType, fee.price], ['Forfait privatisation', 'per_night', 0]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM property_options WHERE optionId = ?').get(fee.id).n, 0);
  });

  test('rule 13 — every privatization carries the forfait, pre-added: nights × the option\'s price, billed as an option', () => {
    const [{ id }] = feeRows();
    db.prepare('UPDATE options SET price = 120 WHERE id = ?').run(id);
    const created = devisModel.create(fx.body({ startDate: fx.inDays(90), endDate: fx.inDays(93) }));
    assert.ok(created.data && created.data.id, JSON.stringify(created));
    const line = linesOf(created.data.id).find((l) => l.optionId === id);
    assert.equal(line.totalPrice, 360, '3 nights × 120 €');
    assert.equal(line.propertyId, null, 'a stay-level article: no property');
  });

  test('rule 13 — the save re-adds the forfait when the body leaves it out, and keeps one line when the body carries it', () => {
    const [{ id }] = feeRows();
    const withIt = devisModel.create(fx.body({ startDate: fx.inDays(100), endDate: fx.inDays(102), selectedOptions: [{ optionId: id, quantity: 1 }] }));
    assert.equal(linesOf(withIt.data.id).filter((l) => l.optionId === id).length, 1);
    const without = devisModel.create(fx.body({ startDate: fx.inDays(100), endDate: fx.inDays(102), selectedOptions: [] }));
    assert.equal(linesOf(without.data.id).filter((l) => l.optionId === id).length, 1);
  });

  test('rule 13 — a multi fiche never carries it, and a body that adds it by hand is refused', () => {
    const [{ id }] = feeRows();
    const multi = devisModel.create(fx.body({ ...MULTI, startDate: fx.inDays(110), endDate: fx.inDays(113) }));
    assert.equal(linesOf(multi.data.id).some((l) => l.optionId === id), false);
    const refused = devisModel.create(fx.body({ ...MULTI, startDate: fx.inDays(110), endDate: fx.inDays(113), selectedOptions: [{ optionId: id, quantity: 1 }] }));
    assert.equal(refused.status, 400);
    assert.equal(refused.code, 'FEE_NOT_OFFERED');
  });

  test('rule 13 — it is an option, not accommodation: a negotiated accommodation price does not replace it and it owes no tourist tax', () => {
    const [{ id }] = feeRows();
    const plain = devisModel.create(fx.body({ startDate: fx.inDays(120), endDate: fx.inDays(122) }));
    const negotiated = devisModel.create(fx.body({ startDate: fx.inDays(120), endDate: fx.inDays(122), customPrice: 500 }));
    const feeOf = (devis) => linesOf(devis.data.id).find((l) => l.optionId === id).totalPrice;
    assert.equal(feeOf(negotiated), feeOf(plain));
    const taxOf = (devis) => db.prepare('SELECT touristTaxTotal FROM reservations WHERE id = ?').get(devis.data.id).touristTaxTotal;
    db.prepare('UPDATE options SET price = 999 WHERE id = ?').run(id);
    const dearer = devisModel.create(fx.body({ startDate: fx.inDays(120), endDate: fx.inDays(122) }));
    assert.equal(taxOf(dearer), taxOf(plain), 'the forfait is outside the base of the tax');
  });

  test('rule 13 — archived or untagged, a new privatization has no forfait line; stored lines keep their sold price', () => {
    const [{ id }] = feeRows();
    db.prepare('UPDATE options SET price = 100 WHERE id = ?').run(id);
    const sold = devisModel.create(fx.body({ startDate: fx.inDays(130), endDate: fx.inDays(132) }));
    db.prepare("UPDATE options SET archivedAt = datetime('now') WHERE id = ?").run(id);
    try {
      const fresh = devisModel.create(fx.body({ startDate: fx.inDays(130), endDate: fx.inDays(132) }));
      assert.equal(linesOf(fresh.data.id).some((l) => l.optionId === id), false);
      assert.equal(linesOf(sold.data.id).find((l) => l.optionId === id).totalPrice, 200);
    } finally {
      db.prepare('UPDATE options SET archivedAt = NULL WHERE id = ?').run(id);
    }
  });

  test('rule 13 — a stored privatization that holds the forfait gets it back when a re-save leaves it out; one without it never gets it, even on a re-save', () => {
    const [{ id }] = feeRows();
    const dates = { startDate: fx.inDays(140), endDate: fx.inDays(142) };
    const holding = devisModel.create(fx.body(dates)).data.id;
    const oldOne = devisModel.create(fx.body({ startDate: fx.inDays(150), endDate: fx.inDays(152) })).data.id;
    db.prepare('DELETE FROM reservation_options WHERE reservationId = ? AND optionId = ?').run(oldOne, id);
    assert.equal(devisModel.update(holding, { ...fx.body(dates), id: holding, selectedOptions: [] }).ok, true);
    assert.equal(linesOf(holding).filter((l) => l.optionId === id).length, 1, 'a stored forfait is mandatory: put back');
    assert.equal(devisModel.update(oldOne, { ...fx.body({ startDate: fx.inDays(150), endDate: fx.inDays(152) }), id: oldOne, selectedOptions: [] }).ok, true);
    assert.equal(linesOf(oldOne).some((l) => l.optionId === id), false, 'a privatization stored without the forfait never gets it');
  });
}
