/**
 * When the quote e-mail of a website request leaves (specs/emails/site-quote-email.md rules 2-4, 19-20, 23): 15 minutes after the
 * last request that wrote the devis, the window of the operator's own grouped notification. It goes ONCE per devis (rule 23). This module is the clock — one row
 * per devis awaiting its mail, in `site_quote_mails` — and nothing else: whether it goes, goes to « E-mails à envoyer » or is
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
  const row = handle.prepare('SELECT lower(trim(c.email)) AS email FROM read_reservations r JOIN read_clients c ON c.id = r.clientId WHERE r.id = ?').get(Number(devisId));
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
    // Rule 24 — of the requests from one address still waiting for their mail, the most recent one THAT CAN STILL BE SENT leaves, and the
    // older ones are given up only once it has: a newer request that is refused (dates taken, converted, expired, handled by the operator)
    // never makes an older, sendable one be given up, and one still inside its window keeps the older ones pending until it has left.
    const today = sdk.coreModule('reservationHelpers').getTodayIsoDate();
    const waiting = handle.prepare(`SELECT * FROM ${TABLE} WHERE sentAt IS NULL ORDER BY dueAt, reservationId`).all();
    for (const entry of waiting) {
      entry.address = addressOf(handle, entry.reservationId);
      // A throw on one row (malformed, refusal error) makes that entry not sendable; it never aborts the tick.
      try { entry.sendable = siteQuote.sendable(entry.reservationId, today); } catch (_) { entry.sendable = false; }
    }
    // Manual mode (rule 24): nothing is superseded and nothing waits for a newer request, each devis is queued at its own due time.
    const auto = siteQuote.autoSends(senderDeps);
    const newerOf = (entry) => (auto && entry.address ? waiting.slice(waiting.indexOf(entry) + 1).filter((other) => other.address === entry.address && other.sendable) : []);
    const left = new Set();
    const handled = new Set();
    // Newest first, so a newer request has its outcome before the older ones of its address are judged.
    const due = waiting.filter((entry) => entry.dueAt <= iso(now)).reverse();
    for (const entry of due) {
      const newer = newerOf(entry);
      // A newer sendable request still inside its window: this one waits for it (rule 24), it is neither sent nor deleted.
      if (newer.some((other) => !handled.has(other))) continue;
      // `settle` writes only where `dueAt` is still the one read: a visitor who changed the request meanwhile re-armed it, and keeps that.
      let result;
      try {
        const superseded = newer.some((other) => left.has(other));
        // eslint-disable-next-line no-await-in-loop
        result = await siteQuote.dispatch(entry.reservationId, senderDeps, { superseded });
      } catch (err) {
        result = { outcome: 'dropped', reason: err && err.message ? err.message : String(err) };
      }
      handled.add(entry);
      if (result.outcome === 'sent' || result.outcome === 'queued') left.add(entry);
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
