/**
 * Payments controller — the payment links of reservations (specs/payments/online-payments-qonto.md §3.4 / §4.1),
 * provider-neutral since specs/plugins/plugins-phase-3a-online-payment.md rules 4-5.
 *
 * The core keeps the money path: what to ask for, the link record, the request email, the poll. The
 * link itself comes from the active payment provider (utils/paymentProviders), which a plugin declares
 * — Qonto's settings, OAuth and webhook live in plugins/online-payment. Without an active provider every
 * handler answers 409 NO_PAYMENT_PROVIDER.
 */

const { asText } = require('../../../shared/bodyText');
const database = require('../../../database');
const settingsModel = require('../../settings/models/settingsModel');
const paymentLinksModel = require('../models/paymentLinksModel');
const devis = require('../ports/devis');
const emails = require('../ports/emails');
const finance = require('../ports/finance');
const vatRegime = require('../../settings/ports/vatRegime');
const paymentProviders = require('../utils/paymentProviders');
const { formatMomentLong } = require('../../../shared/dateFr');
const { runPaymentPoll } = require('../utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../utils/paymentEffectDeps');
const { englishMissing, normaliseLang } = require('../../../shared/emailTemplateLanguage');
const { createEmailService } = require('../../settings/utils/emailService');
const { storedLinkComponents, saleLineComponents } = require('../../reservations/utils/storedLinkComponents');
const { readsSaleLines } = require('../../reservations/utils/saleLinesReaders');
const installmentsModel = require('../models/installmentsModel');
const { requestContext } = require('../../pricing/utils/installmentPlan');
const { linkAmountCents } = finance;

// ----- Payment links on a reservation/devis (specs/payments/online-payments-qonto.md §3.2 / §3.4) -----

const paymentRequestService = require('../utils/paymentRequestService');
const { withdrawPaymentLink } = require('../utils/paymentLinkWithdrawal');
const { settleWithdrawnPayment } = require('../utils/withdrawnPayments');
const { toCents: cents } = require('../../../shared/money');
const paymentsControllerModel = require('../models/paymentsControllerModel');
const { LINK_TYPES, LINK_TITLES } = paymentRequestService;

// specs/emails/email-language-fr-en.md rule 12 — the request template this guest would receive has no English
// version: checked before the link is minted, with the language the sender would resolve.
function requestEnglishMissing(reservationId, stableKey) {
  const template = emails.findTemplateByStableKey(stableKey);
  if (!template || !template.enabled) return false;
  const row = paymentsControllerModel.findReservationsById(database, Number(reservationId));
  if (!row) return false;
  return englishMissing(template, normaliseLang(row.clientLang || row.reservationLang));
}

// Wire the module-scoped deps into the injectable service (utils/paymentRequestService).
function requestServiceDeps(provider) {
  return {
    database,
    paymentLinksModel,
    resolveAmountCents,
    resolveItems: (id, type) => resolveVatComponents(id, type),
    provider,
    installmentsModel,
    resolveInstallmentItems: (id, installment, plan) => resolveInstallmentComponents(id, installment, plan),
    englishMissing: ({ reservationId, stableKey }) => requestEnglishMissing(reservationId, stableKey),
    sendTemplate: ({ reservationId, stableKey, paymentLink, amountCents, expiresAt = null, installment = null }) => emails.sendReservationTemplateEmail({
      database,
      settingsModel, emailServiceFactory: createEmailService,
      reservationId, stableKey,
      installment: installment ? requestContext(installment, installmentsModel.listFor(reservationId)) : null,
      occurrenceKey: installment ? `installment:${installment.id}` : '',
      // specs/payments/deposit-blocks-the-dates.md rule 11 — the email announces, to the cent, what the link
      // charges: the amount travels with the link rather than being re-derived from the row.
      extraContext: {
        vars: { paymentLink },
        amounts: { paymentAmount: Number(amountCents || 0) / 100 },
        // specs/payments/payment-link-lifecycle.md rule 36 — the end of THIS link, written in the guest's language.
        dates: { paymentLinkValidUntil: expiresAt },
        // Rule 59 — the sentence's own block, shown only with a known end.
        flags: { hasPaymentLink: true, hasPaymentLinkValidUntil: Boolean(formatMomentLong(expiresAt, 'fr')) },
      },
    }),
  };
}

// The pricing-engine quote of a persisted devis — the SAME replay the devis screen and the PDF read
// (specs/payments/payment-link-quote-parity.md, amending specs/devis/devis-pdf-total-parity.md §3.1 rule 1).
//
// This used to be a hand-rolled engine input built right here, and it silently dropped everything the
// authoritative replay carries: the `cardOccurrences` of a planning-card option (a breakfast or a meal
// then vanished from the quote entirely — the engine reads no moment as « not taken »), the `sessions`
// of an hourly resource, the `offeredOptionIds`, the per-line Complément routing and the price lock.
// Every one of those makes the Qonto page ask for an amount the devis never showed.
//
// `null` for a reservation (the stored columns stay authoritative there) or on an engine failure.
function runDevisEngineQuote(id, model = devis) {
  return model.recomputeQuote(id);
}

// Amount in cents for a link type, taken from the SAME engine the fiche/PDF use so the Qonto page
// matches the acompte/solde/total GuestFlow shows. The stored `depositAmount`/`balanceAmount` columns
// can be stale (pricing-rule change, public-API devis); the engine is the single source of truth.
// Falls back to the stored row for reservations or on failure.
// A `full` link charges the acompte plus the solde — the pre-arrival amount, tourist tax included and the
// arrival complement excluded — because that is exactly what its payment marks paid
// (specs/payments/deposit-blocks-the-dates.md rule 18, decided 2026-10-27).
function resolveAmountCents(id, type, row, quoteOf = runDevisEngineQuote) {
  const quote = quoteOf(id);
  const source = quote && (LINK_TYPES[type] || []).every((f) => quote[f] != null) ? quote : row; // fallback = stored columns
  return linkAmountCents(type, source) || 0;
}

// VAT basket components per link type (specs/payments/payment-links-vat.md), from the engine quote. The tourist
// tax is VAT-exempt and (for direct stays) rides on the solde, so `balance` and `full` (acompte + solde)
// carry a 0 %-VAT tax line; the deposit (accommodation-only) is a single taxable line. The tax is left
// out when it is paid on arrival (collected there, or forced to the complement).
// Returns null for reservations / engine failure → the caller keeps the safe single 0 %-VAT line.
function resolveVatComponents(id, type, quoteOf = runDevisEngineQuote, storedOf = storedReservationComponents) {
  const quote = quoteOf(id);
  if (!quote) return storedOf(id, type);
  const vatRatePercent = quote.vatPercentageAccommodation != null ? Number(quote.vatPercentageAccommodation) : 10;
  const taxOnArrival = Boolean(quote.touristTaxCollectedOnArrival) || Boolean(quote.touristTaxInComplement);
  const taxCents = taxOnArrival ? 0 : cents(quote.touristTaxTotal);
  let components = null;
  if (type === 'deposit') {
    components = [{ title: LINK_TITLES.deposit, grossCents: cents(quote.depositAmount), taxable: true }];
  } else if (type === 'balance' || type === 'full') {
    const totalCents = linkAmountCents(type, quote);
    if (taxCents > totalCents) return null;
    components = [{ title: LINK_TITLES[type], grossCents: totalCents - taxCents, taxable: true }];
    if (taxCents > 0) components.push({ title: 'Taxe de séjour', grossCents: taxCents, taxable: false });
  } else {
    return null; // complement etc. → single line fallback
  }
  return { components, vatRatePercent };
}

// The tax the stay's arrival complement holds (the books' own split of it: tax riding the complement, or the gap of a raised tax).
function complementTaxOf(db, id) {
  try {
    const split = require('../../reservations/utils/complementPaidSplit').computeComplementPaidSplit(db, id);
    return split ? Math.max(0, Number(split.taxCents) || 0) : 0;
  } catch { return 0; }
}

// specs/payments/payment-links-vat.md rule 8 — a reservation's basket, from its stored columns: the VAT
// rate of its regime, and the tourist tax on the solde unless it is collected on arrival (the Suivi taxe de séjour's
// own predicate). Devis rows never reach here: the engine replays them.
function storedReservationComponents(id, type, db = database) {
  let row = null;
  try {
    row = paymentsControllerModel.findReservationsByIdAndKind(db, require('../../pricing/utils/touristTaxFreeze').taxOnArrivalSql(), id);
  } catch { row = null; }
  if (!row) return null;
  return onSaleLines(row, storedLinkComponents(row, type, {
    vatRatePercent: vatRegime.forRow(db, { id }).rate,
    taxOnArrival: Boolean(row.taxOnArrival),
    titles: LINK_TITLES,
    complementTaxCents: type === 'complement' ? complementTaxOf(db, id) : 0,
  }));
}

// pricing-components rule 91 (owner 2026-11-15) — a stay booked once 4.2.0 is installed names, in a new link, the lines its
// sale detail collects in the acompte and the solde; a stay booked before keeps its basket. A link already minted is a stored
// record: nothing here touches it.
function onSaleLines(row, basket, detailOf = (id) => require('../../reservations/utils/extraSale').saleDetailOf(id)) {
  if (!basket || !readsSaleLines(row)) return basket;
  let detail = null;
  try { detail = detailOf(row.id); } catch { detail = null; }
  return saleLineComponents(basket, detail);
}

// specs/payments/direct-installments.md rule 39 — the basket of ONE installment: the tourist tax (when it rides the
// pre-arrival money) shared stay first, tax last over the plan (rule 10 of arrival-complement-gap-lines) and exempt of VAT, the rest at the rate of the stay's regime.
function resolveInstallmentComponents(id, installment, plan, db = database) {
  let row = null;
  try {
    row = paymentsControllerModel.findReservationsByIdAndKind(db, require('../../pricing/utils/touristTaxFreeze').taxOnArrivalSql(), id);
  } catch { row = null; }
  if (!row) return null;
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 27 — the plan holds the tax without the added guests' share.
  const taxCents = row.taxOnArrival ? 0 : Math.round((Number(row.touristTaxTotal || 0) - Number(row.touristTaxAddedGuestsAmount || 0)) * 100);
  const { taxShares, frozenTaxOf, planStayCents } = require('../../pricing/utils/installmentPlan');
  const shares = taxShares(taxCents, plan.map((p) => p.amountCents), {
    stayCents: planStayCents(row, taxCents),
    frozen: frozenTaxOf(paymentsControllerModel.listInstallmentSplitsByReservationId(db, id)),
  });
  const share = shares[plan.findIndex((p) => p.id === installment.id)] || 0;
  const taxable = Number(installment.amountCents) - share;
  if (taxable <= 0) return null;
  const components = [{ title: `${LINK_TITLES.installment} ${installment.number}/${plan.length}`, grossCents: taxable, taxable: true }];
  if (share > 0) components.push({ title: 'Taxe de séjour', grossCents: share, taxable: false });
  return onSaleLines(row, { components, vatRatePercent: vatRegime.forRow(db, { id }).rate });
}

const NO_PROVIDER_RESULT = { httpStatus: 409, body: paymentProviders.NO_PROVIDER };

// Map a thrown error to the HTTP response: a service validation throw carries `httpStatus`; an error the
// provider knows is answered as the provider words it (`describeError`, specs/platforms/platform-settings-relay-and-review.md
// rule 9); anything else is a provider/transport failure, never leaked as is.
function sendError(res, err, provider) {
  if (err && err.httpStatus) return res.status(err.httpStatus).json({ error: err.error, message: err.message });
  const known = provider && typeof provider.describeError === 'function' ? provider.describeError(err) : null;
  if (known) return res.status(known.httpStatus).json({ error: known.error, message: known.message });
  const label = provider ? provider.label : 'du prestataire';
  return res.status(502).json({ error: provider ? provider.errorCode : 'PAYMENT_PROVIDER_ERROR', status: (err && err.status) || null, message: `Erreur de l'API ${label} : à réessayer, détail dans les journaux.` });
}

// Rule 5 — every handler needs a provider; without one it refuses before touching anything.
function withProvider(handler) {
  return (req, res) => {
    const provider = paymentProviders.active();
    if (!provider) return res.status(409).json(paymentProviders.NO_PROVIDER);
    return handler(req, res, provider);
  };
}

// POST /reservations/:id/payment-links — create/reuse a link WITHOUT emailing (used by the site flow,
// use case 2). The host-facing "email the link" action is sendPaymentRequestEmail below.
const createReservationPaymentLink = withProvider(async (req, res, provider) => {
  const id = Number(req.params.id);
  const type = String((req.body && req.body.type) || 'deposit');
  try {
    return res.json(await paymentRequestService.ensurePaymentLink(requestServiceDeps(provider), id, type));
  } catch (err) { return sendError(res, err, provider); }
});

// POST /reservations/:id/payment-emails — host action « Envoyer la demande d'acompte ». Creates/reuses
// the link AND emails the matching `<type>_request` template to the guest with the link injected.
const sendPaymentRequestEmail = withProvider(async (req, res, provider) => {
  const id = Number(req.params.id);
  // specs/payments/deposit-blocks-the-dates.md rule 10 — an omitted type is resolved from the record by the
  // service (acompte when there is one, full payment otherwise); it is no longer assumed to be a deposit.
  const type = req.body && req.body.type ? String(req.body.type) : null;
  try {
    // specs/payments/direct-installments.md rule 20 — « Envoyer la demande » on an installment of the fiche.
    if (type === 'installment') {
      const installmentId = Number(req.body.installmentId);
      if (!Number.isInteger(installmentId)) return res.status(400).json({ error: 'INVALID_INSTALLMENT', message: 'Échéance manquante.' });
      const sent = await paymentRequestService.sendInstallmentRequest(requestServiceDeps(provider), id, installmentId);
      return res.status(sent.httpStatus).json(sent.body);
    }
    const { httpStatus, body } = await paymentRequestService.sendPaymentRequest(requestServiceDeps(provider), id, type);
    return res.status(httpStatus).json(body);
  } catch (err) { return sendError(res, err, provider); }
});

// Programmatic « send the balance request » (create/reuse the balance Qonto link + email the
// balance_request template) — used by the daily balance cron and reusable by any ops trigger.
// Returns the same { httpStatus, body } shape as sendPaymentRequest.
async function sendBalanceRequestFor(id) {
  const provider = paymentProviders.active();
  if (!provider) return NO_PROVIDER_RESULT;
  return paymentRequestService.sendPaymentRequest(requestServiceDeps(provider), Number(id), 'balance');
}

// Same, for the acompte — fired automatically when a direct reservation is created
// (specs/payments/payment-schedule-and-cancellation.md §3.7 rule 36), and reusable by the dashboard's
// « Relancer » action.
async function sendDepositRequestFor(id) {
  const provider = paymentProviders.active();
  if (!provider) return NO_PROVIDER_RESULT;
  return paymentRequestService.sendPaymentRequest(requestServiceDeps(provider), Number(id), 'deposit');
}

// Every payment link of a reservation/devis (newest first) — the status the UI renders. Stored data:
// readable with the provider disconnected, when the links waiting for deactivation matter most.
const listReservationPaymentLinks = (req, res) => res.json({
  links: paymentLinksModel.listForStay(Number(req.params.id)).map((link) => ({
    ...link,
    remoteCancelPending: Boolean(link.remoteCancelPendingAt),
  })),
});

// Manual "poll now" trigger (specs/payments/online-payments-qonto.md §7 manual test). Runs the same pass the
// cron runs: detect paid links → mark paid → convert devis / flag deposit. Returns a summary.
// A human asked, so the per-link cadence is bypassed (specs/payments/payment-polling-fair-use.md rule 10).
const pollPaymentsNow = withProvider(async (req, res, provider) => {
  try {
    return res.json(await runPaymentPoll({ ...buildPaymentEffectDeps(), provider, force: true }));
  } catch (err) { return sendError(res, err, provider); }
});

// POST /links/:id/withdraw — « Retirer le lien » (specs/payments/payment-link-lifecycle.md rule 42). The declared provider:
// the service asks it only while it is connected, and a deactivation it cannot do leaves the marker for the poll.
const withdrawLink = async (req, res) => {
  const provider = paymentProviders.declared();
  try {
    return res.json(await withdrawPaymentLink(Number(req.params.id), {
      database,
      paymentLinksModel,
      provider,
      bookPaid: (link, payment) => require('../utils/paymentPollRunner').processPaidLink({
        ...buildPaymentEffectDeps(), database, paymentLinksModel, link, paidPayment: payment,
      }),
    }));
  } catch (err) { return sendError(res, err, provider); }
};

// POST /links/:id/settle — a payment received on a link withdrawn by hand, after its withdrawal
// (specs/payments/payment-link-lifecycle.md rule 56): `refunded`, or `stay` (booked as the stay's money, the late-booking path).
const settleLink = async (req, res) => {
  try {
    return res.json(await settleWithdrawnPayment(Number(req.params.id), {
      database,
      paymentLinksModel,
      outcome: asText(req.body && req.body.outcome),
      bookPaid: (link, payment) => require('../utils/paymentPollRunner').bookLateWithdrawnPaid({
        ...buildPaymentEffectDeps(), database, paymentLinksModel, link, pay: payment,
      }),
    }));
  } catch (err) { return sendError(res, err, null); }
};

// A link minted for an e-mail sent from the e-mail dialog or the « à valider » queue. Throws the service's
// `{ httpStatus, error, message }`; without a provider, a 409; a provider failure, a 502 that names it.
async function withProviderLink(mint) {
  const provider = paymentProviders.active();
  if (!provider) throw { httpStatus: 409, ...paymentProviders.NO_PROVIDER };
  try {
    return await mint(requestServiceDeps(provider));
  } catch (err) {
    if (err && err.httpStatus) throw err;
    throw { httpStatus: 502, error: provider.errorCode, message: `Erreur de l'API ${provider.label} : à réessayer, détail dans les journaux.` };
  }
}

// The link of one installment, for its request email (specs/payments/direct-installments.md rule 19).
const ensureInstallmentLinkFor = (id, installmentId) => withProviderLink((deps) => paymentRequestService.ensureInstallmentLink(deps, Number(id), Number(installmentId)));

// The stay's link of a type, for a request or the acompte reminder sent by hand (specs/payments/payment-link-lifecycle.md rules 26, 35).
const ensurePaymentLinkFor = (id, type) => withProviderLink((deps) => paymentRequestService.ensurePaymentLink(deps, Number(id), type));

// specs/guest-app/guest-app.md rule 35 — the link of a basket (a guest order) on a stay, at the stay's VAT rate, back to
// `redirectUrl` once paid.
const ensureBasketLinkFor = (id, basket, { redirectUrl = null } = {}) => withProviderLink((deps) => paymentRequestService.ensurePaymentLink({
  ...deps,
  vatRateFor: (stayId) => vatRegime.forRow(database, { id: stayId }).rate,
  ...(redirectUrl ? { redirectUrl } : {}),
  origin: 'basket',
}, Number(id), 'complement', { basket }));

// SDK 2.33.0 — the link of a plugin's basket with no stay (`ctx.paymentBasket`'s paid effect, `reservationId` null): the exact amount, back to `redirectUrl` once paid.
const ensureSaleLinkFor = (sale, { redirectUrl = null } = {}) => withProviderLink((deps) => paymentRequestService.ensureSaleLink({
  ...deps,
  ...(redirectUrl ? { redirectUrl } : {}),
  origin: 'basket',
}, sale));

module.exports = {
  createReservationPaymentLink, listReservationPaymentLinks, sendPaymentRequestEmail, pollPaymentsNow,
  sendBalanceRequestFor, sendDepositRequestFor, ensureInstallmentLinkFor, ensurePaymentLinkFor, ensureBasketLinkFor, ensureSaleLinkFor, withdrawLink, settleLink,
};

// The two money resolvers, with their quote source injectable (specs/payments/payment-link-quote-parity.md §7):
// a test drives them on an in-memory devis instead of the production database.
module.exports.__test = { onSaleLines, sendError, requestServiceDeps, runDevisEngineQuote, resolveAmountCents, resolveVatComponents, storedReservationComponents, resolveInstallmentComponents };
