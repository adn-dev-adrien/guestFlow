/**
 * Read-only data access of the receipts export (specs/accounting/accounting-receipts-connector.md rules 11-12, 14-24).
 *
 * Reads what GuestFlow already stored — the credits, the reconciliation lines, the sale payments, the receipts the stays expect, the
 * sales outside a stay, the accounting journal — and hands the builder `credits` (each with the allocation drafts of its confirmed
 * rows) and `paidLater` (the sales of the month not wholly credited by its last day). It never calls the reconciliation's `compute()`
 * (that one may initialise a setting): every statement here is a SELECT, and no external service is asked.
 */

const { day, parisMonthBounds, parisMonthOf } = require('./dates');
const { receiptsOfReservation, baseKeyOf, settlementsReader, installmentsReader } = require('./expectedReceipts');
const { settlementLedgerRow } = require('./mollieCardSources');
const { createSplitsModel } = require('./molliePaymentSplits');
const { createPaymentIds } = require('./paymentIds');
const { entryOf } = require('./receiptsBreakdown');
const { isQontoAcquired } = require('./qontoAcquiring');

// The tenders that reach the bank account: a cash payment never does (specs/payments/mixed-method-payments.md).
const BANK_METHODS = new Set(['card', 'cheque', 'transfer']);
const SALE_KEY = /^sale:((?:standalone|resource-booking):\d+)(?::(\d{4}-\d{2}-\d{2}))?(?::link-(\d+))?(?::cheque-(\d+))?$/;
// A gift voucher sold online: `sale:giftVoucher:<id>:<day>[:link-<id>]`, read through the plugin's own sale (label, buyer, invoice).
const VOUCHER_SALE_KEY = /^sale:(giftVoucher:\d+):(\d{4}-\d{2}-\d{2})(?::link-(\d+))?$/;
// A sale paid by a payment link whose `saleRef` names no document (a session booked on the website: `outsideSession:<token>`).
const SALE_LINK_KEY = /^sale:.+:link-(\d+)$/;
// Rule 15 — the credit's id as Qonto's API gives it (the UUID the tool reads), GuestFlow's readable id until it is known.
const publicIdOf = (t) => String((t && t.qontoId) || (t && t.id) || '');
const CHUNK = 400;
const shiftDay = (iso, days) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const parseJson = (raw, fallback) => { try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } };
const fullName = (first, last) => [first, last].filter(Boolean).join(' ').trim();
const instant = (value) => { const t = Date.parse(String(value)); return Number.isNaN(t) ? 0 : t; };
const frDay = (iso, withYear) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}${withYear ? `/${iso.slice(0, 4)}` : ''}`;

/** `Séjour du 08 au 11/11/2026 — Gîte` (rule 19): the short forms of one month and of one year. */
function stayObject(startDate, endDate, propertyName) {
  const start = day(startDate);
  const end = day(endDate);
  if (!start || !end) return '';
  let span;
  if (start.slice(0, 7) === end.slice(0, 7)) span = `du ${start.slice(8, 10)} au ${frDay(end, true)}`;
  else if (start.slice(0, 4) === end.slice(0, 4)) span = `du ${frDay(start, false)} au ${frDay(end, true)}`;
  else span = `du ${frDay(start, true)} au ${frDay(end, true)}`;
  return `Séjour ${span}${propertyName ? ` — ${propertyName}` : ''}`;
}

const bankCentsOfTenders = (tendersJson) => parseJson(tendersJson, []).reduce((sum, t) => (
  BANK_METHODS.has(t && t.method) && !(t.internal === true || t.internal === 1) ? sum + (Number(t.amountCents) || 0) : sum), 0);

/**
 * @param {object} deps
 * @param {object} deps.db
 * @param {{ get: (key: string) => any }} deps.settings
 * @param {object} deps.core        `{ buildLedger, parseGroup, listLinks, listInstallments, todayIso }`
 * @param {() => ({ roleLinesOfMonth: Function } | null)} deps.journal  the accounting journal, or null while its plugin is off
 */
function createReceiptsExportReader({ db, settings, core, journal }) {
  const splits = createSplitsModel(db);
  const { stayPaymentId, salePaymentId } = createPaymentIds({ db, core });
  const hasBookings = () => hasTable(db, 'resource_bookings') && hasTable(db, 'resources');

  const placeholders = (ids) => ids.map(() => '?').join(',');
  const inChunks = (ids, fn) => {
    const out = [];
    for (let i = 0; i < ids.length; i += CHUNK) out.push(...fn(ids.slice(i, i + CHUNK)));
    return out;
  };

  // ---- the stays ------------------------------------------------------------------------------------------------

  const stayRows = new Map();
  const stayRow = (id) => {
    if (!stayRows.has(id)) {
      stayRows.set(id, db.prepare(`SELECT r.*, c.firstName AS firstName, c.lastName AS lastName, p.name AS propertyName
        FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId WHERE r.id = ?`).get(Number(id)) || null);
    }
    return stayRows.get(id);
  };

  const splitFor = (link) => splits.forLink(link.id) || splits.provisionalOfLink(link, settings);
  const sourceSplit = (type, key) => splits.forSource(type, key);
  /** The ledger rows a receipt's money paid, whatever the receipt is called: where `Pièce` looks for the invoice (the sales connector's `withStayPieces`, mapped the other way round). */
  function ledgerKeysOfReceipt(reservationId, base) {
    if (base === 'checkoutComplement') return ['complement', 'checkoutComplement'];
    if (base === 'group') return ['deposit', 'balance'];
    const settlement = /^settlement-(\d+)(?:-card|-cheque)?$/.exec(base);
    if (settlement) {
      const found = settlementsReader(db).settlementsOf(reservationId).find((s) => s.id === Number(settlement[1]));
      if (!found) return [];
      if (found.targetKind === 'midStayNote') return [`note-${found.targetKey}`];
      const key = settlementLedgerRow(found, installmentsReader(db, core.listInstallments)(reservationId));
      return key ? [key] : [];
    }
    const basket = /^basket-(\d+)$/.exec(base);
    if (basket) {
      let link = null;
      try { link = core.listLinks(reservationId).find((l) => l.id === Number(basket[1])); } catch { /* no link */ }
      const carried = parseJson(link && link.basketJson, null);
      if (!carried) return [];
      const notes = parseJson(stayRow(reservationId) && stayRow(reservationId).midStaySettledNotes, [])
        .filter((n) => n && n.source === 'guestNote' && (n.ref ? String(carried.ref) === String(n.ref) : n.paidDate === day(link.paidAt))).map((n) => `note-${n.id}`);
      return [...(Array.isArray(carried.carries) ? carried.carries : []), ...notes];
    }
    return [base];
  }
  // Rule 19 — the live invoice of a stay's ledger row (`{ number, date }`, the day it was issued), like `Pièce` in the sales connector; null without the invoicing plugin.
  const invoiceNumbers = new Map();
  function stayInvoiceOf(reservationId, base, paidDate) {
    if (typeof core.ledgerInvoiceNumbers !== 'function') return null;
    if (!invoiceNumbers.has(reservationId)) invoiceNumbers.set(reservationId, { numbers: core.ledgerInvoiceNumbers(reservationId) || {}, days: typeof core.ledgerInvoiceDays === 'function' ? core.ledgerInvoiceDays(reservationId) || {} : {} });
    const { numbers, days } = invoiceNumbers.get(reservationId);
    const key = ledgerKeysOfReceipt(reservationId, base).find((k) => numbers[k]);
    return key ? { number: String(numbers[key]), date: days[key] || paidDate || null } : null;
  }
  const receiptCache = new Map();
  /** The receipts one stay expects (rule 22): none for a fiche that was cancelled, converted or deleted. */
  function receiptsOf(id) {
    if (!receiptCache.has(id)) {
      let receipts = [];
      const row = db.prepare(`SELECT r.*, c.firstName AS firstName, c.lastName AS lastName, p.name AS propertyName FROM read_reservations r
        LEFT JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId
        WHERE COALESCE(r.kind, 'reservation') = 'reservation' AND r.cancelledAt IS NULL AND r.id = ?`).get(Number(id));
      if (row) {
        try {
          const { settlementsOf, settlementFigures } = settlementsReader(db);
          receipts = receiptsOfReservation(row, {
            buildLedger: core.buildLedger, parseGroup: core.parseGroup, links: core.listLinks(row.id), installments: installmentsReader(db, core.listInstallments)(row.id),
            settlements: settlementsOf(row.id), settlementFigures, splitFor, sourceSplit, today: core.todayIso(),
          });
        } catch {
          receipts = [];
        }
      }
      receiptCache.set(id, receipts);
    }
    return receiptCache.get(id);
  }

  // ---- the sales outside a stay ---------------------------------------------------------------------------------

  const saleCache = new Map();
  // Rule 19 — a session sold on the website keeps its invoice on its booking, not on its document (journal-on-bank-credit-day rule 10).
  function websiteSessionInvoiceOf(originRef) {
    const booking = /^resource-booking:(\d+)$/.exec(String(originRef || ''));
    if (!booking || !hasBookings()) return null;
    const row = db.prepare('SELECT invoiceNumber FROM resource_bookings WHERE id = ? AND qontoInvoiceId IS NOT NULL AND invoiceCancelledAt IS NULL').get(Number(booking[1]));
    return row && row.invoiceNumber ? String(row.invoiceNumber) : null;
  }

  /** One sale (`standalone:<id>` or `resource-booking:<id>`): who, what, its live invoice, what it brought to the bank. */
  function saleOf(ref) {
    if (saleCache.has(ref)) return saleCache.get(ref);
    const [type, rawId] = ref.split(':');
    const id = Number(rawId);
    let sale = null;
    if (type === 'standalone' && hasTable(db, 'standalone_sales')) {
      const row = db.prepare(`SELECT s.*, c.firstName AS firstName, c.lastName AS lastName, c.isPassage AS isPassage FROM standalone_sales s
        LEFT JOIN read_clients c ON c.id = s.clientId WHERE s.id = ?`).get(id);
      if (row) {
        const payments = db.prepare('SELECT id, paidAt, tendersJson FROM standalone_sale_payments WHERE saleId = ? ORDER BY paidAt, id').all(id)
          .map((p) => ({ id: p.id, day: day(p.paidAt), bankCents: bankCentsOfTenders(p.tendersJson) }));
        const labels = db.prepare('SELECT label FROM standalone_sale_lines WHERE saleId = ? AND cancelledAt IS NULL AND totalCents > 0 ORDER BY id').all(id)
          .map((l) => String(l.label || '').trim()).filter(Boolean);
        const number = row.invoiceNumber && !row.invoiceCancelledAt ? String(row.invoiceNumber) : websiteSessionInvoiceOf(row.originRef);
        const lastPaid = payments.map((p) => p.day).filter(Boolean).sort().pop() || null;
        sale = {
          ref, ledgerKey: `standalone-${id}`, cancelled: row.status === 'cancelled', payments,
          client: row.firstName !== null && !Number(row.isPassage) && (row.firstName || row.lastName) ? fullName(row.firstName, row.lastName) : String(row.customerName || '').trim(),
          labels: [...new Set(labels)],
          invoice: number ? { number, date: lastPaid || day(row.invoiceIssuedAt) } : null,
        };
      }
    } else if (type === 'resource-booking' && hasBookings()) {
      const row = db.prepare(`SELECT rb.*, c.firstName AS firstName, c.lastName AS lastName, r.name AS resourceName FROM resource_bookings rb
        LEFT JOIN read_clients c ON c.id = rb.clientId LEFT JOIN read_resources r ON r.id = rb.resourceId WHERE rb.id = ?`).get(id);
      if (row) {
        const live = row.qontoInvoiceId && !row.invoiceCancelledAt;
        const paidDay = day(row.paidAt);
        sale = {
          ref, ledgerKey: `standalone-resource-booking-${id}`, cancelled: false,
          payments: paidDay && Number(row.paid) === 1 ? [{ id: null, day: paidDay, bankCents: bankCentsOfTenders(row.paymentTenders) }] : [],
          client: fullName(row.firstName, row.lastName) || String(row.clientName || '').trim(),
          labels: [`${row.resourceName || 'Ressource'} du ${frDay(day(row.date) || '0000-00-00', true)}`],
          invoice: live ? { number: String(row.invoiceNumber), date: paidDay || day(row.invoiceIssuedAt) } : null,
        };
      }
    }
    saleCache.set(ref, sale);
    return sale;
  }

  const saleObject = (sale, saleDate) => (sale.labels.length ? sale.labels.join(' + ') : `Prestation sur place${saleDate ? `, ${frDay(saleDate, false)}` : ''}`);
  const saleInvoice = (sale, saleDate) => (sale.invoice ? { number: sale.invoice.number, date: sale.invoice.date || saleDate } : null);

  // ---- the journal ----------------------------------------------------------------------------------------------

  const journalMonths = new Map();
  function journalEntries(month) {
    if (!month) return [];
    if (!journalMonths.has(month)) {
      let entries = [];
      try {
        const provider = journal();
        if (provider) entries = provider.roleLinesOfMonth({ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) }) || [];
      } catch {
        entries = [];
      }
      journalMonths.set(month, entries);
    }
    return journalMonths.get(month);
  }
  // The journal dates a reconciled payment on its bank credit day (specs/accounting, journal on the bank credit day), an
  // unreconciled one on its payment day: the entry is looked for in the credit's month first, then the payment's.
  const journalOf = (target, months) => {
    for (const month of [...new Set(months.filter(Boolean))]) {
      const entry = entryOf(journalEntries(month), target);
      if (entry) return { lines: entry.lines };
    }
    return null;
  };

  // ---- the credits ----------------------------------------------------------------------------------------------

  /** The draft of one confirmed line of a credit (rule 18-19). */
  function lineDraft(line, creditMonth) {
    const base = baseKeyOf(line.ledgerKey);
    if (Number(line.reservationId) > 0) {
      const row = stayRow(Number(line.reservationId));
      const receipt = receiptsOf(Number(line.reservationId)).find((r) => (r.baseKey || r.ledgerKey) === base && r.paidDate);
      const platform = row ? String(row.platform || 'direct') : 'direct';
      return {
        mergeKey: `stay|${line.reservationId}|${base}`, kind: 'stay', ledgerKey: base, reservationId: Number(line.reservationId), amountCents: line.amountCents,
        client: row ? fullName(row.firstName, row.lastName) : '',
        object: row ? stayObject(row.startDate, row.endDate, row.propertyName) : '',
        paymentId: stayPaymentId(line.reservationId, base), invoice: stayInvoiceOf(Number(line.reservationId), base, receipt && receipt.paidDate), saleDate: row ? day(row.startDate) : null,
        journal: row && receipt ? journalOf({ reservationId: Number(line.reservationId), baseKey: base }, [creditMonth, parisMonthOf(receipt.paidDate)]) : null,
        commissionLabel: `Commission ${platform}`, standalone: false,
      };
    }
    const voucher = voucherDraft(base, line, creditMonth);
    if (voucher) return voucher;
    const found = SALE_KEY.exec(base);
    const sale = found ? saleOf(found[1]) : null;
    const viaLink = !sale ? linkSaleOf(base) : null;
    if (viaLink) {
      const { sale: linked, saleId, paidDay, linkId } = viaLink;
      return {
        mergeKey: `sale|${base}`, kind: 'standalone_sale', ledgerKey: linked.ledgerKey, reservationId: null, amountCents: line.amountCents,
        client: linked.client, object: saleObject(linked, paidDay), paymentId: salePaymentId(base, linkId), invoice: saleInvoice(linked, paidDay), saleDate: paidDay,
        journal: paidDay ? journalOf({ saleKey: `standalone:${saleId}:${paidDay}` }, [creditMonth, parisMonthOf(paidDay)]) : null, commissionLabel: 'Commission', standalone: true,
      };
    }
    if (!sale) {
      return {
        mergeKey: `sale|${base}`, kind: 'standalone_sale', ledgerKey: base, reservationId: null, amountCents: line.amountCents, client: '', object: '', paymentId: null,
        invoice: null, saleDate: found && found[2] ? found[2] : null, journal: null, commissionLabel: 'Commission', standalone: true,
      };
    }
    // A cheque's receipt (cheque-planned-bank-date rule 28) is explained by its own entry, on the day of its own payment.
    const cheque = found[4] ? sale.payments.find((p) => p.id === Number(found[4])) : null;
    const saleDate = found[2] || (cheque && cheque.day) || (sale.payments[0] && sale.payments[0].day) || null;
    const saleKey = cheque ? `${found[1]}:${cheque.day}:cheque-${cheque.id}` : found[2] ? `${found[1]}:${found[2]}` : found[1];
    return {
      mergeKey: `sale|${base}`, kind: 'standalone_sale', ledgerKey: sale.ledgerKey, reservationId: null, amountCents: line.amountCents,
      client: sale.client, object: saleObject(sale, saleDate), paymentId: salePaymentId(base, found[3]), invoice: saleInvoice(sale, saleDate), saleDate,
      journal: saleDate ? journalOf({ saleKey }, [creditMonth, parisMonthOf(saleDate)]) : null, commissionLabel: 'Commission', standalone: true,
    };
  }

  /** Rule 19 — the gift voucher a credit paid: the plugin's sale of that day (one per VAT rate), or null when the plugin lists none. */
  function voucherDraft(base, line, creditMonth) {
    const found = VOUCHER_SALE_KEY.exec(base);
    if (!found || typeof core.listStandaloneSales !== 'function') return null;
    const sales = core.listStandaloneSales({ from: found[2], to: found[2] }).filter((s) => s.creditKey === found[1]);
    if (sales.length === 0) return null;
    const { client, label } = sales[0];
    const number = (sales.find((s) => s.invoiceNumber) || {}).invoiceNumber;
    return {
      mergeKey: `sale|${base}`, kind: 'standalone_sale', ledgerKey: base, reservationId: null, amountCents: line.amountCents,
      client: fullName(client && client.firstName, client && client.lastName), object: label, paymentId: salePaymentId(base, found[3]),
      invoice: number ? { number, date: found[2] } : null, saleDate: found[2],
      journal: sales.length === 1 ? journalOf({ saleKey: sales[0].key }, [creditMonth, parisMonthOf(found[2])]) : null,
      commissionLabel: 'Commission', standalone: true,
    };
  }

  /** Rule 19 — the sale document a payment link paid, read through the payment it recorded (`source = payment-link:<id>`), or null. */
  function linkSaleOf(base) {
    const link = SALE_LINK_KEY.exec(String(base));
    if (!link || !hasTable(db, 'standalone_sale_payments')) return null;
    const payment = db.prepare('SELECT saleId, paidAt FROM standalone_sale_payments WHERE source = ? ORDER BY id LIMIT 1').get(`payment-link:${link[1]}`);
    const sale = payment ? saleOf(`standalone:${payment.saleId}`) : null;
    return sale ? { sale, saleId: Number(payment.saleId), paidDay: day(payment.paidAt), linkId: link[1] } : null;
  }

  /** The draft of one payment of a sale a confirmed card batch covered (rule 18): one per payment, never merged. */
  function salePaymentDraft(row, creditMonth) {
    const sale = saleOf(`standalone:${row.saleId}`);
    const saleDate = day(row.paidAt);
    return {
      mergeKey: `payment|${row.salePaymentId}`, kind: 'standalone_sale', ledgerKey: sale ? sale.ledgerKey : `standalone-${row.saleId}`, reservationId: null, amountCents: row.amountCents,
      client: sale ? sale.client : '', object: sale ? saleObject(sale, saleDate) : '', paymentId: null, invoice: sale ? saleInvoice(sale, saleDate) : null, saleDate,
      journal: sale && saleDate ? journalOf({ saleKey: `standalone:${row.saleId}:${saleDate}` }, [creditMonth, parisMonthOf(saleDate)]) : null, commissionLabel: 'Commission', standalone: true,
    };
  }

  function monthCredits(month, bankAccountId) {
    if (!bankAccountId) return [];
    const { start, end } = parisMonthBounds(month);
    const loose = (at, shift) => new Date(at.getTime() + shift * 86400000).toISOString().slice(0, 10);
    return db.prepare(`SELECT * FROM bank_transactions WHERE bankAccountId = ? AND amountCents > 0 AND settledAt IS NOT NULL
      AND substr(settledAt, 1, 10) BETWEEN ? AND ?`).all(String(bankAccountId), loose(start, -2), loose(end, 2))
      .filter((t) => parisMonthOf(t.settledAt) === month)
      .sort((a, b) => instant(a.settledAt) - instant(b.settledAt) || String(a.id).localeCompare(String(b.id)));
  }

  function creditsOfMonth(month, bankAccountId) {
    const txs = monthCredits(month, bankAccountId);
    const ids = txs.map((t) => String(t.id));
    const outside = new Set(inChunks(ids, (chunk) => db.prepare(`SELECT transactionId FROM bank_transactions_outside WHERE transactionId IN (${placeholders(chunk)})`).all(...chunk).map((r) => r.transactionId)));
    const lines = inChunks(ids, (chunk) => db.prepare(`SELECT * FROM bank_reconciliation_lines WHERE transactionId IN (${placeholders(chunk)}) ORDER BY id`).all(...chunk));
    // A payment of a sale paid by a Qonto link already has its line for the same money: counted once, by the line.
    const payments = inChunks(ids, (chunk) => db.prepare(`SELECT sp.transactionId AS transactionId, sp.salePaymentId AS salePaymentId, sp.amountCents AS amountCents, p.saleId AS saleId, p.paidAt AS paidAt
      FROM bank_reconciliation_sale_payments sp JOIN standalone_sale_payments p ON p.id = sp.salePaymentId
      WHERE sp.transactionId IN (${placeholders(chunk)}) AND COALESCE(p.source, '') NOT LIKE 'payment-link:%' ORDER BY sp.rowid`).all(...chunk));
    return txs.map((t) => ({
      transactionId: publicIdOf(t), settledAt: t.settledAt, amountCents: Number(t.amountCents), label: t.label || t.counterpartyName || '', reference: t.reference || '',
      operationType: t.operationType || '', outside: outside.has(String(t.id)),
      drafts: outside.has(String(t.id)) ? [] : [
        ...lines.filter((l) => l.transactionId === String(t.id)).map((l) => lineDraft(l, month)),
        ...payments.filter((p) => p.transactionId === String(t.id)).map((p) => salePaymentDraft(p, month)),
      ],
    }));
  }

  // ---- paid later -----------------------------------------------------------------------------------------------

  /** Every credit carrying money of a sale or of a stay receipt, keyed for the lookups below (one pass over the stored rows). */
  function creditRows() {
    const tx = new Map(db.prepare('SELECT id, qontoId, settledAt, label, counterpartyName FROM bank_transactions').all().map((t) => [String(t.id), t]));
    const lines = db.prepare('SELECT transactionId, reservationId, ledgerKey, amountCents FROM bank_reconciliation_lines').all();
    const payments = db.prepare(`SELECT sp.transactionId AS transactionId, sp.amountCents AS amountCents, p.saleId AS saleId FROM bank_reconciliation_sale_payments sp
      JOIN standalone_sale_payments p ON p.id = sp.salePaymentId WHERE COALESCE(p.source, '') NOT LIKE 'payment-link:%'`).all();
    const credit = (transactionId, amountCents) => {
      const t = tx.get(String(transactionId));
      return { transactionId: t ? publicIdOf(t) : String(transactionId), amountCents: Number(amountCents), settledAt: t ? t.settledAt : null, label: t ? t.label || t.counterpartyName || '' : '' };
    };
    return { lines, payments, credit };
  }

  function paidLaterFacts(month, startDate) {
    if (!startDate) return [];
    const { firstDay, lastDay } = parisMonthBounds(month);
    const { lines, payments, credit } = creditRows();
    const out = [];

    // The sales outside a stay (rule 22): a live invoice dated in the month, else a payment of the month.
    if (hasTable(db, 'standalone_sales')) {
      const ids = new Set(db.prepare('SELECT saleId, paidAt FROM standalone_sale_payments WHERE substr(paidAt, 1, 10) BETWEEN ? AND ?').all(shiftDay(firstDay, -1), shiftDay(lastDay, 1))
        .filter((p) => { const paid = day(p.paidAt); return paid && paid >= firstDay && paid <= lastDay; }).map((p) => Number(p.saleId)));
      [...ids].sort((a, b) => a - b).forEach((id) => {
        const sale = saleOf(`standalone:${id}`);
        if (!sale || sale.cancelled) return;
        const date = sale.invoice ? sale.invoice.date : (sale.payments[0] && sale.payments[0].day);
        if (!date || date < firstDay || date > lastDay || date < startDate) return;
        const bankCents = sale.payments.reduce((sum, p) => sum + p.bankCents, 0);
        if (!(bankCents > 0)) return;
        const prefix = `sale:standalone:${id}:`;
        // A link whose `saleRef` names no document carries the sale through its own key (`sale:outsideSession:…:link-<id>`).
        const linkIds = new Set(db.prepare("SELECT source FROM standalone_sale_payments WHERE saleId = ? AND source LIKE 'payment-link:%'").all(id)
          .map((p) => String(p.source).slice('payment-link:'.length)));
        const ownLine = (l) => {
          const key = String(l.ledgerKey);
          if (key.startsWith(prefix)) return true;
          const link = SALE_LINK_KEY.exec(key.split('#')[0]);
          return Boolean(link) && linkIds.has(link[1]);
        };
        const carrying = [
          ...lines.filter((l) => Number(l.reservationId) === 0 && ownLine(l)).map((l) => credit(l.transactionId, l.amountCents)),
          ...payments.filter((p) => Number(p.saleId) === id).map((p) => credit(p.transactionId, p.amountCents)),
        ];
        // A card payment taken by a payment link Qonto acquired is credited whole the next day: a Mollie split left on its day is no money to wait for.
        const qontoDays = new Set([...linkIds].map((linkId) => db.prepare('SELECT paidAt FROM read_payment_links WHERE id = ?').get(Number(linkId)))
          .filter((link) => link && isQontoAcquired(link)).map((link) => day(link.paidAt)));
        const splitRows = db.prepare('SELECT ledgerKey, grossCents, immediateCents, reserveCents FROM mollie_payment_splits WHERE ledgerKey LIKE ?').all(`${prefix}%`)
          .filter((split) => !qontoDays.has(String(split.ledgerKey).slice(prefix.length, prefix.length + 10)));
        // A card payment Mollie acquired reaches the account in two credits, net of its fees: a tranche is credited as soon as a line carries it.
        const tranchesOpen = splitRows.reduce((sum, s) => {
          const has = (suffix) => lines.some((l) => Number(l.reservationId) === 0 && l.ledgerKey === `${s.ledgerKey}#${suffix}`);
          return sum + (has('immediat') ? 0 : Number(s.immediateCents)) + (has('retenue') || !(Number(s.reserveCents) > 0) ? 0 : Number(s.reserveCents));
        }, 0);
        const splitGross = splitRows.reduce((sum, s) => sum + Number(s.grossCents), 0);
        const splitCredited = lines.filter((l) => Number(l.reservationId) === 0 && splitRows.some((x) => String(l.ledgerKey).startsWith(`${x.ledgerKey}#`)))
          .reduce((sum, l) => sum + l.amountCents, 0);
        const plainCredited = carrying.reduce((sum, c) => sum + c.amountCents, 0) - splitCredited;
        const openCents = tranchesOpen + Math.max(0, bankCents - splitGross - plainCredited);
        out.push({ date, client: sale.client, object: saleObject(sale, date), kind: 'standalone_sale', invoice: saleInvoice(sale, date), openCents, credits: carrying });
      });
    }

    // The sessions paid on their booking (no sale document, rule 22): listed only when a reconciliation line shows which credit carries them —
    // an on-site card payment of such a session leaves no trace of its batch, so « not credited yet » could not be asserted.
    if (hasBookings()) {
      db.prepare(`SELECT id, paidAt FROM resource_bookings WHERE reservationId IS NULL AND paid = 1 AND paymentRecordedAt IS NOT NULL
        AND substr(paidAt, 1, 10) BETWEEN ? AND ? ORDER BY id`).all(shiftDay(firstDay, -1), shiftDay(lastDay, 1)).forEach((b) => {
        const paidDay = day(b.paidAt);
        if (!paidDay || paidDay < firstDay || paidDay > lastDay || paidDay < startDate) return;
        const sale = saleOf(`resource-booking:${b.id}`);
        const key = `sale:resource-booking:${b.id}`;
        const carrying = lines.filter((l) => Number(l.reservationId) === 0 && [key, `${key}:`, `${key}#`].some((p) => String(l.ledgerKey) === key || String(l.ledgerKey).startsWith(p)))
          .map((l) => credit(l.transactionId, l.amountCents));
        if (!sale || carrying.length === 0) return;
        out.push({ date: sale.invoice ? sale.invoice.date : paidDay, client: sale.client, object: saleObject(sale, paidDay), kind: 'standalone_sale', invoice: saleInvoice(sale, paidDay), openCents: 0, credits: carrying });
      });
    }

    // The stays (rule 22): a bank-reaching receipt recorded paid on a Paris day of the month.
    const stays = db.prepare(`SELECT r.id FROM read_reservations r WHERE COALESCE(r.kind, 'reservation') = 'reservation' AND r.cancelledAt IS NULL AND r.endDate >= ? ORDER BY r.id`).all(startDate);
    stays.forEach(({ id }) => {
      const groups = new Map();
      receiptsOf(id).forEach((rc) => {
        const key = rc.baseKey || rc.ledgerKey;
        groups.set(key, [...(groups.get(key) || []), rc]);
      });
      const row = stayRow(id);
      groups.forEach((receipts, base) => {
        const paid = receipts.filter((rc) => rc.paid && rc.paidDate && rc.paidDate >= firstDay && rc.paidDate <= lastDay && Number(rc.expectedCents) > 0);
        if (paid.length === 0) return;
        const rows = lines.filter((l) => Number(l.reservationId) === Number(id));
        let openCents = 0;
        const carrying = [];
        paid.forEach((rc) => {
          const own = rows.filter((l) => l.ledgerKey === rc.ledgerKey);
          own.forEach((l) => carrying.push(credit(l.transactionId, l.amountCents)));
          const covered = own.reduce((sum, l) => sum + l.amountCents, 0);
          const unbounded = String(rc.channel).startsWith('platform:') && !rc.payoutRecorded;
          openCents += rc.channel === 'link' || rc.mollie || unbounded ? (own.length > 0 ? 0 : rc.expectedCents) : Math.max(0, rc.expectedCents - covered);
        });
        out.push({
          date: day(row.startDate), client: fullName(row.firstName, row.lastName), object: stayObject(row.startDate, row.endDate, row.propertyName),
          kind: 'stay', invoice: stayInvoiceOf(Number(id), base, paid[0].paidDate), openCents, credits: carrying, base,
        });
      });
    });
    return out;
  }

  /**
   * @param {string} month `YYYY-MM`, already validated
   * @returns {{ bankReadAt: string|null, credits: object[], paidLater: object[] }}
   */
  function read(month) {
    const bankAccountId = settings.get('reconciliationBankAccountId') || null;
    const startDate = day(settings.get('reconciliationStartDate'));
    return {
      month,
      bankReadAt: settings.get('reconciliationLastReadAt') || null,
      credits: creditsOfMonth(month, bankAccountId),
      paidLater: paidLaterFacts(month, startDate),
    };
  }

  return { read, saleOf, linkSaleOf, receiptsOf };
}

module.exports = { createReceiptsExportReader, stayObject, SALE_KEY };
