/**
 * Placement of the party of a privatization over its properties and extra beds (specs/reservations/domain-privatization.md rules 4-7, 24).
 * Pure: no database, no clock. A property row is `{ propertyId, name, occupied, maxGuests, maxBabies, adults, children, babies }`; an extra bed
 * line `{ beds, adults, children }`. Adults and children share a property's `maxGuests` (one bed each); babies fill its `maxBabies` baby beds.
 */

// The label an extra bed carries when the operator typed none, and its English twin for the English devis PDF (rule 21).
const DEFAULT_BED_LABEL = 'Couchage d’appoint';
const DEFAULT_BED_LABEL_EN = 'Extra bed';
// A bed created through the UI is saved with the default label already filled in (the client's new-bed row, the addExtraBed suggestion,
// the legacy « Chambre d'appoint »): such a label is still the plugin's default, not a name the operator typed.
const unaccented = (text) => String(text || '').replace(/[’‘]/g, "'").trim().toLowerCase();
const UNTYPED_BED_LABELS = new Set([DEFAULT_BED_LABEL, "Chambre d'appoint"].map(unaccented));
const isUntypedBedLabel = (label) => !unaccented(label) || UNTYPED_BED_LABELS.has(unaccented(label));

const BANDS = Object.freeze([
  { key: 'adults', one: 'adulte', many: 'adultes' },
  { key: 'children', one: 'enfant', many: 'enfants' },
  { key: 'babies', one: 'bébé', many: 'bébés' },
]);

const count = (value) => Math.max(0, Math.floor(Number(value) || 0));
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

// Grouped-platform-listings rule 22 — a composed fiche has no teen band: the teens a platform feed carries are placed (and priced) as children.
function partyOf(source) {
  return { adults: count(source && source.adults), children: count(source && source.children) + count(source && source.teens), babies: count(source && source.babies) };
}

// The people the operator already put on extra beds, per band (babies are never placed there).
function extraBedPlaced(extraBeds) {
  return (extraBeds || []).reduce((sum, bed) => ({
    adults: sum.adults + count(bed.adults), children: sum.children + count(bed.children), babies: 0,
  }), { adults: 0, children: 0, babies: 0 });
}

// Fills `slots` (capacities in the order of the list, rule 28) to hold `target` people, starting from what is `current` there: a surplus is taken off the last slots, a
// gap is filled from the first ones. Nobody already placed moves when the target did not change.
function settle(current, capacities, target) {
  const placed = current.map((n, i) => Math.min(count(n), capacities[i]));
  let sum = placed.reduce((a, b) => a + b, 0);
  for (let i = placed.length - 1; i >= 0 && sum > target; i -= 1) {
    const take = Math.min(placed[i], sum - target);
    placed[i] -= take;
    sum -= take;
  }
  for (let i = 0; i < placed.length && sum < target; i += 1) {
    const give = Math.min(capacities[i] - placed[i], target - sum);
    placed[i] += give;
    sum += give;
  }
  return placed;
}

// A surplus over `target` is taken off the last slots (the smallest properties of the fill order); a gap is left as it is.
function trim(current, target) {
  const kept = current.map(count);
  let over = kept.reduce((a, b) => a + b, 0) - target;
  for (let i = kept.length - 1; i >= 0 && over > 0; i -= 1) {
    const take = Math.min(kept[i], over);
    kept[i] -= take;
    over -= take;
  }
  return kept;
}

// Largest capacity first, ties by name: the order the server chooses and fills in (rules 4, 5).
const fillOrder = (properties) => [...properties].sort((a, b) => count(b.maxGuests) - count(a.maxGuests)
  || String(a.name).localeCompare(String(b.name), 'fr', { sensitivity: 'base' }));

// Composed-stay-shared-options rule 21 — the beds the operator typed decide how many people a property holds: a double is 2 places, a single 1 (each typed counter is
// lowered to the property's inventory); a property whose beds were not typed holds up to its `maxGuests`. A counter left untyped beside a typed one counts none.
const bedTyped = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const bedsTyped = (p) => bedTyped(p.typedDoubleBeds) || bedTyped(p.typedSingleBeds);
const typedCount = (typed, inventory) => (bedTyped(typed) ? Math.min(count(typed), inventory === undefined || inventory === null ? Infinity : count(inventory)) : 0);
const placesOf = (p) => (bedsTyped(p) ? 2 * typedCount(p.typedDoubleBeds, p.doubleBeds) + typedCount(p.typedSingleBeds, p.singleBeds) : count(p.maxGuests));
// The babies a property holds: its typed cots (rule 32, bounded by its baby beds), else its `maxBabies`.
const babyPlacesOf = (p) => (cotsTyped(p) ? Math.min(count(p.babyBeds), count(p.maxBabies)) : count(p.maxBabies));

/**
 * Rule 4 — the fewest properties that sleep the adults and children (after the people on extra beds), largest capacity first; then, while the babies
 * exceed the baby beds of that set, the next property that has some. → the set of property ids to occupy.
 */
function chooseOccupied(properties, wanted, onBeds) {
  const order = fillOrder(properties);
  const need = Math.max(0, wanted.adults + wanted.children - onBeds.adults - onBeds.children);
  const chosen = [];
  let guestCap = 0;
  let babyCap = 0;
  order.forEach((p) => {
    if (chosen.length > 0 && guestCap >= need) return;
    chosen.push(p);
    guestCap += placesOf(p);
    babyCap += babyPlacesOf(p);
  });
  order.filter((p) => !chosen.includes(p)).forEach((p) => {
    if (babyCap >= wanted.babies || babyPlacesOf(p) === 0) return;
    chosen.push(p);
    babyCap += babyPlacesOf(p);
  });
  return new Set(chosen.map((p) => p.propertyId));
}

/**
 * Multi-property-stays rule 31 — every chosen property sleeps someone when the party allows it: an empty chosen property takes one person (an adult
 * first) from the property holding the most, as long as that one keeps at least one. A property whose beds were typed (composed-stay-shared-options rule 21)
 * neither gives nor takes: its places are the operator's.
 */
function spreadOverChosen(rows, guestCap, adults, children) {
  const people = (i) => adults[i] + children[i];
  rows.forEach((row, i) => {
    if (!row.occupied || bedsTyped(row) || guestCap[i] <= 0 || people(i) > 0) return;
    let donor = -1;
    rows.forEach((other, j) => {
      if (j === i || bedsTyped(other) || !other.occupied || people(j) < 2) return;
      if (donor < 0 || people(j) > people(donor)) donor = j;
    });
    if (donor < 0) return;
    if (adults[donor] > 0) { adults[donor] -= 1; adults[i] += 1; } else { children[donor] -= 1; children[i] += 1; }
  });
}

// Composed-stay-party-per-property rule 18 — the adults a property with children or babies is given when the party allows it.
const ESCORT_ADULTS = 2;

/**
 * Composed-stay-party-per-property rule 18 — no child nor baby sleeps in a property without adults. Two passes over the occupied properties holding minors:
 * first each gets one adult, then each gets a second one. An adult comes from the property with the most adults that can spare one: in the first pass it
 * keeps one, in the second it keeps two when it holds minors itself. When the property is full, a child goes the other way so the counts stay within the
 * places, never leaving the donor with a child and fewer adults than the pass asks. A property the party cannot serve keeps the warning of its tile (placementView).
 */
function escortMinors(rows, guestCap, adults, children, babies) {
  const hasMinors = (i) => children[i] + babies[i] > 0;
  [1, ESCORT_ADULTS].forEach((target) => {
    const keeps = (j) => (target === 1 || !hasMinors(j) ? 1 : ESCORT_ADULTS);
    rows.forEach((row, i) => {
      if (!row.occupied || !hasMinors(i)) return;
      while (adults[i] < target) {
        let donor = -1;
        rows.forEach((other, j) => {
          if (j === i || !other.occupied || adults[j] <= keeps(j)) return;
          if (donor < 0 || adults[j] > adults[donor]) donor = j;
        });
        if (donor < 0) return;
        const full = adults[i] + children[i] >= guestCap[i];
        // A swap hands the donor a child: in the second pass it must still have two adults afterwards.
        if (full && (children[i] === 0 || (target === ESCORT_ADULTS && adults[donor] - 1 < ESCORT_ADULTS))) return;
        adults[donor] -= 1;
        adults[i] += 1;
        if (full) { children[i] -= 1; children[donor] += 1; }
      }
    });
  });
}

/**
 * Rules 4, 5 — the server's placement: band by band over the occupied properties, largest capacity first, after the people on extra beds. A property
 * that is not occupied holds nobody. With `auto` the server also chooses which properties are occupied (rule 4). A property's places are its typed beds
 * (`typedDoubleBeds` / `typedSingleBeds`, composed-stay-shared-options rule 21) or its `maxGuests`; its baby places are its typed cots or its `maxBabies`.
 * Starting from the numbers the rows already carry, only the difference with the party moves.
 */
function propose({
  party, properties, extraBeds = [], auto = false, spread = false, byHand = false,
}) {
  const wanted = partyOf(party);
  const onBeds = extraBedPlaced(extraBeds);
  const chosen = auto && !byHand ? chooseOccupied(properties, wanted, onBeds) : null;
  const rows = fillOrder(properties).map((p) => {
    const occupied = chosen ? chosen.has(p.propertyId) : Boolean(p.occupied);
    return {
      ...p, occupied, adults: occupied ? count(p.adults) : 0, children: occupied ? count(p.children) : 0, babies: occupied ? count(p.babies) : 0,
    };
  });
  const guestCap = rows.map((p) => (p.occupied ? placesOf(p) : 0));
  const babyCap = rows.map((p) => (p.occupied ? babyPlacesOf(p) : 0));
  const poolAdults = Math.max(0, wanted.adults - onBeds.adults);
  const poolChildren = Math.max(0, wanted.children - onBeds.children);

  // Composed-stay-party-per-property rules 7, 9 — by hand the operator's numbers stay as typed: a rise of the party is left to place (« Reste à placer »), a drop
  // is taken off the last properties of the fill order (the smallest), band by band. The beds do not move anyone: a number over them is refused on save (rule 10).
  if (byHand) {
    const kept = {
      adults: trim(rows.map((p) => p.adults), poolAdults),
      children: trim(rows.map((p) => p.children), poolChildren),
      babies: trim(rows.map((p) => p.babies), wanted.babies),
    };
    const held = new Map(rows.map((p, i) => [p.propertyId, {
      propertyId: p.propertyId, occupied: p.occupied, adults: kept.adults[i], children: kept.children[i], babies: kept.babies[i],
    }]));
    return properties.map((p) => held.get(p.propertyId));
  }

  // Composed-stay-shared-options rule 21 — once a property's beds are typed, the beds decide: the party is placed afresh, largest property first, so a property fills up
  // to its typed places instead of keeping the people an earlier placement gave it.
  const fresh = rows.some(bedsTyped);
  const from = (key) => rows.map((p) => (fresh ? 0 : p[key]));
  const adults = settle(from('adults'), guestCap.map((cap, i) => Math.max(0, cap - (fresh ? 0 : rows[i].children))), poolAdults);
  const children = settle(from('children'), guestCap.map((cap, i) => Math.max(0, cap - adults[i])), poolChildren);
  const babies = settle(from('babies'), babyCap, wanted.babies);
  if (spread) spreadOverChosen(rows, guestCap, adults, children);
  escortMinors(rows, guestCap, adults, children, babies);
  const byId = new Map(rows.map((p, i) => [p.propertyId, {
    propertyId: p.propertyId, occupied: p.occupied, adults: adults[i], children: children[i], babies: babies[i],
  }]));
  return properties.map((p) => byId.get(p.propertyId));
}

function totals({ properties, extraBeds = [] }) {
  const onBeds = extraBedPlaced(extraBeds);
  return properties.filter((p) => p.occupied).reduce((sum, p) => ({
    adults: sum.adults + count(p.adults), children: sum.children + count(p.children), babies: sum.babies + count(p.babies),
  }), onBeds);
}

// Rule 7 — « 2 adultes sans couchage » / « 1 couchage adulte de trop », « 1 bébé sans lit bébé » / « 1 lit bébé de trop ».
function gapText(band, party, placed) {
  const gap = party - placed;
  if (gap === 0) return null;
  const babies = band.key === 'babies';
  if (gap > 0) return `${plural(gap, band.one, band.many)} sans ${babies ? 'lit bébé' : 'couchage'}`;
  const over = -gap;
  if (babies) return `${over} ${over > 1 ? 'lits' : 'lit'} bébé de trop`;
  return `${over} ${over > 1 ? 'couchages' : 'couchage'} ${band.one} de trop`;
}

// What fixes the gap: place the people left out, or take back those placed beyond the party.
function remedyText(band, party, placed) {
  const gap = party - placed;
  if (gap === 0) return null;
  if (gap > 0) return band.key === 'babies' ? 'Placer dans un logement avec lit bébé.' : 'Placer dans un logement occupé ou un couchage d’appoint.';
  return band.key === 'babies' ? 'Retirer d’un logement avec lit bébé.' : 'Retirer d’un logement ou d’un couchage d’appoint.';
}

// The counter's answer (rule 24): per band, the party, what is placed, and the reason when they differ.
function summarize({ party, properties, extraBeds = [] }) {
  const wanted = partyOf(party);
  const placed = totals({ properties, extraBeds });
  const out = {};
  BANDS.forEach((band) => {
    out[band.key] = { party: wanted[band.key], placed: placed[band.key], gapText: gapText(band, wanted[band.key], placed[band.key]), remedy: remedyText(band, wanted[band.key], placed[band.key]) };
  });
  return out;
}

// Composed-stay-party-per-property rules 4-6 — per band, the people the group holds that nobody sleeps with yet (positive) or the people placed beyond the group
// (negative). The people on extra beds count as placed.
function remaining({ party, properties, extraBeds = [] }) {
  const wanted = partyOf(party);
  const placed = totals({ properties, extraBeds });
  return { adults: wanted.adults - placed.adults, children: wanted.children - placed.children, babies: wanted.babies - placed.babies };
}

// What the occupied properties and the extra beds can still take without a new bed: adults + children first, then babies.
function freePlaces({ properties, extraBeds = [] }) {
  const held = properties.filter((p) => p.occupied);
  const people = held.reduce((sum, p) => sum + Math.max(0, placesOf(p) - count(p.adults) - count(p.children)), 0)
    + extraBeds.reduce((sum, bed) => sum + Math.max(0, count(bed.beds) - count(bed.adults) - count(bed.children)), 0);
  const babies = held.reduce((sum, p) => sum + Math.max(0, babyPlacesOf(p) - count(p.babies)), 0);
  return { people, babies };
}

const refusal = (field, code, message) => ({ field, code, message });

// Multi-property-stays rule 32 — the baby beds typed per property. A property qualifies for the counter when it is occupied, has baby beds and holds someone they could
// serve (a baby, or a child as a one-property fiche allows). The typed number is bounded by the cots free for the stay across the fiche's properties
// (`cotsFree`, the server's — specs/options/baby-bed-count-independent.md rule 8): the party no longer bounds it; with no dates there is no bound.
const cotsQualify = (p) => Boolean(p.occupied) && count(p.maxBabies) > 0 && count(p.babies) + count(p.children) > 0;
const cotsFreeKnown = (p) => p.cotsFree !== null && p.cotsFree !== undefined && Number.isFinite(Number(p.cotsFree));
const cotBound = (p) => {
  if (!cotsQualify(p)) return 0;
  return cotsFreeKnown(p) ? count(p.cotsFree) : Infinity;
};
const cotsTyped = (p) => p.babyBeds !== null && p.babyBeds !== undefined && p.babyBeds !== '' && Number.isFinite(Number(p.babyBeds));
// What the property bills and stores in `reservations.babyBeds`: the typed number, else one cot per baby placed there.
const cotsOf = (p) => (cotsTyped(p) ? count(p.babyBeds) : count(p.babies));

// « 2 lits bébé libres » — what the bound is made of.
const cotLimitText = (p) => (count(p.cotsFree) > 0 ? plural(count(p.cotsFree), 'lit bébé libre', 'lits bébé libres') : 'aucun lit bébé libre');

/**
 * Rule 32 — a typed number follows a party or placement change: kept, lowered to the new bound when it exceeds it (with a note for the tile), dropped when the
 * property no longer qualifies; `reset` (« Répartir automatiquement ») puts every property back to one cot per baby. → rows with `babyBeds` (null = untyped).
 */
function reconcileCots(rows, { reset = false } = {}) {
  return rows.map((p) => {
    if (reset || !cotsTyped(p) || !cotsQualify(p)) return { ...p, babyBeds: null };
    const bound = cotBound(p);
    if (count(p.babyBeds) <= bound) return { ...p, babyBeds: count(p.babyBeds) };
    return { ...p, babyBeds: bound, babyBedsNote: `Ramené à ${bound} : ${cotLimitText(p)}.` };
  });
}

/**
 * Rules 4-7 — what refuses a save: no occupied property, a property over its capacity, an extra bed with more people than beds, a gap in a band.
 * Multi mode (multi-property-stays rules 7, 8): `occupied` reads « chosen »; none chosen is `NONE_CHOSEN`, a chosen property nobody sleeps in is
 * `EMPTY_PROPERTY`, and there are no extra beds.
 * `refusals` are `{ field, code, message }`, with `code ∈ NONE_OCCUPIED | NONE_CHOSEN | EMPTY_PROPERTY | OVER_CAPACITY | UNPLACED | OVER_PLACED`; `field` is `properties`
 * (none occupied), `properties.<propertyId>[.adults|.babies]`, `extraBeds.<index>` or a band (`adults`, `children`, `babies`) — what the client matches its rows with.
 */
// `allowEmpty` (grouped-platform-listings rule 21): on a platform stay a chosen property may have nobody placed — the feed often says one adult — it is still held and cleaned.
function check({
  party, properties, extraBeds = [], mode = 'privatization', allowEmpty = false,
}) {
  const multi = mode === 'multi';
  const refusals = [];
  if (!properties.some((p) => p.occupied)) {
    refusals.push(multi ? refusal('properties', 'NONE_CHOSEN', 'Choisir au moins un logement') : refusal('properties', 'NONE_OCCUPIED', 'Au moins un logement occupé'));
  }
  properties.forEach((p) => {
    const people = count(p.adults) + count(p.children);
    if (!p.occupied) {
      if (people + count(p.babies) > 0) refusals.push(refusal(`properties.${p.propertyId}`, 'OVER_CAPACITY', `${p.name} : personne ne peut dormir dans un logement ${multi ? 'non choisi' : 'bloqué seulement'}`));
      return;
    }
    if (multi && !allowEmpty && people + count(p.babies) === 0) refusals.push(refusal(`properties.${p.propertyId}`, 'EMPTY_PROPERTY', `${p.name} : personne n’y dort`));
    if (people > placesOf(p)) refusals.push(refusal(`properties.${p.propertyId}.adults`, 'OVER_CAPACITY', `${p.name} : ${placesOf(p)} ${placesOf(p) > 1 ? 'personnes' : 'personne'} au plus${bedsTyped(p) ? ' (lits tapés)' : ''}`));
    if (cotsTyped(p) && count(p.babyBeds) > cotBound(p)) refusals.push(refusal(`properties.${p.propertyId}.babyBeds`, 'OVER_CAPACITY', `${cotBound(p)} au plus : ${cotLimitText(p)}.`));
    if (count(p.babies) > babyPlacesOf(p)) refusals.push(refusal(`properties.${p.propertyId}.babies`, 'OVER_CAPACITY', `${p.name} : ${babyPlacesOf(p)} ${babyPlacesOf(p) > 1 ? 'lits' : 'lit'} bébé au plus`));
  });
  extraBeds.forEach((bed, index) => {
    if (count(bed.adults) + count(bed.children) > count(bed.beds)) {
      refusals.push(refusal(`extraBeds.${index}`, 'OVER_CAPACITY', `${bed.label || DEFAULT_BED_LABEL} : plus de personnes que de lits`));
    }
  });
  const placement = summarize({ party, properties, extraBeds });
  BANDS.forEach((band) => {
    const { party: wanted, placed, gapText: text } = placement[band.key];
    if (text) refusals.push(refusal(band.key, wanted > placed ? 'UNPLACED' : 'OVER_PLACED', text));
  });
  return { placement, refusals };
}

/**
 * Multi-property-stays rule 5 — the full bed inventory of the occupied (privatization) or chosen (multi) properties, used or not, and the extra beds beside it.
 * The client never adds it up.
 */
function bedInventory({ properties, extraBeds = [] }) {
  const held = properties.filter((p) => p.occupied);
  return {
    doubleBeds: held.reduce((sum, p) => sum + count(p.doubleBeds), 0),
    singleBeds: held.reduce((sum, p) => sum + count(p.singleBeds), 0),
    babyBeds: held.reduce((sum, p) => sum + count(p.maxBabies), 0),
    extraBeds: extraBeds.reduce((sum, bed) => sum + count(bed.beds), 0),
  };
}

module.exports = {
  DEFAULT_BED_LABEL, DEFAULT_BED_LABEL_EN, isUntypedBedLabel, BANDS, count, partyOf, fillOrder, propose, summarize, check, gapText, extraBedPlaced, totals, bedInventory,
  placesOf, babyPlacesOf, remaining, freePlaces, bedsTyped, cotsQualify, cotBound, cotsTyped, cotsOf, cotLimitText, reconcileCots,
};
