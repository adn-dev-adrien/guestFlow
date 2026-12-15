/**
 * Calendar — what the devis call of the calendar domain (above them): the closures of the establishment.
 *
 *   findCoveringClosureOn(db, propertyId, startDate, endDate)
 *       `calendar/models/establishmentClosuresModel.js`, on the given database
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `DEVIS_CALENDAR_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function it names.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('DEVIS_CALENDAR_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  findCoveringClosureOn: (...args) => wired().findCoveringClosureOn(...args),
};
