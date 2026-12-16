/**
 * Finance — what the client delete guard reads of the refunds and the platform penalties, owned by the finance (above the clients): a stay
 * with a refund or a penalty is never deleted. `db/bootstrap.js` (a composition root) wires it (specs/tech/owner-read-views.md, rule 6).
 *
 *   findRefunds(db, marks, ids) / findPlatformPenalties(db, marks, ids)   `finance/models/clientFinanceReadsModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CLIENT_FINANCE_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  findRefunds: (...args) => wired().findRefunds(...args),
  findPlatformPenalties: (...args) => wired().findPlatformPenalties(...args),
};
