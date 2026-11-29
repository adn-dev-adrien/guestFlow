/**
 * What the fiche prints about a placement (specs/reservations/domain-privatization.md rules 24, 26, 27): the strip's sentence, the ready suggestion when
 * beds are missing, and the data of each tile. Pure; every figure is read from the placement rules, never recomputed by the client.
 * A property row is `{ propertyId, name, occupied, maxGuests, maxBabies, adults, children, babies }`; an extra bed `{ id?, propertyId, propertyName, label, beds, adults, children, pricePerPersonNight }`.
 */

const sdk = require('../sdk');
const placementRules = require('./placement');

const { count, fillOrder } = placementRules;
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const { formatEuros: euros } = sdk.coreModule('reservationLedger');
const EXTRA_BED_LABEL = placementRules.DEFAULT_BED_LABEL;

const missingOf = (band) => Math.max(0, band.party - band.placed);

// Rule 24 — « 14 personnes, toutes couchées · 2 logements occupés (+ 1 appoint) », or the first gap: people without a bed, babies without a baby bed, a surplus.
function summaryOf({ party, rows, extraBeds }) {
  const placement = placementRules.summarize({ party, properties: rows, extraBeds });
  const people = missingOf(placement.adults) + missingOf(placement.children);
  const babies = missingOf(placement.babies);
  if (people > 0) return { ok: false, text: `${plural(people, 'personne', 'personnes')} sans couchage` };
  if (babies > 0) return { ok: false, text: `${plural(babies, 'bébé', 'bébés')} sans lit bébé` };
  const surplus = placementRules.BANDS.map(({ key }) => placement[key].gapText).find(Boolean);
  if (surplus) return { ok: false, text: surplus };
  const total = party.adults + party.children + party.babies;
  const occupied = rows.filter((r) => r.occupied).length;
  const appoint = extraBeds.length > 0 ? ` (+ ${extraBeds.length} appoint)` : '';
  return { ok: true, text: `${plural(total, 'personne', 'personnes')}, ${total > 1 ? 'toutes couchées' : 'couchée'} · ${plural(occupied, 'logement occupé', 'logements occupés')}${appoint}` };
}

// Rule 26 — « Il manque 3 couchages. » with « Ouvrir <logement> » and a pre-filled extra bed; or the baby variant.
function suggestionOf({ party, rows, extraBeds, extraBedPrice }) {
  const placement = placementRules.summarize({ party, properties: rows, extraBeds });
  const adults = missingOf(placement.adults);
  const children = missingOf(placement.children);
  const missing = adults + children;
  const order = fillOrder(rows);
  const blocked = order.filter((r) => !r.occupied);
  if (missing > 0) {
    const actions = [];
    if (blocked[0]) actions.push({ kind: 'openProperty', propertyId: blocked[0].propertyId, label: `Ouvrir ${blocked[0].name}` });
    const host = order.find((r) => r.occupied);
    if (host) {
      actions.push({
        kind: 'addExtraBed',
        label: `${EXTRA_BED_LABEL} (${plural(missing, 'lit', 'lits')})`,
        extraBed: {
          label: EXTRA_BED_LABEL, propertyId: host.propertyId, beds: missing, adults, children, pricePerPersonNight: extraBedPrice,
        },
      });
    }
    return { missing, text: `Il manque ${plural(missing, 'couchage', 'couchages')}.`, actions };
  }
  const babies = missingOf(placement.babies);
  if (babies > 0) {
    const withBabyBeds = blocked.find((r) => count(r.maxBabies) > 0);
    return {
      missing: babies,
      text: `${plural(babies, 'bébé', 'bébés')} sans lit bébé.`,
      actions: withBabyBeds ? [{ kind: 'openProperty', propertyId: withBabyBeds.propertyId, label: `Ouvrir ${withBabyBeds.name}` }] : [],
    };
  }
  return null;
}

// Rule 27 — « 10 / 10 couchages · 1 bébé » for an occupied property, « Bloqué · personne, pas de ménage » for a blocked-only one.
function propertyTile(row) {
  const taken = row.occupied ? count(row.adults) + count(row.children) : 0;
  const babiesTaken = row.occupied ? count(row.babies) : 0;
  const babyText = babiesTaken > 0 ? ` · ${plural(babiesTaken, 'bébé', 'bébés')}` : '';
  return {
    propertyId: row.propertyId,
    name: row.name,
    occupied: row.occupied,
    beds: count(row.maxGuests),
    taken,
    babyBeds: count(row.maxBabies),
    babiesTaken,
    capacityText: row.occupied ? `${taken} / ${plural(count(row.maxGuests), 'couchage', 'couchages')}${babyText}` : 'Bloqué · personne, pas de ménage',
  };
}

function extraBedTile(bed, index) {
  const taken = count(bed.adults) + count(bed.children);
  const price = Number(bed.pricePerPersonNight) || 0;
  return {
    index,
    id: bed.id ?? null,
    label: bed.label || EXTRA_BED_LABEL,
    propertyId: bed.propertyId,
    propertyName: bed.propertyName || '',
    beds: count(bed.beds),
    taken,
    pricePerPersonNight: price,
    capacityText: `${taken} / ${plural(count(bed.beds), 'lit', 'lits')}${bed.propertyName ? ` · ${bed.propertyName}` : ''}`,
    priceText: `${euros(price)}/pers./nuit · sans taxe`,
  };
}

function describe({ party, rows, extraBeds = [], extraBedPrice = 0 }) {
  const ordered = fillOrder(rows);
  return {
    summary: summaryOf({ party, rows, extraBeds }),
    suggestion: suggestionOf({ party, rows, extraBeds, extraBedPrice }),
    tiles: { properties: ordered.map(propertyTile), extraBeds: extraBeds.map(extraBedTile) },
  };
}

module.exports = { describe, EXTRA_BED_LABEL };
