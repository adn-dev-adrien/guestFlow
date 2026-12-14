// The reservation writes of a payment booked after a withdrawn link changed the amounts (finance/models/ledgerLinks.js).
// The caller owns the transaction; each function is one statement.

function setFullAmounts(database, deposit, balance, id) {
  database.prepare(`UPDATE reservations SET depositAmountOverride = ?, depositAmount = ?, balanceAmount = ?,
        updatedAt = datetime('now') WHERE id = ?`)
    .run(deposit, deposit, balance, id);
}

function setDepositAmounts(database, paidAmount, balance, id) {
  database.prepare(`UPDATE reservations SET depositAmountOverride = ?, depositAmount = ?, balanceAmount = ?,
        depositDisabled = 0, updatedAt = datetime('now') WHERE id = ?`)
    .run(paidAmount, paidAmount, balance, id);
}

function setComplementAmount(database, amount, id) {
  database.prepare("UPDATE reservations SET complementAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(amount, id);
}

function setBalanceAmount(database, amount, id) {
  database.prepare("UPDATE reservations SET balanceAmount = ?, updatedAt = datetime('now') WHERE id = ?").run(amount, id);
}

function addUpdateHistory(database, id, changes) {
  database.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'update', ?)")
    .run(id, JSON.stringify(changes));
}

function setComplementPaid(database, paid, date, cash, id) {
  database.prepare("UPDATE reservations SET complementPaid = ?, complementPaidDate = ?, complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?")
    .run(paid, date, cash, id);
}

module.exports = { setFullAmounts, setDepositAmounts, setComplementAmount, setBalanceAmount, addUpdateHistory, setComplementPaid };
