/**
 * Payment links model — sole DB access for `payment_links`
 * (specs/payments/online-payments-qonto.md §5, provider-neutral since specs/plugins/plugins-phase-3a-online-payment.md
 * rule 6).
 *
 * One row per payment link a provider issued for a reservation/devis (deposit / balance / full /
 * complement, or one installment of a plan — `installmentId`, specs/payments/direct-installments.md). The polling pass reads `status='open'` rows, asks the provider, and flips them to `paid`.
 * Amounts are stored in **cents** (integer, exact — never float euros). The rows are core data: they
 * are the trace of what was asked and paid online, and outlive the provider's plugin.
 *
 * API:
 *   create({ reservationId, type, amountCents, currency?, provider?, providerLinkId?, url?, status?, createdAt?, expiresAt? }) → row
 *   listOpen()                              → all status='open' rows
 *   retireExpired({ now })                  → lapses open links past a known expiresAt: 'expired', reason 'validity',
 *                                           deactivation marker (specs/payments/payment-link-lifecycle.md rules 7, 17); returns them
 *   lapseIfOpen(id, { reason, now })        → open→expired with that reason and the marker; null when no longer open
 *   retireSettled()                         → cancels the open links whose bucket the stay already settled; returns them
 *   settledBucketDateOf(link)               → the day the stay recorded that link's bucket as paid, or null
 *   settledAtArrival(link)                  → whether that bucket was collected at the door (arrival payment, check-in)
 *   markRetiredLinkPaid(id, { providerPaymentId, paidAt, reason? }) → a link retired by retireSettled (or, with
 *                                           reason 'amount-changed', by retireForAmountChange) was paid: cancelled→paid
 *   retireForAmountChange(reservationId, type, newAmountCents, installmentId?) → cancels the open links of that type whose amount
 *                                           the fiche changed (specs/payments/reservation-payment-ledger.md rule 29)
 *   listPollable({ now, force, cadence })   → the open links due for a provider check (the polling worklist)
 *   touchPolled(id, at?)                    → stamps lastPolledAt (every provider call made for a link)
 *   hasKnownExpiry(link)                    → whether the link carries a real expiry date
 *   listForReservation(reservationId)       → every link for a reservation, newest first
 *   findOpenForReservation(reservationId, type) → the current open link of that type, or undefined
 *   listForStay(id) / findOpenForStay(id, type) → the same, over the stay AND the devis converted into it
 *                                           (a devis link keeps the devis id after the conversion)
 *   liveLinkReasonForStay(id, types, { openToo }) → why a link of those types (stay + converted devis) may still be
 *                                           paid: 'deactivation' | 'lastLook' owed (lapsed or `dates-taken`), 'open' with
 *                                           `openToo`, else null (rule 63)
 *   findOpenForInstallment(installmentId)   → the current open link of that installment, or undefined
 *   listForSale(saleRef) / findOpenForSale(saleRef) → the links of an outside sale's document, and its open one (the outside-visit spec rule 40)
 *   findByProviderLinkId(provider, linkId)  → the row a provider id names (webhook, retries)
 *   markPaid(id, { providerPaymentId, paidAt }) → flips open|expired→paid (idempotent: a paid/cancelled row is untouched)
 *   updateStatus(id, status)                → 'open'|'paid'|'expired'|'cancelled'
 *   cancelIfOpen(id, { reason?, endsAt? })  → cancels a still-open link and returns it; null when it is no longer open
 *   cancel(id, { remotePending })           → 'cancelled', with the remote-deactivation marker when pending
 *   listRemoteCancelPending()               → cancelled and expired rows whose deactivation at the provider is owed
 *   clearRemoteCancelPending(id, { providerPaymentId?, paidAt? }) → the provider settled it (deactivated, or paid)
 *   holdPaidBesidePlan(id, { providerPaymentId?, paidAt? }) → a `dates-taken` bucket link paid beside an installment plan:
 *                                           the payment kept on the link, unbooked, to settle (rule 63); true once
 *   setLastLook(id, at) / claimLastLook(id) → the one last payment read of a lapsed link (specs/payments/payment-link-lifecycle.md rule 19),
 *                                           or of a link withdrawn for taken dates (rule 64); the claim clears it and says
 *                                           whether this caller owns the read
 *   markUnpaidRead(id, at)                  → that read found a `dates-taken` link unpaid (rule 64)
 *   closeForNotice(id, reason, at) / stopInFlightRead(id, at) / withdrawnAtMs(id)
 *                                           → a `dates-taken` link the notice never answers; the read capped (rule 64)
 *   claimDeactivationAlert(id, at)          → stamps deactivationAlertedAt once (rule 20); false when already stamped
 *   findById(id)
 *
 * Poll cadence (specs/payments/payment-polling-fair-use.md rules 1, 3, 4, 9): a link is due every pass while
 * younger than `freshHours`, at most every `warmIntervalMinutes` until `warmDays`, then at most every
 * `coldIntervalMinutes` — measured from its persisted `lastPolledAt`, so a restart resets nothing.
 */

const { LINK_REASONS: { VALIDITY } } = require('../../../shared/paymentLinks');
const { parseTimestampMs, knownExpiryMs } = require('../../../shared/linkTimestamps');
const { lapsesAtArrival } = require('../utils/paymentLinkArrival');

const VALID_TYPES = new Set(['deposit', 'balance', 'full', 'complement', 'installment', 'installment-deposit']);
const VALID_STATUSES = new Set(['open', 'paid', 'expired', 'cancelled']);

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const POLL_CADENCE_DEFAULTS = Object.freeze({ freshHours: 24, warmDays: 7, warmIntervalMinutes: 60, coldIntervalMinutes: 24 * 60 });

function positiveNumber(value, fallback) {
  const n = Number(value);
  return value != null && String(value).trim() !== '' && Number.isFinite(n) && n > 0 ? n : fallback;
}

function resolvePollCadence(env = process.env) {
  return {
    freshHours: positiveNumber(env.PAYMENT_POLL_FRESH_HOURS, POLL_CADENCE_DEFAULTS.freshHours),
    warmDays: positiveNumber(env.PAYMENT_POLL_WARM_DAYS, POLL_CADENCE_DEFAULTS.warmDays),
    warmIntervalMinutes: positiveNumber(env.PAYMENT_POLL_WARM_INTERVAL_MINUTES, POLL_CADENCE_DEFAULTS.warmIntervalMinutes),
    coldIntervalMinutes: positiveNumber(env.PAYMENT_POLL_COLD_INTERVAL_MINUTES, POLL_CADENCE_DEFAULTS.coldIntervalMinutes),
  };
}

function isPollDue(link, nowMs, cadence = POLL_CADENCE_DEFAULTS) {
  const lastMs = parseTimestampMs(link.lastPolledAt);
  if (lastMs == null) return true;
  const createdMs = parseTimestampMs(link.createdAt);
  const ageMs = createdMs == null ? 0 : nowMs - createdMs;
  if (ageMs < cadence.freshHours * HOUR_MS) return true;
  const intervalMinutes = ageMs < cadence.warmDays * 24 * HOUR_MS ? cadence.warmIntervalMinutes : cadence.coldIntervalMinutes;
  return nowMs - lastMs >= intervalMinutes * MINUTE_MS;
}

function buildModel(database) {
  const OWES_LAST_LOOK = "status = 'expired' OR (status = 'cancelled' AND cancelReason = 'dates-taken')";

  // specs/guest-app/guest-app.md rule 35 — the basket a `complement` link bills (a guest order). A schema without the column
  // (a unit suite's own table) has no basket link.
  const HAS_BASKET = database.prepare('PRAGMA table_info(payment_links)').all().some((c) => c.name === 'basketJson');
  // A minimal schema (a unit suite's) has no plan aggregate: the installment-deposit rules then read the paid flags alone.
  const HAS_PLAN = database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'installmentsTarget');
  // specs/pricing/pricing-components.md rule 86 — the document a link of an outside sale bills (`saleRef`, `reservationId` then NULL).
  const HAS_SALE_REF = database.prepare('PRAGMA table_info(payment_links)').all().some((c) => c.name === 'saleRef');
  const SELECT_COLS = `id, reservationId, type, provider, providerLinkId, url, amountCents, currency,
    status, providerPaymentId, createdAt, paidAt, expiresAt, lastPolledAt, remoteCancelPendingAt, cancelReason, installmentId${HAS_BASKET ? ', basketJson' : ''}${HAS_SALE_REF ? ', saleRef' : ''}`;

  // A basket link is written whole, its basket in the same statement: no reader ever sees it as a bucket's link.
  const insertStmt = database.prepare(`
    INSERT INTO payment_links
      (reservationId, type, provider, providerLinkId, url, amountCents, currency, status, createdAt, expiresAt, installmentId${HAS_BASKET ? ', basketJson' : ''}${HAS_SALE_REF ? ', saleRef' : ''})
    VALUES
      (@reservationId, @type, @provider, @providerLinkId, @url, @amountCents, @currency, @status, COALESCE(@createdAt, datetime('now')), @expiresAt, @installmentId${HAS_BASKET ? ', @basketJson' : ''}${HAS_SALE_REF ? ', @saleRef' : ''})
  `);

  function findById(id) {
    return database.prepare(`SELECT ${SELECT_COLS} FROM payment_links WHERE id = ?`).get(Number(id));
  }

  function create(payload) {
    if (payload.basket != null && !HAS_BASKET) throw new Error('payment_links has no basket column');
    return insertLink(payload);
  }

  function insertLink(payload) {
    const type = String(payload.type || '');
    if (!VALID_TYPES.has(type)) throw new Error(`Invalid payment link type: ${type}`);
    const status = payload.status ? String(payload.status) : 'open';
    if (!VALID_STATUSES.has(status)) throw new Error(`Invalid payment link status: ${status}`);
    const info = insertStmt.run({
      reservationId: payload.reservationId == null ? null : Number(payload.reservationId),
      type,
      provider: String(payload.provider || 'qonto'),
      providerLinkId: payload.providerLinkId == null ? null : String(payload.providerLinkId),
      url: String(payload.url || ''),
      amountCents: Math.round(Number(payload.amountCents || 0)),
      currency: String(payload.currency || 'EUR'),
      status,
      createdAt: payload.createdAt == null ? null : String(payload.createdAt),
      expiresAt: payload.expiresAt == null ? null : String(payload.expiresAt),
      installmentId: payload.installmentId == null ? null : Number(payload.installmentId),
      ...(HAS_BASKET ? { basketJson: payload.basket == null ? null : JSON.stringify(payload.basket) } : {}),
      ...(HAS_SALE_REF ? { saleRef: payload.saleRef == null ? null : String(payload.saleRef) } : {}),
    });
    return findById(info.lastInsertRowid);
  }

  function listOpen() {
    return database.prepare(
      `SELECT ${SELECT_COLS} FROM payment_links WHERE status = 'open' ORDER BY id`
    ).all();
  }

  // specs/payments/payment-link-lifecycle.md rules 7, 17 — the expiry is decided without a provider call (the date
  // is in our record); the link then owes its deactivation, which the retry of rule 18 makes.
  function retireExpired({ now = new Date() } = {}) {
    const nowMs = now.getTime();
    const candidates = database.prepare(
      `SELECT ${SELECT_COLS} FROM payment_links WHERE status = 'open' AND expiresAt IS NOT NULL ORDER BY id`
    ).all();
    const due = candidates.filter((link) => {
      const expiryMs = knownExpiryMs(link.expiresAt);
      return expiryMs != null && expiryMs <= nowMs;
    });
    const retired = [];
    database.transaction(() => {
      for (const link of due) {
        const row = lapseIfOpen(link.id, { reason: VALIDITY, now });
        if (row) retired.push(row);
      }
    })();
    return retired;
  }

  // open → expired with its reason; the marker only when the provider holds the link (nothing to
  // deactivate otherwise). A webhook that paid it meanwhile wins: the UPDATE filters `open`. A link that
  // lapses before its end (rules 8, 9) ends now: `expiresAt` never names a future moment once expired.
  function lapseIfOpen(id, { reason, now = new Date() } = {}) {
    const at = now.toISOString();
    const link = findById(id);
    if (!link) return null;
    const endMs = knownExpiryMs(link.expiresAt);
    const expiresAt = endMs != null && endMs <= now.getTime() ? link.expiresAt : at;
    const info = database.prepare(`
      UPDATE payment_links
         SET status = 'expired', cancelReason = ?, expiresAt = ?,
             remoteCancelPendingAt = CASE WHEN providerLinkId IS NULL OR providerLinkId = '' THEN NULL ELSE ? END
       WHERE id = ? AND status = 'open'
    `).run(reason == null ? null : String(reason), expiresAt, at, Number(id));
    return Number(info.changes) > 0 ? findById(id) : null;
  }

  // specs/plugins/plugins-phase-3a-online-payment.md rule 23 — a link whose bucket the stay settled another
  // way (transfer, cash, platform, a second link) is abandoned like a stale one: cancelled here with
  // the remote-deactivation marker, so the poll deactivates it at the provider — after checking it was
  // not paid in the meantime, which would be a double payment to refund. A link on a devis reads the
  // reservation the devis became.
  function retireSettled() {
    const settled = database.prepare(`
      SELECT ${SELECT_COLS.split(',').map((c) => `l.${c.trim()}`).join(', ')}
        FROM payment_links l
        JOIN read_reservations r ON r.id = l.reservationId
        LEFT JOIN read_reservations c ON c.id = r.convertedReservationId
       WHERE l.status = 'open'
         AND (
           (l.type = 'deposit' AND COALESCE(c.depositPaid, r.depositPaid, 0) = 1)
           OR (l.type IN ('balance', 'full') AND COALESCE(c.balancePaid, r.balancePaid, 0) = 1)
           OR (l.type = 'full' AND COALESCE(c.depositPaid, r.depositPaid, 0) = 1 AND COALESCE(c.depositAmount, r.depositAmount, 0) > 0)
           OR (l.type = 'installment-deposit' AND (${HAS_PLAN ? 'COALESCE(c.installmentsTarget, r.installmentsTarget, 0) > 0 OR ' : ''}COALESCE(c.balancePaid, r.balancePaid, 0) = 1 OR COALESCE(c.depositPaid, r.depositPaid, 0) = 1))
           ${HAS_PLAN ? "OR (l.type IN ('deposit', 'balance', 'full') AND c.id IS NOT NULL AND COALESCE(c.installmentsTarget, 0) > 0)" : ''}
           OR (l.type = 'complement' AND COALESCE(c.complementPaid, r.complementPaid, 0) = 1${HAS_BASKET ? ' AND l.basketJson IS NULL' : ''})
           OR (l.type = 'installment' AND EXISTS (
             SELECT 1 FROM reservation_installments i WHERE i.id = l.installmentId AND i.paid = 1
           ))
         )
       ORDER BY l.id
    `).all();
    const retire = database.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'settled' WHERE id = ? AND status = 'open'");
    const retired = [];
    const at = new Date().toISOString();
    database.transaction(() => {
      for (const link of settled) {
        if (Number(retire.run(link.providerLinkId ? at : null, link.id).changes) > 0) {
          retired.push({ ...link, status: 'cancelled', remoteCancelPendingAt: link.providerLinkId ? at : null, cancelReason: 'settled' });
        }
      }
    })();
    return retired;
  }

  // Rule 24 — the day the stay recorded the bucket of a link retired by rule 23 (a link on a devis
  // reads the reservation the devis became); null when unknown or no longer paid.
  function settledBucketDateOf(link) {
    if (link && link.type === 'installment') {
      const installment = database.prepare('SELECT paid, paidDate FROM reservation_installments WHERE id = ?').get(Number(link.installmentId));
      return installment && Number(installment.paid) === 1 && installment.paidDate ? String(installment.paidDate).slice(0, 10) : null;
    }
    const col = { deposit: 'depositPaid', balance: 'balancePaid', full: 'balancePaid', complement: 'complementPaid' }[link && link.type];
    if (!col) return null;
    const row = database.prepare(`
      SELECT COALESCE(c.id, r.id) AS id FROM read_reservations r
        LEFT JOIN read_reservations c ON c.id = r.convertedReservationId
       WHERE r.id = ?
    `).get(Number(link.reservationId));
    if (!row) return null;
    const stay = database.prepare(`SELECT ${col} AS paid, ${col}Date AS paidDate FROM read_reservations WHERE id = ?`).get(row.id);
    return stay && Number(stay.paid) === 1 && stay.paidDate ? String(stay.paidDate).slice(0, 10) : null;
  }

  // Rule 43 — whether that bucket was collected at the door (the single arrival payment or the check-in): the
  // money of a payment at the door is never the link's, whatever the day.
  function settledAtArrival(link) {
    const col = { deposit: 'depositPaidAtArrival', balance: 'balancePaidAtArrival', full: 'balancePaidAtArrival', complement: 'complementPaidAtArrival' }[link && link.type];
    if (!col) return false;
    const row = database.prepare(`
      SELECT COALESCE(c.id, r.id) AS id FROM read_reservations r
        LEFT JOIN read_reservations c ON c.id = r.convertedReservationId
       WHERE r.id = ?
    `).get(Number(link.reservationId));
    if (!row) return false;
    try {
      const stay = database.prepare(`SELECT ${col} AS atArrival FROM read_reservations WHERE id = ?`).get(row.id);
      return Boolean(stay) && Number(stay.atArrival) === 1;
    } catch { return false; }
  }

  // Rule 24 — a link retired by rule 23 that the guest had paid IS the payment that settled the bucket:
  // it becomes `paid` with the provider's payment, and its deactivation is no longer owed.
  function markRetiredLinkPaid(id, { providerPaymentId = null, paidAt = null, reason = 'settled' } = {}) {
    const info = database.prepare(`
      UPDATE payment_links
         SET status = 'paid',
             remoteCancelPendingAt = NULL,
             lastLookAt = NULL,
             providerPaymentId = COALESCE(?, providerPaymentId),
             paidAt = COALESCE(?, paidAt, datetime('now'))
       WHERE id = ? AND status = 'cancelled' AND cancelReason = ?
    `).run(providerPaymentId == null ? null : String(providerPaymentId), paidAt == null ? null : String(paidAt), Number(id), String(reason));
    return { flipped: Number(info.changes) > 0, row: findById(id) };
  }

  // specs/payments/reservation-payment-ledger.md rule 29 (§9 Q3) — the fiche changed the amount an open link
  // bills: the link is abandoned at once, with the remote-deactivation marker so the poll deactivates
  // it at the provider (rule 8) and books it if the guest paid it anyway (rule 31).
  function retireForAmountChange(reservationId, type, newAmountCents, installmentId = null) {
    // The links of the devis converted into the stay keep the devis id: they retire with the stay's.
    const owners = require('../../clients/utils/deletionGuard').withConvertedDevis(database, [Number(reservationId)]);
    const open = installmentId == null
      ? owners.flatMap((owner) => database.prepare(
        `SELECT ${SELECT_COLS} FROM payment_links WHERE reservationId = ? AND type = ? AND status = 'open' ORDER BY id`
      ).all(owner, String(type)))
      : database.prepare(
        `SELECT ${SELECT_COLS} FROM payment_links WHERE reservationId = ? AND type = ? AND installmentId = ? AND status = 'open' ORDER BY id`
      ).all(Number(reservationId), String(type), Number(installmentId));
    const retire = database.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'amount-changed' WHERE id = ? AND status = 'open'");
    const at = new Date().toISOString();
    const retired = [];
    database.transaction(() => {
      for (const link of open) {
        if (Number(link.amountCents) === Math.round(Number(newAmountCents))) continue;
        const pending = link.providerLinkId ? at : null;
        if (Number(retire.run(pending, link.id).changes) > 0) {
          retired.push({ ...link, status: 'cancelled', remoteCancelPendingAt: pending, cancelReason: 'amount-changed' });
        }
      }
    })();
    return retired;
  }

  function listPollable({ now = new Date(), force = false, cadence = resolvePollCadence() } = {}) {
    const open = listOpen();
    if (force) return open;
    const nowMs = now.getTime();
    return open.filter((link) => isPollDue(link, nowMs, cadence));
  }

  function touchPolled(id, at = new Date()) {
    database.prepare('UPDATE payment_links SET lastPolledAt = ? WHERE id = ?').run(at.toISOString(), Number(id));
  }

  function hasKnownExpiry(link) {
    return Boolean(link) && knownExpiryMs(link.expiresAt) != null;
  }

  function listForReservation(reservationId) {
    return database.prepare(
      `SELECT ${SELECT_COLS} FROM payment_links WHERE reservationId = ? ORDER BY id DESC`
    ).all(Number(reservationId));
  }

  function findOpenForReservation(reservationId, type) {
    return database.prepare(
      `SELECT ${SELECT_COLS} FROM payment_links WHERE reservationId = ? AND type = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
    ).get(Number(reservationId), String(type));
  }

  function ownersOf(id) {
    return require('../../clients/utils/deletionGuard').withConvertedDevis(database, [Number(id)]);
  }

  function listForStay(id) {
    return ownersOf(id).flatMap((owner) => listForReservation(owner)).sort((a, b) => b.id - a.id);
  }

  // specs/payments/payment-link-lifecycle.md rule 63 — why a link of these types may still take a payment at the provider:
  // 'deactivation' (owed), 'lastLook' (rule 19's last read owed — a lapsed link, or one withdrawn for taken dates,
  // rule 64; audit R11 N1), 'open' (with `openToo`), or null.
  function liveLinkReasonForStay(id, types, { openToo = false } = {}) {
    const owners = ownersOf(id);
    if (owners.length === 0 || types.length === 0) return null;
    const lookOwed = `(${OWES_LAST_LOOK}) AND lastLookAt IS NOT NULL`;
    const row = database.prepare(`
      SELECT CASE WHEN remoteCancelPendingAt IS NOT NULL THEN 'deactivation'
                  WHEN ${lookOwed} THEN 'lastLook'
                  ELSE 'open' END AS reason
        FROM payment_links
       WHERE reservationId IN (${owners.map(() => '?').join(', ')}) AND type IN (${types.map(() => '?').join(', ')})
         AND (remoteCancelPendingAt IS NOT NULL OR (${lookOwed})${openToo ? " OR status = 'open'" : ''})
       ORDER BY CASE WHEN remoteCancelPendingAt IS NOT NULL THEN 0 WHEN ${lookOwed} THEN 1 ELSE 2 END
       LIMIT 1`).get(...owners, ...types);
    return row ? row.reason : null;
  }

  function findOpenForStay(id, type) {
    return ownersOf(id).map((owner) => findOpenForReservation(owner, type)).filter(Boolean).sort((a, b) => b.id - a.id)[0];
  }

  // The links of an outside sale's document (`standalone:<id>`), newest first, and its open one (at most one, rule 40 of the outside-visit spec).
  function listForSale(saleRef) {
    if (!HAS_SALE_REF) return [];
    return database.prepare(`SELECT ${SELECT_COLS} FROM payment_links WHERE saleRef = ? ORDER BY id DESC`).all(String(saleRef));
  }

  function findOpenForSale(saleRef) {
    if (!HAS_SALE_REF) return undefined;
    return database.prepare(`SELECT ${SELECT_COLS} FROM payment_links WHERE saleRef = ? AND status = 'open' ORDER BY id DESC LIMIT 1`).get(String(saleRef));
  }

  function findOpenForInstallment(installmentId) {
    return database.prepare(
      `SELECT ${SELECT_COLS} FROM payment_links WHERE type = 'installment' AND installmentId = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
    ).get(Number(installmentId));
  }

  // Resolve a link by its provider id (the webhook receives the remote id, not our row id).
  function findByProviderLinkId(provider, linkId) {
    if (!linkId) return undefined;
    return database.prepare(
      `SELECT ${SELECT_COLS} FROM payment_links WHERE provider = ? AND providerLinkId = ? ORDER BY id DESC LIMIT 1`
    ).get(String(provider), String(linkId));
  }

  // Idempotent: only an `open` or `expired` row transitions to `paid`. `expired` is accepted because
  // rule 1 retires links on our own clock, and a payment in flight at that moment must still be
  // processed once. A late/duplicate call on an already-paid (or cancelled) row changes nothing and
  // reports it didn't flip — so the polling pass never double-processes a payment.
  // A paid link owes no deactivation and no last look (specs/payments/payment-link-lifecycle.md rule 23: a marker
  // left on it would block the plugin's uninstall for good).
  function markPaid(id, { providerPaymentId, paidAt } = {}) {
    const info = database.prepare(`
      UPDATE payment_links
         SET status = 'paid',
             providerPaymentId = COALESCE(?, providerPaymentId),
             paidAt = COALESCE(?, datetime('now')),
             remoteCancelPendingAt = NULL,
             lastLookAt = NULL
       WHERE id = ? AND status IN ('open', 'expired')
    `).run(providerPaymentId == null ? null : String(providerPaymentId), paidAt == null ? null : String(paidAt), Number(id));
    return { flipped: Number(info.changes) > 0, row: findById(id) };
  }

  function updateStatus(id, status) {
    const s = String(status);
    if (!VALID_STATUSES.has(s)) throw new Error(`Invalid payment link status: ${s}`);
    database.prepare("UPDATE payment_links SET status = ? WHERE id = ?").run(s, Number(id));
    return findById(id);
  }

  // Retires a link only while it is still `open`: null when it moved meanwhile (paid by a webhook that
  // ran during an awaited provider call), so a payment is never overwritten by a later cancellation.
  // `endsAt` (an instant) also ends the link's validity at that moment: the ledger names the day a link was
  // withdrawn by hand (specs/payments/payment-link-lifecycle.md rule 42).
  function cancelIfOpen(id, { reason = null, endsAt = null } = {}) {
    const end = endsAt ? new Date(endsAt).toISOString() : null;
    const info = database.prepare("UPDATE payment_links SET status = 'cancelled', cancelReason = COALESCE(?, cancelReason), expiresAt = COALESCE(?, expiresAt) WHERE id = ? AND status = 'open'")
      .run(reason == null ? null : String(reason), end, Number(id));
    return Number(info.changes) > 0 ? findById(id) : null;
  }

  // specs/plugins/plugins-phase-3a-online-payment.md rule 7 — the row is abandoned locally at once; when the
  // provider could not deactivate it, the marker keeps it on the poll's retry list (rule 8).
  function cancel(id, { remotePending = false } = {}) {
    database.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ? WHERE id = ? AND status != 'paid'")
      .run(remotePending ? new Date().toISOString() : null, Number(id));
    return findById(id);
  }

  // Two overlapping retry passes can both find the same owed deactivation paid: the one whose UPDATE
  // clears the marker owns the booking, the other does nothing.
  function claimRemoteCancelPending(id) {
    return Number(database.prepare('UPDATE payment_links SET remoteCancelPendingAt = NULL WHERE id = ? AND remoteCancelPendingAt IS NOT NULL')
      .run(Number(id)).changes) === 1;
  }

  function restoreRemoteCancelPending(id) {
    database.prepare("UPDATE payment_links SET remoteCancelPendingAt = ? WHERE id = ? AND status IN ('cancelled', 'expired')")
      .run(new Date().toISOString(), Number(id));
  }

  // specs/payments/payment-link-lifecycle.md rule 67 — every link still payable at the provider that should not be, whether or
  // not the provider is connected (the lifecycle pass that sets the marker only runs while it is): a link carrying the
  // deactivation marker, and an `open` link whose stay is gone, cancelled or set aside (its own row or the stay its devis
  // became), whose known validity is over, or whose pre-arrival link lapses at 00:00 Paris on the arrival day (rule 9). It needs a provider id to be deactivated. `stayMissing` tells the orphans.
  function listOwedDeactivations({ now = new Date() } = {}) {
    const nowMs = now.getTime();
    const hasNumber = database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'reservationNumber');
    const hasWithdrawnAt = database.prepare('PRAGMA table_info(payment_links)').all().some((c) => c.name === 'withdrawnAt');
    // A link of an outside sale bills a document: its empty stay is no orphan (pricing-components rule 86).
    const ofSale = HAS_SALE_REF ? 'l.saleRef IS NOT NULL' : '0';
    return database.prepare(`
      SELECT l.id, l.reservationId, ${HAS_SALE_REF ? 'l.saleRef' : 'NULL'} AS saleRef, l.type, l.provider, l.providerLinkId, l.amountCents, l.status, l.cancelReason,
             l.remoteCancelPendingAt, l.expiresAt, l.createdAt, ${hasWithdrawnAt ? 'l.withdrawnAt' : 'NULL'} AS withdrawnAt,
             ${hasNumber ? 'r.reservationNumber' : 'NULL'} AS reservationNumber, r.devisNumber, r.convertedReservationId,
             c.id AS convertedStayId, ${hasNumber ? 'c.reservationNumber' : 'NULL'} AS convertedNumber,
             (r.id IS NULL AND NOT (${ofSale})) AS stayMissing, r.kind AS stayKind,
             (CASE WHEN c.id IS NOT NULL AND c.kind IN ('cancelled', 'superseded') THEN c.kind ELSE r.kind END) AS endedKind,
             (r.kind IN ('cancelled', 'superseded') OR c.kind IN ('cancelled', 'superseded')) AS stayEnded
        FROM payment_links l
        LEFT JOIN read_reservations r ON r.id = l.reservationId
        LEFT JOIN read_reservations c ON c.id = r.convertedReservationId
       WHERE l.providerLinkId IS NOT NULL AND l.providerLinkId != '' AND l.status IN ('open', 'cancelled', 'expired')
       ORDER BY l.id
    `).all().filter((row) => {
      if (row.status !== 'open') return Boolean(row.remoteCancelPendingAt);
      const expiryMs = knownExpiryMs(row.expiresAt);
      row.why = row.stayMissing ? 'orphan' : row.stayEnded ? (row.endedKind === 'superseded' ? 'superseded' : 'stay-cancelled')
        : (expiryMs != null && expiryMs <= nowMs) ? 'validity' : null;
      if (row.why) return true;
      row.why = 'stay-started';
      return lapsesAtArrival(database, row, now);
    }).map(({ expiresAt, stayEnded, endedKind, why, ...row }) => ({ // eslint-disable-line no-unused-vars
      ...row,
      stayMissing: Boolean(row.stayMissing),
      // A stay cancellation writes no reason: it is read off the stay, and only when the stay really is cancelled or set aside.
      reason: row.status === 'open' ? why
        : (row.cancelReason || (row.stayMissing ? 'orphan' : (stayEnded ? (endedKind === 'superseded' ? 'superseded' : 'stay-cancelled') : null))),
      since: row.status === 'open' ? (why === 'validity' ? expiresAt : null) : (row.withdrawnAt || row.remoteCancelPendingAt),
    }));
  }

  // specs/payments/payment-link-lifecycle.md rule 18 — a lapsed link owes its deactivation like a withdrawn one.
  function listRemoteCancelPending() {
    return database.prepare(
      `SELECT ${SELECT_COLS} FROM payment_links WHERE status IN ('cancelled', 'expired') AND remoteCancelPendingAt IS NOT NULL ORDER BY id`
    ).all();
  }

  // Rule 19 — one more payment read, `at`, for a payment the provider completed after the read of rule 18. A link
  // withdrawn for taken dates owes it too (review of #912, M1): its guest is told « rien ne vous a été prélevé ».
  function setLastLook(id, at) {
    database.prepare(`UPDATE payment_links SET lastLookAt = ? WHERE id = ? AND (${OWES_LAST_LOOK})`).run(at.toISOString(), Number(id));
  }

  // Rule 64 — a `dates-taken` link the guest notice will never answer (`reason`: never sent, payment in flight, …).
  function closeForNotice(id, reason, at = new Date()) {
    database.prepare(`
      UPDATE payment_links SET noticeJudgedAt = COALESCE(noticeJudgedAt, ?), noticeClosedReason = COALESCE(noticeClosedReason, ?)
       WHERE id = ? AND cancelReason = 'dates-taken'
    `).run(at.toISOString(), String(reason), Number(id));
  }

  // Re-review of #912 (R1) — a payment in flight past the limit: no more reads, closed for the notice.
  function stopInFlightRead(id, at = new Date()) {
    database.prepare("UPDATE payment_links SET lastLookAt = NULL WHERE id = ? AND status = 'cancelled' AND cancelReason = 'dates-taken'").run(Number(id));
    closeForNotice(id, 'payment-in-flight', at);
  }

  // When a `dates-taken` link was withdrawn (its creation for a link withdrawn before the date was recorded).
  function withdrawnAtMs(id) {
    const row = database.prepare('SELECT COALESCE(withdrawnAt, createdAt) AS at FROM payment_links WHERE id = ?').get(Number(id));
    return row ? parseTimestampMs(row.at) : null;
  }

  // Review of #912 (M1) — the read after the deactivation of a `dates-taken` link found no payment, final or in flight.
  function markUnpaidRead(id, at = new Date()) {
    database.prepare(`
      UPDATE payment_links SET unpaidReadAt = ?
       WHERE id = ? AND status = 'cancelled' AND cancelReason = 'dates-taken' AND remoteCancelPendingAt IS NULL
         AND lastLookAt IS NULL AND paidAt IS NULL AND providerPaymentId IS NULL
    `).run(at.toISOString(), Number(id));
  }

  // Two passes at once (the job and a manual « poll now ») read a due last look once: the one that clears it.
  function claimLastLook(id) {
    return Number(database.prepare('UPDATE payment_links SET lastLookAt = NULL WHERE id = ? AND lastLookAt IS NOT NULL').run(Number(id)).changes) === 1;
  }

  // Rule 20 — the stuck-deactivation alert is sent once per link: only the caller that stamps it sends.
  function claimDeactivationAlert(id, at = new Date()) {
    return Number(database.prepare('UPDATE payment_links SET deactivationAlertedAt = ? WHERE id = ? AND deactivationAlertedAt IS NULL')
      .run(at.toISOString(), Number(id)).changes) === 1;
  }

  // specs/payments/payment-link-lifecycle.md rule 63 (audit R11 M1) — a `dates-taken` acompte / solde / séjour link found paid
  // beside an installment plan: the payment stays on the link, unbooked, for the operator to settle (rule 56). Only the
  // caller that stamps it alerts; nothing more is owed on it (no deactivation, no last look).
  function holdPaidBesidePlan(id, { providerPaymentId = null, paidAt = null } = {}) {
    const info = database.prepare(`
      UPDATE payment_links
         SET remoteCancelPendingAt = NULL,
             lastLookAt = NULL,
             providerPaymentId = COALESCE(?, providerPaymentId),
             paidAt = COALESCE(?, datetime('now'))
       WHERE id = ? AND status = 'cancelled' AND cancelReason = 'dates-taken' AND paidAt IS NULL
    `).run(providerPaymentId == null ? null : String(providerPaymentId), paidAt == null ? null : String(paidAt), Number(id));
    return Number(info.changes) > 0;
  }

  // The provider settled a pending deactivation: deactivated, or — rule 8 — paid after all, in which
  // case the payment's id and date stay on the row for the refund.
  function clearRemoteCancelPending(id, { providerPaymentId = null, paidAt = null } = {}) {
    database.prepare(`
      UPDATE payment_links
         SET remoteCancelPendingAt = NULL,
             providerPaymentId = COALESCE(?, providerPaymentId),
             paidAt = COALESCE(?, paidAt)
       WHERE id = ?
    `).run(providerPaymentId == null ? null : String(providerPaymentId), paidAt == null ? null : String(paidAt), Number(id));
    return findById(id);
  }

  return {
    create,
    findById,
    listOpen,
    retireExpired,
    lapseIfOpen,
    retireSettled,
    settledBucketDateOf,
    settledAtArrival,
    markRetiredLinkPaid,
    retireForAmountChange,
    listPollable,
    touchPolled,
    hasKnownExpiry,
    listForReservation,
    findOpenForReservation,
    listForStay,
    liveLinkReasonForStay,
    findOpenForStay,
    findOpenForInstallment,
    listForSale,
    findOpenForSale,
    findByProviderLinkId,
    markPaid,
    updateStatus,
    cancel,
    cancelIfOpen,
    claimRemoteCancelPending,
    restoreRemoteCancelPending,
    listRemoteCancelPending,
    listOwedDeactivations,
    clearRemoteCancelPending,
    holdPaidBesidePlan,
    setLastLook,
    claimLastLook,
    markUnpaidRead,
    closeForNotice,
    stopInFlightRead,
    withdrawnAtMs,
    claimDeactivationAlert,
  };
}

// specs/payments/payment-link-lifecycle.md rule 43 — the links a notice judgement settled are stamped, once each (moved from read_reservations/utils/datesTakenNotice.js).
function stampNoticeJudged(database, links, judgedAt, reason = null) {
  const stamp = database.prepare('UPDATE payment_links SET noticeJudgedAt = ?, noticeClosedReason = ? WHERE id = ? AND noticeJudgedAt IS NULL');
  for (const link of links) stamp.run(judgedAt, reason, Number(link.id));
}

// Moved from read_reservations/utils/staleLinksOfStay.js: an open link retired because its amount changed; returns the number of rows changed.
function retireOpenLinkAsAmountChanged(database, remoteCancelPendingAt, id) {
  return database.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'amount-changed' WHERE id = ? AND status = 'open'").run(remoteCancelPendingAt, id).changes;
}

// Moved from read_reservations/utils/staleLinksOfStay.js: the open deposit link of a converted devis, withdrawn as a settled link; returns the number of rows changed.
function retireOpenLinkAsSettled(database, remoteCancelPendingAt, id) {
  return database.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'settled' WHERE id = ? AND status = 'open'").run(remoteCancelPendingAt, id).changes;
}

const defaultModel = (() => {
  try {
    return buildModel(require('../../../database'));
  } catch {
    return null;
  }
})();

const statics = { buildModel, stampNoticeJudged, retireOpenLinkAsAmountChanged, retireOpenLinkAsSettled, resolvePollCadence, isPollDue, knownExpiryMs, parseTimestampMs, POLL_CADENCE_DEFAULTS };

if (defaultModel) {
  Object.assign(defaultModel, statics);
  module.exports = defaultModel;
} else {
  module.exports = statics;
}
