/**
 * VatRegime — what the settings read and write of the VAT regime in force, owned by finance (specs/accounting/vat-optional-mode.md).
 * Finance sits above settings, so `db/bootstrap.js` (a composition root) wires the functions when it loads; an entry point that
 * skipped the bootstrap gets a refusal rather than a silent answer.
 *
 *   inForce(db) / inForceBlock(db) / setMentionInForce(db, mention)   `finance/models/vatRegimeModel.js`
 *   forRow(db, row)                                                   `finance/models/vatRegimeModel.js` (the regime of a stay row, or of the day for `null`)
 *   editRateInForce(db, rate) / deactivateAfterCommit(links)           `finance/models/vatRegimeSwitchModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('VAT_REGIME_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  inForce: (db) => wired().inForce(db),
  inForceBlock: (db) => wired().inForceBlock(db),
  setMentionInForce: (db, mention) => wired().setMentionInForce(db, mention),
  forRow: (db, row) => wired().forRow(db, row),
  editRateInForce: (db, rate) => wired().editRateInForce(db, rate),
  deactivateAfterCommit: (links) => wired().deactivateAfterCommit(links),
};
