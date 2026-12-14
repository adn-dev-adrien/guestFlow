// specs/reservations/domain-privatization.md rule 10 (devis save guards, loop Dec r1 privatization-2) — a composed devis is refused (409 CLOSED_DATES / DATES_HELD) on nights
// ANY property of its composition has closed or held, on creation and on update, in privatization and in multi mode; the conversion names a closure as a closure.
const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');

  const { db } = fx;
  fx.install();

  let slot = 0;
  const nextRange = () => { slot += 10; return { startDate: fx.inDays(200 + slot), endDate: fx.inDays(202 + slot) }; };
  const composition = (mode) => ({ ...fx.FULL.stayComposition, ...(mode === 'multi' ? { mode: 'multi' } : {}) });
  const bodyOf = (range, mode, extra = {}) => fx.body({ kind: 'devis', ...range, stayComposition: composition(mode), ...extra });
  const close = (propertyId, range) => db.prepare('INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (?, ?, ?, ?)').run(propertyId, 'Travaux', range.startDate, range.endDate);
  const hold = (propertyId, range) => db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, checkInTime, checkOutTime, reservationNumber)
    VALUES ('reservation', ?, 1, ?, ?, 2, 'booking', '16:00', '10:00', ?)`).run(propertyId, range.startDate, range.endDate, `H${Math.random().toString(36).slice(2, 7)}`);

  for (const mode of ['privatization', 'multi']) {
    test(`rule 10 — ${mode}: a devis is refused on nights a NON-lead property has closed (creation)`, () => {
      const range = nextRange();
      close(2, range);
      const refused = devisModel.create(bodyOf(range, mode));
      assert.equal(refused.status, 409, JSON.stringify(refused).slice(0, 200));
      assert.equal(refused.code, 'CLOSED_DATES');
    });

    test(`rule 10 — ${mode}: a devis is refused on nights a NON-lead property holds a stay (creation)`, () => {
      const range = nextRange();
      hold(2, range);
      const refused = devisModel.create(bodyOf(range, mode));
      assert.equal(refused.status, 409, JSON.stringify(refused).slice(0, 200));
      assert.equal(refused.code, 'DATES_HELD');
    });

    test(`rule 10 — ${mode}: a devis moved onto closed or held nights of a non-lead property is refused (update); an edit that moves nothing is not judged`, () => {
      const range = nextRange();
      const created = devisModel.create(bodyOf(range, mode));
      assert.ok(created.data, JSON.stringify(created).slice(0, 200));
      const id = created.data.id;
      const target = nextRange();
      close(2, target);
      const closed = devisModel.update(id, bodyOf(target, mode));
      assert.equal(closed.code, 'CLOSED_DATES', JSON.stringify(closed).slice(0, 200));
      const other = nextRange();
      hold(2, other);
      const held = devisModel.update(id, bodyOf(other, mode));
      assert.equal(held.code, 'DATES_HELD', JSON.stringify(held).slice(0, 200));
      close(2, range);
      const kept = devisModel.update(id, bodyOf(range, mode, { notes: 'edited' }));
      assert.ok(!kept.status || kept.status < 400, 'a devis already there keeps its other edits');
    });
  }

  test('rule 10 — a closure on the lead alone still refuses, and a stay-free range still saves', () => {
    const range = nextRange();
    assert.ok(devisModel.create(bodyOf(range, 'privatization')).data);
    const closedLead = nextRange();
    close(1, closedLead);
    assert.equal(devisModel.create(bodyOf(closedLead, 'privatization')).code, 'CLOSED_DATES');
  });

  test('rule 10 — a multi devis on ONE property is judged on that property only: the other one may be closed', () => {
    const range = nextRange();
    close(2, range);
    const onlyLead = { ...composition('multi'), properties: [{ propertyId: 1, occupied: true, adults: 5, children: 1, babies: 0 }, { propertyId: 2, occupied: false }] };
    const saved = devisModel.create(bodyOf(range, 'multi', { stayComposition: onlyLead, adults: 5, children: 1, babies: 0 }));
    assert.ok(saved.data, JSON.stringify(saved).slice(0, 300));
  });

  test('rule 10 — a privatization whose non-lead property is « Bloqué seulement » is still refused on a closure of that property (creation) and a held stay', () => {
    const blockedOnly = { ...composition('privatization'), properties: [{ propertyId: 1, occupied: true, adults: 5, children: 1, babies: 0 }, { propertyId: 2, occupied: false }] };
    const closedRange = nextRange();
    close(2, closedRange);
    const closed = devisModel.create(bodyOf(closedRange, 'privatization', { stayComposition: blockedOnly, adults: 5, children: 1, babies: 0 }));
    assert.equal(closed.status, 409, JSON.stringify(closed).slice(0, 300));
    assert.equal(closed.code, 'CLOSED_DATES');
    const heldRange = nextRange();
    hold(2, heldRange);
    const held = devisModel.create(bodyOf(heldRange, 'privatization', { stayComposition: blockedOnly, adults: 5, children: 1, babies: 0 }));
    assert.equal(held.code, 'DATES_HELD', JSON.stringify(held).slice(0, 300));
  });

  test('rule 10 — « Accepté » on a devis whose non-lead property closed since names a closure, not another reservation', () => {
    const range = nextRange();
    const id = devisModel.create(bodyOf(range, 'privatization')).data.id;
    close(2, range);
    const refused = devisModel.convertToReservation(id);
    assert.equal(refused.code, 'PRIVATIZATION_CONFLICTS', JSON.stringify(refused).slice(0, 300));
    assert.match(refused.error, /fermé/);
    assert.doesNotMatch(refused.error, /pris par une autre réservation/);
  });

  test('rule 10 — « Transformer en devis » of a composed reservation is refused on a closure of a non-lead property', () => {
    const range = nextRange();
    const id = devisModel.create(bodyOf(range, 'privatization')).data.id;
    const reservationId = devisModel.convertToReservation(id).data.reservationId;
    close(2, range);
    const back = devisModel.convertFromReservation(reservationId);
    assert.equal(back.code, 'CLOSED_DATES', JSON.stringify(back).slice(0, 300));
  });
}
