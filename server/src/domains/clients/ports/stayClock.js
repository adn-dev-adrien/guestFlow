/**
 * StayClock — the Paris calendar-day questions the client lists ask of a stay's dates, answered by the pricing's stay clock (above
 * clients). `db/bootstrap.js` (a composition root) wires them.
 *
 *   dayReached(day, today) / dayPassed(day, today)   `pricing/utils/pricing/stayClock.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CLIENT_STAY_CLOCK_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  dayReached: (...args) => wired().dayReached(...args),
  dayPassed: (...args) => wired().dayPassed(...args),
};
