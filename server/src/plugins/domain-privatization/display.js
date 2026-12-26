/**
 * What the core asks the plugin about a saved privatization without ever reading its tables: how the lists, the e-mails and the planning name it
 * (`displayOf`, rules 21–23), its tourist tax split per property and the per-property « Déclaré » (rules 19, 19bis).
 */

const { displayFor, defaultTimesOf } = require('./pricing');

function createDisplay({ db, model }) {
  const propertyName = (id) => {
    const row = db.prepare('SELECT name FROM read_properties WHERE id = ?').get(Number(id));
    return row ? row.name : `#${id}`;
  };

  // `(db, ids) → Map(reservationId → { propertyLabel, stayName, stayNameEn, documentTitle, properties })` for the ids that are privatizations.
  // `properties` is what the planning draws: each property of the event, whether it is occupied, who sleeps there and its extra beds.
  function displayOf(_db, ids) {
    const out = new Map();
    (ids || []).forEach((rawId) => {
      const id = Number(rawId);
      const stored = model.stored(id);
      if (!stored) return;
      out.set(id, {
        ...displayFor(stored.mode, stored.properties.map((p) => propertyName(p.propertyId))),
        properties: stored.properties.map((p) => ({
          propertyId: p.propertyId,
          occupied: p.occupied,
          adults: p.adults,
          children: p.children,
          babies: p.babies,
          extraBeds: stored.extraBeds.filter((b) => b.propertyId === p.propertyId).map((b) => ({ adults: b.adults, children: b.children })),
        })),
      });
    });
    return out;
  }

  // Rule 19 — one entry per occupied property: its people and its stored share of the tax; rule 19bis — `declared`: what its tick told (cents, people, the complement row's own tick), null when never ticked or ticked before it was kept.
  function touristTaxSplit(reservationId) {
    const stored = model.stored(reservationId);
    if (!stored) return null;
    const ticks = model.ticks(reservationId);
    const kept = model.declaredRows(reservationId);
    const stayPrice = stored.properties.reduce((t, p) => t + (Number(p.price) || 0), 0);
    const rows = stored.properties.filter((p) => p.occupied).map((p) => ({
      propertyId: p.propertyId,
      propertyName: propertyName(p.propertyId),
      adults: p.adults,
      children: p.children,
      teens: 0,
      babies: p.babies,
      share: p.touristTax,
      price: p.price,
      stayPrice,
      declaredAt: ticks.get(p.propertyId) || null,
      declared: kept.get(p.propertyId) || null,
    }));
    return rows.length ? rows : null;
  }

  // A fresh instance's property carries `pendingFacts` (guest-email-texts-made-simple rule 28); a database without the column has none pending.
  function pendingCautionAmong(ids) {
    try {
      return db.prepare(`SELECT pendingFacts FROM read_properties WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).some((p) => String(p.pendingFacts == null ? '' : p.pendingFacts).split(',').some((f) => f.trim() === 'caution'));
    } catch {
      return false;
    }
  }

  // Multi-property-stays rule 19 — the caution of a composed stay: the sum of the cautions of its occupied or chosen properties, what a one-property fiche reads and freezes at
  // « Caution reçue » even while its caution is « à compléter ». Rule 37: only what the e-mails ANNOUNCE (`announced`) is 0 (unsaid) as soon as ONE occupied property has its
  // caution still « à compléter » — the same rule for the lead and every other property.
  function cautionOf(_db, reservationId, { announced = false } = {}) {
    const stored = model.stored(reservationId);
    if (!stored) return null;
    const known = new Map(model.establishmentProperties().map((p) => [p.id, p]));
    const occupied = stored.properties.filter((p) => p.occupied).map((p) => known.get(p.propertyId)).filter(Boolean);
    if (announced && occupied.length && pendingCautionAmong(occupied.map((p) => p.id))) return 0;
    return occupied.reduce((sum, p) => sum + p.defaultCautionAmount, 0);
  }

  // Rules 8, 21 (amended 2026-12-08 by composed-stay-solo-parity rule 12) — the event's arrival is the latest default check-in of its occupied or chosen properties.
  // The windows of the guest app and of the gate read it, not the lead property's own.
  function defaultCheckInOf(_db, reservationId) {
    const stored = model.stored(reservationId);
    if (!stored) return null;
    const known = model.establishmentProperties();
    const chosen = new Set(stored.properties.filter((p) => stored.mode === 'multi' || p.occupied).map((p) => p.propertyId));
    const included = known.filter((p) => chosen.has(p.id));
    return defaultTimesOf(included.length ? included : known).checkInTime;
  }

  const markDeclared = (reservationId, propertyId, declared, options) => model.setDeclared(reservationId, propertyId, declared, options);

  return {
    displayOf, touristTaxSplit, markDeclared, cautionOf, defaultCheckInOf,
  };
}

module.exports = { createDisplay };
