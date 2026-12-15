/**
 * The contribs of paid lines since removed from the fiche, as `reservations.removedLineContribs` stores them (JSON list of
 * `{ key, label, bucket, acompteContribTtc, soldeContribTtc }`; specs/accounting/accounting-books-the-money-collected.md rule 17).
 * Pure: the reading the pricing's refunds need, below the reservations that write the column.
 */

function parseRemovedLineContribs(raw) {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((entry) => entry && entry.key) : [];
  } catch {
    return [];
  }
}

module.exports = { parseRemovedLineContribs };
