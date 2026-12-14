/**
 * `app_settings` columns added by a boot migration: a column already present is left alone, and a concurrent
 * « duplicate column name » is not an error. The column list is read when the adder is made, so one adder serves
 * the steps that follow it (specs/tech/architecture-boundaries.md rule 8).
 */
function appSettingsColumnAdder(db) {
  const appSettingsCols = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
  return (col, sql) => {
    if (!appSettingsCols.includes(col)) {
      try { db.exec(sql); } catch (e) {
        if (!String(e?.message || '').includes('duplicate column name')) throw e;
      }
    }
  };
}

module.exports = { appSettingsColumnAdder };
