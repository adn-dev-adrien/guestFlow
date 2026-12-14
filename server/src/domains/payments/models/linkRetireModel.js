// Retires the open links of a stay whose amount changed (finance/models/vatRegimeSwitchModel.js).

function retireStatement(db) {
  return db.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'amount-changed' WHERE id = ? AND status = 'open'");
}

module.exports = { retireStatement };
