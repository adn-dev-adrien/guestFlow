/**
 * The `hourly-slot` fulfilment adapter (specs/pricing/pricing-components.md §3 rule 49, SDK 2.30.0): a resource sold by the hour and placed on a
 * planning takes a slot, and a sale of it is refused when the slot is taken.
 *
 *   reserve(draft)         validates the sessions against the planning (stays' sessions, standalone bookings, the holds other plugins
 *                          declare through `resourceHolds`, heat-up and turnover — all the occupancy's) → { hold } | { refusal }
 *   confirm(hold, line)    the same judgement again, authoritative, inside the sale transaction and before the line is written →
 *                          { ok } | { refusal: SLOT_TAKEN | SESSION_OUT_OF_HOURS } (the latter when every refused session is misplaced, none taken)
 *   release(hold, reason)  nothing to free: the slot belongs to the sessions of the line, which leave with it. A card hold of the guest
 *                          app is that plugin's own `resourceHolds` entry and lapses with it.
 *
 * `draft` and `line` are `{ resourceId, propertyId, stay: { startDate, endDate, checkInTime, checkOutTime }, sessions, now? }`.
 */
const SLOT_TAKEN = Object.freeze({ code: 'SLOT_TAKEN', message: 'Ce créneau n’est plus disponible.' });

// Loop Dec r2 (resource-hourly-scheduling rule 20) — a session the planning would never offer (not on the grid nor chained to a use, wrong length, outside the opening hours or on a closed day)
// is not « taken » by anybody: it is told as what it is, so the operator is not sent looking for a taker.
const OUT_OF_HOURS = Object.freeze({ code: 'SESSION_OUT_OF_HOURS', message: 'Séance hors des créneaux de la ressource.' });
const PLACEMENT_REASONS = new Set(['duration', 'closed']);
const refusalOf = (results) => {
  const failed = (results || []).filter((result) => result && result.ok === false);
  return failed.length > 0 && failed.every((result) => PLACEMENT_REASONS.has(result.reason)) ? OUT_OF_HOURS : SLOT_TAKEN;
};

const holdIdOf = (draft) => `hourly-slot:${draft.resourceId}:${(draft.sessions || []).map((s) => `${s.date}@${s.start}-${s.end}`).join(',')}`;

function createBathFulfilment({ slotAvailability }) {
  const judge = (draft) => {
    const verdict = slotAvailability.validate({
      resourceId: draft.resourceId, propertyId: draft.propertyId, stay: draft.stay, sessions: draft.sessions || [], now: draft.now,
      ...(draft.heatFrom ? { heatFrom: draft.heatFrom } : {}),
      ...(draft.customerChannel ? { customerChannel: true } : {}),
    });
    if (!verdict) return { ok: true, unmanaged: true };
    return verdict.ok ? { ok: true } : { ok: false, results: verdict.results };
  };
  return {
    id: 'hourly-slot',
    reserve(draft) {
      if (!Array.isArray(draft.sessions) || draft.sessions.length === 0) return { hold: null };
      const verdict = judge(draft);
      if (!verdict.ok) return { refusal: { ...refusalOf(verdict.results), results: verdict.results } };
      return { hold: verdict.unmanaged ? null : { id: holdIdOf(draft), expiresAt: null } };
    },
    confirm(hold, line) {
      if (!hold) return { ok: true };
      const verdict = judge(line);
      return verdict.ok ? { ok: true } : { refusal: { ...refusalOf(verdict.results), results: verdict.results } };
    },
    release() {},
  };
}

module.exports = { createBathFulfilment, SLOT_TAKEN, OUT_OF_HOURS };
