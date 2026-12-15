/**
 * Calendar — what the payments call of the calendar domain (above them): the platforms' payout delay.
 *
 *   getPayoutDueDaysIn(db, platform)
 *       `calendar/models/platformsModel.js`, on the given database
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `PAYMENTS_CALENDAR_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function it names;
 * a model a function needs is supplied by the composition root, never by the caller.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PAYMENTS_CALENDAR_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  getPayoutDueDaysIn: (...args) => wired().getPayoutDueDaysIn(...args),
};
