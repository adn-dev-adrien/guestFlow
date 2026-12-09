/**
 * « Forfait privatisation » (specs/reservations/multi-property-stays.md rule 13): a mandatory catalogue option, priced per night on the Options page,
 * created by the plugin's install and found afterwards by its tag. It is linked to no property — a stay-level article that only a privatization carries.
 */

const FEE_TAG = 'privatization_fee';
const FEE_TITLE = 'Forfait privatisation';

/**
 * Idempotent: found by its tag, never duplicated by a reinstall; an option the operator already titled « Forfait privatisation » without the tag is left alone
 * and a second one is created (rule 13, accepted). → the option's id.
 */
function ensureFeeOption(db) {
  const found = db.prepare('SELECT id FROM options WHERE autoOptionType = ? ORDER BY id LIMIT 1').get(FEE_TAG);
  if (found) return Number(found.id);
  const created = db.prepare('INSERT INTO options (title, priceType, price, autoOptionType) VALUES (?, ?, 0, ?)').run(FEE_TITLE, 'per_night', FEE_TAG);
  return Number(created.lastInsertRowid);
}

/** The live fee option (not archived), or null: archived or untagged, a new privatization carries no forfait line (rule 13). */
function liveFeeOption(db) {
  const row = db.prepare('SELECT id, title, price FROM options WHERE autoOptionType = ? AND archivedAt IS NULL ORDER BY id LIMIT 1').get(FEE_TAG);
  return row ? { id: Number(row.id), title: row.title, perNight: Number(row.price) || 0 } : null;
}

/** Rule 21ter — the fee option's id, archived or not (a stored fiche keeps its sold line), or null: where a blocked-only property folds on the devis PDF. */
function feeOptionId(db) {
  const row = db.prepare('SELECT id FROM options WHERE autoOptionType = ? ORDER BY id LIMIT 1').get(FEE_TAG);
  return row ? Number(row.id) : null;
}

module.exports = { FEE_TAG, FEE_TITLE, ensureFeeOption, liveFeeOption, feeOptionId };
