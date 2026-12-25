/**
 * Calendar — what the calendar asks of the plugins above it: what is already booked inside an absence
 * (specs/pricing/hourly-absences.md rule 16).
 *
 *   impactOf({ startAt, endAt, excludeId? }) → { sessions: [{ key, label, detail, url }], orders: [...], effects: [string] }
 *       every live plugin's `ctx.absenceImpact` answer, merged; `effects` are its dialog lines
 *       (specs/pricing/closures-absences-split.md rule 12)
 * `plugins/sdk/coreServices.js` wires it; unwired (no plugin host loaded), no plugin holds anything.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

module.exports = {
  wire,
  impactOf: (range) => (impl ? impl.impactOf(range) : { sessions: [], orders: [], effects: [] }),
};
