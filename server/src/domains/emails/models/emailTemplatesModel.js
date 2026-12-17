/**
 * Email templates model — sole DB access for `email_templates`
 * (specs/emails/email-automation.md §4.1).
 *
 * Exports a default model bound to the production database, and a `buildModel(db)`
 * factory so tests can run against an in-memory schema.
 *
 * API:
 *   list()                → all rows sorted (dayOffset ASC, name ASC)
 *   findById(id)          → single row or undefined
 *   findByStableKey(key)  → single row or undefined (registry diagnostics)
 *   listEnabled()         → enabled = 1 only, sorted (dayOffset ASC, id ASC)
 *   insert(payload)       → created row (stableKey NOT writable from outside the seed)
 *   update(id, payload)   → updated row; missing keys preserve existing values
 *   remove(id)            → boolean (true when a row was deleted)
 *   nextStay(today, offsetDays) → { startDate, endDate, propertyName } | null — the « Quand ? » example
 */

const { withComposedPropertyLabel } = require('../../catalogue/utils/stayComposers');

function buildModel(database) {
  // Bilingual columns (specs/emails/email-language-fr-en.md) are optional in minimal/legacy schemas. Detect them
  // once so SELECT/INSERT/UPDATE include subjectEn/bodyEn only when present — keeps test DDLs simple.
  const HAS_EN_COLS = (() => {
    try { return database.prepare('PRAGMA table_info(email_templates)').all().some((c) => c.name === 'bodyEn'); }
    catch { return false; }
  })();
  const EN_SELECT = HAS_EN_COLS ? ', subjectEn, bodyEn' : '';
  // The scheduling anchor (specs/payments/online-payments-qonto.md §3.8 + specs/payments/payment-schedule-and-cancellation.md
  // §3.7 rule 41) decides which date a template counts its offset from. It MUST travel with the row:
  // the auto-send cron picks its query from it, and a missing value silently degrades every payment
  // reminder back to an arrival-relative send. Optional in minimal/legacy schemas, like the EN columns.
  const HAS_ANCHOR_COL = (() => {
    try { return database.prepare('PRAGMA table_info(email_templates)').all().some((c) => c.name === 'anchor'); }
    catch { return false; }
  })();
  const ANCHOR_SELECT = HAS_ANCHOR_COL ? ', anchor' : '';
  const SELECT_COLS = `id, stableKey, name, subject, body${EN_SELECT}${ANCHOR_SELECT}, dayOffset, sendMode, enabled, createdAt, updatedAt`;

  const listStmt = database.prepare(
    `SELECT ${SELECT_COLS} FROM email_templates ORDER BY dayOffset ASC, name ASC`
  );
  const findByIdStmt = database.prepare(
    `SELECT ${SELECT_COLS} FROM email_templates WHERE id = ?`
  );
  const findByStableKeyStmt = database.prepare(
    `SELECT ${SELECT_COLS} FROM email_templates WHERE stableKey = ?`
  );
  const listEnabledStmt = database.prepare(
    `SELECT ${SELECT_COLS} FROM email_templates WHERE enabled = 1 ORDER BY dayOffset ASC, id ASC`
  );

  // INSERT — stableKey is deliberately omitted: only the registry seed sets it (§4.3).
  const insertStmt = database.prepare(HAS_EN_COLS
    ? `INSERT INTO email_templates (name, subject, body, subjectEn, bodyEn, dayOffset, sendMode, enabled)
       VALUES (@name, @subject, @body, @subjectEn, @bodyEn, @dayOffset, @sendMode, @enabled)`
    : `INSERT INTO email_templates (name, subject, body, dayOffset, sendMode, enabled)
       VALUES (@name, @subject, @body, @dayOffset, @sendMode, @enabled)`);

  // Per-field 3-way UPDATE — every field is rewritten with COALESCE(?, currentValue) so a
  // partial payload preserves the existing row's other columns.
  const updateStmt = database.prepare(`
    UPDATE email_templates SET
      name      = COALESCE(@name,      name),
      subject   = COALESCE(@subject,   subject),
      body      = COALESCE(@body,      body),${HAS_EN_COLS ? `
      subjectEn = COALESCE(@subjectEn, subjectEn),
      bodyEn    = COALESCE(@bodyEn,    bodyEn),` : ''}
      dayOffset = COALESCE(@dayOffset, dayOffset),
      sendMode  = COALESCE(@sendMode,  sendMode),
      enabled   = COALESCE(@enabled,   enabled),
      updatedAt = datetime('now')
    WHERE id = @id
  `);

  const deleteStmt = database.prepare('DELETE FROM email_templates WHERE id = ?');

  function list() {
    return listStmt.all();
  }

  function findById(id) {
    return findByIdStmt.get(Number(id));
  }

  function findByStableKey(key) {
    return findByStableKeyStmt.get(String(key || ''));
  }

  function listEnabled() {
    return listEnabledStmt.all();
  }

  function insert(payload) {
    const row = {
      name:      String(payload.name || '').trim(),
      subject:   String(payload.subject || ''),
      body:      String(payload.body || ''),
      dayOffset: Number(payload.dayOffset || 0),
      sendMode:  payload.sendMode === 'auto' ? 'auto' : 'manual',
      enabled:   payload.enabled === false ? 0 : 1,
    };
    if (HAS_EN_COLS) {
      row.subjectEn = payload.subjectEn === undefined || payload.subjectEn === null ? null : String(payload.subjectEn);
      row.bodyEn    = payload.bodyEn === undefined || payload.bodyEn === null ? null : String(payload.bodyEn);
    }
    const info = insertStmt.run(row);
    return findById(info.lastInsertRowid);
  }

  function update(id, payload) {
    const params = {
      id: Number(id),
      name:      payload.name === undefined ? null : String(payload.name || '').trim(),
      subject:   payload.subject === undefined ? null : String(payload.subject || ''),
      body:      payload.body === undefined ? null : String(payload.body || ''),
      dayOffset: payload.dayOffset === undefined ? null : Number(payload.dayOffset),
      sendMode:  payload.sendMode === undefined ? null : (payload.sendMode === 'auto' ? 'auto' : 'manual'),
      enabled:   payload.enabled === undefined ? null : (payload.enabled === false ? 0 : 1),
    };
    if (HAS_EN_COLS) {
      // '' is a meaningful value (clear the EN side) → only `undefined` preserves; COALESCE keeps existing on null.
      params.subjectEn = payload.subjectEn === undefined ? null : String(payload.subjectEn || '');
      params.bodyEn    = payload.bodyEn === undefined ? null : String(payload.bodyEn || '');
    }
    updateStmt.run(params);
    return findById(id);
  }

  function remove(id) {
    const info = deleteStmt.run(Number(id));
    return info.changes > 0;
  }

  /**
   * The next stay this offset would still reach — its send day (arrival + `offsetDays`) today or
   * later — for the « Quand ? » example (specs/emails/guest-email-texts-made-simple.md rule 43):
   * `{ startDate, endDate, propertyName }` or null.
   */
  function nextStay(today, offsetDays = 0) {
    try {
      const row = database.prepare(`
        SELECT r.id, r.startDate, r.endDate, p.name AS propertyName
          FROM read_reservations r LEFT JOIN read_properties p ON p.id = r.propertyId
         WHERE r.cancelledAt IS NULL AND COALESCE(r.kind, 'reservation') = 'reservation'
           AND date(r.startDate, ? || ' days') >= date(?)
         ORDER BY r.startDate ASC LIMIT 1
      `).get(String(Number(offsetDays) || 0), today);
      // Rule 23 of specs/reservations/domain-privatization.md — a privatization is named as its composer does, like every other list.
      return row ? withComposedPropertyLabel(database, [row])[0] : null;
    } catch {
      return null;
    }
  }

  return {
    nextStay,
    list,
    findById,
    findByStableKey,
    listEnabled,
    insert,
    update,
    remove,
  };
}

const defaultModel = (() => {
  try {
    return buildModel(require('../../../database'));
  } catch {
    // The model can be required at boot time before the database module is fully wired
    // (e.g. during seed). Fall back to a thunk-style holder; tests use `buildModel` directly.
    return null;
  }
})();

if (defaultModel) {
  defaultModel.buildModel = buildModel;
  module.exports = defaultModel;
} else {
  module.exports = { buildModel };
}
