/**
 * `guest_app_subject_values` — the Studio's values of every place subject, one row per `(type, instanceId)` with a JSON object keyed by field
 * (specs/guest-app/guest-app-studio-subject-interface.md rules 24, 27, §5). Every reader of a lodging's or a bath's values reads through here.
 *
 * A factory: the plugin builds it on `ctx.db`, tests on an in-memory database. Written only through the engine or the models built on it, after validation.
 */

const parseJson = (text) => {
  try {
    const value = text ? JSON.parse(text) : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

function createSubjectValuesModel(db) {
  const rowOf = (type, instanceId) => db.prepare('SELECT valuesJson FROM guest_app_subject_values WHERE type = ? AND instanceId = ?').get(String(type), String(instanceId));

  /** The stored values of one instance, `null` when it was never written. */
  const get = (type, instanceId) => {
    const row = rowOf(type, instanceId);
    return row ? (parseJson(row.valuesJson) || {}) : null;
  };

  /** The stored values, `{}` for an instance never written. */
  const read = (type, instanceId) => get(type, instanceId) || {};

  /** Every instance of a type: `Map(instanceId → values)`. */
  const all = (type) => new Map(db.prepare('SELECT instanceId, valuesJson FROM guest_app_subject_values WHERE type = ?').all(String(type))
    .map((row) => [row.instanceId, parseJson(row.valuesJson) || {}]));

  /** Replaces the instance's values with `values`. */
  function replace(type, instanceId, values, at = new Date()) {
    db.prepare(`INSERT INTO guest_app_subject_values (type, instanceId, valuesJson, updatedAt) VALUES (?, ?, ?, ?)
      ON CONFLICT(type, instanceId) DO UPDATE SET valuesJson = excluded.valuesJson, updatedAt = excluded.updatedAt`)
      .run(String(type), String(instanceId), JSON.stringify(values), at.toISOString());
    return values;
  }

  /** Writes the keys of `patch` and keeps every other stored key. */
  const merge = (type, instanceId, patch, at) => replace(type, instanceId, { ...read(type, instanceId), ...patch }, at);

  const count = (type) => db.prepare('SELECT COUNT(*) AS n FROM guest_app_subject_values WHERE type = ?').get(String(type)).n;

  return {
    all, count, get, merge, read, replace,
  };
}

module.exports = createSubjectValuesModel;
