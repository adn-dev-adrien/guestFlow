/**
 * The plugin's own memory of the website requests (specs/site/public-request-abuse-and-grouping.md §5):
 *
 * - `public_request_challenges_used` — a solved challenge is spent once (rule 3), remembered until it
 *   expires;
 * - `public_request_log` — one line per request that passed the proof, with the visitor's address key,
 *   kept 24 h: the per-address difficulty (rule 4), the flood surcharge (rule 5b) and the home's
 *   « trafic inhabituel » line (rule 11) count it;
 * - `public_request_issued` — created by the v2 migration for rule 23 and dropped by v3: since rule
 *   29 a challenge handed out costs nothing, only a request made does;
 * - `public_request_stays` — per site devis, the fingerprint of the last request that wrote it (a
 *   double click finds the same stay unchanged, edge case of rule 13), the client created for it,
 *   which the purge may delete with it (rule 10), and how many messages were appended (rule 22).
 *
 * - `public_contact_log` — the contact form's per-e-mail limit (specs/site/site-welcome-badges-groups-contact.md
 *   rules 29, 31): the time and a keyed hash of the normalised address, nothing else, deleted after 24 h.
 *
 * The tables are created by the plugin's migration and, for suites that load the controllers without
 * the plugin loader, on first use.
 */

const sdk = require('../sdk');

const proofStore = sdk.proofGuard.store;

const TABLES_SQL = `${proofStore.TABLES_SQL}
  CREATE TABLE IF NOT EXISTS public_request_stays (
    reservationId   INTEGER PRIMARY KEY,
    fingerprint     TEXT NOT NULL,
    createdClientId INTEGER
  );
`;

// Review of PR #805: the issued challenges (rule 23) and the appended-message count (rule 22).
const TABLES_V2_SQL = `
  CREATE TABLE IF NOT EXISTS public_request_issued (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    at    TEXT NOT NULL,
    ipKey TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_public_request_issued_ip ON public_request_issued (ipKey, at);
`;

function migrateV2(db, { withIssued = true } = {}) {
  db.exec(TABLES_SQL);
  if (withIssued) db.exec(TABLES_V2_SQL);
  const cols = db.prepare('PRAGMA table_info(public_request_stays)').all().map((c) => c.name);
  if (!cols.includes('appendCount')) db.exec('ALTER TABLE public_request_stays ADD COLUMN appendCount INTEGER NOT NULL DEFAULT 0');
  // When the guest last wrote this quote, `YYYY-MM-DD HH:MM:SS` UTC like `reservations.createdAt`: the
  // 30 days of the purge run from it (rule 10, review of PR #805).
  if (!cols.includes('lastRequestAt')) db.exec('ALTER TABLE public_request_stays ADD COLUMN lastRequestAt TEXT');
}

// Rule 29 (2026-10-27 spec review) — the issued challenges no longer count: their table goes.
function migrateV3(db) {
  db.exec('DROP TABLE IF EXISTS public_request_issued');
}

const CONTACT_LOG_SQL = `
  CREATE TABLE IF NOT EXISTS public_contact_log (
    id       INTEGER PRIMARY KEY,
    at       TEXT NOT NULL,
    emailKey TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_public_contact_log_email ON public_contact_log (emailKey, at);
`;

const TABLES = ['public_request_challenges_used', 'public_request_log', 'public_request_stays', 'public_contact_log'];
const CONTACT_WINDOW_MS = 24 * 60 * 60 * 1000;

const ready = new WeakSet();
function database(db) {
  const handle = db || sdk.coreModule('database');
  if (!ready.has(handle)) {
    // On first use the v2 columns are wanted, never the issued log v3 drops (rule 29).
    migrateV2(handle, { withIssued: false });
    migrateV3(handle);
    handle.exec(CONTACT_LOG_SQL);
    ready.add(handle);
  }
  return handle;
}

function getStay(reservationId, { db } = {}) {
  return database(db).prepare('SELECT * FROM public_request_stays WHERE reservationId = ?').get(Number(reservationId)) || null;
}

/**
 * The fingerprint of the request that just wrote the devis; the created client is kept once set;
 * `appended` counts one more message appended to its notes (rule 22).
 */
function recordStay(reservationId, fingerprint, { createdClientId = null, appended = false, db, now = Date.now() } = {}) {
  const at = new Date(now).toISOString().slice(0, 19).replace('T', ' ');
  database(db).prepare(`
    INSERT INTO public_request_stays (reservationId, fingerprint, createdClientId, appendCount, lastRequestAt) VALUES (?, ?, ?, 0, ?)
    ON CONFLICT(reservationId) DO UPDATE SET fingerprint = excluded.fingerprint,
      appendCount = appendCount + ?, lastRequestAt = excluded.lastRequestAt
  `).run(Number(reservationId), String(fingerprint), createdClientId == null ? null : Number(createdClientId), at, appended ? 1 : 0);
}

/** Messages the contact form relayed for this address key in the last 24 h (rule 29). */
function countContact(emailKey, { db, now = Date.now() } = {}) {
  return Number(database(db).prepare('SELECT COUNT(*) AS n FROM public_contact_log WHERE emailKey = ? AND at >= ?')
    .get(String(emailKey), new Date(now - CONTACT_WINDOW_MS).toISOString()).n);
}

/** One line per message that left; every write drops the rows older than 24 h (rule 31). */
// A message that could not leave gives its place back (rule 31): the count only holds what was sent.
function forgetContact(id, { db } = {}) {
  database(db).prepare('DELETE FROM public_contact_log WHERE id = ?').run(Number(id));
}

function recordContact(emailKey, { db, now = Date.now() } = {}) {
  const handle = database(db);
  handle.prepare('DELETE FROM public_contact_log WHERE at < ?').run(new Date(now - CONTACT_WINDOW_MS).toISOString());
  return Number(handle.prepare('INSERT INTO public_contact_log (at, emailKey) VALUES (?, ?)').run(new Date(now).toISOString(), String(emailKey)).lastInsertRowid);
}

module.exports = {
  CONTACT_LOG_SQL, countContact, recordContact, forgetContact,
  TABLES_SQL, TABLES, migrateV2, migrateV3, ensureTables: (db) => database(db),
  spendChallenge: proofStore.spendChallenge, logRequest: proofStore.logRequest, countRecent: proofStore.countRecent, getStay, recordStay,
};
