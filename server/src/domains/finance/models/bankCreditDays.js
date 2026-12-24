/**
 * The day a sales-journal entry is dated on once its money reached the bank (specs/accounting/journal-on-bank-credit-day.md).
 *
 *   monthWindow({ month, year }) → { from, nextMonth, windowFrom }   the month and the first payment day its reads must cover (rule 7)
 *   place(entries, params, db, exportedMonths) → entries             the entries of the month, each dated on its bank day (rules 1-8), an exported month kept as exported (rule 13)
 *   parisDayOf(instant)          → 'YYYY-MM-DD' | null                the Europe/Paris day of an instant, whatever the process zone
 *   expectedPayoutDay(paidAt)    → 'YYYY-MM-DD' | null                the day after a Qonto-acquired link was paid (rule 5)
 *
 * Reads only: `bank_transactions`, `bank_reconciliation_lines`, `bank_reconciliation_sale_payments` (tables of the online-payment plugin, never
 * required from here: each read is guarded by `hasTable`), `payment_links`, `reservation_installments`, `mollie_payment_splits`.
 * A cheque with a planned bank date (an entry carrying `cheque`, specs/payments/cheque-planned-bank-date.md rules 16-19, 22) is apart: it is
 * dated on the day its credits cover it, however late; until then it is in no month. Without a bank reconciliation it is dated on its planned day,
 * once that day has come. `chequeDayOf(db)` answers that true day, or null while the cheque is still to be cashed.
 *   chequeBookingDays(db, cheques) → Map(ledgerKey → day | null)     the day the journal books each cheque: never before it was received, and
 *                                                                     what a downloaded file holds (or left out) stays so (rules 16, 23)
 *
 * An entry keeps its payment day unless its money is matched to a credit — or is a Qonto-acquired link not yet matched — from `START` on;
 * a receipt split by Mollie carries `#immediat` / `#retenue` keys, which are never looked up here (rule 3).
 */

const START = '2026-11-01';
const LOOKBACK_DAYS = 62;

const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;

function parisDayOf(instant) {
  const text = String(instant == null ? '' : instant);
  if (PLAIN_DAY.test(text.slice(0, 10)) && text.length === 10) return text;
  const normalised = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text) ? `${text.replace(' ', 'T')}Z` : text;
  const at = new Date(normalised);
  return Number.isNaN(at.getTime()) ? null : PARIS.format(at);
}

const shiftDay = (day, days) => {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

/** Rule 5 — a link Qonto acquired is credited whole the next morning (qonto-online-payouts rule 4). */
const expectedPayoutDay = (paidAt) => {
  const paid = parisDayOf(paidAt);
  return paid ? shiftDay(paid, 1) : null;
};

function monthWindow({ month, year }) {
  const mm = String(month).padStart(2, '0');
  const from = `${year}-${mm}-01`;
  const nextMonth = Number(month) === 12 ? `${Number(year) + 1}-01-01` : `${year}-${String(Number(month) + 1).padStart(2, '0')}-01`;
  const lookback = shiftDay(from, -LOOKBACK_DAYS);
  return { from, nextMonth, windowFrom: from <= START ? from : (lookback > START ? lookback : START) };
}

const hasTable = (db, name) => {
  try {
    return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) != null;
  } catch {
    return false;
  }
};

// Was a match made by `asOf` (epoch ms)? Without a bound, always; a match with no readable instant counts as made.
const reconciledBy = (createdAt, asOf) => {
  if (asOf == null) return true;
  const text = String(createdAt == null ? '' : createdAt);
  const at = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text) ? `${text.replace(' ', 'T')}Z` : text).getTime();
  return Number.isNaN(at) || at <= asOf;
};

const latest = (days) => days.filter(Boolean).sort().pop() || null;

// Whether a credit can ever be matched: the reconciliation plugin installed, its tables there, a Qonto account connected.
function reconciliationAvailable(db) {
  if (!hasTable(db, 'bank_transactions') || !hasTable(db, 'bank_reconciliation_lines') || !hasTable(db, 'plugin_settings')) return false;
  if (hasTable(db, 'plugins') && !db.prepare("SELECT 1 FROM plugins WHERE id = 'online-payment' AND enabled = 1").get()) return false;
  const token = db.prepare("SELECT value FROM plugin_settings WHERE plugin_id = 'online-payment' AND key = 'qontoRefreshTokenEncrypted'").get();
  return Boolean(token && token.value);
}

// The ledger key(s) of the receipt a stay entry's money arrives in; null for an entry no key ties to a credit (rule 4).
function stayKeysOf(entry) {
  if (entry.reservationId == null) return null;
  if (entry.settlementId != null) return [`settlement-${entry.settlementId}`];
  if (entry.paymentGroup) return ['group'];
  switch (entry.kind) {
    case 'deposit': case 'balance': case 'endOfStayComplement': return [entry.kind];
    case 'complement': return ['complement', 'checkoutComplement'];
    case 'installment': return entry.installment ? [`installment-${entry.installment.number}`] : null;
    default: return null;
  }
}

function createReader(db, asOf = null, { reconciledOnly = false } = {}) {
  const hasBank = hasTable(db, 'bank_transactions') && hasTable(db, 'bank_reconciliation_lines');
  const hasSalePayments = hasTable(db, 'bank_reconciliation_sale_payments') && hasTable(db, 'bank_transactions');
  const hasSplits = hasTable(db, 'mollie_payment_splits');

  const creditsOfKeys = (reservationId, keys) => {
    if (!hasBank || !keys.length) return [];
    const marks = keys.map(() => '?').join(',');
    return db.prepare(`SELECT t.settledAt, ${asOf == null ? 'NULL' : 'l.createdAt'} AS createdAt FROM bank_reconciliation_lines l JOIN bank_transactions t ON t.id = l.transactionId
      WHERE l.reservationId = ? AND l.ledgerKey IN (${marks})`).all(reservationId, ...keys).filter((r) => reconciledBy(r.createdAt, asOf)).map((r) => parisDayOf(r.settledAt));
  };
  const connected = reconciliationAvailable(db);
  // The day a dated cheque is cashed: its latest credit once the credits cover it; else its planned day when nothing could ever match one.
  const chequeDay = (cheque) => {
    const credits = hasBank
      ? db.prepare(`SELECT t.settledAt, l.amountCents FROM bank_reconciliation_lines l
          JOIN bank_transactions t ON t.id = l.transactionId WHERE l.reservationId = ? AND l.ledgerKey = ?`)
        .all(Number(cheque.reservationId) || 0, cheque.ledgerKey)
      : [];
    if (credits.length && credits.reduce((sum, r) => sum + Math.abs(Number(r.amountCents) || 0), 0) >= Number(cheque.amountCents)) {
      return latest(credits.map((r) => parisDayOf(r.settledAt)));
    }
    if (connected || reconciledOnly) return null;
    return cheque.plannedBankDate <= parisDayOf(new Date().toISOString()) ? cheque.plannedBankDate : null;
  };
  const creditsOfPayment = (paymentId) => (hasSalePayments
    ? db.prepare(`SELECT t.settledAt, ${asOf == null ? 'NULL' : 'p.createdAt'} AS createdAt FROM bank_reconciliation_sale_payments p JOIN bank_transactions t ON t.id = p.transactionId
        WHERE p.salePaymentId = ?`).all(Number(paymentId)).filter((r) => reconciledBy(r.createdAt, asOf)).map((r) => parisDayOf(r.settledAt))
    : []);

  // The paid link Qonto acquired (no Mollie split), by its id → its expected payout day, null otherwise.
  const expectedOfLink = (link) => {
    if (!link || link.status !== 'paid' || !link.paidAt) return null;
    const paid = parisDayOf(link.paidAt);
    if (!paid || paid < START) return null;
    if (hasSplits && db.prepare("SELECT 1 FROM mollie_payment_splits WHERE sourceType = 'link' AND sourceKey = ?").get(String(link.id))) return null;
    return expectedPayoutDay(link.paidAt);
  };
  const linkById = (id) => db.prepare('SELECT * FROM read_payment_links WHERE id = ?').get(Number(id));

  // The link a stay entry was paid through, on the very day the entry is dated. A stay born from a devis (quote-full-or-installments rule 17) keeps the
  // links of its devis: they never moved to the stay, so the devis is read too (journal-on-bank-credit-day rule 12).
  const stayLinkOf = (entry) => {
    const paidOn = (l) => parisDayOf(l.paidAt) === entry.paidDate;
    const holders = [Number(entry.reservationId), ...db.prepare('SELECT id FROM read_reservations WHERE convertedReservationId = ?').all(Number(entry.reservationId)).map((r) => r.id)];
    const paid = db.prepare(`SELECT * FROM read_payment_links WHERE reservationId IN (${holders.map(() => '?').join(',')}) AND status = 'paid'`).all(...holders).filter((l) => !l.saleRef && !l.basketJson);
    if (entry.kind === 'installment' && entry.installment) {
      const row = db.prepare('SELECT id FROM read_reservation_installments WHERE reservationId = ? AND number = ?').get(Number(entry.reservationId), entry.installment.number);
      // The Acompte link of a devis (`installment-deposit`) pays installment 1 of the plan it creates.
      return paid.find((l) => paidOn(l) && ((l.type === 'installment' && row && Number(l.installmentId) === Number(row.id)) || (l.type === 'installment-deposit' && entry.installment.number === 1))) || null;
    }
    const types = { deposit: ['deposit', 'full'], balance: ['balance', 'full'], complement: ['complement'] }[entry.kind];
    return types ? paid.find((l) => types.includes(String(l.type)) && paidOn(l)) || null : null;
  };

  function standaloneDay(entry) {
    const key = `sale:${entry.standaloneKey}`;
    const payments = entry.salePayments || [];
    const days = [...creditsOfKeys(0, [key])];
    payments.forEach((payment) => {
      const credits = [...creditsOfPayment(payment.id), ...(payment.linkId != null ? creditsOfKeys(0, [`${key}:link-${payment.linkId}`]) : [])];
      days.push(...credits);
      if (!credits.length && payment.linkId != null) days.push(expectedOfLink(linkById(payment.linkId)));
    });
    return latest(days);
  }

  function stayDay(entry) {
    const keys = stayKeysOf(entry);
    if (!keys) return null;
    const credited = creditsOfKeys(Number(entry.reservationId), keys);
    if (credited.length) return latest(credited);
    return entry.paymentGroup || entry.settlementId != null ? null : expectedOfLink(stayLinkOf(entry));
  }

  return {
    chequeDayOf: chequeDay,
    bankDayOf(entry) {
      if (!entry || !entry.paidDate || entry.paidDate < START) return null;
      const day = entry.direction === 'standalone' && entry.kind === 'standalone' ? standaloneDay(entry) : stayDay(entry);
      if (!day || day < entry.paidDate) return null;
      // A credit so late that its month no longer reads the payment day would put the entry in no month: it keeps its payment day.
      return monthWindow({ year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) }).windowFrom > entry.paidDate ? null : day;
    },
  };
}

/**
 * specs/payments/cheque-planned-bank-date.md rule 23 — what the accountant's files hold, `{ 'YYYY-MM': { at, list } }`: the last day that
 * month was downloaded and every dated cheque a download of it held (written by the accounting plugin's export stamp).
 */
function downloadedCheques(db) {
  if (!hasTable(db, 'plugin_settings')) return {};
  const row = db.prepare("SELECT value FROM plugin_settings WHERE plugin_id = 'accounting-export' AND key = 'lastCsvExport'").get();
  try { return (row && JSON.parse(row.value).cheques) || {}; } catch { return {}; }
}

// What a cheque is, whatever its ledger key: correcting a sale's payment records it anew, under a new key.
const chequeSource = (reservationId, ledgerKey) => (Number(reservationId) ? String(Number(reservationId)) : String(ledgerKey).split(':cheque-')[0]);

/**
 * The day each downloaded file holds one of these cheques on, by their current ledger key. A record whose key is gone (the payment was
 * recorded anew) goes to the cheque of the same stay or sale received the same day, the one of the same amount first.
 */
function downloadedDaysOf(files, cheques) {
  const records = Object.values(files).flatMap((file) => file.list || []);
  const out = new Map();
  const current = new Set(cheques.map((c) => c.ledgerKey));
  for (const record of records) if (current.has(record.ledgerKey)) out.set(record.ledgerKey, record.day);
  const orphans = records.filter((record) => !current.has(record.ledgerKey));
  const sameSource = (cheque, record) => record.receivedDate === cheque.receivedDate
    && chequeSource(record.reservationId, record.ledgerKey) === chequeSource(cheque.reservationId, cheque.ledgerKey);
  for (const sameAmount of [true, false]) {
    for (const cheque of cheques) {
      if (out.has(cheque.ledgerKey)) continue;
      const i = orphans.findIndex((r) => sameSource(cheque, r) && (!sameAmount || Number(r.amountCents) === Number(cheque.amountCents)));
      if (i >= 0) out.set(cheque.ledgerKey, orphans.splice(i, 1)[0].day);
    }
  }
  return out;
}

/**
 * `(cheques) → Map(ledgerKey → 'YYYY-MM-DD' | null)`, `cheques` = `[{ reservationId, ledgerKey, amountCents, plannedBankDate, receivedDate }]`.
 * A cheque a download held stays on that day for good. Another is dated on the later of its credit day and the day it was received; when a
 * download of that month already left it out, on the first day of the first month that did not.
 */
function chequeBookingDays(db, cheques) {
  const files = downloadedCheques(db);
  const held = downloadedDaysOf(files, cheques);
  const creditDay = createReader(db).chequeDayOf;
  return new Map(cheques.map((cheque) => {
    if (held.has(cheque.ledgerKey)) return [cheque.ledgerKey, held.get(cheque.ledgerKey)];
    const credited = creditDay(cheque);
    let day = credited && latest([credited, cheque.receivedDate]);
    while (day && files[day.slice(0, 7)] && day <= files[day.slice(0, 7)].at) {
      day = monthWindow({ year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) }).nextMonth;
    }
    return [cheque.ledgerKey, day];
  }));
}

/**
 * The sales and the standalone sales of a month, each dated on its bank day. `entries` come from reads widened to `windowFrom`: an entry whose
 * day left the month — paid on the 30th, credited on the 1st — is dropped, one that arrived (paid in the previous month) is kept (rule 7).
 * The reads of a month before `START` are not widened and pass untouched.
 */
function place(entries, params, db, exportedMonths = {}) {
  const { from, nextMonth, windowFrom } = monthWindow(params);
  const widened = windowFrom < from;
  const reader = createReader(db);
  const exported = Object.keys(exportedMonths || {}).sort();
  const asOfReaders = new Map();
  const asOfReader = (month) => {
    if (!asOfReaders.has(month)) asOfReaders.set(month, createReader(db, exportedMonths[month]));
    return asOfReaders.get(month);
  };
  // Rule 13 — the first exported month whose export, with the credits reconciled by then, held the entry: it stays there on that day.
  const ownerOf = (entry) => {
    if (!entry.paidDate || entry.paidDate < START) return null;
    for (const month of exported) {
      if (month < entry.paidDate.slice(0, 7)) continue;
      const day = asOfReader(month).bankDayOf(entry) || entry.paidDate;
      if (day.slice(0, 7) === month) return { month, day };
    }
    return null;
  };
  const target = from.slice(0, 7);
  const chequeDays = chequeBookingDays(db, [...new Map(entries.filter((e) => e.cheque).map((e) => [e.cheque.ledgerKey, e.cheque])).values()]);
  const placeCheque = (entry) => {
    const day = chequeDays.get(entry.cheque.ledgerKey);
    return day && day >= from && day < nextMonth ? [{ ...entry, paidDate: day }] : [];
  };
  return entries.flatMap((entry) => {
    if (entry.cheque) return placeCheque(entry);
    const owner = ownerOf(entry);
    if (owner) return owner.month === target ? [{ ...entry, paidDate: owner.day }] : [];
    const day = reader.bankDayOf(entry);
    if (!day && !widened) return [entry];
    const dated = day ? { ...entry, paidDate: day } : entry;
    return dated.paidDate && dated.paidDate >= from && dated.paidDate < nextMonth ? [dated] : [];
  });
}

/** `(cheque) → 'YYYY-MM-DD' | null` — `cheque` = `{ reservationId, ledgerKey, amountCents, plannedBankDate }`, 0 for a sale outside a stay. */
const chequeDayOf = (db, options) => createReader(db, null, options).chequeDayOf;

module.exports = {
  START, monthWindow, place, parisDayOf, expectedPayoutDay, reconciliationAvailable, chequeDayOf, chequeBookingDays,
};
