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

const parseJson = (raw, fallback) => { try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } };

// The keys `/receipts` gives a stay's receipt (`expectedReceipts.js`): the rows of the ledger, an instalment, the single arrival payment, a guest-note
// basket, a split payment (and its card tranche, and its dated cheque).
const STAY_KEYS = /^(deposit|balance|complement|checkoutComplement|endOfStayComplement|installment-\d+|group|basket-\d+|settlement-\d+(?:-card|-cheque)?)$/;
const STAND_ALONE_KEY = /^(standalone|resource-booking):(\d+)(?::(\d{4}-\d{2}-\d{2}))?(:refund|:tip:\d+|:cheque-\d+)?$/;
// A voucher's sale: `giftVoucher:<id>[:<rate>]`, its refund `giftVoucher:<id>:refund[:<rate>]` (plugins/gift-vouchers/books.js).
const VOUCHER_KEY = /^giftVoucher:(\d+)(?::refund)?(?::[\d.]+)?$/;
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
  const { saleOf, linkSaleOf, receiptsOf } = createReceiptsExportReader({ db, settings, core, journal: () => null });

  const stays = new Map();
  const stayOf = (id) => {
    if (!stays.has(id)) stays.set(id, db.prepare('SELECT id, reservationNumber, complementPaidDate, midStaySettledNotes FROM read_reservations WHERE id = ?').get(Number(id)) || null);
    return stays.get(id);
  };
  /** The number GuestFlow's search finds a stay by (`AAAAMM###`), `R<id>` for a legacy row, null when the stay is gone. */
  function reservationNumberOf(id) {
    const row = stayOf(id);
    return row ? String(row.reservationNumber || '').trim() || `R${id}` : null;
  }

  /** The paid guest-note links of a stay (basket `{ source: 'guestNote', ref, carries }`), `/receipts`' `basket-<linkId>` receipts. */
  function noteLinksOf(id) {
    let links = [];
    try { links = core.listLinks(id); } catch { /* no link */ }
    return links.filter((l) => l.status === 'paid' && l.basketJson && Number(l.amountCents) > 0)
      .map((l) => ({ link: l, basket: parseJson(l.basketJson, null) })).filter(({ basket }) => basket && basket.source === 'guestNote');
  }

  /** The receipt a mid-stay note paid by a guest-note link is: `basket-<linkId>`, null for a note paid at the desk. */
  function noteKeyOf(id, noteId) {
    const row = stayOf(id);
    const note = row && noteId != null ? parseJson(row.midStaySettledNotes, []).find((n) => n && Number(n.id) === Number(noteId)) : null;
    if (!note || note.source !== 'guestNote') return null;
    const found = noteLinksOf(id).find(({ link, basket }) => (note.ref ? String(basket.ref) === String(note.ref) : day(link.paidAt) === note.paidDate));
    return found ? `basket-${found.link.id}` : null;
  }

  /** The row `/receipts` draws the complement on: `complement`, `checkoutComplement` (deferred to the check-out) or the guest-note link that carried it. */
  function complementKeyOf(id) {
    const own = receiptsOf(id).find((r) => ['complement', 'checkoutComplement'].includes(r.baseKey || r.ledgerKey) && r.paidDate);
    if (own) return own.baseKey || own.ledgerKey;
    const paidDay = day(stayOf(id) && stayOf(id).complementPaidDate);
    const carrying = noteLinksOf(id).find(({ link, basket }) => Array.isArray(basket.carries) && basket.carries.includes('complement') && day(link.paidAt) === paidDay);
    return carrying ? `basket-${carrying.link.id}` : 'complement';
  }

  /** The key `/receipts` publishes for the receipt a stay entry's money arrives in (`bankCreditDays.stayKeysOf`'s order), null for an entry no credit carries. */
  function stayKeyOf(identity) {
    const id = identity.reservationId;
    if (!(id > 0)) return null;
    if (identity.cheque) return `settlement-${identity.settlementId}-cheque`;
    if (identity.settlementId != null) {
      const card = `settlement-${identity.settlementId}-card`;
      return stayPaymentId(id, card) ? card : `settlement-${identity.settlementId}`;
    }
    if (identity.paymentGroup) return 'group';
    if (identity.kind === 'midStayComplement') return noteKeyOf(id, identity.noteId);
    if (identity.kind === 'installment') return `installment-${identity.installmentNumber}`;
    if (identity.kind === 'complement') return complementKeyOf(id);
    return KIND_KEY[identity.kind] || null;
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

  /** A voucher's entry: its own document code, no invoice on the connector's side but the one it carries, and no credit (`/receipts` has no allocation for a voucher). */
  function resolveVoucher(identity, found) {
    return { documentCode: `BC${found[1]}`, invoiceNumber: identity.piece || null, documentOrdinal: 1, ledgerKey: null, paymentIds: [] };
  }

  function resolveStandalone(identity) {
    const voucher = VOUCHER_KEY.exec(String(identity.standaloneKey || ''));
    if (voucher) return resolveVoucher(identity, voucher);
    const found = STAND_ALONE_KEY.exec(String(identity.standaloneKey || ''));
    const facts = found ? documentFacts(found[1], Number(found[2]), found[3] || null) : {};
    // A sale's cheque is a payment of the document like another: the same key, no card or link tranche.
    const cheque = Boolean(found && found[4] && found[4].startsWith(':cheque-'));
    const plain = found && !found[4];
    return {
      documentCode: facts.documentCode || null,
      invoiceNumber: facts.invoiceNumber || identity.piece || null,
      documentOrdinal: facts.documentOrdinal || 1,
      ledgerKey: plain || cheque ? facts.ledgerKey : null,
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
    const out = { reservationId: null, reservationNumber: null, paymentIds: [], ledgerKey: null, invoiceNumber: null, documentCode: null, documentOrdinal: 1 };
    if (identity.reservationId > 0) {
      out.reservationNumber = reservationNumberOf(identity.reservationId);
      out.reservationId = out.reservationNumber === null ? null : Number(identity.reservationId);
    }
    if (identity.direction === 'standalone') return { ...out, ...resolveStandalone(identity) };
    if (identity.direction === 'mollie') return identity.mollieKind === 'link' ? { ...out, ...resolveMollieLink(identity) } : out;
    if (identity.direction == null || identity.direction === 'sale') {
      const ledgerKey = stayKeyOf(identity);
      if (ledgerKey && out.reservationId !== null) return { ...out, invoiceNumber: identity.piece || null, ledgerKey, paymentIds: uniq([stayPaymentId(identity.reservationId, ledgerKey)]) };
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
