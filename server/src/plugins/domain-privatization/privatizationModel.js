/**
 * Reads of the privatization tables (specs/reservations/domain-privatization.md §5), and the per-property « Déclaré » stamp (rule 19bis). Plugin tables are queried here and nowhere else.
 */

// Rule 28 — every list of a privatization's properties: the most people first, then by name.
const byCapacity = (a, b) => (Number(b.maxGuests) || 0) - (Number(a.maxGuests) || 0)
  || String(a.name).localeCompare(String(b.name), 'fr', { sensitivity: 'base' }) || a.id - b.id;

function createModel(db) {
  const prepared = new Map();
  const stmt = (sql) => {
    if (!prepared.has(sql)) prepared.set(sql, db.prepare(sql));
    return prepared.get(sql);
  };

  // Every property of the establishment, the largest first, ties by name (rules 2, 5, 28).
  function establishmentProperties() {
    return stmt('SELECT id, name, maxGuests, maxBabies, singleBeds, doubleBeds, defaultCautionAmount, defaultCheckIn, defaultCheckOut FROM read_properties')
      .all()
      .map((p) => ({ ...p, maxGuests: Number(p.maxGuests) || 2 }))
      .sort(byCapacity)
      .map((p) => ({
        id: Number(p.id), name: p.name, maxGuests: p.maxGuests, maxBabies: Number(p.maxBabies) || 0,
        singleBeds: Number(p.singleBeds) || 0, doubleBeds: Number(p.doubleBeds) || 0, defaultCautionAmount: Number(p.defaultCautionAmount) || 0,
        defaultCheckIn: p.defaultCheckIn || '15:00', defaultCheckOut: p.defaultCheckOut || '10:00',
      }));
  }

  const isPrivatization = (reservationId) => Boolean(reservationId)
    && Boolean(stmt('SELECT 1 FROM privatizations WHERE reservationId = ?').get(Number(reservationId)));

  // The mode of a stored fiche: `'privatization'` (the whole domain) or `'multi'` (several chosen properties, multi-property-stays rule 6); null when it is neither.
  const modeOf = (reservationId) => {
    if (!reservationId) return null;
    const row = stmt('SELECT mode FROM privatizations WHERE reservationId = ?').get(Number(reservationId));
    return row ? (row.mode === 'multi' ? 'multi' : 'privatization') : null;
  };

  // The composition a saved privatization holds: its property rows (with their frozen nights and tariff) and its extra beds.
  function stored(reservationId) {
    if (!isPrivatization(reservationId)) return null;
    const id = Number(reservationId);
    const nights = stmt('SELECT propertyId, date, seasonLabel, pricingMode, price FROM privatization_property_nights WHERE reservationId = ? ORDER BY date').all(id);
    const rank = new Map(establishmentProperties().map((p, index) => [p.id, index]));
    const at = (propertyId) => (rank.has(Number(propertyId)) ? rank.get(Number(propertyId)) : Number.MAX_SAFE_INTEGER);
    const properties = stmt('SELECT * FROM privatization_properties WHERE reservationId = ?').all(id)
      .sort((a, b) => at(a.propertyId) - at(b.propertyId) || Number(a.propertyId) - Number(b.propertyId)).map((row) => ({
      propertyId: Number(row.propertyId),
      occupied: Number(row.occupied) === 1,
      adults: Number(row.adults),
      children: Number(row.children),
      babies: Number(row.babies),
      babyBeds: row.babyBeds === null || row.babyBeds === undefined ? null : Number(row.babyBeds),
      price: Number(row.price),
      touristTax: Number(row.touristTax),
      doubleBeds: row.doubleBeds == null ? null : Number(row.doubleBeds),
      singleBeds: row.singleBeds == null ? null : Number(row.singleBeds),
      extraGuestSurchargeOffered: Number(row.extraGuestSurchargeOffered) === 1,
      tariffSnapshot: row.tariffSnapshot ? JSON.parse(row.tariffSnapshot) : null,
      nights: nights.filter((n) => Number(n.propertyId) === Number(row.propertyId)).map((n) => ({
        date: n.date, seasonLabel: n.seasonLabel, pricingMode: n.pricingMode, price: Number(n.price),
      })),
    }));
    const extraBeds = stmt('SELECT * FROM privatization_extra_beds WHERE reservationId = ? ORDER BY id').all(id)
      .sort((a, b) => at(a.propertyId) - at(b.propertyId) || Number(a.id) - Number(b.id)).map((b) => ({
      id: Number(b.id), propertyId: Number(b.propertyId), label: b.label, beds: Number(b.beds),
      adults: Number(b.adults), children: Number(b.children), pricePerPersonNight: Number(b.pricePerPersonNight),
    }));
    return { mode: modeOf(id), byHand: stmt('SELECT placementByHand FROM privatizations WHERE reservationId = ?').get(id).placementByHand === 1, properties, extraBeds };
  }

  // The privatizations that are reservations (a devis blocks nothing, rule 10) and overlap [from, to], each with the properties it covers.
  function eventsIn(from, to) {
    return stmt(`
      SELECT r.id, r.propertyId, r.startDate, r.endDate, r.checkInTime, r.checkOutTime, c.firstName, c.lastName, pr.mode
        FROM privatizations pr
        JOIN read_reservations r ON r.id = pr.reservationId
        LEFT JOIN read_clients c ON c.id = r.clientId
       WHERE r.kind = 'reservation' AND r.endDate >= ? AND r.startDate <= ?
       ORDER BY r.startDate, r.id
    `).all(from, to).map((event) => ({
      ...event,
      mode: event.mode === 'multi' ? 'multi' : 'privatization',
      properties: stmt('SELECT propertyId, occupied FROM privatization_properties WHERE reservationId = ?').all(event.id)
        .map((row) => ({ propertyId: Number(row.propertyId), occupied: Number(row.occupied) === 1 })),
    }));
  }

  const ticks = (reservationId) => new Map(stmt('SELECT propertyId, touristTaxDeclaredAt FROM privatization_properties WHERE reservationId = ?')
    .all(Number(reservationId)).map((r) => [Number(r.propertyId), r.touristTaxDeclaredAt || null]));

  // Rule 19bis — what each ticked property row told the commune: its share of the tax (cents) and its people, plus what its « Complément de taxe de séjour » tick told since.
  const declaredRows = (reservationId) => new Map(stmt('SELECT propertyId, touristTaxDeclaredRow FROM privatization_properties WHERE reservationId = ? AND touristTaxDeclaredRow IS NOT NULL')
    .all(Number(reservationId)).map((r) => {
      try { return [Number(r.propertyId), JSON.parse(r.touristTaxDeclaredRow)]; } catch { return [Number(r.propertyId), null]; }
    }));

  // Rule 19bis — « Déclaré » of one property row: the stamp is kept once (a repeated tick changes nothing), cleared on untick, and the row's figures are kept with it (the tax may move afterwards,
  // the declared part never does). `added` ticks the property's complement row instead (`toldCents` = the difference it told, `declared` false takes it back). → the stamp now stored.
  function setDeclared(reservationId, propertyId, declared, { added = false, toldCents = 0 } = {}) {
    const id = Number(reservationId);
    const pid = Number(propertyId);
    if (added) {
      const snap = declaredRows(id).get(pid);
      if (!snap) return null;
      const addedAt = declared ? (snap.addedAt || stmt("SELECT datetime('now') AS now").get().now) : null;
      stmt('UPDATE privatization_properties SET touristTaxDeclaredRow = ? WHERE reservationId = ? AND propertyId = ?')
        .run(JSON.stringify({ ...snap, told: declared ? Math.max(Number(snap.told || 0), Number(toldCents) || 0) : 0, addedAt }), id, pid);
      return addedAt;
    }
    const before = ticks(id).get(pid) || null;
    stmt(`UPDATE privatization_properties
      SET touristTaxDeclaredAt = ${declared ? "COALESCE(touristTaxDeclaredAt, datetime('now'))" : 'NULL'}
      WHERE reservationId = ? AND propertyId = ?`).run(id, pid);
    if (!declared) {
      stmt('UPDATE privatization_properties SET touristTaxDeclaredRow = NULL WHERE reservationId = ? AND propertyId = ?').run(id, pid);
    } else if (!before) {
      const row = stmt('SELECT touristTax, adults, children, babies FROM privatization_properties WHERE reservationId = ? AND propertyId = ?').get(id, pid);
      if (row) {
        stmt('UPDATE privatization_properties SET touristTaxDeclaredRow = ? WHERE reservationId = ? AND propertyId = ?').run(JSON.stringify({
          shareCents: Math.round(Number(row.touristTax) * 100), adults: Number(row.adults), children: Number(row.children), babies: Number(row.babies), told: 0, addedAt: null,
        }), id, pid);
      }
    }
    return ticks(id).get(pid) || null;
  }


  // Rule 3 — what the save stores for a privatization: each property's price, tax, frozen nights and tariff, and the extra beds. `handle` is the
  // connection the fiche is being saved on, so the rows land in the same transaction.
  function replace(handle, reservationId, {
    parts, extraBeds, mode = 'privatization', byHand = false,
  }) {
    const id = Number(reservationId);
    handle.prepare('INSERT OR IGNORE INTO privatizations (reservationId) VALUES (?)').run(id);
    handle.prepare('UPDATE privatizations SET mode = ?, placementByHand = ? WHERE reservationId = ?').run(mode === 'multi' ? 'multi' : 'privatization', byHand ? 1 : 0, id);
    // Rule 19bis — the « Déclaré » stamps outlive the rewrite: read before the rows go, put back on the rows that come back.
    const declared = new Map(handle.prepare('SELECT propertyId, touristTaxDeclaredAt, touristTaxDeclaredRow FROM privatization_properties WHERE reservationId = ?')
      .all(id).map((r) => [Number(r.propertyId), { at: r.touristTaxDeclaredAt || null, kept: r.touristTaxDeclaredRow || null }]));
    ['privatization_properties', 'privatization_property_nights', 'privatization_extra_beds']
      .forEach((table) => handle.prepare(`DELETE FROM ${table} WHERE reservationId = ?`).run(id));
    const insertProperty = handle.prepare(`INSERT INTO privatization_properties
      (reservationId, propertyId, occupied, adults, children, babies, babyBeds, price, touristTax, tariffSnapshot, touristTaxDeclaredAt, touristTaxDeclaredRow, doubleBeds, singleBeds, extraGuestSurchargeOffered) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertNight = handle.prepare(`INSERT INTO privatization_property_nights
      (reservationId, propertyId, date, seasonLabel, pricingMode, price) VALUES (?, ?, ?, ?, ?, ?)`);
    parts.forEach((part) => {
      insertProperty.run(id, part.propertyId, part.occupied ? 1 : 0, part.adults, part.children, part.babies, part.babyBeds ?? null, part.price, part.touristTax,
        part.tariffSnapshot ? JSON.stringify(part.tariffSnapshot) : null,
        (declared.get(Number(part.propertyId)) || {}).at || null, (declared.get(Number(part.propertyId)) || {}).kept || null,
        part.doubleBeds == null ? null : part.doubleBeds, part.singleBeds == null ? null : part.singleBeds, part.extraGuestSurchargeOffered ? 1 : 0);
      part.nights.forEach((n) => insertNight.run(id, part.propertyId, n.date, n.seasonLabel || null, n.pricingMode || null, n.price));
    });
    const taken = handle.prepare('SELECT 1 FROM privatization_extra_beds WHERE id = ?');
    const insertBed = handle.prepare(`INSERT INTO privatization_extra_beds
      (id, reservationId, propertyId, label, beds, adults, children, pricePerPersonNight) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    extraBeds.forEach((bed) => {
      const keepId = bed.id != null && !taken.get(Number(bed.id)) ? Number(bed.id) : null;
      insertBed.run(keepId, id, bed.propertyId, bed.label, bed.beds, bed.adults, bed.children, bed.pricePerPersonNight);
    });
  }

  // The rows follow the fiche when a conversion writes a NEW reservation id (devis → reservation and back): copied, the source keeps its own.
  function carry(fromId, toId) {
    const from = Number(fromId);
    const to = Number(toId);
    if (!isPrivatization(from)) return;
    db.prepare('INSERT OR IGNORE INTO privatizations (reservationId, mode, placementByHand) VALUES (?, ?, ?)')
      .run(to, modeOf(from), stmt('SELECT placementByHand FROM privatizations WHERE reservationId = ?').get(from).placementByHand);
    db.prepare(`INSERT INTO privatization_properties
      (reservationId, propertyId, occupied, adults, children, babies, babyBeds, price, touristTax, tariffSnapshot, doubleBeds, singleBeds, extraGuestSurchargeOffered)
      SELECT ?, propertyId, occupied, adults, children, babies, babyBeds, price, touristTax, tariffSnapshot, doubleBeds, singleBeds, extraGuestSurchargeOffered FROM privatization_properties WHERE reservationId = ?`).run(to, from);
    db.prepare(`INSERT INTO privatization_property_nights (reservationId, propertyId, date, seasonLabel, pricingMode, price)
      SELECT ?, propertyId, date, seasonLabel, pricingMode, price FROM privatization_property_nights WHERE reservationId = ?`).run(to, from);
    db.prepare(`INSERT INTO privatization_extra_beds (reservationId, propertyId, label, beds, adults, children, pricePerPersonNight)
      SELECT ?, propertyId, label, beds, adults, children, pricePerPersonNight FROM privatization_extra_beds WHERE reservationId = ? ORDER BY id`).run(to, from);
  }

  return {
    establishmentProperties, isPrivatization, modeOf, stored, eventsIn, ticks, declaredRows, setDeclared, replace, carry,
  };
}

module.exports = { createModel };
