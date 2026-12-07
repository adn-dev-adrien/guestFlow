/**
 * What the fiche prints about a placement (specs/reservations/domain-privatization.md rules 24, 26, 27): the strip's sentence, the ready suggestion when
 * beds are missing, and the data of each tile. Pure; every figure is read from the placement rules, never recomputed by the client.
 * A property row is `{ propertyId, name, occupied, maxGuests, maxBabies, adults, children, babies, babyBeds?, cotPrice? }`; an extra bed `{ id?, propertyId, propertyName, label, beds, adults, children, pricePerPersonNight }`.
 */

const sdk = require('../sdk');
const placementRules = require('./placement');

const { count, fillOrder } = placementRules;
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const { formatEuros: euros } = sdk.coreModule('reservationLedger');
const EXTRA_BED_LABEL = placementRules.DEFAULT_BED_LABEL;

const missingOf = (band) => Math.max(0, band.party - band.placed);

// Rule 24 — « 14 personnes, toutes couchées · 2 logements occupés (+ 1 appoint) », or the first gap: people without a bed, babies without a baby bed, a surplus.
function summaryOf({ party, rows, extraBeds, mode = 'privatization' }) {
  const placement = placementRules.summarize({ party, properties: rows, extraBeds });
  const people = missingOf(placement.adults) + missingOf(placement.children);
  const babies = missingOf(placement.babies);
  if (people > 0) return { ok: false, text: `${plural(people, 'personne', 'personnes')} sans couchage` };
  if (babies > 0) return { ok: false, text: `${plural(babies, 'bébé', 'bébés')} sans lit bébé` };
  const surplus = placementRules.BANDS.map(({ key }) => placement[key].gapText).find(Boolean);
  if (surplus) return { ok: false, text: surplus };
  const total = party.adults + party.children + party.babies;
  const occupied = rows.filter((r) => r.occupied).length;
  if (mode === 'multi') {
    return { ok: true, text: `${plural(total, 'personne', 'personnes')}, ${total > 1 ? 'toutes couchées' : 'couchée'} · ${plural(occupied, 'logement choisi', 'logements choisis')}` };
  }
  const appoint = extraBeds.length > 0 ? ` (+ ${extraBeds.length} appoint)` : '';
  return { ok: true, text: `${plural(total, 'personne', 'personnes')}, ${total > 1 ? 'toutes couchées' : 'couchée'} · ${plural(occupied, 'logement occupé', 'logements occupés')}${appoint}` };
}

// Rule 26 — « Il manque 3 couchages. » with « Ouvrir <logement> » and a pre-filled extra bed; or the baby variant.
function suggestionOf({ party, rows, extraBeds, extraBedPrice, mode = 'privatization' }) {
  const multi = mode === 'multi';
  const placement = placementRules.summarize({ party, properties: rows, extraBeds });
  const adults = missingOf(placement.adults);
  const children = missingOf(placement.children);
  const missing = adults + children;
  const order = fillOrder(rows);
  const blocked = order.filter((r) => !r.occupied);
  if (missing > 0) {
    const actions = [];
    if (blocked[0]) actions.push({ kind: 'openProperty', propertyId: blocked[0].propertyId, label: `${multi ? 'Ajouter' : 'Ouvrir'} ${blocked[0].name}` });
    const host = order.find((r) => r.occupied);
    // Multi rule 9 — no extra bed in multi: the only answer to missing beds is the largest free property.
    if (host && !multi) {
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
      actions: withBabyBeds ? [{ kind: 'openProperty', propertyId: withBabyBeds.propertyId, label: `${multi ? 'Ajouter' : 'Ouvrir'} ${withBabyBeds.name}` }] : [],
    };
  }
  return null;
}

// Multi-property-stays rule 3 — « 8 / 10 personnes · 1 / 2 bébé » for an occupied property, its inventory « 4 doubles · 5 simples · 2 lits bébé » beside it;
// « Bloqué · personne, pas de ménage » for a blocked-only one (privatization), « Non choisi » for a property left out of a multi stay.
function inventoryText(row) {
  return [plural(count(row.doubleBeds), 'double', 'doubles'), plural(count(row.singleBeds), 'simple', 'simples'), plural(count(row.maxBabies), 'lit bébé', 'lits bébé')].join(' · ');
}

// Rule 32, moved to the property's card by composed-stay-shared-options rule 16 — the « Lits bébé » counter: shown when the property has baby beds and someone they could serve is placed there; the bound and the helper are
// the server's. → null when the property has no counter.
function cotsOf(row) {
  if (!placementRules.cotsQualify(row)) return null;
  const price = Number(row.cotPrice) || 0;
  const typed = placementRules.cotsTyped(row);
  const priceText = price > 0 ? `${euros(price)} / lit` : null;
  let lead;
  if (typed) lead = 'tapé à la main';
  else lead = count(row.babies) > 0 ? 'Un par bébé' : 'Aucun bébé ici';
  const helper = typed ? [priceText, lead].filter(Boolean).join(' · ') : [lead, priceText].filter(Boolean).join(' · ');
  const max = placementRules.cotBound(row);
  return {
    value: placementRules.cotsOf(row), ...(Number.isFinite(max) ? { max } : {}), typed, price, helper: helper.charAt(0).toUpperCase() + helper.slice(1),
  };
}

function propertyTile(row, mode = 'privatization') {
  const taken = row.occupied ? count(row.adults) + count(row.children) : 0;
  const babiesTaken = row.occupied ? count(row.babies) : 0;
  const babyText = count(row.maxBabies) > 0 ? ` · ${babiesTaken} / ${plural(count(row.maxBabies), 'bébé', 'bébés')}` : '';
  const idleText = mode === 'multi' ? 'Non choisi' : 'Bloqué · personne, pas de ménage';
  return {
    propertyId: row.propertyId,
    name: row.name,
    occupied: row.occupied,
    beds: placementRules.placesOf(row),
    taken,
    babyBeds: count(row.maxBabies),
    babiesTaken,
    doubleBeds: count(row.doubleBeds),
    singleBeds: count(row.singleBeds),
    inventoryText: inventoryText(row),
    capacityText: row.occupied ? `${taken} / ${plural(placementRules.placesOf(row), 'personne', 'personnes')}${babyText}` : idleText,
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

// « Lits des logements occupés : 5 doubles · 8 simples · 3 lits bébé » (rule 5), the extra beds apart: « 2 couchages d’appoint ».
function bedRecapOf(inventory, mode) {
  const lead = mode === 'multi' ? 'Lits des logements choisis' : 'Lits des logements occupés';
  const parts = [plural(inventory.doubleBeds, 'double', 'doubles'), plural(inventory.singleBeds, 'simple', 'simples'), plural(inventory.babyBeds, 'lit bébé', 'lits bébé')];
  return {
    text: `${lead} : ${parts.join(' · ')}`,
    counts: [
      { key: 'doubleBeds', text: parts[0] }, { key: 'singleBeds', text: parts[1] }, { key: 'babyBeds', text: parts[2] },
    ],
    extraText: inventory.extraBeds > 0 ? plural(inventory.extraBeds, 'couchage d’appoint', 'couchages d’appoint') : null,
  };
}

function describe({
  party, rows, extraBeds = [], extraBedPrice = 0, mode = 'privatization', availability = null,
}) {
  const ordered = fillOrder(rows);
  const takenBy = new Map((availability || []).map((entry) => [Number(entry.propertyId), entry.taken]));
  const bedInventory = placementRules.bedInventory({ properties: rows, extraBeds });
  return {
    mode,
    summary: summaryOf({ party, rows, extraBeds, mode }),
    suggestion: suggestionOf({
      party, rows, extraBeds, extraBedPrice, mode,
    }),
    tiles: {
      properties: ordered.map((row) => ({ ...propertyTile(row, mode), ...(availability ? { takenBy: takenBy.get(Number(row.propertyId)) || null } : {}) })),
      extraBeds: mode === 'multi' ? [] : extraBeds.map(extraBedTile),
    },
    bedInventory,
    bedRecap: bedRecapOf(bedInventory, mode),
    ...(availability ? { availability } : {}),
  };
}

module.exports = { describe, cotsOf, EXTRA_BED_LABEL };
