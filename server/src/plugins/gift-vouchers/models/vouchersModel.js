/**
 * `gift_vouchers` — one row per issued voucher (specs/gift-vouchers/gift-vouchers.md §5). Holds no balance: the sum of the movements is
 * the balance (rule 11), read here only to hand a row its figure. Money is written by `movementsModel`, nowhere else.
 */

const rules = require('../voucherRules');

const MONEY = rules.MONEY_KINDS.map((k) => `'${k}'`).join(', ');
const SEQUENCE_DIGITS = 4;

const SELECT = `
  SELECT v.*, o.recipientName, o.recipientFirstName, o.recipientLastName, o.senderName, o.message, o.email, o.language, o.source, o.paymentMethod, o.createdBy,
    COALESCE((SELECT SUM(m.amountCents) FROM gift_voucher_movements m WHERE m.voucherId = v.id AND m.kind IN (${MONEY})), 0) AS balanceCents
  FROM gift_vouchers v JOIN gift_voucher_orders o ON o.id = v.orderId
`;

function createVouchersModel(db) {
  /** Rule 5 — `BC-<year>-<4 digits>`, the next of the year's sequence. Call inside the issuing transaction. */
  function nextNumber(year) {
    const prefix = `BC-${year}-`;
    const last = db.prepare('SELECT number FROM gift_vouchers WHERE number LIKE ? ORDER BY number DESC LIMIT 1').get(`${prefix}%`);
    const next = last ? Number(last.number.slice(prefix.length)) + 1 : 1;
    if (next >= 10 ** SEQUENCE_DIGITS) throw Object.assign(new Error('VOUCHER_NUMBERS_EXHAUSTED'), { code: 'VOUCHER_NUMBERS_EXHAUSTED' });
    return `${prefix}${String(next).padStart(SEQUENCE_DIGITS, '0')}`;
  }

  const insert = ({
    orderId, number, codeHash, codeEncrypted, amountCents, issuedAt, expiresOn, vatRatePercent, campaignId = null, contents = { kind: 'lodging' }, vatLines = null, visualVersions = null, promoCode = null, discountCents = 0, invoiceBilling = null,
  }) => Number(db.prepare(`
    INSERT INTO gift_vouchers (orderId, number, codeHash, codeEncrypted, amountCents, issuedAt, expiresOn, vatRatePercent, campaignId, contents, vatLines, visualVersions, promoCode, discountCents, invoiceBilling)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(orderId, number, codeHash, codeEncrypted, amountCents, issuedAt, expiresOn, vatRatePercent, campaignId, JSON.stringify(contents),
    vatLines ? JSON.stringify(vatLines) : null, visualVersions ? JSON.stringify(visualVersions) : null, promoCode, discountCents, invoiceBilling).lastInsertRowid);

  const find = (id) => db.prepare(`${SELECT} WHERE v.id = ?`).get(Number(id)) || null;
  const findByCodeHash = (hash) => db.prepare(`${SELECT} WHERE v.codeHash = ?`).get(String(hash)) || null;
  const findByNumber = (number) => db.prepare(`${SELECT} WHERE v.number = ?`).get(String(number)) || null;
  const findByOrderId = (orderId) => db.prepare(`${SELECT} WHERE v.orderId = ?`).get(Number(orderId)) || null;
  /** Rule 23 — the vouchers sold on the site whose receipt has not left, issued between `since` and `before` (ISO instants). */
  const awaitingMail = ({ since, before }) => db.prepare(`${SELECT} WHERE o.source = 'site' AND o.email != '' AND v.mailSentAt IS NULL AND v.cancelledAt IS NULL AND v.mailGaveUpAt IS NULL
    AND v.issuedAt >= ? AND v.issuedAt <= ? ORDER BY v.id`).all(since, before);
  /** Rule 44 — the vouchers issued between two ISO instants, oldest first: the sales of a period of the books. */
  const issuedBetween = ({ since, before }) => db.prepare(`${SELECT} WHERE v.issuedAt >= ? AND v.issuedAt < ? ORDER BY v.issuedAt, v.id`).all(since, before);
  /** The vouchers of the operator's list: a deleted one is not there (delete spec rule 5). The books read `issuedBetween`, which keeps it (rule 6). */
  const listAll = () => db.prepare(`${SELECT} WHERE v.deletedAt IS NULL ORDER BY v.id DESC`).all();

  /** Delete spec rule 4 — a cancelled voucher is marked deleted, nothing is removed. → whether a row changed. */
  const setDeleted = (id, at, by) => db.prepare(
    'UPDATE gift_vouchers SET deletedAt = ?, deletedBy = ? WHERE id = ? AND cancelledAt IS NOT NULL AND deletedAt IS NULL',
  ).run(at, by, Number(id)).changes === 1;

  /** Rules 39, 54 — the voucher is cancelled at `at`; `forced` says the 14 days of withdrawal were over, `reason` is what the operator gave. */
  const setCancelled = (id, at, { reason = null, forced = false } = {}) => db.prepare(
    'UPDATE gift_vouchers SET cancelledAt = ?, cancelReason = ?, cancelForced = ? WHERE id = ? AND cancelledAt IS NULL',
  ).run(at, reason, forced ? 1 : 0, Number(id)).changes;
  const setExpiry = (id, expiresOn) => db.prepare('UPDATE gift_vouchers SET expiresOn = ? WHERE id = ?').run(expiresOn, Number(id));
  /** Rule 13 — the receipts whose three days of retry are over and not yet answered for: sold on the site, to an address, never sent. */
  const mailWindowClosed = ({ before }) => db.prepare(`${SELECT} WHERE o.source = 'site' AND o.email != '' AND v.mailSentAt IS NULL AND v.cancelledAt IS NULL AND v.mailGaveUpAt IS NULL AND v.issuedAt <= ? ORDER BY v.id`).all(before);
  const setMailGaveUp = (id, at) => db.prepare('UPDATE gift_vouchers SET mailGaveUpAt = ? WHERE id = ?').run(at, Number(id));
  const setMailError = (id, error) => db.prepare('UPDATE gift_vouchers SET mailError = ? WHERE id = ?').run(error, Number(id));
  const setMail = (id, { sentAt = null, error = null }) => db.prepare('UPDATE gift_vouchers SET mailSentAt = ?, mailError = ? WHERE id = ?').run(sentAt, error, Number(id));

  /** Online-sale-invoices rules 7-8 — a cash sale kept in the caisse interne: fixed when the voucher is sold, never changed after. */
  /** Sale-invoice-billing-address rule 13 — when the invoice reached the buyer, by either mail: never sent twice. */
  const setInvoiceMailed = (id, at) => db.prepare('UPDATE gift_vouchers SET invoiceMailedAt = COALESCE(invoiceMailedAt, ?) WHERE id = ?').run(at, Number(id));

  const setInternalCash = (id) => db.prepare('UPDATE gift_vouchers SET internalCash = 1 WHERE id = ?').run(Number(id));

  /** Rules 1-2, 6 — what became of the voucher's invoice: `state`, the Qonto invoice once there is one, the error shown, the billing address typed. Only the fields given move. */
  function setInvoice(id, fields) {
    const columns = {
      state: 'invoiceState', error: 'invoiceError', invoiceId: 'qontoInvoiceId', number: 'invoiceNumber', issuedAt: 'invoiceIssuedAt', cancelledAt: 'invoiceCancelledAt', billing: 'invoiceBilling',
    };
    const given = Object.keys(columns).filter((key) => fields[key] !== undefined);
    if (!given.length) return;
    db.prepare(`UPDATE gift_vouchers SET ${given.map((key) => `${columns[key]} = ?`).join(', ')} WHERE id = ?`)
      .run(...given.map((key) => (key === 'billing' && fields[key] ? JSON.stringify(fields[key]) : fields[key])), Number(id));
  }

  /** The vouchers whose invoice the hourly job looks after: to issue again, to check at Qonto (cancelled by hand?), or a desk card payment waiting for its batch. */
  const invoicesToWatch = ({ since }) => db.prepare(`${SELECT} WHERE v.invoiceState IN ('pending', 'issued') AND v.issuedAt >= ? ORDER BY v.id`).all(since);
  const findByInvoiceId = (invoiceId) => db.prepare(`${SELECT} WHERE v.qontoInvoiceId = ?`).get(String(invoiceId)) || null;

  const count = () => db.prepare('SELECT COUNT(*) AS n FROM gift_vouchers').get().n;
  const withBalance = () => db.prepare(`SELECT COUNT(*) AS n FROM (${SELECT}) WHERE balanceCents > 0`).get().n;

  return {
    nextNumber, insert, find, findByNumber, findByOrderId, awaitingMail, mailWindowClosed, setMailGaveUp, findByCodeHash, issuedBetween, listAll, setDeleted, setCancelled, setExpiry, setMail, setMailError, setInternalCash, setInvoiceMailed, setInvoice, invoicesToWatch, findByInvoiceId, count, withBalance,
  };
}

module.exports = createVouchersModel;
