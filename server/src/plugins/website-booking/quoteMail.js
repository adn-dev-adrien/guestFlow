/**
 * When the quote e-mail of a website request leaves (specs/emails/site-quote-email.md rules 2-4, 19-20): 15 minutes after the
 * last request that wrote the devis, the window of the operator's own grouped notification. This module is the clock — one row
 * per devis awaiting its mail, in `site_quote_mails` — and nothing else: whether it goes, goes to « Emails à envoyer » or is
 * dropped, its link, its PDF and its text are the core's `siteQuoteMail`, shared with the operator's manual send.
 *
 * `arm` runs after a request wrote the devis; `flushDue` runs on the plugin's tick. Both are best effort: the booking request
 * never waits for either and never fails because of them.
 */

const sdk = require('../sdk');

const WINDOW_MS = 15 * 60 * 1000;
// Rule 19 — at most 3 attempts over the next hour.
const RETRY_MS = 20 * 60 * 1000;
const MAX_ATTEMPTS = 3;

const TABLE = 'site_quote_mails';
const TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ${TABLE} (
    reservationId INTEGER PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
    dueAt         TEXT NOT NULL,
    attempts      INTEGER NOT NULL DEFAULT 0,
    lastError     TEXT,
    sentAt        TEXT
  );
`;

// For suites that load the controllers without the plugin loader, as requestStore does.
const ready = new WeakSet();
function database(db) {
  const handle = db || sdk.coreModule('database');
  if (!ready.has(handle)) {
    handle.exec(TABLE_SQL);
    ready.add(handle);
  }
  return handle;
}

const iso = (ms) => new Date(ms).toISOString();

/**
 * Rules 2-4 — the window starts again at every request that wrote the devis: one mail for a visitor who changes their request
 * three times, a new one for a change after the mail left (`sentAt` back to NULL).
 */
function arm(devisId, { now = Date.now(), db } = {}) {
  try {
    database(db).prepare(`
      INSERT INTO ${TABLE} (reservationId, dueAt) VALUES (?, ?)
      ON CONFLICT(reservationId) DO UPDATE SET dueAt = excluded.dueAt, attempts = 0, lastError = NULL, sentAt = NULL
    `).run(Number(devisId), iso(now + WINDOW_MS));
  } catch (err) {
    console.warn('[site-quote] could not arm the quote mail:', err && err.message ? err.message : err);
  }
}

let running = false;

/**
 * The entries whose window has ended, one after the other. A failure keeps the entry for the next tick (20 minutes later, three
 * attempts in all); a devis that is no longer open, or a template that is off, drops it. `deps` are the core sender's (tests inject).
 */
async function flushDue({ now = Date.now(), db, deps } = {}) {
  if (running) return { skipped: true };
  running = true;
  const summary = { sent: 0, queued: 0, dropped: 0, retried: 0 };
  try {
    const handle = database(db);
    const siteQuote = sdk.coreModule('siteQuoteMail');
    const senderDeps = deps || siteQuote.defaultDeps();
    siteQuote.pruneQueue(senderDeps);
    const due = handle.prepare(`SELECT * FROM ${TABLE} WHERE sentAt IS NULL AND dueAt <= ? ORDER BY dueAt`).all(iso(now));
    for (const entry of due) {
      // `settle` writes only where `dueAt` is still the one read: a visitor who changed the request meanwhile re-armed it, and keeps that.
      let result;
      try {
        // eslint-disable-next-line no-await-in-loop
        result = await siteQuote.dispatch(entry.reservationId, senderDeps);
      } catch (err) {
        result = { outcome: 'retry', reason: err && err.message ? err.message : String(err) };
      }
      settle(handle, entry, result, now, summary);
    }
  } finally {
    running = false;
  }
  return summary;
}

function settle(handle, entry, result, now, summary) {
  const same = 'reservationId = ? AND dueAt = ?';
  const key = [entry.reservationId, entry.dueAt];
  if (result.outcome === 'sent' || result.outcome === 'queued') {
    // `sentAt` says the window's work is done — sent, or handed to the operator's queue.
    handle.prepare(`UPDATE ${TABLE} SET sentAt = ?, lastError = NULL WHERE ${same}`).run(iso(now), ...key);
    summary[result.outcome] += 1;
    return;
  }
  if (result.outcome === 'dropped') {
    handle.prepare(`DELETE FROM ${TABLE} WHERE ${same}`).run(...key);
    summary.dropped += 1;
    if (result.reason === 'ENGLISH_VERSION_MISSING') console.warn(`[site-quote] devis ${entry.reservationId}: no English text, no mail`);
    return;
  }
  const attempts = Number(entry.attempts) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    handle.prepare(`DELETE FROM ${TABLE} WHERE ${same}`).run(...key);
    summary.dropped += 1;
    console.warn(`[site-quote] devis ${entry.reservationId}: given up after ${attempts} attempts (${result.reason})`);
    return;
  }
  handle.prepare(`UPDATE ${TABLE} SET attempts = ?, lastError = ?, dueAt = ? WHERE ${same}`)
    .run(attempts, String(result.reason || '').slice(0, 200), iso(now + RETRY_MS), ...key);
  summary.retried += 1;
}

module.exports = { WINDOW_MS, RETRY_MS, MAX_ATTEMPTS, TABLE, TABLE_SQL, arm, flushDue };
