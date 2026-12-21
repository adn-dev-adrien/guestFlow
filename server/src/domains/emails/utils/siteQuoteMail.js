/**
 * The quote e-mail of a website request (specs/emails/site-quote-email.md): the devis PDF, the payment link the site's
 * « Payer » would give, and the context of the `site_quote` template. Core, not plugin: the operator's « E-mails à envoyer »
 * sends it by hand when the template is `manual`, and that path must not depend on the website plugin being loaded.
 * The plugin only decides WHEN (utils never schedules).
 *
 *   ineligibleReason({ row, client, todayIso })   why the mail must not leave (rule 5), else null
 *   siteQuoteRefusal(row, client, todayIso, opts)  the one refusal of preview, manual send and automatic dispatch (rule 5)
 *   textCarriesLink(body, stayLinks, placeholders)   whether the text actually sent holds the link (rule 14f)
 *   pdfOf(devisId)                                { filename, content, contentType } — the app's own PDF (rule 11)
 *   resolveLink(devisId)                          { url, expiresAt, amountCents, type } or null — never throws (rule 14c)
 *   retireMismatchedLinks(devisId)               retires every open deposit / full link that charges other than the site's « Payer » would now (rule 14d)
 *   canMint(devisId)                              the type a send would mint ('deposit' | 'full'), or null
 *   contextExtras({ devisId, lang, link, placeholder })   { vars, flags } added to the template context (rules 13-14e)
 *   deliver(devisId, deps)                        link + PDF + send, as the auto mode does (rule 8)
 *   dispatch(devisId, deps)                       what the end of the window does for this devis: send, queue or drop (rules 5, 8, 20, 23)
 *   pruneQueue()                                  drops the queued quotes of devis that were converted or expired (rule 5)
 */

const siteQuoteMailModel = require('../models/siteQuoteMailModel');
const siteQuoteLinksModel = require('../../payments/models/siteQuoteLinksModel');
const { isDevisExpired } = require('../../pricing/utils/devisValidity');
const { normaliseLang } = require('../../../shared/emailTemplateLanguage');
const { formatMomentLong } = require('../../../shared/dateFr');
const { emailAmount } = require('../../../shared/emailMoney');

const STABLE_KEY = 'site_quote';

// The open states of a devis a visitor can still act on: a converted one is a stay now (rule 5).
// `manual`: the operator sends it from the fiche (devis-send-by-email rules 12-13): a devis typed in the app, or already sent, is theirs to mail.
function ineligibleReason({ row, client, todayIso, manual = false }) {
  if (!row) return 'missing';
  if (row.kind !== 'devis') return 'not-devis';
  if (!manual && row.requestOrigin !== 'public') return 'not-public';
  if (row.convertedReservationId || row.devisStatus === 'converted') return 'converted';
  // Rule 5 — the operator already handled it (sent or accepted it by hand): the visitor is no longer waiting for this mail.
  if (!manual && (row.devisStatus === 'sent' || row.devisStatus === 'accepted')) return 'handled';
  if (isDevisExpired(row.validUntil, todayIso)) return 'expired';
  if (!client || !String(client.email || '').trim()) return 'no-email';
  return null;
}

// Rule 5 — what the operator reads when the mail cannot leave (preview and send), by the reason `ineligibleReason` gives.
const REFUSAL_MESSAGES = {
  missing: 'Ce devis n\'existe plus.',
  'not-devis': 'Ce mail ne part que pour un devis du site.',
  'not-public': 'Ce devis ne vient pas du site.',
  converted: 'Ce devis est devenu une réservation : le mail n\'est pas envoyé.',
  handled: 'Ce devis a déjà été envoyé ou accepté : le mail n\'est pas envoyé.',
  expired: 'Ce devis est périmé : le mail n\'est pas envoyé.',
  'dates-unavailable': 'Ces dates ne sont plus disponibles : le mail n\'est pas envoyé.',
  'no-email': 'Ce client n\'a pas d\'adresse e-mail : le mail n\'est pas envoyé.',
};

/**
 * Rule 5 — the ONE judgement of preview, manual send and automatic dispatch: the reasons of `ineligibleReason`, plus nights
 * another stay took. `needsAddress` is the automatic mode's (the manual send lets the operator type an address).
 * → { reason, httpStatus: 409, error: 'SITE_QUOTE_CLOSED', message } or null.
 */
function siteQuoteRefusal(row, client, todayIso, { needsAddress = false, manual = false } = {}) {
  let reason = ineligibleReason({ row, client, todayIso, manual });
  if (reason === 'no-email' && !needsAddress) reason = null;
  // A send by hand grants the stay-rule exceptions (devis-send-by-email rule 10): only availability is judged.
  const pay = require('../../payments/utils/publicDevisPaymentLink');
  if (!reason && (manual ? pay.availabilityRefusal(row) : pay.payRefusal(row))) reason = 'dates-unavailable';
  return reason ? { reason, httpStatus: 409, error: 'SITE_QUOTE_CLOSED', message: REFUSAL_MESSAGES[reason] } : null;
}

// The renderer's own reading of a variable (`{{ paymentLink }}` counts as `{{paymentLink}}`).
const LINK_VARIABLE_RE = /\{\{\s*paymentLink\s*\}\}/;

/** Rule 14f — the text that leaves holds the link: its variable, the preview's placeholder, or a link of the stay already written in. */
function textCarriesLink(body, stayLinks = [], placeholders = []) {
  const text = String(body == null ? '' : body);
  return LINK_VARIABLE_RE.test(text) || placeholders.some((p) => text.includes(p)) || stayLinks.some((l) => l.url && text.includes(l.url));
}

const database = () => require('../../../database');

function loadRow(devisId) {
  return siteQuoteMailModel.devisRow(database(), devisId) || null;
}

function loadClient(row) {
  return row && row.clientId ? siteQuoteMailModel.clientRow(database(), row.clientId) : null;
}

// Rule 12 — the language the mail is written in is the one of the request, as the PDF it carries (the devis's `pdfLanguage`);
// the client's language only when the devis states none. Nothing is stored, so a client's own language is never rewritten.
function languageOf(row, client) {
  return normaliseLang((row && row.pdfLanguage) || (client && client.emailLanguage) || (row && row.emailLanguage));
}

function langOf(devisId) {
  const row = loadRow(devisId);
  return languageOf(row, loadClient(row));
}

/**
 * Rule 11 — the PDF « Télécharger le PDF » gives for this devis right now (same loader as GET /api/devis/:id/pdf). It records nothing: the offer the
 * guest holds is frozen by `recordSent` once the mail was accepted (quote-full-or-installments rule 16), never by a send that may fail.
 */
async function pdfOf(devisId) {
  const devisPort = require('../ports/devis');
  const full = devisPort.findDevisById(devisId);
  if (!full) return null;
  const content = await devisPort.generateDevisPdf(full, require('../../settings/models/settingsModel').read(), devisPort.recomputeQuote(devisId));
  const english = String(full.pdfLanguage || 'fr').toLowerCase() === 'en';
  return { filename: `${english ? 'Quote' : 'Devis'}-${full.devisNumber}.pdf`, content, contentType: 'application/pdf' };
}

/** Rule 16 — the mail left: the offer it printed is the one the guest now holds. */
function recordSent(devisId) {
  return require('../ports/devis').recordOfferSnapshot(Number(devisId));
}

/** devis-send-by-email rule 11 — the operator's mail left: the devis is « Envoyé » (and its offer recorded). An accepted devis keeps its status. */
function markSent(devisId) {
  const row = loadRow(devisId);
  const accepted = Boolean(row && row.devisStatus === 'accepted');
  const done = require('../ports/devis').markSent(Number(devisId), accepted ? 'accepted' : 'sent');
  if (accepted) recordSent(devisId);
  return done;
}

// The plan of the site's « Payer » for this devis, or null when no link can be had right now: no provider, a stay that can
// no longer be paid, or a quote the prepaid money already covers (that one is confirmed on the site, never by a mail).
// A devis typed in the app (devis-send-by-email rules 8, 10): the link is the one the fiche's request asks for (acompte when the
// devis carries one), and the stay rules are not judged. A website devis keeps the website's plan; sent by hand (`manual`), its stay rules
// are not judged either: the operator's send is the exception they grant (rule 10).
function planOf(row, { manual = false } = {}) {
  const paymentProviders = require('../../payments/utils/paymentProviders');
  const provider = paymentProviders.declared();
  if (!provider || !row || row.kind !== 'devis') return null;
  const pay = require('../../payments/utils/publicDevisPaymentLink');
  const appTyped = row.requestOrigin !== 'public';
  if (appTyped || manual ? pay.availabilityRefusal(row) : pay.payRefusal(row)) return null;
  const plan = pay.planOfRow(row);
  return plan.covered ? null : { plan, provider, pay };
}

/** The type of link a send would mint now — 'deposit' or 'full' — or null. Mints nothing (rule 14f, manual mode). */
function canMint(devisId, opts) {
  const found = planOf(loadRow(devisId), opts);
  return found ? found.plan.linkType : null;
}

/** Rule 17 of quote-full-or-installments — can a « Payer l'acompte » link (installment 1 of the offer) be had now? Mints nothing. */
function canMintInstallmentDeposit(devisId, opts) {
  const row = loadRow(devisId);
  if (!planOf(row, opts)) return false;
  return Boolean(require('../../pricing/utils/quoteInstallmentDeposit').installmentDepositOf(database(), Number(devisId)));
}

// Rule 17 — the « Payer l'acompte » link, minted or reused; a refusal or a provider that does not answer leaves the mail with the transfer block only (never throws).
async function resolveInstallmentDepositLink(row, provider, pay) {
  try {
    if (!require('../../pricing/utils/quoteInstallmentDeposit').installmentDepositOf(database(), row.id)) return null;
    const link = await pay.ensureInstallmentDepositLink({ row, provider, redirectUrl: pay.returnUrlFor('/') });
    if (!link.reused) siteQuoteLinksModel.markOrigin(database(), link.id);
    return { url: link.url, expiresAt: link.expiresAt, amountCents: link.amountCents, type: 'installment-deposit' };
  } catch (err) {
    console.warn(`[site-quote] no installment link for devis ${row.id}:`, (err && (err.message || err.error)) || err);
    return null;
  }
}

/**
 * Rules 14, 14b, 14c — the link the site's « Payer » would give, reused while it has 24 h left, else minted for 36 h.
 * A refusal or a provider that does not answer is no reason to hold the quote back: null, and the mail says so.
 */
async function resolveLink(devisId, opts) {
  const row = loadRow(devisId);
  const found = planOf(row, opts);
  if (!found) return null;
  const { plan, provider, pay } = found;
  try {
    await pay.retireOtherPublicLink(row.id, plan.linkType, provider);
    const link = await pay.ensureLink({ row, plan, provider, redirectUrl: pay.returnUrlFor('/') });
    // Rule 14d — a link this mail created is no sign that the visitor acted; one the visitor opened on the site (reused) stays theirs.
    if (!link.reused) siteQuoteLinksModel.markOrigin(database(), link.id);
    const installmentDeposit = await resolveInstallmentDepositLink(row, provider, pay);
    return { url: link.url, expiresAt: link.expiresAt, amountCents: link.amountCents, type: plan.linkType, installmentDeposit };
  } catch (err) {
    console.warn(`[site-quote] no payment link for devis ${row.id}:`, (err && (err.message || err.error)) || err);
    return null;
  }
}

/**
 * Rule 14d — the open public link of a devis is judged by what the site's « Payer » would charge now (`amountCentsFor`: the
 * bucket minus the prepaid money held), so a voucher added by an in-place request, which moves no devis amount, still withdraws
 * the link the mail sent at the un-reduced price, and a link already at that amount stays. The retirement is the model's own
 * (local at once, remote cancel marked, a link paid meanwhile booked by the poll). Resolves the ids retired; never throws.
 */
async function retireMismatchedLinks(devisId) {
  try {
    const row = loadRow(devisId);
    if (!row || row.kind !== 'devis') return [];
    const pay = require('../../payments/utils/publicDevisPaymentLink');
    const open = siteQuoteLinksModel.openLinksOf(require('../../../database'), row.id);
    const offer = require('../../pricing/utils/quoteInstallmentDeposit').installmentDepositOf(database(), row.id);
    // Rule 17 — the Acompte link follows the offer: no offer left, or another amount, and it is withdrawn like a stale full link.
    const staleDeposit = open.filter((l) => l.type === 'installment-deposit' && (!offer || Number(l.amountCents) !== offer.amountCents));
    return require('../ports/devis').retireLinks(row.id, [...pay.mismatchedPublicLinks(row, open), ...staleDeposit]).map((l) => l.id);
  } catch (err) {
    console.warn(`[site-quote] links of devis ${devisId} not retired:`, (err && (err.error || err.message)) || err);
    return [];
  }
}

/** True once a `site_quote` left for this devis: the next one is « Votre devis mis à jour » (rule 4). */
function alreadySent(devisId, { templatesModel, logModel } = {}) {
  const templates = templatesModel || require('../models/emailTemplatesModel');
  const log = logModel || require('../models/emailLogModel');
  const template = templates.findByStableKey(STABLE_KEY);
  return Boolean(template && log.existsFor(template.id, Number(devisId), ['sent']));
}

/**
 * What the template needs beyond the reservation's own context. `link` is the one resolved for a send; `placeholder`
 * ({ url, validUntil, type }) stands for a link only the send will create (a preview, rule 14f).
 */
// Rule 14c — prepaid money (a voucher) that already covers what the site asks: the site confirms that quote itself, so the mail
// promises no link and asks for no reply.
function coveredByPrepaid(devisId) {
  const row = loadRow(devisId);
  return Boolean(row && row.kind === 'devis' && require('../../payments/utils/publicDevisPaymentLink').planOfRow(row).covered);
}

// What the link the mail shows charges, in euros: the minted one's, else what the send would mint (a preview's placeholder).
function shownAmount(devisId, link, placeholder, opts) {
  if (link && link.amountCents != null) return Number(link.amountCents) / 100;
  if (!placeholder) return null;
  const row = loadRow(devisId);
  const found = planOf(row, opts);
  return found ? found.pay.amountCentsFor(row, found.plan) / 100 : null;
}

function contextExtras({ devisId, lang, link = null, placeholder = null, isUpdate = null, manual = false }) {
  const shown = link || placeholder;
  const type = shown ? shown.type : null;
  const until = link ? formatMomentLong(link.expiresAt, lang) : (placeholder ? placeholder.validUntil : '');
  // Rule 14g — the amount of the link is written beside it: the recap's total leaves the tourist tax out where the link may not.
  const amount = shown ? shownAmount(devisId, link, placeholder, { manual }) : null;
  // Rules 12, 17 — the quote's two choices: the full link and the « Payer l'acompte » link of the three installments. With both, the single-link sentence
  // (« Pour confirmer, réglez votre séjour en ligne… ») gives way to the choices block, which carries the same link.
  const depositLink = shown && shown.installmentDeposit ? shown.installmentDeposit : null;
  const twoChoices = Boolean(depositLink) && type === 'full';
  return {
    vars: {
      paymentLink: shown ? (link ? link.url : placeholder.url) : '',
      paymentLinkValidUntil: shown ? until : '',
      paymentLinkAmount: amount == null ? '' : emailAmount(amount, lang),
      fullPaymentLink: twoChoices ? (link ? link.url : placeholder.url) : '',
      depositInstallmentLink: depositLink ? depositLink.url : '',
    },
    flags: {
      hasPaymentLink: Boolean(shown),
      hasPaymentLinkValidUntil: Boolean(shown && until && !twoChoices),
      hasDepositLink: type === 'deposit',
      hasFullLink: type === 'full' && !twoChoices,
      hasFullPaymentLink: twoChoices,
      hasDepositInstallmentLink: Boolean(depositLink),
      asksToReply: !shown && !coveredByPrepaid(devisId),
      isQuoteUpdate: isUpdate === null ? alreadySent(devisId) : Boolean(isUpdate),
    },
  };
}

function defaultDeps() {
  return {
    database: database(),
    templatesModel: require('../models/emailTemplatesModel'),
    logModel: require('../models/emailLogModel'),
    settingsModel: require('../../settings/models/settingsModel'),
    emailServiceFactory: require('../../settings/utils/emailService').createEmailService,
  };
}

/**
 * The auto mode's send: the link first (so a failure to mint never blocks the quote), the PDF, then the template.
 * A link is minted only when the text that leaves carries it (rule 14f).
 * → the sender's `{ sent, reason?, emailLogId? }`; never throws on a missing PDF (the reason says so).
 */
async function deliver(devisId, deps = defaultDeps()) {
  const { sendReservationTemplateEmail } = require('../../reservations/utils/reservationEmailSender');
  const template = deps.templatesModel.findByStableKey(STABLE_KEY);
  const { englishMissing, ENGLISH_VERSION_MISSING, pickTemplateSide } = require('../../../shared/emailTemplateLanguage');
  const lang = langOf(devisId);
  if (template && englishMissing(template, lang)) {
    // Before any link is minted for a mail that cannot leave (email-language-fr-en.md rule 9).
    const client = loadClient(loadRow(devisId));
    deps.logModel.insert({
      templateId: template.id, reservationId: Number(devisId), status: 'failed', errorMessage: ENGLISH_VERSION_MISSING,
      renderedSubject: template.subject || '', renderedBody: '', recipientEmail: String((client && client.email) || ''), occurrenceKey: '',
    });
    return { sent: false, reason: ENGLISH_VERSION_MISSING };
  }
  const pdf = await pdfOf(devisId);
  if (!pdf) return { sent: false, reason: 'no-reservation' };
  const link = template && !textCarriesLink(pickTemplateSide(template, lang).body) ? null : await resolveLink(devisId);
  const extraContext = contextExtras({
    devisId, lang, link, isUpdate: alreadySent(devisId, deps),
  });
  const result = await sendReservationTemplateEmail({
    ...deps, reservationId: Number(devisId), stableKey: STABLE_KEY, extraContext, attachments: [pdf], lang,
  });
  if (result && result.sent) recordSent(devisId);
  return result;
}

// Rule 23 — what the establishment's automatic quote mail sends to one address in 24 h: one, whatever the number of requests.
// A quote the operator sent from GuestFlow uses the address's allowance up too; a « marked as sent » row is no mail and does not.
const AUTO_MAILS_PER_ADDRESS_PER_DAY = 1;

function sentToAddressLastDay(deps, email) {
  const address = String(email || '').trim().toLowerCase();
  return siteQuoteMailModel.sentToAddressLastDay(deps.database, STABLE_KEY, address);
}

/**
 * Rules 5, 8, 20, 23 — at the end of the window: nothing for a devis that is no longer open or whose template is off; the
 * « E-mails à envoyer » queue when the template is `manual`; the mail itself when it is `auto`, ONCE per devis, at most one per
 * address in 24 h (the clock says when a later request of the address has superseded this one), and never retried: a delivery that fails is logged `failed` and given up (rule 23). The link and the PDF are
 * made only by the send (rule 14f).
 * → { outcome: 'sent' | 'queued' | 'dropped', reason? }
 */
async function dispatch(devisId, deps = defaultDeps(), { superseded = false } = {}) {
  const { stableKeyAutoSends } = require('./autoSendPolicy');
  const queueModel = deps.queueModel || require('../models/emailManualQueueModel');
  const template = deps.templatesModel.findByStableKey(STABLE_KEY);
  const row = loadRow(devisId);
  const client = loadClient(row);
  const refusal = siteQuoteRefusal(row, client, require('../../pricing/utils/reservationHelpers').getTodayIsoDate(), { needsAddress: true });
  if (refusal || !template || !template.enabled) {
    if (template) queueModel.remove(template.id, Number(devisId));
    return { outcome: 'dropped', reason: refusal ? refusal.reason : 'disabled' };
  }
  if (!stableKeyAutoSends(deps.templatesModel, STABLE_KEY)) {
    queueModel.add(template.id, Number(devisId));
    return { outcome: 'queued' };
  }
  const failed = (reason) => {
    deps.logModel.insert({
      templateId: template.id, reservationId: Number(devisId), status: 'failed', errorMessage: reason,
      renderedSubject: '', renderedBody: '', recipientEmail: String(client.email || '').trim(), occurrenceKey: '',
    });
    return { outcome: 'dropped', reason };
  };
  if (alreadySent(devisId, deps)) return { outcome: 'dropped', reason: 'already-sent' };
  // Rule 24 — a newer SENDABLE request of the same address has left: its automatic mail replaces this one, which is given up.
  if (superseded) return failed('SUPERSEDED');
  if (sentToAddressLastDay(deps, client.email) >= AUTO_MAILS_PER_ADDRESS_PER_DAY) return failed('RECIPIENT_CAP');
  if (!deps.settingsModel.smtpConfigured()) return failed('EMAIL_NOT_CONFIGURED');
  let result;
  try {
    result = await deliver(devisId, deps);
  } catch (err) {
    return failed(String((err && err.message) || 'unknown'));
  }
  return result.sent ? { outcome: 'sent' } : { outcome: 'dropped', reason: result.reason };
}

// Rule 24 — can this devis's quote mail still go out today? (not converted, not handled, not expired, dates bookable, an address.) A missing devis cannot.
function sendable(devisId, todayIso) {
  const row = loadRow(devisId);
  return Boolean(row) && !siteQuoteRefusal(row, loadClient(row), todayIso, { needsAddress: true });
}

// Rule 24 — does the site-quote template send by itself? In `manual` mode nothing waits for a newer request: every devis is queued at its own due time.
function autoSends(deps = defaultDeps()) {
  return require('./autoSendPolicy').stableKeyAutoSends(deps.templatesModel, STABLE_KEY);
}

// A queued quote waits on its devis: once converted, deleted (the foreign key) or expired, its row goes (rule 5, last edge case).
function pruneQueue(deps = {}) {
  const templatesModel = deps.templatesModel || require('../models/emailTemplatesModel');
  const template = templatesModel.findByStableKey(STABLE_KEY);
  if (!template) return 0;
  const db = database();
  const gone = siteQuoteMailModel.pruneGoneDevis(db, template.id, require('../../pricing/utils/reservationHelpers').getTodayIsoDate());
  // Rule 5 — a queued quote whose dates can no longer be booked leaves the queue too.
  const { payRefusal } = require('../../payments/utils/publicDevisPaymentLink');
  const remove = siteQuoteMailModel.removeFromQueueStatement(db);
  const queued = siteQuoteMailModel.queuedDevis(db, template.id);
  return gone + queued.filter((row) => payRefusal(row) && remove.run(template.id, row.id).changes).length;
}

module.exports = {
  STABLE_KEY, AUTO_MAILS_PER_ADDRESS_PER_DAY, ineligibleReason, siteQuoteRefusal, textCarriesLink, loadRow, loadClient, languageOf, langOf, pdfOf, recordSent, markSent, canMint, canMintInstallmentDeposit, resolveLink, retireMismatchedLinks, alreadySent, contextExtras, deliver, defaultDeps, dispatch, pruneQueue, sendable, autoSends,
};
