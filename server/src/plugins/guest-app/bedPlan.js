/**
 * The bed plan of a lodging and the assignment a guest makes on it (specs/guest-app/guest-app-party-and-beds.md rules 11-12, 17-24, 27, 29). Pure: the plan, the assignment and the
 * clock come in, nothing reads a database. The Studio field `bedPlan` validates a plan with `validatePlan`; the guest API judges an assignment with `checkAssignment` and derives
 * every count (`countersOf`, `suggest`, `planHash`) — the app draws, the server decides.
 *
 * plan: `{ floors: [{ id, name, rooms: [{ id, name, cots, note?, beds: [{ id, type, extra, note? }] }] }] }` (`note`: the optional annotation of rule 11); assignment: `{ beds: { [bedId]: persons }, cots: { [roomId]: count } }`.
 */

const crypto = require('crypto');
const { addDays, parisDate } = require('./currentStay');

/** Places of each bed type (rule 12): `extra` is always an extra bed, any other type may be flagged `extra`. */
const PLACES = Object.freeze({
  double: 2, single: 1, bunk: 2, bunk3: 3, extra: 1,
});
const TYPES = Object.freeze(Object.keys(PLACES));
const LIMITS = Object.freeze({
  floors: 6, rooms: 12, beds: 10, cots: 3, name: 60, note: 120, message: 500,
});
/** Rule 27 — the beds close this many days before the arrival, at the end of that day (Europe/Paris). */
const FREEZE_DAYS = 3;

const ID_FORMAT = /^[a-z0-9-]{1,40}$/;
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const newId = () => crypto.randomBytes(5).toString('hex');
const isExtra = (bed) => bed.type === 'extra' || bed.extra === true;

// ---------------------------------------------------------------- the plan
/**
 * The Studio's judgement of a draft plan: `{ value }` (normalised, every floor, room and bed holding a stable id — the one the draft carried, else a new one) or `{ errors }` by path.
 * An empty draft is no plan (`value: null`).
 */
function validatePlan(raw, path = 'bedPlan', makeId = newId) {
  if (raw === null || raw === undefined) return { value: null };
  const errors = {};
  const fail = (at, message) => { errors[at] = message; };
  if (!isObject(raw) || !Array.isArray(raw.floors)) return { errors: { [path]: 'Plan des couchages invalide.' } };
  if (raw.floors.length > LIMITS.floors) fail(path, `${LIMITS.floors} étages au plus.`);
  const seen = new Set();
  const idOf = (given, at) => {
    if (given === undefined || given === null || given === '') return makeId();
    if (typeof given !== 'string' || !ID_FORMAT.test(given) || seen.has(given)) { fail(at, 'Identifiant invalide.'); return null; }
    seen.add(given);
    return given;
  };
  const nameOf = (given, at, label, required = true) => {
    const name = typeof given === 'string' ? given.trim() : '';
    if (!name && required) fail(at, `${label} : un nom est attendu.`);
    else if (name.length > LIMITS.name) fail(at, `${label} : ${LIMITS.name} caractères au plus.`);
    return name;
  };
  const noteOf = (given, at) => {
    const note = typeof given === 'string' ? given.trim() : '';
    if (note.length > LIMITS.note) fail(at, `Annotation : ${LIMITS.note} caractères au plus.`);
    return note;
  };
  const floors = raw.floors.slice(0, LIMITS.floors).map((floor, fi) => {
    const fp = `${path}.floors.${fi}`;
    if (!isObject(floor) || !Array.isArray(floor.rooms)) { fail(fp, 'Étage invalide.'); return null; }
    if (floor.rooms.length > LIMITS.rooms) fail(fp, `${LIMITS.rooms} chambres au plus par étage.`);
    const rooms = floor.rooms.slice(0, LIMITS.rooms).map((room, ri) => {
      const rp = `${fp}.rooms.${ri}`;
      if (!isObject(room) || !Array.isArray(room.beds)) { fail(rp, 'Chambre invalide.'); return null; }
      if (room.beds.length > LIMITS.beds) fail(rp, `${LIMITS.beds} couchages au plus par chambre.`);
      const cots = room.cots === undefined || room.cots === null ? 0 : room.cots;
      if (!Number.isInteger(cots) || cots < 0 || cots > LIMITS.cots) fail(`${rp}.cots`, `Lits bébé : de 0 à ${LIMITS.cots}.`);
      const beds = room.beds.slice(0, LIMITS.beds).map((bed, bi) => {
        const bp = `${rp}.beds.${bi}`;
        if (!isObject(bed) || !TYPES.includes(bed.type)) { fail(`${bp}.type`, 'Type de couchage inconnu.'); return null; }
        const note = noteOf(bed.note, `${bp}.note`);
        return { id: idOf(bed.id, `${bp}.id`), type: bed.type, extra: bed.type === 'extra' || bed.extra === true, ...(note ? { note } : {}) };
      });
      const note = noteOf(room.note, `${rp}.note`);
      return {
        id: idOf(room.id, `${rp}.id`), name: nameOf(room.name, `${rp}.name`, 'Chambre'), cots: Number.isInteger(cots) ? cots : 0, ...(note ? { note } : {}), beds,
      };
    });
    return { id: idOf(floor.id, `${fp}.id`), name: nameOf(floor.name, `${fp}.name`, 'Étage', raw.floors.length > 1), rooms };
  });
  if (Object.keys(errors).length) return { errors };
  return { value: floors.length ? { floors } : null };
}

/** The plan as the guest's page reads it (and the Studio's preview, rule 39). */
const floorsView = (plan) => plan.floors.map((f) => ({
  id: f.id,
  name: f.name,
  rooms: f.rooms.map((r) => ({
    id: r.id,
    name: r.name,
    cots: r.cots,
    note: r.note || null,
    beds: r.beds.map((b) => ({
      id: b.id, type: b.type, extra: isExtra(b), places: PLACES[b.type], note: b.note || null,
    })),
  })),
}));

/** Every bed of the plan, in plan order, with its room and floor. */
const bedsOf = (plan) => (plan ? plan.floors.flatMap((f) => f.rooms.flatMap((r) => r.beds.map((b) => ({
  id: b.id, type: b.type, extra: isExtra(b), places: PLACES[b.type], roomId: r.id, roomName: r.name, floorId: f.id, note: b.note || null,
})))) : []);
const roomsOf = (plan) => (plan ? plan.floors.flatMap((f) => f.rooms) : []);
/** A plan offers beds when it holds at least one. */
const hasBeds = (plan) => bedsOf(plan).length > 0;

/** What an assignment stands on: the structure of the plan (ids, types, flags, cots), never its names — a rename keeps the assignment valid (rule 29). */
function planHash(plan) {
  const shape = plan.floors.map((f) => [f.id, f.rooms.map((r) => [r.id, r.cots, r.beds.map((b) => [b.id, b.type, isExtra(b)])])]);
  return crypto.createHash('sha1').update(JSON.stringify(shape)).digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------- counts
const sum = (record) => Object.values(record || {}).reduce((a, n) => a + n, 0);

/** Rule 12 — the fiche's counters: an occupied double is one double, an occupied single or extra bed one single, a bunk (2 or 3 places) one single per occupied place. */
function countersOf(plan, occ) {
  return bedsOf(plan).reduce((counters, bed) => {
    const n = occ[bed.id] || 0;
    if (!n) return counters;
    if (bed.type === 'double') return { ...counters, doubleBeds: counters.doubleBeds + 1 };
    return { ...counters, singleBeds: counters.singleBeds + (bed.type.startsWith('bunk') ? n : 1) };
  }, { singleBeds: 0, doubleBeds: 0 });
}

/** The cots the plan can take for `babyBeds` booked: a surplus is installed by the staff, never placed on the plan. */
const cotsToPlace = (plan, babyBeds) => Math.min(Number(babyBeds || 0), roomsOf(plan).reduce((a, r) => a + r.cots, 0));

/** The places of the regular beds still entirely free (a double holding one person is taken). */
const freeRegularPlaces = (plan, occ) => bedsOf(plan).filter((b) => !b.extra && !occ[b.id]).reduce((a, b) => a + b.places, 0);

/** Rule 19 — extra beds are offered only when the travellers still to place outnumber the places of the regular beds entirely free. */
const appointNeeded = (plan, occ, travellers) => travellers - sum(occ) > freeRegularPlaces(plan, occ);

/** Rule 17 — a double always holds two, except in a lodging with a single person to place. */
const doubleHoldsOne = (travellers) => travellers === 1;

/**
 * Rules 22, 28 — the beds and cots still to fill, from what is already placed (`current`, kept as it is): regular beds first (doubles, then the bunks — 3 places before 2 —, then the singles), extra
 * beds last, each taking its places or what is left, never one person in a double; cots in plan order up to the cots to place. Returns the whole plan, kept part included.
 */
function suggest(plan, travellers, babyBeds, current = {}) {
  const rank = {
    double: 0, bunk3: 1, bunk: 2, single: 3, extra: 4,
  };
  const ordered = bedsOf(plan).map((b, i) => ({ ...b, i })).sort((a, b) => (Number(a.extra) - Number(b.extra)) || (rank[a.type] - rank[b.type]) || (a.i - b.i));
  const beds = { ...(current.beds || {}) };
  let left = travellers - sum(beds);
  ordered.forEach((bed) => {
    if (left <= 0 || beds[bed.id]) return;
    const n = Math.min(bed.places, left);
    if (bed.type === 'double' && n < 2 && !doubleHoldsOne(travellers)) return;
    beds[bed.id] = n;
    left -= n;
  });
  const cots = { ...(current.cots || {}) };
  let babies = cotsToPlace(plan, babyBeds) - sum(cots);
  roomsOf(plan).forEach((room) => {
    const n = Math.min(room.cots - (cots[room.id] || 0), babies);
    if (n > 0) { cots[room.id] = (cots[room.id] || 0) + n; babies -= n; }
  });
  return { beds, cots };
}

/**
 * Rule 24 — the server's judgement of an assignment: `{ beds, cots }` normalised (zeros dropped) or `{ refusal }` — `planChanged` (an id the plan no longer holds) or `invalid` with
 * the reason (`shape`, `places`, `double`, `total`, `appoint`, `cots`).
 */
function checkAssignment(plan, input, { travellers, babyBeds }) {
  if (!isObject(input) || !isObject(input.beds) || !isObject(input.cots)) return { refusal: 'invalid', reason: 'shape' };
  const beds = bedsOf(plan);
  const bedById = new Map(beds.map((b) => [b.id, b]));
  const roomById = new Map(roomsOf(plan).map((r) => [r.id, r]));
  const occ = {};
  const cots = {};
  for (const [id, n] of Object.entries(input.beds)) {
    if (!Number.isInteger(n) || n < 0) return { refusal: 'invalid', reason: 'shape' };
    if (!bedById.has(id)) return { refusal: 'planChanged' };
    if (n > bedById.get(id).places) return { refusal: 'invalid', reason: 'places' };
    if (n === 1 && bedById.get(id).type === 'double' && !doubleHoldsOne(travellers)) return { refusal: 'invalid', reason: 'double' };
    if (n) occ[id] = n;
  }
  for (const [id, n] of Object.entries(input.cots)) {
    if (!Number.isInteger(n) || n < 0) return { refusal: 'invalid', reason: 'shape' };
    if (!roomById.has(id)) return { refusal: 'planChanged' };
    if (n > roomById.get(id).cots) return { refusal: 'invalid', reason: 'cots' };
    if (n) cots[id] = n;
  }
  if (sum(occ) !== travellers) return { refusal: 'invalid', reason: 'total' };
  if (sum(cots) !== cotsToPlace(plan, babyBeds)) return { refusal: 'invalid', reason: 'cots' };
  const inExtra = beds.filter((b) => b.extra).reduce((a, b) => a + (occ[b.id] || 0), 0);
  if (inExtra > 0 && freeRegularPlaces(plan, occ) >= inExtra) return { refusal: 'invalid', reason: 'appoint' };
  return { beds: occ, cots };
}

// ---------------------------------------------------------------- the freeze
/** Rule 27 — the last day the beds are open (`YYYY-MM-DD`): three days before the arrival. */
const lastOpenDay = (startDate) => addDays(String(startDate), -FREEZE_DAYS);
/** Rule 27 — frozen from the day after `lastOpenDay`, Europe/Paris (23:59 of that day is still open). */
const isFrozen = (startDate, now) => parisDate(now) > lastOpenDay(startDate);

module.exports = {
  FREEZE_DAYS, LIMITS, PLACES, TYPES, appointNeeded, bedsOf, checkAssignment, countersOf, cotsToPlace, doubleHoldsOne, floorsView, freeRegularPlaces, hasBeds, isFrozen, lastOpenDay, planHash, roomsOf, suggest, validatePlan,
};
