/**
 * Invoicing a resource booking sold outside a stay (specs/resources/resource-booking-pricing-and-invoicing.md rules 2, 13-19, 25).
 *
 * The plugin never requires the issuer's plugin: it asks the core for the live issuer (`invoiceIssuers`). The invoice
 * copies the stored booking's breakdown; GuestFlow never numbers it (rule 16). A refusal keeps the payment (rule 25).
 *
 * A booking whose session is a line of a sale document (specs/sas/outside-booking-sas.md rules 31, 34) is invoiced from the document: every money line
 * (the session's parts, the extras) at the rate frozen on it, once the document owes nothing (409 `REMAINING_DUE`) and holds no caisse interne. The
 * invoice columns stay on the booking (one booking, one document, one invoice); Qonto's total must equal the document's (`expectedTotalCents`).
 * A session paid on the booking before its document (rule 34) is the document's `paidElsewhere` line: once the document holds a money line of its own,
 * the ONE invoice covers the session and every document line (owner, 2026-11-15); a document with no money line of its own keeps the booking's invoice.
 */

const sdk = require('../sdk');

const ATTACH_WINDOW_DAYS = 7;
const LINK_SOURCE = /^payment-link:(\d+)$/;
// Online-sale-invoices rule 2 — an issue refused for a reason that may go away is tried again by the hourly job; the others say what they are and wait for the operator.
const RETRIED_CODES = new Set(['ISSUER_FAILED', 'ISSUER_UNAVAILABLE', 'ISSUER_REAUTH']);
// A 4xx validation answer (`ISSUER_REFUSED`) carries Qonto's own message and would be refused again: shown, not retried.
const GIVEN_UP_CODES = new Set(['ISSUER_AMOUNT_MISMATCH', 'ISSUER_AMOUNT_UNREACHABLE', 'ISSUER_REFUSED']);
const AUTO_RETRY_DAYS = 60;
const MAIL_RETRY_DAYS = 2;
const PDF_PENDING_MESSAGE = 'PDF pas encore prêt chez Qonto. Réessayer dans un instant.';
const { toCents: cents } = sdk.coreModule('money');
const dayMs = 86400000;

/**
 * Rule 13 — why an invoice cannot be issued now, or null.
 * @param {object} row an enriched booking
 */
function invoiceRefusal(row, issuer) {
  if (row.reservationId) return { status: 409, code: 'BOOKING_HAS_STAY', error: 'Cette séance appartient à un séjour.' };
  if (row.frozen) return { status: 409, code: 'BOOKING_INVOICED', error: 'Déjà facturée.' };
  if (!(Number(row.totalPrice) > 0)) return { status: 400, code: 'NOTHING_TO_INVOICE', error: 'Total à 0 € : pas de facture.' };
  if (!row.payment) return { status: 400, code: 'NOT_PAID', error: 'Enregistrer d’abord le paiement.' };
  // Rule 43 — a « Payé » ticked before 1.4.0 names no method: it is no caisse interne, it is unknown.
  if (!row.payment.tenders.length) return { status: 400, code: 'NO_METHOD', error: 'Moyen de paiement non saisi : retirer le paiement puis l’enregistrer à nouveau.' };
  if (!row.payment.onTheBooks) return { status: 400, code: 'INTERNAL_CASH', error: 'Caisse interne : hors comptabilité.' };
  if (!issuer || !issuer.isReady()) return { status: 409, code: 'ISSUER_UNAVAILABLE', error: 'Facturation Qonto non connectée.' };
  return null;
}

// Online-sale-invoices rule 3 — what a gift voucher paid on a line (`prepaid` tender): its VAT was declared on the voucher's own invoice, so the session's invoice states the rest only.
const prepaidByLineOf = (money) => {
  const byLine = new Map();
  if (!money.saleId) return byLine;
  sdk.coreModule('standaloneSale').paidByOf(money.saleId).filter((paid) => paid.kind === 'prepaid')
    .forEach((paid) => byLine.set(paid.lineRef, (byLine.get(paid.lineRef) || 0) + Number(paid.amountCents)));
  return byLine;
};
const prepaidCentsOf = (money) => [...prepaidByLineOf(money).values()].reduce((sum, cents) => sum + cents, 0);

// Rule 34 of the outside-visit spec — the session paid on the booking, carried by the document as its `paidElsewhere` line.
const paidElsewhereLine = (money) => money.document.lines.find((line) => line.source === 'paidElsewhere') || null;
// Does the document hold money of its own (a line sold on it, offered and cancelled lines aside)?
const documentHoldsMoney = (money) => money.document.lines.some((line) => line.source !== 'paidElsewhere' && line.status !== 'offered' && line.status !== 'cancelled' && line.totalCents > 0);

// Rule 31 of the outside-visit spec — why the document of a visit cannot be invoiced now, or null. A session paid on the booking (rule 34) brings the
// booking's own payment checks (rule 13: a method named, on the books) and its tariff check (rule 36).
function documentInvoiceRefusal(row, money, issuer, { basis = null } = {}) {
  if (row.reservationId) return { status: 409, code: 'BOOKING_HAS_STAY', error: 'Cette séance appartient à un séjour.' };
  if (row.frozen) return { status: 409, code: 'BOOKING_INVOICED', error: 'Déjà facturée.' };
  if (!(money.totalCents - prepaidCentsOf(money) > 0)) return { status: 400, code: 'NOTHING_TO_INVOICE', error: 'Total à 0 € : pas de facture.' };
  if (money.remainingCents > 0) return { status: 409, code: 'REMAINING_DUE', error: 'Reste à payer : facture après le solde.' };
  // Loop t1 AV-1 — money owed back on the document is given back first: an invoice states what was kept.
  if (money.document && money.document.totals && money.document.totals.refundOwedCents > 0) {
    return { status: 409, code: 'REFUND_OWED', error: 'Remboursement à faire : facture après le remboursement.' };
  }
  // Loop t4 B4-5 (rule 56 c) — judged on the caisse-interne money the document still holds (the core's `internalHeldCents`), not on the tenders of a
  // payment whose internal money was given back since.
  if (money.document.totals.internalHeldCents > 0) return { status: 400, code: 'INTERNAL_CASH', error: 'Caisse interne : hors comptabilité.' };
  if (paidElsewhereLine(money)) {
    if (!row.payment || !row.payment.tenders.length) return { status: 400, code: 'NO_METHOD', error: 'Moyen de paiement non saisi : retirer le paiement puis l’enregistrer à nouveau.' };
    if (!row.payment.onTheBooks) return { status: 400, code: 'INTERNAL_CASH', error: 'Caisse interne : hors comptabilité.' };
    if (basis && cents(basis.breakdown.total) !== cents(row.totalPrice)) {
      return { status: 409, code: 'TARIFF_CHANGED', error: 'Le tarif a changé depuis le paiement : facture à établir dans Qonto.' };
    }
  }
  if (!issuer || !issuer.isReady()) return { status: 409, code: 'ISSUER_UNAVAILABLE', error: 'Facturation Qonto non connectée.' };
  return null;
}

function createInvoicing({
  bookings, visits = null, issuers = () => sdk.coreModule('invoiceIssuers').current(), now = () => new Date(), logger = console, onIssued = async () => {},
}) {
  // Rule 14 — one item per money line of the breakdown; the deductions go as one discount.
  // Loop t5 B5-2 (pricing-components rule 62, outside-visit rule 56 e) — the journal books the booking as ONE line, its HT the net of its TTC: every item
  // and the discount name the `booking:` group, so the issuer sends them with that VAT (20 € − 15 € at 10 % → 0,45, not Qonto's per-line 0,46).
  function requestOf(basis) {
    const { row, breakdown, who } = basis;
    const rate = breakdown.vat ? breakdown.vat.rate : 0;
    const vatGroup = `booking:session|${rate}`;
    const positive = breakdown.lines.filter((l) => l.amount > 0);
    const negative = breakdown.lines.filter((l) => l.amount < 0);
    const items = positive.map((l) => ({
      title: `${basis.resource.name || 'Ressource'} · ${l.label}`, description: l.detail, amountCents: cents(l.amount), vatRate: rate, vatGroup,
    }));
    const discountCents = negative.reduce((sum, l) => sum + cents(-l.amount), 0);
    return {
      idempotencyKey: `resource-booking:${row.id}:invoice:${row.invoiceCancelledAt ? Date.parse(row.invoiceCancelledAt) || 1 : 0}`,
      client: { ...who, countryCode: 'FR' },
      issueDate: row.payment.paidAt,
      performanceDate: row.date,
      items,
      discount: discountCents > 0 ? {
        title: negative.map((l) => l.label).join(' + '), amountCents: discountCents, vatRate: rate, vatGroup,
      } : null,
      expectedTotalCents: cents(row.totalPrice),
      paid: true,
    };
  }

  // Rule 31 of the outside-visit spec — one item per money line of the document: the session's parts at its rate (its deductions as one discount),
  // each extra at its own rate. Offered and cancelled lines carry no money and are not sent.
  // Loop t4 B4-4 (pricing-components rule 62, outside-visit rule 56 e) — each item names its (class, rate) group, so the issuer sends a group's items with
  // the VAT the journal cuts once on the group; a session paid on the booking is a group of its own (its journal is the booking's).
  function documentRequestOf(basis, money) {
    const { row, who } = basis;
    const lines = money.document.lines.filter((line) => line.status === 'paid' && line.totalCents > 0);
    const prepaid = prepaidByLineOf(money);
    const items = [];
    const discounts = new Map();
    // Promo codes rule 14 — the deductions of the lines (the offered hour, a promo code's share) go to Qonto as ONE discount, which carries one VAT group: when the deducted lines belong to
    // several, each is sent at its net price instead, so every group's VAT is cut on what was really charged.
    const deductedGroups = new Set(lines.filter((line) => (line.components || []).some((part) => part.amountCents < 0)).map((line) => `${line.vatClass}|${Number(line.vatRate || 0)}`));
    const netOnly = deductedGroups.size > 1;
    for (const line of lines) {
      const vatRate = Number(line.vatRate || 0);
      const vatGroup = `${line.source === 'paidElsewhere' ? 'booking:' : ''}${line.vatClass}|${vatRate}`;
      const parts = line.components && line.components.length ? line.components : null;
      // Rule 3 — a line a voucher paid, wholly or in part, is invoiced for what the card paid: one item, the voucher's cents left to the voucher's invoice.
      const covered = prepaid.get(line.ref) || 0;
      if (covered > 0) {
        if (line.totalCents - covered > 0) {
          items.push({
            title: line.label, description: line.detail || '', amountCents: line.totalCents - covered, vatRate, vatGroup,
          });
        }
        continue;
      }
      if (!parts || (netOnly && parts.some((part) => part.amountCents < 0))) {
        items.push({
          title: line.label, description: line.detail || '', amountCents: line.totalCents, vatRate, vatGroup,
        });
        continue;
      }
      parts.filter((part) => part.amountCents > 0).forEach((part) => items.push({
        title: `${line.label} · ${part.label}`, description: part.detail || '', amountCents: part.amountCents, vatRate, vatGroup,
      }));
      const deductions = parts.filter((part) => part.amountCents < 0);
      if (deductions.length) {
        const known = discounts.get(vatGroup) || { titles: [], amountCents: 0 };
        deductions.forEach((part) => { if (!known.titles.includes(part.label)) known.titles.push(part.label); });
        discounts.set(vatGroup, { ...known, amountCents: known.amountCents - deductions.reduce((sum, part) => sum + part.amountCents, 0), vatRate, vatGroup });
      }
    }
    const [discount = null] = [...discounts.values()].map((d) => ({
      title: d.titles.join(' + '), amountCents: d.amountCents, vatRate: d.vatRate, vatGroup: d.vatGroup,
    }));
    // The invoice is issued once everything is settled: on the last payment day, the booking's own payment of a session paid before included.
    const days = money.payments.map((payment) => payment.paidAt);
    if (paidElsewhereLine(money) && row.payment && row.payment.paidAt) days.push(row.payment.paidAt);
    return {
      idempotencyKey: `resource-booking:${row.id}:invoice:${row.invoiceCancelledAt ? Date.parse(row.invoiceCancelledAt) || 1 : 0}`,
      client: { ...who, countryCode: 'FR' },
      issueDate: days.sort().pop(),
      performanceDate: row.date,
      items,
      discount,
      expectedTotalCents: money.totalCents - prepaidCentsOf(money),
      paid: true,
    };
  }

  async function issueDocument(id, money) {
    const basis = bookings().invoiceBasis(id);
    const row = bookings().findById(id);
    const issuer = issuers();
    const refusal = documentInvoiceRefusal(row, money, issuer, { basis });
    if (refusal) return refusal;
    const request = documentRequestOf({ ...basis, row }, money);
    let issued;
    try {
      issued = await issuer.issue(request);
    } catch (err) {
      return issueFailure(id, err);
    }
    const rates = [...new Set(request.items.map((item) => item.vatRate))];
    bookings().storeInvoice(id, {
      invoiceId: issued.invoiceId, number: issued.number, clientId: issued.clientId, clientIdentity: basis.clientIdentity,
      vatRate: rates.length === 1 ? rates[0] : null, total: sdk.coreModule('money').fromCentsStrict(request.expectedTotalCents), markedPaid: issued.markedPaid,
      markPending: Boolean(issued.markPending),
    });
    await joinAfterIssue(id);
    invoiceLater(id);
    return { ok: true, invoice: bookings().findById(id).invoice };
  }

  const APP_URL_FAILED = 'Qonto n’a pas pu être ouvert. Réessayez dans un instant.';

  function issueFailure(id, err) {
    const known = {
      ISSUER_REAUTH: 409, ISSUER_AMOUNT_MISMATCH: 502, ISSUER_AMOUNT_UNREACHABLE: 422, ISSUER_REFUSED: 422,
    }[err && err.code];
    if (known) return { error: err.message, status: known, code: err.code };
    logger.error(`[hourly-resources] invoice of booking ${id} failed:`, err && err.message);
    return { error: 'Qonto n’a pas répondu : la facture n’est pas créée, le paiement reste enregistré.', status: 502, code: 'ISSUER_FAILED' };
  }

  // Loop t2 UI2-5 (outside-booking-sas rule 48) — refusals that state no step the operator can take on this visit: no Qonto on the install, nothing to
  // invoice, no payment yet, a stay's session, an invoice already there. The screen shows no « Facture » block for them, as before the invoiceability existed.
  const SILENT_REFUSALS = new Set(['ISSUER_UNAVAILABLE', 'NOTHING_TO_INVOICE', 'NOT_PAID', 'BOOKING_HAS_STAY', 'BOOKING_NOT_FOUND', 'BOOKING_INVOICED']);

  /**
   * Loop t1 AV-11, UI-10 — whether « Créer la facture » can be offered now, judged by the refusals `issue` would answer before Qonto is called:
   * `{ ok, code, reason, silent? }`, so the screen offers what the server would accept and rebuilds no rule; `silent` (a refusal only) asks the screen to show no reason.
   */
  function invoiceability(id) {
    const raw = bookings().rawById(id);
    if (!raw) return { ok: false, code: 'BOOKING_NOT_FOUND', reason: 'Réservation non trouvée', silent: true };
    if (raw.qontoInvoiceId && !raw.invoiceCancelledAt) return { ok: false, code: 'BOOKING_INVOICED', reason: 'Déjà facturée.', silent: true };
    const money = raw.saleRef && visits ? visits().moneyOf(raw) : null;
    let refusal;
    if (money && (Number(raw.paid) !== 1 || documentHoldsMoney(money))) {
      refusal = documentInvoiceRefusal(bookings().findById(id), money, issuers(), { basis: bookings().invoiceBasis(id) });
    } else {
      const basis = bookings().invoiceBasis(id);
      if (!basis) return { ok: false, code: 'BOOKING_NOT_FOUND', reason: 'Réservation non trouvée', silent: true };
      refusal = invoiceRefusal(basis.row, issuers())
        || (cents(basis.breakdown.total) !== cents(basis.row.totalPrice) ? { code: 'TARIFF_CHANGED', error: 'Le tarif a changé depuis le paiement : facture à établir dans Qonto.' } : null);
    }
    return refusal ? { ok: false, code: refusal.code || null, reason: refusal.error, silent: SILENT_REFUSALS.has(refusal.code) } : { ok: true, code: null, reason: null };
  }

  /**
   * Loop t2 B2-7 (outside-visit rule 54) — `invoiceability` of what the operator is about to save with a payment typed now, so « Créer la facture dans Qonto »
   * is offered by the server, never decided from the typed tenders: the tenders are validated against what is due, then judged by the refusals `issue`
   * would answer once the commit is written. A booking whose money is on a document (or a visit, `draft` its quote body) is judged on the document as
   * the commit would leave it; a booking paid on its own columns on `{ totalPrice, reservationId }`. Nothing is written.
   * @param {{ id?: number, draft?: object, totalPrice?: number, reservationId?: number, payment: { tenders, shortfall? } }} args
   */
  function draftInvoiceability({
    id = null, draft = null, totalPrice = 0, reservationId = null, payment,
  }) {
    const raw = id ? bookings().rawById(id) : null;
    if (id && !raw) return { ok: false, code: 'BOOKING_NOT_FOUND', reason: 'Réservation non trouvée', silent: true };
    if (raw && raw.qontoInvoiceId && !raw.invoiceCancelledAt) return { ok: false, code: 'BOOKING_INVOICED', reason: 'Déjà facturée.', silent: true };
    const { validateSettlement } = sdk.coreModule('paymentTenders');
    const tenders = payment && payment.tenders;
    const onDocument = Boolean(raw && visits && !raw.reservationId && (raw.saleRef || draft));
    const money = onDocument ? visits().draftMoneyOf(raw, draft) : null;
    const dueCents = money ? money.remainingCents : cents(totalPrice);
    const checked = validateSettlement({ tenders, dueCents, shortfall: (payment && payment.shortfall) || null });
    if (!checked.ok) return { ok: false, code: 'TENDERS_INVALID', reason: checked.error, silent: false };
    let refusal;
    if (money) {
      const typedInternal = checked.lines.filter((line) => line.internal).reduce((sum, line) => sum + line.amountCents, 0);
      const document = { ...money.document, totals: { ...money.document.totals, internalHeldCents: money.document.totals.internalHeldCents + typedInternal } };
      const after = {
        ...money, document, remainingCents: checked.shortfallKind === 'due' ? checked.shortfallCents : 0, payments: [...money.payments, { tenders: checked.lines }],
      };
      refusal = documentInvoiceRefusal(bookings().findById(raw.id), after, issuers(), { basis: bookings().invoiceBasis(raw.id) });
    } else {
      const lines = checked.lines;
      refusal = invoiceRefusal({
        reservationId: raw ? raw.reservationId : reservationId, frozen: false, totalPrice: Number(totalPrice),
        payment: { tenders: lines, onTheBooks: lines.length > 0 && !lines.some((t) => t.internal) },
      }, issuers());
    }
    // Loop t3 UI3-5 — the screens print a draft's `reason` under the payment typed, so the draft answer marks its silent refusals like `invoiceability`.
    return refusal ? { ok: false, code: refusal.code || null, reason: refusal.error, silent: SILENT_REFUSALS.has(refusal.code) } : { ok: true, code: null, reason: null };
  }

  /** POST /:id/invoice — `{ ok, invoice }` or `{ error, status, code }`. Never touches the payment. */
  async function issue(id) {
    const raw = bookings().rawById(id);
    // The outside-visit spec rules 31, 34 — the session sold on a document is invoiced from it. A session paid on the booking keeps its own basis
    // while the document holds no money of its own; once it does, one invoice covers the session and the document (owner, 2026-11-15).
    const money = raw && raw.saleRef && visits ? visits().moneyOf(raw) : null;
    if (money && (Number(raw.paid) !== 1 || documentHoldsMoney(money))) return issueDocument(id, money);
    const basis = bookings().invoiceBasis(id);
    if (!basis) return { error: 'Réservation non trouvée', status: 404 };
    const issuer = issuers();
    const refusal = invoiceRefusal(basis.row, issuer);
    if (refusal) return refusal;
    // Rule 36 — the lines Qonto would state are today's tariff: when it moved since the payment, they no longer add up
    // to what was paid. Refused before Qonto numbers anything.
    if (cents(basis.breakdown.total) !== cents(basis.row.totalPrice)) {
      return { status: 409, code: 'TARIFF_CHANGED', error: 'Le tarif a changé depuis le paiement : facture à établir dans Qonto.' };
    }
    let issued;
    try {
      issued = await issuer.issue(requestOf(basis));
    } catch (err) {
      return issueFailure(id, err);
    }
    bookings().storeInvoice(id, {
      invoiceId: issued.invoiceId, number: issued.number, clientId: issued.clientId, clientIdentity: basis.clientIdentity,
      vatRate: basis.breakdown.vat ? basis.breakdown.vat.rate : null, total: Number(basis.row.totalPrice), markedPaid: issued.markedPaid,
      markPending: Boolean(issued.markPending),
    });
    await joinAfterIssue(id);
    invoiceLater(id);
    return { ok: true, invoice: bookings().findById(id).invoice };
  }

  /** Sale-invoice-billing-address rule 13 — the customer's copy of an invoice just issued, never able to fail the issue. */
  function invoiceLater(id) {
    Promise.resolve().then(() => onIssued(id)).catch((err) => logger.warn(`[hourly-resources] invoice mail of booking ${id}:`, err && err.message));
  }

  /**
   * Rule 12 — where the money arrived decides the credit its invoice is joined to: a payment link's money → the payment provider's credits, a card taken at the desk → the day's
   * on-site batch, anything else → nothing. An online payment never looks for the on-site batch — except a document paid in both ways (part by link, part by desk card), whose ONE
   * invoice is joined to both: `batch` then names the desk card part.
   * @returns {{ kind: 'link', linkIds: string[], paidOn: string|null, batch: { paidOn: string }|null } | { kind: 'batch', paidOn: string } | { kind: 'none' }}
   */
  function routeOf(id) {
    const raw = bookings().rawById(id);
    const money = raw && raw.saleRef && visits ? visits().moneyOf(raw) : null;
    const linked = money ? money.payments.filter((payment) => LINK_SOURCE.test(String(payment.source || ''))) : [];
    if (linked.length) {
      const desk = money.payments.filter((payment) => !LINK_SOURCE.test(String(payment.source || '')) && (payment.tenders || []).some((tender) => tender.method === 'card' && !tender.internal));
      return {
        kind: 'link',
        linkIds: linked.map((payment) => LINK_SOURCE.exec(payment.source)[1]),
        paidOn: linked.map((payment) => payment.paidAt).sort()[0] || null,
        batch: desk.length ? { paidOn: desk.map((payment) => payment.paidAt).sort()[0] } : null,
      };
    }
    const row = bookings().findById(id);
    if (row && row.payment && row.payment.hasCard) return { kind: 'batch', paidOn: row.payment.paidAt };
    return { kind: 'none' };
  }

  async function joinAfterIssue(id) {
    const route = routeOf(id);
    if (route.kind === 'link') await attachToCredits(id, route).catch(() => {});
    if (route.kind === 'batch' || (route.kind === 'link' && route.batch)) {
      bookings().setAttachment(id, { state: 'pending' });
      await attachBatch(id, { paidOn: route.kind === 'batch' ? route.paidOn : route.batch.paidOn }).catch(() => {});
    }
  }

  const attachToCredits = async (id, route) => {
    const invoiceId = bookings().rawById(id).qontoInvoiceId;
    for (const paymentLinkId of route.linkIds) {
      // eslint-disable-next-line no-await-in-loop
      await sdk.core.payments.attachToCredits({ invoiceId, paymentLinkId });
    }
  };

  // Rule 18 — the attachment as the block reads it: for an online payment, the credits the provider carries it on (`creditLabel`, `parts`); a card taken at the desk keeps its own columns.
  function attachmentOf(id, route) {
    const invoiceId = bookings().rawById(id).qontoInvoiceId;
    return sdk.core.payments.attachmentView({ invoiceId, paymentLinkId: route.linkIds[0], paidOn: route.paidOn, route: 'link' });
  }

  // Rule 12 — a document paid both ways answers for its two joins: « attached » only once the provider's credit and the day's batch both are.
  const worstOf = (view, batch) => {
    if (view.state === 'failed' || batch.state === 'failed') return 'failed';
    return view.state === 'attached' && batch.state === 'attached' ? 'attached' : 'pending';
  };

  /** The booking as a screen reads it: the attachment of an online-paid invoice from the provider's credits (rule 18). */
  function decorate(booking) {
    if (!booking || !booking.invoice || booking.invoice.cancelled) return booking;
    const route = routeOf(booking.id);
    if (route.kind !== 'link') return { ...booking, invoice: { ...booking.invoice, attachment: { ...booking.invoice.attachment, creditLabel: null, parts: [] } } };
    const view = attachmentOf(booking.id, route);
    if (!view) return booking;
    const batch = route.batch ? booking.invoice.attachment : null;
    return {
      ...booking,
      invoice: {
        ...booking.invoice,
        attachment: {
          state: batch ? worstOf(view, batch) : view.state,
          attempts: view.attempts,
          error: view.error || (batch && batch.error) || null,
          creditLabel: view.creditLabel,
          parts: batch ? [...view.parts, { part: 'batch', settledOn: null, settledLabel: null, state: batch.state || 'pending' }] : view.parts,
        },
      },
    };
  }

  // Rules 1-2 — one issue at a time per booking: the payment's own call, the hourly retry and the operator's click may overlap.
  const issuing = new Map();

  /** Sale-invoice-billing-address rule 12 — the invoice being issued for this booking right now, or nothing: what the confirmation of a session waits for. */
  const issuingNow = (id) => issuing.get(Number(id)) || Promise.resolve();

  /**
   * Rule 1 — a session paid online is invoiced right after its booking commits. Never throws, never touches the booking or its payment: what Qonto refuses is recorded on the
   * booking (`invoiceAuto`) and tried again by the hourly job (rule 2).
   */
  async function issueAtPayment(id) {
    if (issuing.has(id)) return { skipped: true };
    const run = issueAtPaymentNow(id);
    issuing.set(id, run);
    try {
      return await run;
    } finally {
      issuing.delete(id);
    }
  }

  async function issueAtPaymentNow(id) {
    try {
      const raw = bookings().rawById(id);
      if (!raw || (raw.qontoInvoiceId && !raw.invoiceCancelledAt)) return { skipped: true };
      const issuer = issuers();
      if (!issuer) return { skipped: true };
      if (!issuer.isReady()) {
        bookings().setAutoInvoice(id, { state: 'pending', error: 'Facturation Qonto non connectée.' });
        return { pending: true };
      }
      const result = await issue(id);
      if (result.ok) {
        bookings().setAutoInvoice(id, null);
        return result;
      }
      bookings().setAutoInvoice(id, autoStateOf(result));
      return result;
    } catch (err) {
      logger.error(`[hourly-resources] invoice at payment of booking ${id} failed:`, err && err.message);
      bookings().setAutoInvoice(id, { state: 'pending', error: 'Qonto n’a pas répondu : nouvel essai dans l’heure.' });
      return { pending: true };
    }
  }

  // Rule 2 — a refusal of the rule-13 kind (nothing to invoice, a stay's session…) leaves nothing to show.
  function autoStateOf(result) {
    if (RETRIED_CODES.has(result.code)) return { state: 'pending', error: result.error };
    if (GIVEN_UP_CODES.has(result.code)) return { state: 'failed', error: result.error };
    return null;
  }

  /**
   * Rules 17-19 — joins the invoice's PDF to the day's card credit. `transactionId` given: the operator's choice
   * (« Choisir la transaction »). Returns the attachment state.
   */
  async function attach(id, { transactionId = null } = {}) {
    const row = bookings().findById(id);
    if (!row || !row.invoice || row.invoice.cancelled) return { error: 'Pas de facture à joindre.', status: 400 };
    const issuer = issuers();
    const route = routeOf(id);
    if (route.kind === 'link') {
      const online = await attachOnline(id, route, { transactionId, issuer });
      if (online.error || !route.batch || transactionId) return online;
      const batch = await attachBatch(id, { paidOn: route.batch.paidOn });
      return batch.error ? batch : { ok: true, attachment: decorate(bookings().findById(id)).invoice.attachment };
    }
    if (!row.payment) return { error: 'Pas de paiement à rapprocher.', status: 400, code: 'NOT_PAID' };
    return attachBatch(id, { transactionId, paidOn: row.payment.paidAt });
  }

  // The day's on-site card batch (rules 17-19): found by the day the card was taken, or the transaction the operator names.
  async function attachBatch(id, { transactionId = null, paidOn }) {
    const row = bookings().findById(id);
    const issuer = issuers();
    if (row.invoice.attachment.state === 'attached') return { ok: true, attachment: row.invoice.attachment };
    if (!issuer || !issuer.isReady()) return { error: 'Facturation Qonto non connectée.', status: 409, code: 'ISSUER_UNAVAILABLE' };
    try {
      const target = transactionId ? { transactionId } : await issuer.findCardBatch(paidOn);
      if (!target) {
        const late = now().getTime() - Date.parse(`${paidOn}T00:00:00Z`) > ATTACH_WINDOW_DAYS * dayMs;
        bookings().setAttachment(id, { state: late ? 'failed' : 'pending', error: late ? 'Aucun lot CB trouvé en 7 jours.' : null, countAttempt: true });
      } else {
        const done = await issuer.attach({ invoiceId: row.qontoInvoiceId, transactionId: target.transactionId, idempotencyKey: `resource-booking:${id}:attach:${target.transactionId}` });
        bookings().setAttachment(id, { state: 'attached', transactionId: target.transactionId, attachmentId: done.attachmentId, countAttempt: true });
      }
    } catch (err) {
      // A PDF Qonto has not rendered yet is the ordinary wait, not a failure.
      bookings().setAttachment(id, { state: 'pending', error: err && err.code === 'ISSUER_PDF_PENDING' ? null : String((err && err.message) || err).slice(0, 200), countAttempt: true });
    }
    return { ok: true, attachment: bookings().findById(id).invoice.attachment };
  }

  // Rules 12-17 — « Réessayer » joins the PDF to the credits known now; « Choisir la transaction » joins it to the one the operator names.
  async function attachOnline(id, route, { transactionId, issuer }) {
    if (!issuer || !issuer.isReady()) return { error: 'Facturation Qonto non connectée.', status: 409, code: 'ISSUER_UNAVAILABLE' };
    const invoiceId = bookings().rawById(id).qontoInvoiceId;
    try {
      if (transactionId) await sdk.core.payments.attachInvoice({ invoiceId, transactionId, part: 'manual' });
      else await attachToCredits(id, route);
    } catch (err) {
      logger.warn(`[hourly-resources] online attachment of booking ${id}:`, err && err.message);
    }
    return { ok: true, attachment: decorate(bookings().findById(id)).invoice.attachment };
  }

  // Rule 2 — the invoices Qonto did not take at payment, tried again for AUTO_RETRY_DAYS after the session day (the window `invoicedToWatch` keeps), then left to the operator.
  async function retryAutoInvoices() {
    const since = new Date(now().getTime() - AUTO_RETRY_DAYS * dayMs).toISOString().slice(0, 10);
    for (const id of bookings().autoInvoicesToRetry({ since })) {
      // eslint-disable-next-line no-await-in-loop
      await issueAtPayment(id);
    }
  }

  /** Rule 24 — Qonto's own PDF of the booking's invoice, never stored. → `{ bytes, fileName }` or `{ error, status, code }`. */
  async function invoicePdf(id) {
    const raw = bookings().rawById(id);
    if (!raw || !raw.qontoInvoiceId) return { error: 'Pas de facture.', status: 404, code: 'NO_INVOICE' };
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return { error: 'Facturation Qonto non connectée.', status: 409, code: 'ISSUER_UNAVAILABLE' };
    try {
      const pdf = await issuer.invoicePdf(raw.qontoInvoiceId);
      if (!pdf) return { error: PDF_PENDING_MESSAGE, status: 409, code: 'ISSUER_PDF_PENDING' };
      return { bytes: pdf.bytes, fileName: `${raw.invoiceNumber || 'facture'}.pdf` };
    } catch (err) {
      return issueFailure(id, err);
    }
  }

  /** Sale-invoice-billing-address rule 11 — the invoice's PDF for the mail that carries the confirmation: `{ bytes, fileName }`, or null while there is none (not issued, cancelled, not rendered yet). */
  async function invoiceFile(id) {
    const raw = bookings().rawById(id);
    if (!raw || !raw.qontoInvoiceId || raw.invoiceCancelledAt) return null;
    const pdf = await invoicePdf(id);
    return pdf && pdf.bytes ? pdf : null;
  }

  /** Rule 25 — where the operator opens the invoice in Qonto's web app. */
  async function invoiceAppUrl(id) {
    const raw = bookings().rawById(id);
    if (!raw || !raw.qontoInvoiceId) return { error: 'Pas de facture.', status: 404, code: 'NO_INVOICE' };
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return { error: 'Facturation Qonto non connectée.', status: 409, code: 'ISSUER_UNAVAILABLE' };
    try {
      return { url: await issuer.invoiceAppUrl(raw.qontoInvoiceId) };
    } catch (err) {
      logger.error(`[hourly-resources] Qonto invoice address of booking ${id} failed:`, err && err.message);
      return { error: APP_URL_FAILED, status: 502, code: 'ISSUER_APP_URL' };
    }
  }

  /** The hourly job: the invoices owed at payment (rule 2), pending attachments (rule 18) and invoices cancelled by hand in Qonto (A2). */
  async function watch() {
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return { checked: 0 };
    await retryAutoInvoices();
    const rows = bookings().invoicedToWatch();
    for (const row of rows) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const status = await issuer.invoiceStatus(row.qontoInvoiceId);
        if (status === 'canceled' || status === 'cancelled') { bookings().markInvoiceCancelled(row.id); continue; }
        // Rule 38 — the « marquer payée » Qonto did not take at issue, tried again until it is paid there.
        // eslint-disable-next-line no-await-in-loop
        if (Number(row.invoiceMarkPending) === 1) await retryMark(issuer, row, status);
        // Rule 47 (R36-EXT-1) — the attachment never waits on the mark: a mark Qonto keeps refusing stops nothing else.
        // eslint-disable-next-line no-await-in-loop
        if (row.payment && row.payment.hasCard && row.invoice.attachment.state === 'pending') await attach(row.id);
        // Sale-invoice-billing-address rule 13 — a customer's copy that could not leave when the invoice was issued (its PDF not rendered yet) is tried again for two days.
        const issuedAt = Date.parse(`${String(row.invoiceIssuedAt || '').replace(' ', 'T')}Z`);
        // eslint-disable-next-line no-await-in-loop
        if (!row.invoiceMailedAt && now().getTime() - issuedAt < MAIL_RETRY_DAYS * dayMs) await onIssued(row.id);
      } catch (err) {
        logger.warn(`[hourly-resources] invoice watch of booking ${row.id}:`, err && err.message);
      }
    }
    return { checked: rows.length };
  }

  // Rule 47 — the mark is retried for ATTACH_WINDOW_DAYS after the issue, then left « à payer » in Qonto, as a 404/405/501.
  async function retryMark(issuer, row, status) {
    if (status === 'paid') { bookings().settleInvoiceMark(row.id, { markedPaid: true }); return; }
    if (typeof issuer.markPaid !== 'function') return;
    try {
      const marked = await issuer.markPaid({ invoiceId: row.qontoInvoiceId, paidAt: row.payment ? row.payment.paidAt : null });
      bookings().settleInvoiceMark(row.id, { markedPaid: Boolean(marked && marked.done) });
    } catch (err) {
      const issued = Date.parse(`${String(row.invoiceIssuedAt || '').replace(' ', 'T')}Z`);
      const late = Number.isFinite(issued) && now().getTime() - issued > ATTACH_WINDOW_DAYS * dayMs;
      if (late) bookings().settleInvoiceMark(row.id, { markedPaid: false });
      logger.warn(`[hourly-resources] invoice mark of booking ${row.id}${late ? ' given up' : ''}:`, err && err.message);
    }
  }

  return {
    issue, issueAtPayment, issuingNow, invoiceFile, invoiceability, draftInvoiceability, attach, watch, requestOf, documentRequestOf, routeOf, decorate, invoicePdf, invoiceAppUrl,
  };
}

module.exports = {
  createInvoicing, invoiceRefusal, documentInvoiceRefusal, ATTACH_WINDOW_DAYS,
};
