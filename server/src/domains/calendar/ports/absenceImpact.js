/**
 * Calendar — what the calendar asks of the plugins above it: what is already booked inside an absence
 * (specs/pricing/hourly-absences.md rule 16).
 *
 *   impactOf({ startAt, endAt }) → { sessions: [{ key, label, detail, url }], orders: [...] }
 *       every live plugin's `ctx.absenceImpact` answer, merged
 * `plugins/sdk/coreServices.js` wires it; unwired (no plugin host loaded), no plugin holds anything.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

module.exports = {
  wire,
  impactOf: (range) => (impl ? impl.impactOf(range) : { sessions: [], orders: [] }),
};
