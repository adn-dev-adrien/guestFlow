/**
 * The legacy `app_settings` columns a plugin used to own (specs/tech/architecture-boundaries.md rules 5 and 7), written for it on the
 * caller's handle: the plugin's erasure puts them back to their defaults, so that its copy migration, forgotten with the erasure and
 * rerun at the next install, does not hand the erased values back.
 */

const COLUMN = /^[A-Za-z][A-Za-z0-9_]*$/;

function create(database) {
  return {
    /** `values` is `{ column: value }`; a column the table does not hold is skipped. */
    resetLegacyColumns(values) {
      const cols = new Set(database.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name));
      const keys = Object.keys(values || {}).filter((key) => COLUMN.test(key) && cols.has(key));
      if (keys.length === 0) return;
      database.prepare(`UPDATE app_settings SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = 1`).run(...keys.map((key) => values[key]));
    },
  };
}

module.exports = { create };
