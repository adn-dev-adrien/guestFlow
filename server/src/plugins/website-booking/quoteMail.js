/**
 * When the quote e-mail of a website request leaves (specs/emails/site-quote-email.md rules 2-4, 19-20, 23): 15 minutes after the
 * last request that wrote the devis, the window of the operator's own grouped notification. It goes ONCE per devis (rule 23). This module is the clock — one row
 * per devis awaiting its mail, in `site_quote_mails` — and nothing else: whether it goes, goes to « Emails à envoyer » or is
 * dropped, its link, its PDF and its text are the core's `siteQuoteMail`, shared with the operator's manual send.
 *
 * `arm` runs when a request CREATED the devis, `postpone` when a later request changed it before the mail left; `flushDue` runs on the plugin's tick. Both are best effort: the booking request
 * never waits for either and never fails because of them.
 */

const sdk = require('../sdk');

const WINDOW_MS = 15 * 60 * 1000;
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
 * Rules 2, 23 — the devis a request CREATED gets its one mail, at the end of the window. Never again: a row already there (sent
 * or not) is left as it is, so no later request can send another.
 */
function arm(devisId, { now = Date.now(), db } = {}) {
  try {
    database(db).prepare(`INSERT OR IGNORE INTO ${TABLE} (reservationId, dueAt) VALUES (?, ?)`).run(Number(devisId), iso(now + WINDOW_MS));
  } catch (err) {
    console.warn('[site-quote] could not arm the quote mail:', err && err.message ? err.message : err);
  }
}

/**
 * Rules 3, 23 — a request that changed the devis in place before its mail left starts the window again, so the mail describes
 * the final request: one mail for a visitor who changes their request three times. Nothing once the mail left, was queued, was
 * given up or never existed: it arms nothing.
 */
function postpone(devisId, { now = Date.now(), db } = {}) {
  try {
    database(db).prepare(`UPDATE ${TABLE} SET dueAt = ? WHERE reservationId = ? AND sentAt IS NULL`).run(iso(now + WINDOW_MS), Number(devisId));
  } catch (err) {
    console.warn('[site-quote] could not postpone the quote mail:', err && err.message ? err.message : err);
  }
}

// The address a devis's mail would go to, as the per-address cap compares it ('' when it has none).
function addressOf(handle, devisId) {
  const row = handle.prepare('SELECT lower(trim(c.email)) AS email FROM reservations r JOIN clients c ON c.id = r.clientId WHERE r.id = ?').get(Number(devisId));
  return (row && row.email) || '';
}

let running = false;

/**
 * The entries whose window has ended, one after the other. Each is dispatched once: sent, queued, or dropped — a failure is
 * logged `failed` and given up, never retried (rule 23). `deps` are the core sender's (tests inject).
 */
async function flushDue({ now = Date.now(), db, deps } = {}) {
  if (running) return { skipped: true };
  running = true;
  const summary = { sent: 0, queued: 0, dropped: 0 };
  try {
    const handle = database(db);
    const siteQuote = sdk.coreModule('siteQuoteMail');
    const senderDeps = deps || siteQuote.defaultDeps();
    siteQuote.pruneQueue(senderDeps);
    // Rule 23 — of the requests from one address still waiting for their mail, only the most recent leaves: the visitor who
    // corrected their dates, or asked for the other lodging, gets the quote they want now.
    const waiting = handle.prepare(`SELECT * FROM ${TABLE} WHERE sentAt IS NULL ORDER BY dueAt, reservationId`).all();
    const newest = new Map();
    for (const entry of waiting) {
      entry.address = addressOf(handle, entry.reservationId);
      if (entry.address) newest.set(entry.address, entry);
    }
    const due = waiting.filter((entry) => entry.dueAt <= iso(now));
    for (const entry of due) {
      // `settle` writes only where `dueAt` is still the one read: a visitor who changed the request meanwhile re-armed it, and keeps that.
      let result;
      try {
        const superseded = Boolean(entry.address) && newest.get(entry.address) !== entry;
        // eslint-disable-next-line no-await-in-loop
        result = await siteQuote.dispatch(entry.reservationId, senderDeps, { superseded });
      } catch (err) {
        result = { outcome: 'dropped', reason: err && err.message ? err.message : String(err) };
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
  handle.prepare(`DELETE FROM ${TABLE} WHERE ${same}`).run(...key);
  summary.dropped += 1;
  console.warn(`[site-quote] devis ${entry.reservationId}: no mail (${result.reason})`);
}

module.exports = { WINDOW_MS, TABLE, TABLE_SQL, arm, postpone, flushDue };
