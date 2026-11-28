/**
 * The quote e-mail of a website request (specs/emails/site-quote-email.md): the devis PDF, the payment link the site's
 * « Payer » would give, and the context of the `site_quote` template. Core, not plugin: the operator's « Emails à envoyer »
 * sends it by hand when the template is `manual`, and that path must not depend on the website plugin being loaded.
 * The plugin only decides WHEN (utils never schedules).
 *
 *   ineligibleReason({ row, client, todayIso })   why the mail must not leave (rule 5), else null
 *   pdfOf(devisId)                                { filename, content, contentType } — the app's own PDF (rule 11)
 *   resolveLink(devisId)                          { url, expiresAt, amountCents, type } or null — never throws (rule 14c)
 *   canMint(devisId)                              the type a send would mint ('deposit' | 'full'), or null
 *   contextExtras({ devisId, lang, link, placeholder })   { vars, flags } added to the template context (rules 13-14e)
 *   deliver(devisId, deps)                        link + PDF + send, as the auto mode does (rule 8)
 *   dispatch(devisId, deps)                       what the end of the window does for this devis: send, queue or drop (rules 5, 8, 20)
 *   pruneQueue()                                  drops the queued quotes of devis that were converted or expired (rule 5)
 */

const { isDevisExpired } = require('./devisValidity');
const { normaliseLang } = require('./emailTemplateLanguage');
const { formatMomentLong } = require('./dateFr');

const STABLE_KEY = 'site_quote';

// The open states of a devis a visitor can still act on: a converted one is a stay now (rule 5).
function ineligibleReason({ row, client, todayIso }) {
  if (!row || row.kind !== 'devis') return 'missing';
  if (row.requestOrigin !== 'public') return 'not-public';
  if (row.convertedReservationId || row.devisStatus === 'converted') return 'converted';
  // Rule 5 — the operator already handled it (sent or accepted it by hand): the visitor is no longer waiting for this mail.
  if (row.devisStatus === 'sent' || row.devisStatus === 'accepted') return 'handled';
  if (isDevisExpired(row.validUntil, todayIso)) return 'expired';
  if (!client || !String(client.email || '').trim()) return 'no-email';
  return null;
}

const database = () => require('../database');

function loadRow(devisId) {
  return database().prepare('SELECT * FROM reservations WHERE id = ?').get(Number(devisId)) || null;
}

function loadClient(row) {
  return row && row.clientId ? database().prepare('SELECT * FROM clients WHERE id = ?').get(row.clientId) : null;
}

// The language the mail is written in: the client's, as every guest mail (email-client-language-and-fiche-polish.md rule 2).
function langOf(devisId) {
  const row = loadRow(devisId);
  const client = loadClient(row);
  return normaliseLang((client && client.emailLanguage) || (row && row.emailLanguage));
}

/** Rule 11 — the PDF « Télécharger le PDF » gives for this devis right now (same loader as GET /api/devis/:id/pdf). */
async function pdfOf(devisId) {
  const devisModel = require('../models/devisModel');
  const full = devisModel.findById(devisId);
  if (!full) return null;
  const { generateDevisPdf } = require('./devisPdf');
  const content = await generateDevisPdf(full, require('../models/settingsModel').read(), devisModel.recomputeQuote(devisId));
  const english = String(full.pdfLanguage || 'fr').toLowerCase() === 'en';
  return { filename: `${english ? 'Quote' : 'Devis'}-${full.devisNumber}.pdf`, content, contentType: 'application/pdf' };
}

// The plan of the site's « Payer » for this devis, or null when no link can be had right now: no provider, a stay that can
// no longer be paid, or a quote the prepaid money already covers (that one is confirmed on the site, never by a mail).
function planOf(row) {
  const paymentProviders = require('./paymentProviders');
  const provider = paymentProviders.declared();
  if (!provider || !row || row.kind !== 'devis') return null;
  const pay = require('./publicDevisPaymentLink');
  if (pay.payRefusal(row)) return null;
  const plan = pay.planFor(row);
  return plan.covered ? null : { plan, provider, pay };
}

/** The type of link a send would mint now — 'deposit' or 'full' — or null. Mints nothing (rule 14f, manual mode). */
function canMint(devisId) {
  const found = planOf(loadRow(devisId));
  return found ? found.plan.linkType : null;
}

/**
 * Rules 14, 14b, 14c — the link the site's « Payer » would give, reused while it has 24 h left, else minted for 36 h.
 * A refusal or a provider that does not answer is no reason to hold the quote back: null, and the mail says so.
 */
async function resolveLink(devisId) {
  const row = loadRow(devisId);
  const found = planOf(row);
  if (!found) return null;
  const { plan, provider, pay } = found;
  try {
    await pay.retireOtherPublicLink(row.id, plan.linkType, provider);
    const link = await pay.ensureLink({ row, plan, provider, redirectUrl: pay.returnUrlFor('/') });
    // Rule 14d — a link this mail created is no sign that the visitor acted; one the visitor opened on the site (reused) stays theirs.
    if (!link.reused) database().prepare("UPDATE payment_links SET origin = 'site-quote-mail' WHERE id = ?").run(link.id);
    return { url: link.url, expiresAt: link.expiresAt, amountCents: link.amountCents, type: plan.linkType };
  } catch (err) {
    console.warn(`[site-quote] no payment link for devis ${row.id}:`, (err && (err.message || err.error)) || err);
    return null;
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
  return Boolean(row && row.kind === 'devis' && require('./publicDevisPaymentLink').planFor(row).covered);
}

function contextExtras({ devisId, lang, link = null, placeholder = null, isUpdate = null }) {
  const shown = link || placeholder;
  const type = shown ? shown.type : null;
  const until = link ? formatMomentLong(link.expiresAt, lang) : (placeholder ? placeholder.validUntil : '');
  return {
    vars: {
      paymentLink: shown ? (link ? link.url : placeholder.url) : '',
      paymentLinkValidUntil: shown ? until : '',
    },
    flags: {
      hasPaymentLink: Boolean(shown),
      hasPaymentLinkValidUntil: Boolean(shown && until),
      hasDepositLink: type === 'deposit',
      hasFullLink: type === 'full',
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
    settingsModel: require('../models/settingsModel'),
    emailServiceFactory: require('./emailService').createEmailService,
  };
}

/**
 * The auto mode's send: the link first (so a failure to mint never blocks the quote), the PDF, then the template.
 * → the sender's `{ sent, reason?, emailLogId? }`; never throws on a missing PDF (the reason says so).
 */
async function deliver(devisId, deps = defaultDeps()) {
  const { sendReservationTemplateEmail } = require('./reservationEmailSender');
  const template = deps.templatesModel.findByStableKey(STABLE_KEY);
  const { englishMissing, ENGLISH_VERSION_MISSING } = require('./emailTemplateLanguage');
  if (template && englishMissing(template, langOf(devisId))) {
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
  const link = await resolveLink(devisId);
  const extraContext = contextExtras({
    devisId, lang: langOf(devisId), link, isUpdate: alreadySent(devisId, deps),
  });
  return sendReservationTemplateEmail({
    ...deps, reservationId: Number(devisId), stableKey: STABLE_KEY, extraContext, attachments: [pdf],
  });
}

// What a send that did not leave says about the next try: these never heal by themselves, so the entry is dropped (rule 20: a
// missing English text is logged and no mail goes, email-language-fr-en.md rule 9).
const PERMANENT = new Set(['no-template', 'no-email', 'no-reservation', 'ENGLISH_VERSION_MISSING']);

/**
 * Rules 5, 8, 20 — at the end of the window: nothing for a devis that is no longer open or whose template is off; the
 * « Emails à envoyer » queue when the template is `manual`; the mail itself when it is `auto`. The link and the PDF are made
 * only by the send (rule 14f).
 * → { outcome: 'sent' | 'queued' | 'dropped' | 'retry', reason? }
 */
async function dispatch(devisId, deps = defaultDeps()) {
  const { stableKeyAutoSends } = require('./autoSendPolicy');
  const queueModel = deps.queueModel || require('../models/emailManualQueueModel');
  const template = deps.templatesModel.findByStableKey(STABLE_KEY);
  const row = loadRow(devisId);
  let closed = ineligibleReason({ row, client: loadClient(row), todayIso: require('./reservationHelpers').getTodayIsoDate() });
  // Rule 5 — dates that can no longer be booked: no mail, and no link to mint for them.
  if (!closed && require('./publicDevisPaymentLink').payRefusal(row)) closed = 'dates-unavailable';
  if (closed || !template || !template.enabled) {
    if (template) queueModel.remove(template.id, Number(devisId));
    return { outcome: 'dropped', reason: closed || 'disabled' };
  }
  if (!stableKeyAutoSends(deps.templatesModel, STABLE_KEY)) {
    queueModel.add(template.id, Number(devisId));
    return { outcome: 'queued' };
  }
  if (!deps.settingsModel.smtpConfigured()) return { outcome: 'retry', reason: 'EMAIL_NOT_CONFIGURED' };
  const result = await deliver(devisId, deps);
  if (result.sent) return { outcome: 'sent' };
  return { outcome: PERMANENT.has(result.reason) ? 'dropped' : 'retry', reason: result.reason };
}

// A queued quote waits on its devis: once converted, deleted (the foreign key) or expired, its row goes (rule 5, last edge case).
function pruneQueue(deps = {}) {
  const templatesModel = deps.templatesModel || require('../models/emailTemplatesModel');
  const template = templatesModel.findByStableKey(STABLE_KEY);
  if (!template) return 0;
  const db = database();
  const gone = db.prepare(`
    DELETE FROM email_manual_queue WHERE templateId = ? AND reservationId IN (
      SELECT id FROM reservations WHERE kind = 'devis'
         AND (convertedReservationId IS NOT NULL OR validUntil IS NULL OR date(validUntil) < date(?)
              OR COALESCE(devisStatus, 'draft') IN ('sent', 'accepted')))
  `).run(template.id, require('./reservationHelpers').getTodayIsoDate()).changes;
  // Rule 5 — a queued quote whose dates can no longer be booked leaves the queue too.
  const { payRefusal } = require('./publicDevisPaymentLink');
  const remove = db.prepare('DELETE FROM email_manual_queue WHERE templateId = ? AND reservationId = ?');
  const queued = db.prepare("SELECT r.* FROM email_manual_queue q JOIN reservations r ON r.id = q.reservationId WHERE q.templateId = ? AND r.kind = 'devis'").all(template.id);
  return gone + queued.filter((row) => payRefusal(row) && remove.run(template.id, row.id).changes).length;
}

module.exports = {
  STABLE_KEY, ineligibleReason, loadRow, loadClient, langOf, pdfOf, canMint, resolveLink, alreadySent, contextExtras, deliver, defaultDeps, dispatch, pruneQueue,
};
