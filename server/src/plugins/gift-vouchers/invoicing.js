/**
 * The invoice of a gift voucher (specs/accounting/online-sale-invoices.md rules 5-11, 12-17, 23-25): one Qonto invoice per voucher sold — online, and at the desk — in the buyer's
 * name, one line per VAT rate the voucher carries, issued marked paid. A voucher given away (« Offert ») is no sale; a cash sale kept in the caisse interne is out of the books.
 * The plugin never requires the issuer's plugin: it asks the core for the live issuer, and the payment provider's credits through `core.payments`.
 *
 * A refusal or a failure never touches the voucher: it is recorded on it (`invoiceState`, `invoiceError`) and tried again by the hourly job. `ISSUER_NEEDS_ADDRESS` is not retried
 * until an address is typed (`billing`).
 */

const sdk = require('../sdk');
const rules = require('./voucherRules');

const LINK_ISSUE_KEY = /^issue:link:(\d+)$/;
const WATCH_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const PDF_PENDING_MESSAGE = 'PDF pas encore prêt chez Qonto. Réessayer dans un instant.';
const NOT_CONNECTED = 'Facturation Qonto non connectée.';
const RETRIED_CODES = new Set(['ISSUER_FAILED', 'ISSUER_UNAVAILABLE', 'ISSUER_REAUTH']);
// A 4xx validation answer (`ISSUER_REFUSED`) carries Qonto's own message and would be refused again: shown, not retried.
const GIVEN_UP_CODES = new Set(['ISSUER_AMOUNT_MISMATCH', 'ISSUER_AMOUNT_UNREACHABLE', 'ISSUER_REFUSED']);
const POSTCODE = /^\d{5}$/;

const refusal = (status, code, error) => ({ status, code, error });

function createVoucherInvoicing({
  db, vouchers, movements, campaigns, issuers = () => sdk.coreModule('invoiceIssuers').current(), payments = () => sdk.core.payments, now = () => new Date(), logger = console,
}) {
  /** Rules 5, 7 — why this voucher gets no invoice, or null. */
  function refusalOf(v) {
    if (v.paymentMethod === rules.OFFERED_METHOD) return refusal(400, 'OFFERED', 'Offert : pas de facture.');
    if (Number(v.internalCash) === 1) return refusal(400, 'INTERNAL_CASH', 'Caisse interne : pas de facture.');
    if (v.cancelledAt && !v.qontoInvoiceId) return refusal(409, 'VOUCHER_CANCELLED', 'Bon annulé : pas de facture.');
    if (!(rules.paidCentsOf(v) > 0)) return refusal(400, 'NOTHING_TO_INVOICE', 'Total à 0 € : pas de facture.');
    return null;
  }

  /** Rules 5-7, 11 — a voucher that can no longer be invoiced (cancelled, offered, caisse interne) drops its « Facture en attente »: nothing shows, nothing is retried. */
  function dropWaiting(v) {
    if (!v.qontoInvoiceId && (v.invoiceState === 'pending' || v.invoiceState === 'needs-address')) vouchers.setInvoice(v.id, { state: null, error: null });
  }

  const paidOn = (v) => rules.parisDate(new Date(v.issuedAt));
  const issueMovementKey = (v) => (movements.list(v.id).find((m) => m.kind === 'issue') || {}).idempotencyKey || '';
  /** Rule 12 — where the money arrived: a payment link, a card taken at the desk (the day's batch), or nothing to join. */
  function routeOf(v) {
    const linked = LINK_ISSUE_KEY.exec(issueMovementKey(v));
    if (linked) return { kind: 'link', paymentLinkId: linked[1] };
    if (v.source === 'manual' && v.paymentMethod === 'card') return { kind: 'batch' };
    return { kind: 'none' };
  }

  const billingOf = (v) => rules.parseJson(v.invoiceBilling, null) || {};

  const nameOf = (v) => {
    const [first, ...rest] = String(v.senderName || '').trim().split(/\s+/).filter(Boolean);
    return { firstName: rest.length ? first : '', lastName: rest.length ? rest.join(' ') : (first || 'Client') };
  };

  /** Rule 9 — one item per VAT rate the voucher carries; the total is the voucher's amount, which the issuer's `expectedTotalCents` check holds to the cent. */
  function requestOf(v) {
    const lines = rules.vatLinesOf(v);
    const campaign = v.campaignId ? campaigns.find(v.campaignId) : null;
    const title = rules.contentsOf(v).title || (campaign && (campaign.title || campaign.name)) || '';
    const billing = billingOf(v);
    return {
      idempotencyKey: `gift-voucher:${v.id}:invoice:${v.invoiceCancelledAt ? Date.parse(v.invoiceCancelledAt) || 1 : 0}`,
      client: {
        ...nameOf(v), street: billing.street || '', postcode: billing.postcode || '', city: billing.city || '', countryCode: 'FR', clientId: null,
      },
      issueDate: paidOn(v),
      performanceDate: paidOn(v),
      items: lines.map((line) => ({
        title: `Bon cadeau ${v.number}${title ? ` · ${title}` : ''}`,
        amountCents: lines.length === 1 ? rules.paidCentsOf(v) : line.htCents + line.vatCents,
        vatRate: Number(line.ratePercent),
        vatGroup: `voucher:${line.ratePercent}`,
      })),
      discount: null,
      expectedTotalCents: rules.paidCentsOf(v),
      paid: true,
    };
  }

  function failureOf(err) {
    const known = { ISSUER_NEEDS_ADDRESS: 422, ISSUER_REAUTH: 409, ISSUER_AMOUNT_MISMATCH: 502, ISSUER_AMOUNT_UNREACHABLE: 422, ISSUER_REFUSED: 422 }[err && err.code];
    if (known) return { status: known, code: err.code === 'ISSUER_NEEDS_ADDRESS' ? 'QONTO_NEEDS_ADDRESS' : err.code, error: err.message };
    logger.error('[gift-vouchers] voucher invoice failed:', err && err.message);
    return refusal(502, 'ISSUER_FAILED', 'Qonto n’a pas répondu : la facture n’est pas créée, le bon reste vendu.');
  }

  function stateOf(failure) {
    if (failure.code === 'QONTO_NEEDS_ADDRESS') return 'needs-address';
    if (RETRIED_CODES.has(failure.code)) return 'pending';
    if (GIVEN_UP_CODES.has(failure.code)) return 'failed';
    return null;
  }

  const issuing = new Set();

  /**
   * Rules 5-6 — issues the voucher's invoice now. `{ ok, invoice }` or `{ error, status, code }`; the state is recorded on the voucher either way (retried by the hourly job when it may be).
   * `billing` is the address typed after Qonto asked for one.
   */
  async function issue(id, { billing } = {}) {
    const v = vouchers.find(id);
    if (!v) return refusal(404, 'VOUCHER_NOT_FOUND', 'Bon introuvable.');
    if (v.qontoInvoiceId && v.invoiceState === 'issued') return { ok: true, invoice: view(v) };
    const refused = refusalOf(v);
    if (refused) {
      dropWaiting(v);
      return refused;
    }
    if (billing !== undefined) {
      const bad = billingRefusal(billing);
      if (bad) return bad;
      vouchers.setInvoice(v.id, { billing: cleanBilling(billing) });
    }
    if (issuing.has(v.id)) return refusal(409, 'ISSUE_IN_PROGRESS', 'Facture en cours de création.');
    issuing.add(v.id);
    try {
      const issuer = issuers();
      if (!issuer || !issuer.isReady()) {
        vouchers.setInvoice(v.id, { state: 'pending', error: NOT_CONNECTED });
        return refusal(409, 'ISSUER_UNAVAILABLE', NOT_CONNECTED);
      }
      let issued;
      try {
        issued = await issuer.issue(requestOf(vouchers.find(v.id)));
      } catch (err) {
        const failure = failureOf(err);
        vouchers.setInvoice(v.id, { state: stateOf(failure), error: failure.error });
        return failure;
      }
      vouchers.setInvoice(v.id, {
        state: 'issued', error: null, invoiceId: issued.invoiceId, number: issued.number, issuedAt: now().toISOString(), cancelledAt: null,
      });
      await join(vouchers.find(v.id));
      return { ok: true, invoice: view(vouchers.find(v.id)) };
    } finally {
      issuing.delete(v.id);
    }
  }

  /** Rule 6 — right after the sale: never throws, never touches the sale. Nothing is recorded for a voucher that gets no invoice. */
  async function issueAtSale(id) {
    try {
      const v = vouchers.find(id);
      if (!v || refusalOf(v)) return { skipped: true };
      if (!issuers()) return { skipped: true };
      vouchers.setInvoice(v.id, { state: 'pending', error: null });
      return await issue(id);
    } catch (err) {
      logger.error(`[gift-vouchers] invoice at sale of voucher ${id} failed:`, err && err.message);
      try {
        vouchers.setInvoice(id, { state: 'pending', error: 'Qonto n’a pas répondu : nouvel essai dans l’heure.' });
      } catch (recording) {
        logger.error(`[gift-vouchers] invoice state of voucher ${id} not recorded:`, recording && recording.message);
      }
      return { skipped: true };
    }
  }

  /** Rule 12 — joins the PDF to where the money arrived: the provider's credits, or the day's card batch of a desk sale. */
  async function join(v) {
    const route = routeOf(v);
    if (route.kind === 'link') {
      await payments().attachToCredits({ invoiceId: v.qontoInvoiceId, paymentLinkId: route.paymentLinkId }).catch(() => {});
    } else if (route.kind === 'batch') {
      const issuer = issuers();
      const found = issuer && issuer.isReady() ? await issuer.findCardBatch(paidOn(v)).catch(() => null) : null;
      if (found) await payments().attachInvoice({ invoiceId: v.qontoInvoiceId, transactionId: found.transactionId, part: 'batch' }).catch(() => {});
    }
  }

  function attachmentOf(v) {
    const route = routeOf(v);
    if (route.kind === 'none') return { state: null, creditLabel: null, parts: [] };
    const found = payments().attachmentView({
      invoiceId: v.qontoInvoiceId, paymentLinkId: route.kind === 'link' ? route.paymentLinkId : null, paidOn: paidOn(v), route: route.kind === 'link' ? 'link' : 'batch',
    });
    return found || { state: 'pending', creditLabel: null, parts: [] };
  }

  /** « Réessayer » / « Choisir la transaction » (rule 19): joins the PDF again, or to the transaction the operator names. */
  async function attach(id, { transactionId = null } = {}) {
    const v = vouchers.find(id);
    if (!v || !v.qontoInvoiceId || v.invoiceState !== 'issued') return refusal(400, 'NO_INVOICE', 'Pas de facture à joindre.');
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return refusal(409, 'ISSUER_UNAVAILABLE', NOT_CONNECTED);
    if (transactionId) {
      try {
        await payments().attachInvoice({ invoiceId: v.qontoInvoiceId, transactionId, part: 'manual' });
      } catch (err) {
        logger.warn(`[gift-vouchers] manual attachment of voucher ${id}:`, err && err.message);
      }
    } else {
      await join(v);
    }
    return { ok: true, attachment: attachmentOf(vouchers.find(id)) };
  }

  /** Rule 24 — Qonto's own PDF, never stored. */
  async function invoicePdf(id) {
    const v = vouchers.find(id);
    if (!v || !v.qontoInvoiceId) return refusal(404, 'NO_INVOICE', 'Pas de facture.');
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return refusal(409, 'ISSUER_UNAVAILABLE', NOT_CONNECTED);
    try {
      const pdf = await issuer.invoicePdf(v.qontoInvoiceId);
      if (!pdf) return refusal(409, 'ISSUER_PDF_PENDING', PDF_PENDING_MESSAGE);
      return { bytes: pdf.bytes, fileName: `${v.invoiceNumber || 'facture'}.pdf` };
    } catch (err) {
      return failureOf(err);
    }
  }

  /** Rule 25 — where the operator opens the invoice in the Qonto web app. */
  async function invoiceAppUrl(id) {
    const v = vouchers.find(id);
    if (!v || !v.qontoInvoiceId) return refusal(404, 'NO_INVOICE', 'Pas de facture.');
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return refusal(409, 'ISSUER_UNAVAILABLE', NOT_CONNECTED);
    try {
      return { url: await issuer.invoiceAppUrl(v.qontoInvoiceId) };
    } catch (err) {
      return refusal(502, 'ISSUER_APP_URL', 'Qonto n’a pas pu être ouvert. Réessayez dans un instant.');
    }
  }

  /** What the voucher's detail says of its invoice (rule 19), from the server: `null` for a voucher sold before the invoices. */
  function view(v) {
    if (v.paymentMethod === rules.OFFERED_METHOD) return { state: 'offered', number: null, error: null, attachment: null };
    if (Number(v.internalCash) === 1) return { state: 'internal', number: null, error: null, attachment: null };
    if (!v.invoiceState) return null;
    const issued = v.invoiceState === 'issued' && v.qontoInvoiceId;
    return {
      number: v.invoiceNumber || null,
      state: v.invoiceState,
      error: v.invoiceError || null,
      attachment: issued ? attachmentOf(v) : null,
      // Rule 11 — a cancelled voucher keeps its invoice: the credit note is the operator's, in Qonto.
      creditNoteDue: Boolean(v.cancelledAt && v.qontoInvoiceId && v.invoiceState === 'issued'),
      mailable: Boolean(v.qontoInvoiceId && v.invoiceState === 'issued'),
      canOpen: Boolean(v.qontoInvoiceId),
      billing: v.invoiceState === 'needs-address' ? { street: '', postcode: '', city: '', ...billingOf(v) } : null,
    };
  }

  function billingRefusal(billing) {
    if (billing === null || typeof billing !== 'object' || Array.isArray(billing)) return refusal(400, 'BILLING_INVALID', 'Adresse invalide.');
    for (const field of ['street', 'postcode', 'city']) {
      if (billing[field] !== undefined && typeof billing[field] !== 'string') return refusal(400, 'BILLING_INVALID', 'Texte attendu.');
    }
    const postcode = String(billing.postcode || '').trim();
    if (postcode && !POSTCODE.test(postcode)) return refusal(400, 'BILLING_INVALID', 'Code postal : 5 chiffres.');
    return null;
  }

  const cleanBilling = (billing) => Object.fromEntries(['street', 'postcode', 'city'].map((field) => [field, String(billing[field] || '').trim().slice(0, 200)]));

  /** The hourly job: the invoices still to issue (rule 6), a desk card payment waiting for its batch, and the invoices cancelled by hand in Qonto (rule 11). */
  async function watch() {
    const issuer = issuers();
    if (!issuer || !issuer.isReady()) return { checked: 0 };
    const rows = vouchers.invoicesToWatch({ since: new Date(now().getTime() - WATCH_DAYS * DAY_MS).toISOString() });
    for (const v of rows) {
      try {
        if (refusalOf(v)) {
          dropWaiting(v);
        } else if (v.invoiceState === 'pending') {
          // eslint-disable-next-line no-await-in-loop
          await issue(v.id);
        } else if (v.invoiceState === 'needs-address') {
          if (['street', 'postcode', 'city'].every((field) => String(billingOf(v)[field] || '').trim())) await issue(v.id); // eslint-disable-line no-await-in-loop
        } else if (v.qontoInvoiceId) {
          // eslint-disable-next-line no-await-in-loop
          const status = await issuer.invoiceStatus(v.qontoInvoiceId);
          if (status === 'canceled' || status === 'cancelled') vouchers.setInvoice(v.id, { state: 'cancelled', cancelledAt: now().toISOString() });
          else if (routeOf(v).kind === 'batch' && attachmentOf(v).state === 'pending') await join(v); // eslint-disable-line no-await-in-loop
        }
      } catch (err) {
        logger.warn(`[gift-vouchers] invoice watch of voucher ${v.id}:`, err && err.message);
      }
    }
    return { checked: rows.length };
  }

  /** `ctx.saleInvoices` — the invoice of the voucher a payment link paid, so the provider joins its PDF to the credits (rule 14). */
  function invoiceOfLink({ paymentLinkId }) {
    const found = db.prepare('SELECT voucherId FROM gift_voucher_movements WHERE idempotencyKey = ?').get(`issue:link:${paymentLinkId}`);
    const v = found ? vouchers.find(found.voucherId) : null;
    return v && v.qontoInvoiceId && v.invoiceState === 'issued' ? { invoiceId: v.qontoInvoiceId } : null;
  }

  return {
    issue, issueAtSale, attach, invoicePdf, invoiceAppUrl, view, watch, invoiceOfLink, routeOf, requestOf, refusalOf,
  };
}

module.exports = { createVoucherInvoicing };
