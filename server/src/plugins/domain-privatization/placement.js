/**
 * Placement of the party of a privatization over its properties and extra beds (specs/reservations/domain-privatization.md rules 5-7, 24).
 * Pure: no database, no clock. A property row is `{ propertyId, name, occupied, maxGuests, maxBabies, adults, children, babies }`; an extra bed
 * line `{ beds, adults, children }`. Adults and children share a property's `maxGuests` (one bed each); babies fill its `maxBabies` baby beds.
 */

const BANDS = Object.freeze([
  { key: 'adults', one: 'adulte', many: 'adultes' },
  { key: 'children', one: 'enfant', many: 'enfants' },
  { key: 'babies', one: 'bébé', many: 'bébés' },
]);

const count = (value) => Math.max(0, Math.floor(Number(value) || 0));
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

function partyOf(source) {
  return { adults: count(source && source.adults), children: count(source && source.children), babies: count(source && source.babies) };
}

// The people the operator already put on extra beds, per band (babies are never placed there).
function extraBedPlaced(extraBeds) {
  return (extraBeds || []).reduce((sum, bed) => ({
    adults: sum.adults + count(bed.adults), children: sum.children + count(bed.children), babies: 0,
  }), { adults: 0, children: 0, babies: 0 });
}

// Fills `slots` (capacities in name order) to hold `target` people, starting from what is `current` there: a surplus is taken off the last slots, a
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

/**
 * Rule 5 — the server's placement: band by band over the occupied properties in the order given, after the people on extra beds. A property that is
 * not occupied holds nobody. Starting from the numbers the rows already carry, only the difference with the party moves.
 */
function propose({ party, properties, extraBeds = [] }) {
  const wanted = partyOf(party);
  const onBeds = extraBedPlaced(extraBeds);
  const rows = properties.map((p) => ({ ...p, adults: p.occupied ? count(p.adults) : 0, children: p.occupied ? count(p.children) : 0, babies: p.occupied ? count(p.babies) : 0 }));
  const guestCap = rows.map((p) => (p.occupied ? count(p.maxGuests) : 0));
  const babyCap = rows.map((p) => (p.occupied ? count(p.maxBabies) : 0));

  const adults = settle(rows.map((p) => p.adults), guestCap.map((cap, i) => Math.max(0, cap - rows[i].children)), Math.max(0, wanted.adults - onBeds.adults));
  const children = settle(rows.map((p) => p.children), guestCap.map((cap, i) => Math.max(0, cap - adults[i])), Math.max(0, wanted.children - onBeds.children));
  const babies = settle(rows.map((p) => p.babies), babyCap, wanted.babies);
  return rows.map((p, i) => ({
    propertyId: p.propertyId, occupied: p.occupied, adults: adults[i], children: children[i], babies: babies[i],
  }));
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

const refusal = (field, code, message) => ({ field, code, message });

/**
 * Rules 4-7 — what refuses a save: no occupied property, a property over its capacity, an extra bed with more people than beds, a gap in a band.
 * `refusals` are `{ field, code, message }`, with `code ∈ NONE_OCCUPIED | OVER_CAPACITY | UNPLACED | OVER_PLACED`; `field` is `properties` (none occupied),
 * `properties.<propertyId>[.adults|.babies]`, `extraBeds.<index>` or a band (`adults`, `children`, `babies`) — what the client matches its rows with.
 */
function check({ party, properties, extraBeds = [] }) {
  const refusals = [];
  if (!properties.some((p) => p.occupied)) refusals.push(refusal('properties', 'NONE_OCCUPIED', 'Au moins un logement occupé'));
  properties.forEach((p) => {
    const people = count(p.adults) + count(p.children);
    if (!p.occupied) {
      if (people + count(p.babies) > 0) refusals.push(refusal(`properties.${p.propertyId}`, 'OVER_CAPACITY', `${p.name} : personne ne peut dormir dans un logement bloqué seulement`));
      return;
    }
    if (people > count(p.maxGuests)) refusals.push(refusal(`properties.${p.propertyId}.adults`, 'OVER_CAPACITY', `${p.name} : ${count(p.maxGuests)} personnes au plus`));
    if (count(p.babies) > count(p.maxBabies)) refusals.push(refusal(`properties.${p.propertyId}.babies`, 'OVER_CAPACITY', `${p.name} : ${count(p.maxBabies)} ${count(p.maxBabies) > 1 ? 'lits' : 'lit'} bébé au plus`));
  });
  extraBeds.forEach((bed, index) => {
    if (count(bed.adults) + count(bed.children) > count(bed.beds)) {
      refusals.push(refusal(`extraBeds.${index}`, 'OVER_CAPACITY', `${bed.label || 'Couchage d’appoint'} : plus de personnes que de lits`));
    }
  });
  const placement = summarize({ party, properties, extraBeds });
  BANDS.forEach((band) => {
    const { party: wanted, placed, gapText: text } = placement[band.key];
    if (text) refusals.push(refusal(band.key, wanted > placed ? 'UNPLACED' : 'OVER_PLACED', text));
  });
  return { placement, refusals };
}

module.exports = {
  BANDS, count, partyOf, propose, summarize, check, gapText, extraBedPlaced, totals,
};
