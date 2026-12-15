/**
 * Read-only data access of the sales export (specs/accounting/accounting-sales-connector.md rules 3, 4, 6, 16-18, 21).
 *
 * The entries are the accounting journal's own (`salesOfMonth`, the CSV's stream); this reader only adds what the journal does not carry: the
 * stay's number, the ids of the payments that paid the entry, the ledger key `/receipts` publishes for it, and the live invoice of its document.
 * Every statement is a SELECT and no external service is asked.
 */

const { day } = require('./dates');
const { baseKeyOf } = require('./expectedReceipts');
const { createPaymentIds } = require('./paymentIds');
const { createReceiptsExportReader, SALE_KEY } = require('./receiptsExportReader');

const STAY_KEYS = /^(deposit|balance|complement|endOfStayComplement|installment-\d+)$/;
const STAND_ALONE_KEY = /^(standalone|resource-booking):(\d+)(?::(\d{4}-\d{2}-\d{2}))?(:refund|:tip:\d+)?$/;
const KIND_KEY = { deposit: 'deposit', balance: 'balance', complement: 'complement', endOfStayComplement: 'endOfStayComplement' };
const DOCUMENT_CODE = { standalone: 'VHS', 'resource-booking': 'VRB' };

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/**
 * @param {object} deps
 * @param {object} deps.db
 * @param {{ get: (key: string) => any }} deps.settings
 * @param {object} deps.core        `{ buildLedger, parseGroup, listLinks, listInstallments, todayIso }`
 * @param {() => ({ salesOfMonth?: Function } | null)} deps.journal  the accounting journal, or null while its plugin is off
 */
function createSalesExportReader({ db, settings, core, journal }) {
  const { stayPaymentId, salePaymentId } = createPaymentIds({ db, core });
  const { saleOf, linkSaleOf } = createReceiptsExportReader({ db, settings, core, journal: () => null });

  const numbers = new Map();
  /** The number GuestFlow's search finds a stay by (`AAAAMM###`), `R<id>` for a legacy row, null when the stay is gone. */
  function reservationNumberOf(id) {
    if (!numbers.has(id)) {
      const row = db.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(Number(id));
      numbers.set(id, row ? String(row.reservationNumber || '').trim() || `R${id}` : null);
    }
    return numbers.get(id);
  }

  /** The payment links that paid a sale on one day (`payment-link:<id>` payments). */
  function linkIdsOf(saleId, paidDay) {
    if (!paidDay || !hasTable(db, 'standalone_sale_payments')) return [];
    return db.prepare("SELECT source, paidAt FROM standalone_sale_payments WHERE saleId = ? AND source LIKE 'payment-link:%' ORDER BY id").all(Number(saleId))
      .filter((p) => day(p.paidAt) === paidDay).map((p) => String(p.source).slice('payment-link:'.length));
  }

  /** What a sale document says of an entry: its code, its live invoice, the rank of the paid day among the document's days (rule 21). */
  function documentFacts(type, id, paidDay) {
    const sale = saleOf(`${type}:${id}`);
    const days = sale ? [...new Set(sale.payments.map((p) => p.day).filter(Boolean))].sort() : [];
    const rank = days.indexOf(paidDay);
    return {
      documentCode: `${DOCUMENT_CODE[type]}${id}`,
      invoiceNumber: sale && sale.invoice ? sale.invoice.number : null,
      documentOrdinal: rank >= 0 ? rank + 1 : 1,
      ledgerKey: sale ? sale.ledgerKey : (type === 'standalone' ? `standalone-${id}` : `standalone-resource-booking-${id}`),
    };
  }

  const uniq = (ids) => [...new Set(ids.filter(Boolean))];

  /** A payment of a sale on its paid day: the id of its card tranche, then the ones of its payment links (the `/receipts` functions). */
  function salePaymentIds(type, id, paidDay) {
    const base = `sale:${type}:${id}${paidDay ? `:${paidDay}` : ''}`;
    const links = type === 'standalone' ? linkIdsOf(id, paidDay) : [];
    return uniq([salePaymentId(base, null), ...links.map((linkId) => salePaymentId(`${base}:link-${linkId}`, linkId))]);
  }

  function resolveStandalone(identity) {
    const found = STAND_ALONE_KEY.exec(String(identity.standaloneKey || ''));
    const facts = found ? documentFacts(found[1], Number(found[2]), found[3] || null) : {};
    const plain = found && !found[4];
    return {
      documentCode: facts.documentCode || null,
      invoiceNumber: facts.invoiceNumber || identity.piece || null,
      documentOrdinal: facts.documentOrdinal || 1,
      ledgerKey: plain ? facts.ledgerKey : null,
      paymentIds: plain ? salePaymentIds(found[1], Number(found[2]), found[3] || null) : [],
    };
  }

  /** A paid link of the Mollie journal: the receipt it paid, a stay's or a sale's, read through its ledger key like a reconciliation line. */
  function resolveMollieLink(identity) {
    const base = baseKeyOf(identity.mollieLedgerKey || '');
    if (identity.reservationId > 0) {
      return STAY_KEYS.test(base) ? { ledgerKey: base, paymentIds: uniq([stayPaymentId(identity.reservationId, base)]) } : {};
    }
    const found = SALE_KEY.exec(base);
    if (found) {
      const [type, id] = found[1].split(':');
      const facts = documentFacts(type, Number(id), found[2] || null);
      return { ...facts, paymentIds: uniq([salePaymentId(base, found[3])]) };
    }
    const linked = linkSaleOf(base);
    if (!linked) return {};
    const facts = documentFacts('standalone', linked.saleId, linked.paidDay);
    return { ...facts, ledgerKey: linked.sale.ledgerKey, paymentIds: uniq([salePaymentId(base, linked.linkId)]) };
  }

  function resolve(identity) {
    const out = { reservationNumber: null, paymentIds: [], ledgerKey: null, invoiceNumber: null, documentCode: null, documentOrdinal: 1 };
    if (identity.reservationId > 0) out.reservationNumber = reservationNumberOf(identity.reservationId);
    if (identity.direction === 'standalone') return { ...out, ...resolveStandalone(identity) };
    if (identity.direction === 'mollie') return identity.mollieKind === 'link' ? { ...out, ...resolveMollieLink(identity) } : out;
    if (identity.direction == null || identity.direction === 'sale') {
      const ledgerKey = identity.kind === 'installment' ? `installment-${identity.installmentNumber}` : KIND_KEY[identity.kind] || null;
      if (ledgerKey && identity.reservationId > 0) return { ...out, ledgerKey, paymentIds: uniq([stayPaymentId(identity.reservationId, ledgerKey)]) };
    }
    return out;
  }

  /**
   * @param {string} month `YYYY-MM`, already validated
   * @returns {{ unavailable?: true, refusal?: { status: number, body: object }, entries?: object[] }}
   */
  function read(month) {
    const provider = journal();
    if (!provider || typeof provider.salesOfMonth !== 'function') return { unavailable: true };
    const found = provider.salesOfMonth({ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) });
    if (found.refusal) return { refusal: found.refusal };
    return { entries: found.entries.map((entry) => ({ ...entry, resolved: resolve(entry.identity) })) };
  }

  return { read };
}

module.exports = { createSalesExportReader };
