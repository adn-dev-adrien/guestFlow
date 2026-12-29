/**
 * `purchase_reminder_log` — what has been announced (specs/options/option-purchase-reminder.md rule 10): one row per article, booking and day.
 */

function buildModel(database) {
  return {
    has: ({ source, key }, optionId, date) => Boolean(database.prepare('SELECT 1 FROM purchase_reminder_log WHERE source = ? AND sourceId = ? AND optionId = ? AND date = ?')
      .get(source, key, optionId, date)),
    add: ({ source, key }, optionId, date) => database.prepare('INSERT OR IGNORE INTO purchase_reminder_log (source, sourceId, optionId, date) VALUES (?, ?, ?, ?)')
      .run(source, key, optionId, date),
    pruneBefore: (date) => database.prepare('DELETE FROM purchase_reminder_log WHERE date < ?').run(date),
  };
}

module.exports = { buildModel };
