/**
 * The invoice of a sale paid online, joined to the bank credits that carry its money (specs/accounting/online-sale-invoices.md rules 12-17).
 *
 * The sales plugins issue the invoice; this module joins its PDF to each credit the payment provider (Mollie today) says carries the payment — the 80 % credit as soon as its
 * settlement is read, the 20 % one 90 days later — and keeps what became of each upload. The plugins never name the provider: they ask the core's `creditsOf` /
 * `attachmentView`. A link Qonto acquired (specs/accounting/qonto-online-payouts.md rule 11) is joined to the « Paiements en ligne » credit its reconciliation line ties to.
 *
 *   creditsOf(paymentLinkId)                       → [{ part: 'immediate' | 'release', transactionId, settledOn }]
 *   attachToCredits({ invoiceId, paymentLinkId })  → { attached }       joins the PDF to the credits known now (idempotent per invoice and credit)
 *   attachInvoice({ invoiceId, transactionId, part }) → { state, error } joins it to one transaction (« Choisir la transaction », the day's card batch of a desk sale)
 *   attachmentView({ invoiceId, paymentLinkId, paidOn, route }) → { state, creditLabel, parts, error, attempts } — a `release` part carries `reservePercentLabel` (« 20 % »)
 *   joinPending()                                  the hourly pass: every paid link whose invoice exists
 *   attachToLedger({ invoiceId, reservationId, ledgerKeys })   (specs/accounting/stay-invoices.md rule 11) joins the PDF of a stay invoice to the credits reconciled to those rows of the stay
 *   ledgerAttachmentView({ invoiceId, paidOn })    what the invoice block says of a transfer: `transfer: true`, never « failed » (a transfer may be reconciled weeks later)
 */

const { isMollieCredit, settlementReferenceOf, normalizeReference } = require('./mollieSettlements');
const { day } = require('./dates');
const { isQontoAcquired } = require('./qontoAcquiring');
const { linkLedgerKey, reservePercentOf } = require('./molliePaymentSplits');
const { percentLabel } = require('./mollieTranches');

const CREDIT_LABEL = 'Mollie';
const QONTO_CREDIT_LABEL = 'Paiements en ligne';
const FAILED_AFTER_DAYS = 10;
// The day's on-site card batch is looked for 7 days (resource-booking rule 18), a provider's credit 10 (online-sale-invoices rule 16).
const BATCH_FAILED_AFTER_DAYS = 7;
const MAX_ATTEMPTS = 24;
const MAX_PER_PASS = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const STATES = Object.freeze({ pending: 'pending', attached: 'attached', reauth: 'reauth', failed: 'failed' });
const REAUTH_MESSAGE = 'Reconnecter Qonto dans Paramètres › Paiements en ligne pour joindre les factures.';

const labelOf = (iso) => { const text = day(iso); return text ? `${text.slice(8, 10)}/${text.slice(5, 7)}` : null; };
const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/**
 * @param {object} deps
 * @param {object} deps.db
 * @param {() => object|null} deps.issuer     the live invoice issuer (`attach`)
 * @param {(paymentLinkId: string) => ({ invoiceId: string }|null)} deps.invoiceOf  the invoice of the sale a link paid (`core.payments.invoiceOf`)
 * @param {() => Date} [deps.now]
 */
function createSaleInvoiceAttachments({ db, issuer, invoiceOf, now = () => new Date() }) {
  const get = (invoiceId, transactionId) => db.prepare('SELECT * FROM sale_invoice_attachments WHERE qontoInvoiceId = ? AND transactionId = ?').get(String(invoiceId), String(transactionId)) || null;
  /**
   * Qonto-online-payouts rule 19 — the row of a credit, whichever id it was stored under: a credit picked by the UUID or the reference
   * Qonto prints BEFORE GuestFlow had read it is stored under that text, and `reconciliation_v10` ran once. Once the credit is read its
   * row is found by its `qontoId` / `qontoReference` and re-keyed to GuestFlow's id, so the invoice is never joined twice to one transaction.
   */
  function adopt(invoiceId, transactionId) {
    const own = get(invoiceId, transactionId);
    if (own || !hasTable(db, 'bank_transactions')) return own;
    const tx = db.prepare('SELECT qontoId, qontoReference FROM bank_transactions WHERE id = ?').get(String(transactionId));
    if (!tx) return null;
    const held = [tx.qontoId, tx.qontoReference].filter(Boolean).map(String).filter((alias) => alias !== String(transactionId)).find((alias) => get(invoiceId, alias));
    if (!held) return null;
    db.prepare('UPDATE sale_invoice_attachments SET transactionId = ? WHERE qontoInvoiceId = ? AND transactionId = ?').run(String(transactionId), String(invoiceId), held);
    return get(invoiceId, transactionId);
  }
  const rowsOf = (invoiceId) => db.prepare('SELECT * FROM sale_invoice_attachments WHERE qontoInvoiceId = ? ORDER BY settledOn, transactionId').all(String(invoiceId));

  const save = (invoiceId, transactionId, fields) => {
    const before = get(invoiceId, transactionId) || {};
    const row = {
      part: 'immediate', state: STATES.pending, attachmentId: null, attempts: 0, lastError: null, settledOn: null, attachedAt: null, ...before, ...fields,
    };
    const params = {
      qontoInvoiceId: String(invoiceId), transactionId: String(transactionId), part: row.part, state: row.state, attachmentId: row.attachmentId, attempts: row.attempts,
      lastError: row.lastError, settledOn: row.settledOn, attachedAt: row.attachedAt, updatedAt: now().toISOString(),
    };
    db.prepare(`INSERT INTO sale_invoice_attachments (qontoInvoiceId, transactionId, part, state, attachmentId, attempts, lastError, settledOn, attachedAt, updatedAt)
      VALUES (@qontoInvoiceId, @transactionId, @part, @state, @attachmentId, @attempts, @lastError, @settledOn, @attachedAt, @updatedAt)
      ON CONFLICT(qontoInvoiceId, transactionId) DO UPDATE SET part = excluded.part, state = excluded.state, attachmentId = excluded.attachmentId, attempts = excluded.attempts,
        lastError = excluded.lastError, settledOn = excluded.settledOn, attachedAt = excluded.attachedAt, updatedAt = excluded.updatedAt
      WHERE sale_invoice_attachments.state <> 'attached'`).run(params);
    return get(invoiceId, transactionId);
  };

  // The Qonto credit a Mollie settlement landed as: the bank prints « REF T<reference> ».
  const creditOf = (settlement) => {
    const wanted = normalizeReference(settlement.reference);
    return db.prepare("SELECT * FROM bank_transactions WHERE source = 'qonto' AND amountCents > 0 ORDER BY settledAt, id").all()
      .find((tx) => isMollieCredit(tx) && normalizeReference(settlementReferenceOf(tx) || '') === wanted) || null;
  };

  const linkOf = (paymentLinkId) => (paymentLinkId != null && hasTable(db, 'payment_links') ? db.prepare("SELECT * FROM read_payment_links WHERE id = ? AND status = 'paid'").get(paymentLinkId) || null : null);
  // Rule 3 — a split Mollie really carried (its payment id stored) keeps the link Mollie's, whatever its day.
  const mollieCarried = (linkId) => hasTable(db, 'mollie_payment_splits') && Boolean(db.prepare(
    "SELECT 1 FROM mollie_payment_splits WHERE sourceType = 'link' AND sourceKey = ? AND molliePaymentId IS NOT NULL",
  ).get(String(linkId)));
  const qontoCarried = (link) => Boolean(link) && isQontoAcquired(link) && !mollieCarried(link.id);

  // Rule 11 — the credit a reconciliation line ties to the receipt of a link Qonto acquired: one part, `immediate`.
  function qontoCreditsOf(link) {
    const ledgerKey = linkLedgerKey(link);
    if (!ledgerKey || !hasTable(db, 'bank_reconciliation_lines') || !hasTable(db, 'bank_transactions')) return [];
    return db.prepare(`SELECT t.id, t.settledAt FROM bank_reconciliation_lines l JOIN bank_transactions t ON t.id = l.transactionId
      WHERE l.reservationId = ? AND l.ledgerKey = ? ORDER BY t.settledAt, t.id`).all(Number(link.reservationId || 0), ledgerKey)
      .map((tx) => ({ part: 'immediate', transactionId: String(tx.id), settledOn: day(tx.settledAt) }));
  }

  function creditsOf(paymentLinkId) {
    const link = linkOf(paymentLinkId);
    if (qontoCarried(link)) return qontoCreditsOf(link);
    if (!hasTable(db, 'mollie_settlement_payments') || !hasTable(db, 'bank_transactions')) return [];
    const rows = db.prepare(`SELECT p.kind, s.* FROM mollie_settlement_payments p JOIN mollie_settlements s ON s.id = p.settlementId
      WHERE p.splitId = ? AND p.kind IN ('immediate', 'release') ORDER BY CASE p.kind WHEN 'immediate' THEN 0 ELSE 1 END, s.settledAt`).all(`link:${paymentLinkId}`);
    return rows.map((row) => {
      const tx = creditOf(row);
      return tx ? { part: row.kind, transactionId: String(tx.id), settledOn: day(tx.settledAt) } : null;
    }).filter(Boolean);
  }

  // Rule 14 — the idempotency key is the pair, so a re-sync never joins the PDF twice.
  async function attachOne({ invoiceId, transactionId, part, settledOn = null }) {
    const known = adopt(invoiceId, transactionId);
    if (known && known.state === STATES.attached) return known;
    const live = issuer();
    if (!live || !live.isReady()) return save(invoiceId, transactionId, { part, settledOn, state: STATES.pending, lastError: 'Facturation Qonto non connectée.' });
    const attempts = ((known && known.attempts) || 0) + 1;
    try {
      const done = await live.attach({ invoiceId, transactionId, idempotencyKey: `invoice:${invoiceId}:credit:${transactionId}` });
      return save(invoiceId, transactionId, {
        part, settledOn, state: STATES.attached, attempts, lastError: null, attachmentId: done && done.attachmentId ? String(done.attachmentId) : null, attachedAt: now().toISOString(),
      });
    } catch (err) {
      if (err && err.code === 'ISSUER_REAUTH') return save(invoiceId, transactionId, { part, settledOn, state: STATES.reauth, attempts, lastError: REAUTH_MESSAGE });
      // qonto-online-payouts rule 18 — a credit Qonto does not show yet is a wait: the attempt is not counted, the message says so.
      if (err && err.code === 'ISSUER_TRANSACTION_UNKNOWN') return save(invoiceId, transactionId, { part, settledOn, state: STATES.pending, attempts: (known && known.attempts) || 0, lastError: err.message });
      const waiting = err && err.code === 'ISSUER_PDF_PENDING';
      return save(invoiceId, transactionId, {
        part, settledOn, attempts, state: attempts >= MAX_ATTEMPTS ? STATES.failed : STATES.pending, lastError: waiting ? null : String((err && err.message) || err).slice(0, 200),
      });
    }
  }

  async function attachToCredits({ invoiceId, paymentLinkId }) {
    let attached = 0;
    for (const credit of creditsOf(paymentLinkId)) {
      const before = adopt(invoiceId, credit.transactionId);
      if (before && before.state === STATES.attached) continue;
      // eslint-disable-next-line no-await-in-loop
      const row = await attachOne({ invoiceId, ...credit });
      if (row.state === STATES.attached) attached += 1;
    }
    return { attached };
  }

  // Stay-invoices rule 11 — the credits a reconciliation line ties to rows of a stay (a transfer, or what the operator matched by hand).
  function ledgerCreditsOf({ reservationId, ledgerKeys }) {
    const keys = [].concat(ledgerKeys || []).map(String);
    if (keys.length === 0 || !hasTable(db, 'bank_reconciliation_lines') || !hasTable(db, 'bank_transactions')) return [];
    return db.prepare(`SELECT DISTINCT t.id, t.settledAt FROM bank_reconciliation_lines l JOIN bank_transactions t ON t.id = l.transactionId
      WHERE l.reservationId = ? AND l.ledgerKey IN (${keys.map(() => '?').join(',')}) ORDER BY t.settledAt, t.id`).all(Number(reservationId), ...keys)
      .map((tx) => ({ part: 'immediate', transactionId: String(tx.id), settledOn: day(tx.settledAt) }));
  }

  async function attachToLedger({ invoiceId, reservationId, ledgerKeys }) {
    let attached = 0;
    for (const credit of ledgerCreditsOf({ reservationId, ledgerKeys })) {
      const before = adopt(invoiceId, credit.transactionId);
      if (before && before.state === STATES.attached) continue;
      // eslint-disable-next-line no-await-in-loop
      const row = await attachOne({ invoiceId, ...credit });
      if (row.state === STATES.attached) attached += 1;
    }
    return { attached };
  }

  async function attachInvoice({ invoiceId, transactionId, part = 'manual' }) {
    // Rule 19 — either identifier finds the credit (the day's card batch now comes back as Qonto's UUID); the row and the idempotency key
    // then carry GuestFlow's id of it, the one `creditsOf` answers, so a later pass never joins the same PDF twice.
    const id = String(transactionId);
    const tx = db.prepare('SELECT id, settledAt FROM bank_transactions WHERE id = ? OR qontoReference = ? OR qontoId = ? LIMIT 1').get(id, id, id);
    const row = await attachOne({ invoiceId, transactionId: tx ? String(tx.id) : transactionId, part, settledOn: tx ? day(tx.settledAt) : null });
    return { state: row.state, error: row.lastError };
  }

  // Rule 16 — what the invoice block says. Waiting is normal: only the first credit turns « failed », 10 days after the payment, and the release is never late.
  function attachmentView({ invoiceId, paymentLinkId = null, paidOn = null, route = 'link' }) {
    const transfer = route === 'transfer';
    const rows = rowsOf(invoiceId);
    // Online-sale-invoices rule 16 — the release part says what share of the payment it carries: what Mollie really held, not a rate typed in the client.
    const held = paymentLinkId != null && hasTable(db, 'mollie_payment_splits')
      ? db.prepare("SELECT grossCents, reserveCents FROM mollie_payment_splits WHERE sourceType = 'link' AND sourceKey = ?").get(String(paymentLinkId)) : null;
    const reserveLabel = held && Number(held.reserveCents) > 0 ? percentLabel(reservePercentOf(held)) : null;
    const parts = rows.map((row) => ({
      part: row.part, settledOn: row.settledOn, settledLabel: labelOf(row.settledOn), state: row.state,
      ...(row.part === 'release' ? { reservePercentLabel: reserveLabel } : {}),
    }));
    const first = rows.filter((row) => row.part !== 'release');
    let state = STATES.pending;
    let error = null;
    if (first.some((row) => row.state === STATES.attached)) state = STATES.attached;
    else if (rows.some((row) => row.state === STATES.reauth)) { state = STATES.pending; error = REAUTH_MESSAGE; } else if (rows.some((row) => row.state === STATES.failed)) state = STATES.failed;
    else {
      // Whole days: a payment of the 1st is still waiting on the 11th, and failed on the 12th.
      const paid = Date.parse(`${day(paidOn) || ''}T00:00:00Z`);
      const today = Date.parse(`${day(now().toISOString())}T00:00:00Z`);
      const window = route === 'batch' ? BATCH_FAILED_AFTER_DAYS : FAILED_AFTER_DAYS;
      if (!transfer && Number.isFinite(paid) && today - paid > window * DAY_MS) state = STATES.failed;
      error = (rows.find((row) => row.lastError) || {}).lastError || null;
    }
    return {
      state, creditLabel: route === 'link' ? (qontoCarried(linkOf(paymentLinkId)) ? QONTO_CREDIT_LABEL : CREDIT_LABEL) : (transfer ? '' : null), ...(transfer ? { transfer: true } : {}), paidLabel: labelOf(paidOn), parts, error, attempts: rows.reduce((sum, row) => sum + row.attempts, 0), paymentLinkId: paymentLinkId == null ? null : String(paymentLinkId),
    };
  }

  /**
   * The hourly pass: every Mollie payment that has a settlement and a link whose sale already has its invoice, the newest settlement first. A credit given up (`failed`) is left to the
   * operator's « Réessayer » (rule 16), and only the credits actually tried count against `MAX_PER_PASS`, so old failures never starve a newer sale. A Qonto connection that asks to be
   * reconnected ends the pass: every other attempt would fail the same way.
   */
  async function joinPending() {
    const mollieLinks = hasTable(db, 'mollie_settlement_payments')
      ? db.prepare(`SELECT p.splitId FROM mollie_settlement_payments p JOIN mollie_settlements s ON s.id = p.settlementId
        WHERE p.splitId LIKE 'link:%' AND p.kind IN ('immediate', 'release') GROUP BY p.splitId ORDER BY MAX(s.settledAt) DESC, p.splitId DESC`).all() : [];
    const qontoLinks = hasTable(db, 'payment_links')
      ? db.prepare("SELECT id, paidAt FROM read_payment_links WHERE status = 'paid' AND paidAt IS NOT NULL ORDER BY paidAt DESC, id DESC").all()
        .filter(qontoCarried).map((row) => ({ splitId: `link:${row.id}` })) : [];
    const qontoIds = new Set(qontoLinks.map((row) => row.splitId));
    const links = [...qontoLinks, ...mollieLinks.filter((row) => !qontoIds.has(row.splitId))];
    let attached = 0;
    let tried = 0;
    for (const { splitId } of links) {
      if (tried >= MAX_PER_PASS) break;
      const paymentLinkId = splitId.slice('link:'.length);
      const credits = creditsOf(paymentLinkId);
      if (credits.length === 0) continue;
      const invoice = invoiceOf(paymentLinkId);
      if (!invoice) continue;
      const open = credits.filter((credit) => {
        const known = adopt(invoice.invoiceId, credit.transactionId);
        return !known || (known.state !== STATES.attached && known.state !== STATES.failed && known.attempts < MAX_ATTEMPTS);
      });
      for (const credit of open) {
        if (tried >= MAX_PER_PASS) break;
        tried += 1;
        // eslint-disable-next-line no-await-in-loop
        const row = await attachOne({ invoiceId: invoice.invoiceId, ...credit });
        if (row.state === STATES.attached) attached += 1;
        if (row.state === STATES.reauth) return { attached };
      }
    }
    return { attached };
  }

  const ledgerAttachmentView = ({ invoiceId, paidOn = null }) => attachmentView({ invoiceId, paidOn, route: 'transfer' });

  return {
    creditsOf, attachToCredits, attachInvoice, attachmentView, joinPending, attachToLedger, ledgerAttachmentView,
  };
}

module.exports = {
  createSaleInvoiceAttachments, CREDIT_LABEL, QONTO_CREDIT_LABEL, FAILED_AFTER_DAYS, BATCH_FAILED_AFTER_DAYS, MAX_ATTEMPTS,
};
