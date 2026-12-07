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
function suggestionOf({
  party, rows, extraBeds, extraBedPrice, mode = 'privatization', byHand = false,
}) {
  const multi = mode === 'multi';
  const placement = placementRules.summarize({ party, properties: rows, extraBeds });
  // Composed-stay-party-per-property — by hand, people not placed yet are « Reste à placer »; the card only suggests beds when the places themselves are missing.
  const free = byHand ? placementRules.freePlaces({ properties: rows, extraBeds }) : { people: 0, babies: 0 };
  const lacking = missingOf(placement.adults) + missingOf(placement.children) - free.people;
  const adults = byHand ? Math.min(missingOf(placement.adults), Math.max(0, lacking)) : missingOf(placement.adults);
  const children = byHand ? Math.max(0, lacking) - adults : missingOf(placement.children);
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
  const babies = byHand ? Math.max(0, missingOf(placement.babies) - free.babies) : missingOf(placement.babies);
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

// Multi-property-stays rule 3 — « 8 / 10 personnes · 1 / 2 bébé » for an occupied property, its inventory beside it, worded as what it CAN sleep (composed-stay-party-per-property
// rule 1): « Couchages possibles : 4 doubles · 5 simples · 2 lits bébé »;
// « Bloqué · personne, pas de ménage » for a blocked-only one (privatization), « Non choisi » for a property left out of a multi stay.
function inventoryText(row) {
  return `Couchages possibles : ${[plural(count(row.doubleBeds), 'double', 'doubles'), plural(count(row.singleBeds), 'simple', 'simples'), plural(count(row.maxBabies), 'lit bébé', 'lits bébé')].join(' · ')}`;
}

const BAND_WORDS = { adults: ['adulte', 'adultes'], children: ['enfant', 'enfants'], babies: ['bébé', 'bébés'] };
const bandParts = (figures, sign) => placementRules.BANDS
  .map(({ key }) => ({ key, n: sign * figures[key] }))
  .filter(({ n }) => n > 0)
  .map(({ key, n }) => plural(n, ...BAND_WORDS[key]));

// Composed-stay-party-per-property rules 4-6 — « Reste à placer : 3 — 2 adultes · 1 enfant », « Tout le groupe est placé », « 2 adultes de trop »; null when the group
// is empty and nobody is placed. `tone` is the badge's: warning (to place), success (all placed), error (a surplus).
function remainingOf({ party, rows, extraBeds }) {
  const figures = placementRules.remaining({ party, properties: rows, extraBeds });
  const placed = placementRules.totals({ properties: rows, extraBeds });
  const wanted = placementRules.partyOf(party);
  if (wanted.adults + wanted.children + wanted.babies + placed.adults + placed.children + placed.babies === 0) return null;
  const toPlace = bandParts(figures, 1);
  const surplus = bandParts(figures, -1).map((text) => `${text} de trop`);
  const total = Math.max(0, figures.adults) + Math.max(0, figures.children) + Math.max(0, figures.babies);
  const waiting = `Reste à placer : ${total} — ${toPlace.join(' · ')}`;
  let text = 'Tout le groupe est placé';
  let tone = 'success';
  if (surplus.length > 0) {
    text = toPlace.length > 0 ? `${surplus.join(' · ')} · ${waiting.charAt(0).toLowerCase()}${waiting.slice(1)}` : surplus.join(' · ');
    tone = 'error';
  } else if (toPlace.length > 0) {
    text = waiting;
    tone = 'warning';
  }
  return {
    total, adults: figures.adults, children: figures.children, babies: figures.babies, text, tone,
  };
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

// Composed-stay-party-per-property rule 19 — the warning of a property holding minors and no adult.
function minorsAloneText(row) {
  if (count(row.adults) > 0) return null;
  if (count(row.children) > 0) return 'Enfants sans adulte';
  return count(row.babies) > 0 ? 'Bébés sans adulte' : null;
}

// Composed-stay-party-per-property rule 8 — what a property's counters may reach: its beds only (the group never bounds them). Adults and children share the places,
// so each one's ceiling is the places the other leaves; at the ceiling the helper says why.
function boundsOf(row) {
  const places = placementRules.placesOf(row);
  // Composed-stay-party-per-property rule 8 — babies are bounded by the property's baby beds, not by the cots typed (rule 10: the cots follow the babies).
  const babyPlaces = count(row.maxBabies);
  const adults = count(row.adults);
  const children = count(row.children);
  const full = adults + children >= places;
  // A count already above its bound (beds typed lower afterwards) keeps its value as the stepper's ceiling; the save refuses it (rule 10).
  return {
    bounds: { adults: Math.max(adults, places - children), children: Math.max(children, places - adults), babies: Math.max(count(row.babies), babyPlaces) },
    helpers: {
      people: full ? 'Plus de place ici' : null,
      babies: count(row.babies) >= babyPlaces ? 'Plus de lit bébé ici' : null,
      // Composed-stay-party-per-property rule 19 — a warning only: the save stays possible.
      minors: minorsAloneText(row),
    },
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
    ...(row.occupied ? boundsOf(row) : {}),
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
  party, rows, extraBeds = [], extraBedPrice = 0, mode = 'privatization', availability = null, byHand = false,
}) {
  const ordered = fillOrder(rows);
  const takenBy = new Map((availability || []).map((entry) => [Number(entry.propertyId), entry.taken]));
  const bedInventory = placementRules.bedInventory({ properties: rows, extraBeds });
  return {
    mode,
    byHand,
    summary: { ...summaryOf({ party, rows, extraBeds, mode }), remaining: remainingOf({ party, rows, extraBeds }) },
    suggestion: suggestionOf({
      party, rows, extraBeds, extraBedPrice, mode, byHand,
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
