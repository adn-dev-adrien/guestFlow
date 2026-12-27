/**
 * The save of a privatization fiche (specs/reservations/domain-privatization.md rules 3, 5-8, 25), run by the core inside the devis and reservation
 * saves when the body carries `stayComposition`: `normalize` sets the columns the core needs, `validate` refuses what cannot be saved, `persist` writes
 * the composition the quote was built from. And the `stayComposition` block every fiche payload carries (the client's starting draft).
 */

const sdk = require('../sdk');
const placementRules = require('./placement');
const { PLUGIN_ID, detailOf, defaultTimesOf } = require('./pricing');

const { FEE_TAG } = require('./feeOption');

const refusal = (field, code, message) => ({ field, code, message });

// Multi-property-stays rule 4 (amended 2026-12-27, grouped-platform-listings rule 14) — a composed RESERVATION may carry a platform channel (its money paths are the platform's,
// rules 15-18); a composed DEVIS stays direct, a quote has no platform statement to price from.
const DIRECT_ONLY = 'Un séjour de plusieurs logements se réserve en direct.';
const onNamedChannel = (platform) => (String(platform ?? 'direct').trim().toLowerCase() || 'direct') !== 'direct';
const channelRefusal = (platform, kind) => (String(kind || 'reservation') === 'devis' && onNamedChannel(platform) ? [refusal('platform', 'COMPOSED_STAY_DIRECT_ONLY', DIRECT_ONLY)] : []);
const number = (value) => Number(value);

function createStaySave({
  db, model, composer, availability, availabilityPreview,
}) {
  // Multi-property-stays rules 13, 15 — a line sold on a property the stay does not include, and the « Forfait privatisation » on a stay that is not a privatization,
  // cannot be saved.
  function optionRefusals(body, rows, mode) {
    const lines = [...(Array.isArray(body.options) ? body.options : []), ...(Array.isArray(body.selectedOptions) ? body.selectedOptions : [])];
    const included = new Set(rows.filter((row) => row.occupied).map((row) => Number(row.propertyId)));
    const feeIds = new Set(db.prepare('SELECT id FROM read_options WHERE autoOptionType = ?').all(FEE_TAG).map((row) => Number(row.id)));
    const problems = [];
    lines.forEach((line, index) => {
      if (line.propertyId != null && line.propertyId !== '' && !included.has(Number(line.propertyId))) {
        problems.push(refusal(`options.${index}`, 'OPTION_PROPERTY', 'Une option est vendue sur un logement qui n’est pas dans le séjour.'));
      }
      if (mode === 'multi' && feeIds.has(Number(line.optionId))) {
        problems.push(refusal(`options.${index}`, 'FEE_NOT_OFFERED', 'Le forfait privatisation ne se vend que sur une privatisation.'));
      }
    });
    return problems;
  }

  const compositionOfBody = (body, existing) => composer.compositionOf({
    stayComposition: body.stayComposition,
    bookingId: existing && existing.id ? existing.id : null,
  });

  // Grouped-platform-listings rule 21 — a save that changes the party but carries no composition (an intake plugin, the SAS) places the new party afresh on the stored
  // properties, as the placement endpoint does; a placement by hand keeps today's refusal. → the body with its `stayComposition`, or the body itself.
  function replaced(body, existing) {
    if (body.stayComposition || !existing || !existing.id) return body;
    const stored = model.stored(existing.id);
    if (!stored || stored.byHand) return body;
    const composition = { body: null, stored };
    const { rows, mode } = composer.rowsOf(composition);
    const extraBeds = composer.extraBedsOf(composition, rows);
    const party = placementRules.partyOf(body);
    const held = placementRules.totals({ properties: rows, extraBeds });
    if (held.adults === party.adults && held.children === party.children && held.babies === party.babies) return body;
    const placed = new Map(placementRules.propose({ party, properties: rows, extraBeds, spread: mode === 'multi' }).map((row) => [row.propertyId, row]));
    const keptBeds = new Map(stored.properties.map((row) => [row.propertyId, row]));
    return {
      ...body,
      stayComposition: {
        plugin: PLUGIN_ID,
        mode,
        byHand: false,
        properties: rows.map((row) => {
          const now = placed.get(row.propertyId);
          const kept = keptBeds.get(row.propertyId) || {};
          return {
            propertyId: row.propertyId, occupied: now.occupied, adults: now.adults, children: now.children, babies: now.babies,
            ...(kept.babyBeds == null ? {} : { babyBeds: kept.babyBeds }), doubleBeds: kept.doubleBeds ?? null, singleBeds: kept.singleBeds ?? null,
            ...(kept.extraGuestSurchargeOffered ? { extraGuestSurchargeOffered: true } : {}),
          };
        }),
        extraBeds: stored.extraBeds.map((bed) => ({
          id: bed.id, propertyId: bed.propertyId, label: bed.label, beds: bed.beds, adults: bed.adults, children: bed.children, pricePerPersonNight: bed.pricePerPersonNight,
        })),
      },
    };
  }

  // Rules 3, 5, 8, 25 — the fiche's own columns from the composition: the largest occupied property (ties by name), the party, no teen, the times,
  // the baby beds (rule 32: typed per property, else the babies placed).
  // Grouped-platform-listings rule 8 — the import asks the server to place the party of the feed over the listing's properties, spread (`stayComposition.autoPlace`): the flag is consumed here.
  function autoPlaced(body, existing) {
    if (!body.stayComposition || !body.stayComposition.autoPlace) return body;
    const { autoPlace, ...composition } = body.stayComposition;
    const bare = { ...body, stayComposition: composition };
    const { rows } = composer.rowsOf(compositionOfBody(bare, existing));
    const placed = placementRules.propose({ party: placementRules.partyOf(body), properties: rows, spread: true });
    return { ...bare, stayComposition: { ...composition, properties: placed.map((p) => ({ propertyId: p.propertyId, occupied: true, adults: p.adults, children: p.children, babies: p.babies })) } };
  }

  // Rule 8 — a fiche imported from a grouped listing's calendar stays filed under the listing's lead, whatever the placement.
  const listingLeadOf = (existing) => {
    const source = existing && existing.sourceIcalSourceId ? db.prepare('SELECT listingId FROM read_ical_sources WHERE id = ?').get(Number(existing.sourceIcalSourceId)) : null;
    return source && source.listingId ? Number(existing.propertyId) : null;
  };

  function normalize(rawBody, existing) {
    const body = replaced(autoPlaced(rawBody, existing), existing);
    const composition = compositionOfBody(body, existing);
    const properties = model.establishmentProperties();
    const { rows, mode } = composition ? composer.rowsOf(composition) : { rows: [], mode: 'privatization' };
    // `rows` come the largest first, ties by name (rule 28): the first occupied one leads.
    const occupied = rows.filter((row) => row.occupied);
    const lead = occupied[0] || rows[0] || properties[0] || null;
    // Multi rule 21, composed-stay-solo-parity rule 12 — the clock of a composed fiche is its occupied or chosen properties' (the composer's own), not the whole domain's.
    const chosen = properties.filter((property) => occupied.some((row) => Number(row.propertyId) === Number(property.id)));
    const times = defaultTimesOf(chosen.length ? chosen : properties);
    const party = placementRules.partyOf(body);
    // Multi rule 19 — the caution the fiche asks is the sum of the cautions of the chosen or occupied properties, unless the body carries one.
    const caution = occupied.reduce((sum, row) => sum + (Number(row.cautionAmount) || 0), 0);
    return {
      ...body,
      ...(body.cautionAmount == null || body.cautionAmount === '' ? { cautionAmount: caution } : {}),
      propertyId: listingLeadOf(existing) || (lead ? lead.propertyId || lead.id : body.propertyId),
      adults: party.adults,
      children: party.children,
      teens: 0,
      babies: party.babies,
      babyBeds: occupied.reduce((sum, row) => sum + placementRules.cotsOf(row), 0),
      // Rule 30 — the properties whose « Lit bébé » stock the placed beds draw on (the core judges the stock over them, not over the lead alone).
      stockPropertyIds: occupied.map((row) => Number(row.propertyId || row.id)),
      checkInTime: body.checkInTime || times.checkInTime,
      checkOutTime: body.checkOutTime || times.checkOutTime,
      stayCompositionMode: mode,
    };
  }

  const platformOf = (body, existing) => (body.platform !== undefined ? body.platform : existing && existing.platform);

  // Rules 4-7 — placement refusals, plus an extra bed with no property, no bed or a negative price (rule 6).
  function validate(body, existing, context = {}) {
    const composition = compositionOfBody(body, existing);
    if (!composition) return [refusal('properties', 'NONE_OCCUPIED', 'Au moins un logement occupé')];
    const { rows, all, mode } = composer.rowsOf(composition, { startDate: body.startDate, endDate: body.endDate, excludeId: existing && existing.id });
    const extraBeds = composer.extraBedsOf(composition, rows);
    const checked = placementRules.check({
      party: placementRules.partyOf(body), properties: mode === 'multi' ? all : rows, extraBeds, mode, allowEmpty: onNamedChannel(platformOf(body, existing)),
    });
    const known = new Set(rows.map((row) => row.propertyId));
    const optionProblems = mode === 'multi' || mode === 'privatization' ? optionRefusals(body, rows, mode) : [];
    const problems = [];
    extraBeds.forEach((bed, index) => {
      const given = (composition.body ? composition.body.extraBeds || [] : [])[index] || bed;
      const label = bed.label || placementRules.DEFAULT_BED_LABEL;
      if (!known.has(bed.propertyId)) problems.push(refusal(`extraBeds.${index}`, 'INVALID_EXTRA_BED', `${label} : logement inconnu`));
      else if (bed.beds < 1) problems.push(refusal(`extraBeds.${index}`, 'INVALID_EXTRA_BED', `${label} : au moins un couchage`));
      else if (Number.isFinite(number(given.pricePerPersonNight)) && number(given.pricePerPersonNight) < 0) {
        problems.push(refusal(`extraBeds.${index}`, 'INVALID_EXTRA_BED', `${label} : prix par personne et par nuit positif ou nul`));
      }
    });
    const kind = context.kind || (body.kind !== undefined ? body.kind : existing && existing.kind);
    return [...channelRefusal(platformOf(body, existing), kind), ...checked.refusals, ...problems, ...optionProblems, ...bedRefusals(rows)];
  }

  // Composed-stay-shared-options rule 12 — a typed count of doubles or singles is a whole number within the property's own inventory.
  function bedRefusals(rows) {
    const problems = [];
    rows.filter((row) => row.occupied).forEach((row) => {
      [['doubleBeds', row.typedDoubleBeds, row.doubleBeds, 'lit double', 'lits doubles'], ['singleBeds', row.typedSingleBeds, row.singleBeds, 'lit simple', 'lits simples']].forEach(([field, typed, max, one, many]) => {
        if (typed === null || typed === undefined) return;
        const limit = Math.max(0, Math.floor(Number(max) || 0));
        if (Number.isInteger(typed) && typed >= 0 && typed <= limit) return;
        const inventory = limit === 0 ? `aucun ${one}` : `${limit} ${limit > 1 ? many : one}`;
        problems.push(refusal(`properties.${row.propertyId}.${field}`, 'INVALID_BEDS', `${limit} au plus : ${inventory} dans ce logement.`));
      });
    });
    return problems;
  }

  // Rules 9, 10, 32 and the « dates moved » edge case — a privatization reservation is judged on every property of its composition, at creation and whenever its
  // dates or times move, and (rule 32) on the property a save switches from « Bloqué seulement » to « Occupé » (only an occupied hold has a cleaning window);
  // the lead property is the core's own check. → null | the 409 PRIVATIZATION_CONFLICTS refusal.
  function availabilityRefusal(body, existing) {
    // Grouped-platform-listings rule 10 — the import of a listing's booking is never refused: the sync flags an overlap, it does not drop the stay.
    if (body.stayComposition && body.stayComposition.fromImport) return null;
    const same = (a, b) => String(a || '') === String(b || '');
    const datesKept = Boolean(existing) && same(existing.startDate, body.startDate) && same(existing.endDate, body.endDate)
      && same(existing.checkInTime, body.checkInTime) && same(existing.checkOutTime, body.checkOutTime);
    const composition = compositionOfBody(body, existing);
    if (!composition) return null;
    const { rows } = composer.rowsOf(composition);
    let judged = rows.map((row) => row.propertyId);
    if (datesKept) {
      const stored = existing.id ? model.stored(existing.id) : null;
      const storedRows = stored ? stored.properties : [];
      const wasOccupied = new Set(storedRows.filter((row) => row.occupied).map((row) => Number(row.propertyId)));
      const wasStored = new Set(storedRows.map((row) => Number(row.propertyId)));
      // A row the stored composition does not hold (no composition at all: a plain stay turned into a privatization) is new whatever its state.
      judged = rows.filter((row) => (row.occupied && !wasOccupied.has(Number(row.propertyId))) || !wasStored.has(Number(row.propertyId))).map((row) => row.propertyId);
      if (!judged.length) return null;
    }
    return availability.judge(
      {
        startDate: body.startDate, endDate: body.endDate, checkInTime: body.checkInTime, checkOutTime: body.checkOutTime, excludeId: existing && existing.id, mode: composer.modeOf(composition),
      },
      judged.filter((propertyId) => Number(propertyId) !== Number(body.propertyId)),
    );
  }

  // Rule 10 — every property the stay stands on, for the guards a devis save runs per property (closures, held nights): all of them in a privatization,
  // « Bloqué seulement » included (the house is closed to others), the chosen ones in a multi stay. → [propertyId] | null (no composition).
  function propertyIds(body, existing) {
    const composition = compositionOfBody(body, existing);
    return composition ? composer.rowsOf(composition).rows.map((row) => Number(row.propertyId)) : null;
  }

  // Rules 3, 17 — what the quote was composed of is stored; the lock replays it on the next save.
  function persist(reservationId, body, quote, tx) {
    const detail = detailOf(quote && quote.composition);
    if (detail) model.replace(tx, reservationId, detail);
    if (detail) setBedsFromLinenLines(tx, reservationId, quote);
  }

  // Composed-stay-shared-options rule 15 — the fiche's own counts are the sum over the included properties whose bed-linen line is on: the laundry reads them.
  function setBedsFromLinenLines(tx, reservationId, quote) {
    const linenIds = new Set(tx.prepare('SELECT id FROM read_options WHERE countsAsBedLinen = 1').all().map((row) => Number(row.id)));
    const withLinen = new Set((quote.optionLines || []).filter((line) => !line.isCustom && linenIds.has(Number(line.optionId)) && line.propertyId != null).map((line) => Number(line.propertyId)));
    const groups = (quote.composition && quote.composition.optionGroups) || [];
    const sum = (key) => groups.filter((g) => withLinen.has(Number(g.propertyId))).reduce((total, g) => total + (g.beds ? g.beds[key] : 0), 0);
    sdk.core.reservations.setBedCounts(tx, reservationId, { doubleBeds: sum('doubleBeds'), singleBeds: sum('singleBeds') });
  }

  // The block of the fiche payload (`pluginBlocks['domain-privatization']`): the composition as the client's draft holds it, extra beds with their `id`.
  function block(reservation) {
    const stored = model.stored(reservation && reservation.id);
    if (!stored) return null;
    return {
      stayComposition: {
        plugin: PLUGIN_ID,
        mode: stored.mode || 'privatization',
        byHand: stored.byHand,
        properties: stored.properties.map((row) => ({
          propertyId: row.propertyId, occupied: row.occupied, adults: row.adults, children: row.children, babies: row.babies, ...(row.babyBeds === null ? {} : { babyBeds: row.babyBeds }), doubleBeds: row.doubleBeds, singleBeds: row.singleBeds, ...(row.extraGuestSurchargeOffered ? { extraGuestSurchargeOffered: true } : {}),
        })),
        extraBeds: stored.extraBeds.map((bed) => ({
          id: bed.id, propertyId: bed.propertyId, label: bed.label, beds: bed.beds, adults: bed.adults, children: bed.children, pricePerPersonNight: bed.pricePerPersonNight,
        })),
      },
    };
  }

  return {
    normalize, validate, persist, block, availabilityRefusal, availabilityPreview, propertyIds,
  };
}

module.exports = { createStaySave, channelRefusal, DIRECT_ONLY };
