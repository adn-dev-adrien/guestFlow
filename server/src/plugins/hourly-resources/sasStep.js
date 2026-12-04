/**
 * The arrival SAS « Planifier » step (specs/plugins/plugins-phase-3c-hourly-resources.md rule 12; the feature
 * itself is specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.4 and §3.6).
 *
 *   - `data`: what the step shows, under `pluginData['hourly-resources']` of the SAS payload — the
 *     hours sold, placed and owed per resource, every slot of the stay already classified, and the
 *     evening supplement the placed hours owe;
 *   - `hook`: the commit contract (rule 6). The step sends `{ blocks, resourceIds }`: every block on
 *     the picker and the resources it showed, whose sessions the commit REPLACES.
 *
 * Since specs/sas/arrival-sas-rework.md rules 22-25 the property arrival SAS no longer shows that picker: its « Bain nordique » page writes at confirm time through the guest app's
 * planning (`/api/guest-app/reservations/:id/bath/…`), and the commit sends no payload for this step (the `write` below then never runs; the supplements are read from the stored sessions).
 * `data` serves that page: the sessions with their day, the hours left to place and `persons`.
 */

const sdk = require('../sdk');
const { weekdayLabel } = require('./availability');

const NO_STEP = { applicable: false, resources: [] };
const moveLock = () => sdk.coreModule('sessionMoveLock');
const equipment = () => sdk.coreModule('sessionEquipment');
const personsOf = (reservation) => Math.max(0, (Number(reservation.adults) || 0) + (Number(reservation.children) || 0));

const minutesOf = (time) => { const [h, m] = String(time).split(':').map(Number); return h * 60 + m; };
/** « 17:00 » → « 17 h », « 17:30 » → « 17 h 30 ». */
const startLabelOf = (time) => { const [h, m] = String(time).split(':'); return Number(m) ? `${Number(h)} h ${m}` : `${Number(h)} h`; };
/** The session's length: « 45 min », « 1 h », « 1 h 30 ». */
function durationLabelOf(start, end) {
  const total = Math.max(0, minutesOf(end) - minutesOf(start));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}
const personsLabelOf = (n) => (n > 0 ? `${n} personne${n > 1 ? 's' : ''}` : '');

function createSasStep({ db, scheduling, reservations, now = () => new Date() }) {
  // Per-person equipment rule 19: what the stay's managed equipment held before this commit's `write`, for the `after` that moves the line by the difference.
  const managedBefore = new Map();

  const data = (reservationId) => {
    const reservation = reservations.getByIdWithDetails(reservationId);
    if (!reservation) return NO_STEP;
    const payload = scheduling().getSchedulingPayload(reservation, { withDays: false });
    // Arrival-sas-rework rule 22 — what the « Bain nordique » page names of each session (its day, hour and length, said by the server) and the party beside it.
    const persons = personsOf(reservation);
    return {
      ...payload,
      persons,
      personsLabel: personsLabelOf(persons),
      resources: payload.resources.map((resource) => ({
        ...resource,
        sessions: resource.sessions.map((session) => ({
          ...session, dayLabel: weekdayLabel(session.date), startLabel: startLabelOf(session.start), durationLabel: durationLabelOf(session.start, session.end),
        })),
      })),
    };
  };

  const blocksOf = (payload) => (payload && Array.isArray(payload.blocks) ? payload.blocks : []);
  // The resources the picker showed: each one's sessions are replaced, even by none.
  const resourceIdsOf = (payload) => (payload && Array.isArray(payload.resourceIds) ? payload.resourceIds.map(Number) : []);
  const verdictFor = (reservation, payload) => scheduling().validateBlocks({
    reservation, blocks: blocksOf(payload), resourceIds: resourceIdsOf(payload),
  });

  const hook = {
    step: 'resourceScheduling',
    // Rule 27 of the feature spec — the picker offers bookable slots only, but its payload may be
    // stale by the time it commits: everything is re-checked and a conflict aborts the whole commit.
    validate(reservation, payload) {
      // Resource-ignition-task rule 9 — a session being lit, or lit, is not moved from the SAS either.
      // Guest-bath-session-move rule 8 — the warning is answered by the confirmed commit (`confirmHeatingMove: true`).
      const locked = moveLock().confirmedMove(payload) ? null : scheduling().lockedMove({ reservation, blocks: blocksOf(payload), resourceIds: resourceIdsOf(payload), now: now() });
      if (locked) return { ok: false, status: 409, body: { error: moveLock().CODE, message: moveLock().MESSAGE, session: locked } };
      const verdict = verdictFor(reservation, payload);
      if (!verdict.ok) return { ok: false, status: 409, body: { error: 'SLOT_CONFLICT', block: verdict.block, reason: verdict.reason } };
      // Rule 20 — the counts may go down to what the stay already sold at arrival, no lower.
      if (!db) return { ok: true };
      const totals = equipment().totalsAfterPicker(db, reservation.id, { blocks: blocksOf(payload), resourceIds: resourceIdsOf(payload) });
      for (const [optionId, total] of totals) {
        const floor = equipment().arrivalFloorUnits(db, reservation.id, optionId);
        if (floor && total < floor.units) {
          return { ok: false, status: 400, body: { error: `Déjà vendu à l’arrivée : au moins ${floor.units} ${floor.label} sur les séances.`, code: 'EQUIPMENT_INVALID' } };
        }
      }
      return { ok: true };
    },
    // Rule 20 — the counts the picker raised ARE a sale at arrival: an ordinary SAS-origin option row of the article, in the recap and the arrival complement like any option sold there.
    // The step ran: what it sells of each article (none = the row goes). The step did not run: the units this SAS already sold stay.
    soldOptions(reservation, payload) {
      if (!db) return undefined;
      if (payload === undefined) {
        const held = [...equipment().equipmentArticles(db, reservation.id)]
          .map((optionId) => ({ optionId, units: equipment().sasSoldUnits(db, reservation.id, optionId) })).filter((sale) => sale.units > 0);
        return held.length ? held : undefined;
      }
      return equipment().saleAtArrival(db, reservation.id, equipment().totalsAfterPicker(db, reservation.id, { blocks: blocksOf(payload), resourceIds: resourceIdsOf(payload) }));
    },
    // Rules 30, 32 — the evening supplement of every hour on a slot, recomputed on every commit: the
    // step's blocks when it ran, the stored sessions otherwise. specs/pricing/pricing-components.md rule 90.3 — it is the evening component of
    // the resource's session line: every sold resource is named, 0 € included, so a component the sessions left shrinks back.
    complementItems(reservation, payload) {
      const supplements = payload === undefined
        ? scheduling().storedSupplements(reservation)
        : verdictFor(reservation, payload).supplements;
      const owed = new Map(supplements.map((s) => [Number(s.resourceId), s]));
      const sold = scheduling().soldSchedulableResources(reservation);
      const named = [...owed.values(), ...sold.filter((e) => !owed.has(Number(e.resource.id)))
        .map((e) => ({ resourceId: Number(e.resource.id), label: `${e.resource.name} — supplément soirée`, amount: 0 }))];
      return named.map((s) => ({
        key: `evening:${s.resourceId}`, label: s.label, amount: s.amount, component: { kind: 'evening', resourceId: Number(s.resourceId) },
      }));
    },
    // Rule 19 — the stay's managed equipment line follows the counts the commit just wrote, through the fiche's own save (frozen-at-arrival and the money routing are the engine's):
    // moved by the difference between what the sessions held before the commit and what they hold now, the units sold at the SAS apart. A refusal is the caller's to answer.
    after(reservation) {
      const before = managedBefore.get(Number(reservation.id));
      managedBefore.delete(Number(reservation.id));
      if (!before) return null;
      const held = equipment().managedByArticle(db, reservation.id);
      if ([...before].every(([optionId, units]) => held.get(optionId) === units)) return null;
      const restated = sdk.coreModule('extraSale').restateStay(reservation.id, { equipmentBefore: before });
      return restated.status === 200 ? null : { status: restated.status, body: restated.body };
    },
    // Rule 26 — replace, never append, and only for the resources the payload names: a resource the
    // operator never saw keeps its sessions.
    write(db, reservation, payload) {
      managedBefore.set(Number(reservation.id), equipment().managedByArticle(db, reservation.id));
      const byResource = new Map(resourceIdsOf(payload).map((id) => [id, []]));
      for (const block of blocksOf(payload)) {
        const key = Number(block && block.resourceId);
        if (!key) continue;
        if (!byResource.has(key)) byResource.set(key, []);
        // Rule 19 — the picker's count of the resource's equipment rides on its block; none sent keeps the stored one (below).
        byResource.get(key).push({ date: block.date, start: block.start, end: block.end, ...(Number.isInteger(Number(block.equipment)) && block.equipment !== null && block.equipment !== '' ? { equipment: Math.max(0, Number(block.equipment)) } : {}) });
      }
      // Rule 85: the picker shows the resource's sessions whatever the number of lines that sold it, and replaces them as a whole: the
      // resource's first line takes the new set, a later line of it is emptied (its hours live in the set now), never written twice.
      const hasLineId = db.prepare('PRAGMA table_info(reservation_resources)').all().some((c) => c.name === 'lineId');
      const writeFirst = db.prepare(hasLineId
        ? 'UPDATE reservation_resources SET sessions = ? WHERE lineId = (SELECT MIN(lineId) FROM reservation_resources WHERE reservationId = ? AND resourceId = ?)'
        : 'UPDATE reservation_resources SET sessions = ? WHERE reservationId = ? AND resourceId = ?');
      const emptyOthers = hasLineId
        ? db.prepare(`UPDATE reservation_resources SET sessions = '[]' WHERE reservationId = ? AND resourceId = ? AND sessions IS NOT NULL AND TRIM(sessions) NOT IN ('', '[]')
            AND lineId <> (SELECT MIN(lineId) FROM reservation_resources WHERE reservationId = ? AND resourceId = ?)`) : null;
      // Loop r3 R3-2 — a block placed where a stored session of a continued bath lay keeps that session's rank origin; the picker never sends it back.
      // Rule 9 of the ignition task — an unchanged session keeps its ticks too: a re-saved SAS must not lift the lock a « Démarrer » put on it.
      const storedRanks = new Map();
      // specs/resources/per-person-equipment.md rule 18 — the count typed on a session stays on it when the picker moves nothing: the picker never sends it back.
      const storedEquipment = new Map();
      const storedTicks = new Map();
      try {
        for (const row of db.prepare('SELECT resourceId, sessions, rankAfterMinutes FROM reservation_resources WHERE reservationId = ? AND sessions IS NOT NULL').all(Number(reservation.id))) {
          const held = JSON.parse(row.sessions) || [];
          held.filter((s) => Number(s && s.equipment) > 0).forEach((s) => storedEquipment.set(`${row.resourceId}|${s.date}|${s.start}|${s.end}`, Number(s.equipment)));
          const own = held.filter((s) => Number(s && s.rankAfterMinutes) > 0);
          own.forEach((s) => storedRanks.set(`${row.resourceId}|${s.date}|${s.start}|${s.end}`, Number(s.rankAfterMinutes)));
          if (own.length === 0 && Number(row.rankAfterMinutes) > 0 && held.length > 0) {
            const first = held.reduce((best, s) => (`${s.date}T${s.start}` < `${best.date}T${best.start}` ? s : best), held[0]);
            storedRanks.set(`${row.resourceId}|${first.date}|${first.start}|${first.end}`, Number(row.rankAfterMinutes));
          }
        }
      } catch { /* no stored ranks, or a schema without the column */ }
      try {
        for (const row of db.prepare('SELECT resourceId, sessions FROM reservation_resources WHERE reservationId = ? AND sessions IS NOT NULL').all(Number(reservation.id))) {
          (JSON.parse(row.sessions) || []).forEach((s) => {
            if (s && (s.done || s.ignitionDone)) storedTicks.set(`${row.resourceId}|${s.date}|${s.start}`, { ...(s.done ? { done: true } : {}), ...(s.ignitionDone ? { ignitionDone: true } : {}) });
          });
        }
      } catch { /* no stored sessions to carry the ticks of */ }
      for (const [resourceId, sessions] of byResource) {
        sessions.forEach((s, i) => {
          const at = `${resourceId}|${s.date}|${s.start}|${s.end}`;
          const rank = storedRanks.get(at);
          const equipment = storedEquipment.get(at);
          sessions[i] = {
            ...s,
            ...(rank ? { rankAfterMinutes: rank } : {}),
            ...(storedTicks.get(`${resourceId}|${s.date}|${s.start}`) || {}),
            ...(equipment && s.equipment === undefined ? { equipment } : {}),
          };
        });
        sessions.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.start).localeCompare(String(b.start)));
      }
      // Rule 8 — a moved session keeps its « Démarrer » tick on the same day and loses it on another.
      moveLock().settleTicks([...byResource].map(([resourceId, sessions]) => ({ resourceId, sessions })), {
        storedOf: (resourceId) => db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?').all(Number(reservation.id), resourceId)
          .flatMap((row) => { try { const list = JSON.parse(row.sessions || '[]'); return Array.isArray(list) ? list.filter((s) => s && s.date) : []; } catch { return []; } }),
      });
      for (const [resourceId, sessions] of byResource) {
        writeFirst.run(JSON.stringify(sessions), Number(reservation.id), resourceId);
        if (emptyOthers) emptyOthers.run(Number(reservation.id), resourceId, Number(reservation.id), resourceId);
      }
    },
  };

  return { data, hook };
}

module.exports = { createSasStep };
