// Removal of one payment settlement row (finance/models/prepaidReceipts.js undoes a prepaid receipt).

function deleteById(database, id) {
  database.prepare('DELETE FROM payment_settlements WHERE id = ?').run(id);
}

module.exports = { deleteById };
