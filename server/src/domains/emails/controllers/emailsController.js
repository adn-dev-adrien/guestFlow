/**
 * Emails controller — orchestrates the preview / send / pending / acknowledge / history
 * flows (specs/emails/email-automation.md §4.1 + §4.3).
 *
 * Renders templates against the live reservation context, ships them via the existing
 * `emailService.send` SMTP path, and logs every attempt in `email_log`. Same SMTP
 * config as the admin "first connection" email — single `From:`, single transport.
 *
 * Error model:
 *   404 TEMPLATE_NOT_FOUND, RESERVATION_NOT_FOUND, CLIENT_NO_EMAIL
 *   409 EMAIL_NOT_CONFIGURED   ← SMTP host/from missing or password decrypt failed
 *   500 EMAIL_SEND_FAILED      ← nodemailer threw at send time
 */

const { scalarQuery } = require('../utils/bodyText');
const { todayIso: localTodayIso } = require('../../../shared/localDate');
const { entryDateMessage } = require('../../reservations/utils/stayDates');
const { closedDatesRefusal } = require('../../reservations/utils/closedStayDates');
const { unsettledWithdrawnRefusal } = require('../../payments/utils/withdrawnPayments');
const { platformStayRefusal } = require('../../calendar/utils/platformStayRefusal');
const { takenByOf } = require('../../reservations/utils/datesTaken');
const { sendFailureMessage } = require('../utils/sendFailure');
const { parisDateTimeLabel } = require('../../../shared/parisDateTime');
const { withComposedPropertyLabel } = require('../../reservations/utils/stayComposers');

const {
  normaliseLang, pickTemplateSide, englishMissing, ENGLISH_VERSION_MISSING, ENGLISH_VERSION_MISSING_MESSAGE, ENGLISH_VERSION_MISSING_ACTION,
} = require('../utils/emailTemplateLanguage');

// A stored failure reason as the history shows it: the known codes, else the transport's text read
// through sendFailureMessage (specs/emails/email-automation.md rule 15).
const FAILURE_CODES = {
  CLIENT_NO_EMAIL: 'Pas d’adresse email.',
  DATES_UNAVAILABLE: 'Relance refusée : dates prises par une autre réservation.',
  NO_TEMPLATE: 'Modèle manquant.',
  RECIPIENT_CAP: 'Non envoyé : un devis a déjà été envoyé à cette adresse dans les dernières 24 h.',
  SUPERSEDED: 'Non envoyé : une demande plus récente de cette adresse a remplacé celle-ci.',
  [ENGLISH_VERSION_MISSING]: ENGLISH_VERSION_MISSING_MESSAGE,
};
function failureLabel(stored) {
  const text = String(stored || '').trim();
  if (!text) return '';
  if (FAILURE_CODES[text]) return FAILURE_CODES[text];
  if (/[àâçéèêëîïôûùüÿœ]/i.test(text) && !/^[A-Z_]+$/.test(text)) return text;
  return sendFailureMessage({ message: text, code: /^[A-Z_]+$/.test(text) ? text : '' });
}
const { renderTemplate } = require('../utils/emailTemplateRenderer');
const { isValidEmailAddress } = require('../../clients/utils/emailAddress');
const { buildContext }   = require('../utils/emailContextBuilder');
const { emailContext: pluginEmailContext } = require('../../../plugins/sdk/eventBus');
const paymentProviders = require('../../payments/utils/paymentProviders');
const { loadReservationGraph } = require('../../reservations/utils/reservationEmailGraph');
const { refuseIfReadOnly } = require('../../reservations/utils/reservationReadOnly');
const {
  SEQUENCE_STABLE_KEYS, SEASON_STABLE_KEYS, stayDedupKey, seasonDedupKey, seasonKeyOf,
  __test: { addDays },
} = require('../utils/guestEmailSequence');
const { sequenceContextFor, nextSeasonDate } = require('../utils/sequenceRenderContext');
const { resolveEmailIdentity } = require('../utils/emailIdentity');
const { buildDraftPreview } = require('../utils/emailDraftPreview');
const { guestEmailMessage, guestEmailPreviewHtml } = require('../utils/guestEmailHtml');
const { stayCalendarPartFor } = require('../../reservations/utils/stayInvitation');
const { warmEmailLogos } = require('../utils/emailLogo');
const { displayNameOf } = require('../utils/emailTimeline');
const { validityOf, lapsesAtArrival } = require('../../payments/utils/paymentLinkLifecycle');
const { formatMomentLong } = require('../../../shared/dateFr');
const { balanceReceivedRefusal } = require('../../payments/utils/paymentsReceived');
const outsideStayMailLog = require('../utils/outsideStayMailLog');
const { OUTSIDE_STAY_TEMPLATE_KEYS } = require('../utils/outsideMailTemplates');

// specs/payments/payment-link-lifecycle.md rules 26, 35 — the templates whose link is resolved when they are sent
// (an open link reused while it has 24 h left, else a fresh one): the requests and the acompte reminder.
// `balance_reminder` never carries a link (rule 27).
const SEND_TIME_LINKS = Object.freeze({ deposit_request: 'deposit', balance_request: 'balance', full_request: 'full', deposit_reminder: 'deposit' });
// What a preview shows in place of a link that only the send will create (rule 26).
const LINK_AT_SEND = "(lien de paiement créé à l'envoi)";
const VALID_UNTIL_AT_SEND = "(36 h après l'envoi)";
// specs/payments/quote-full-or-installments.md rule 17 — the second link of the quote (« Payer l'acompte »), created at the send like the first.
const DEPOSIT_LINK_AT_SEND = "(lien de l'acompte créé à l'envoi)";
// The request templates print their link outside any condition: without a link they are not sent.
const LINK_REQUIRED = new Set(['deposit_request', 'balance_request', 'full_request']);
const APP_LINK_UNAVAILABLE = { error: 'LINK_REFUSED', message: 'Ce séjour n’a pas de lien Mon séjour : l’e-mail n’est pas envoyé.' };
const LINK_MISSING = { error: 'PAYMENT_LINK_MISSING', message: "Le lien de paiement manque dans le texte : l'e-mail n'est pas envoyé." };
const PLACEHOLDER_LEFT = { error: 'PAYMENT_LINK_PLACEHOLDER', message: "Lien de paiement indisponible : l'e-mail n'est pas envoyé." };
// Rule 35 — the acompte reminder of a stay whose nights another stay took is refused, and the guest told instead.
const REMINDER_ON_TAKEN_DATES = Object.freeze({ httpStatus: 409, error: 'DATES_UNAVAILABLE', message: 'Dates déjà prises par une autre réservation : relance non envoyée.' });
const DEPOSIT_REMINDER = 'deposit_reminder';
const BALANCE_RECEIVED = 'balance_received';

// specs/emails/site-quote-email.md rules 8, 11, 14f — the quote of a website request: sent by hand, it carries the devis PDF
// and a link resolved now (never minted by a preview or when it is queued). No link is no reason to hold it back (rule 14c).
const SITE_QUOTE_KEY = 'site_quote';
const NO_LINK_EDITED_TEXT = { error: 'PAYMENT_LINK_UNAVAILABLE', message: 'Le lien de paiement n\'a pas pu être créé et le texte a été modifié : le retirer du texte, ou rouvrir l\'e-mail pour reprendre le texte de base.' };

// specs/payments/direct-installments.md rules 19-21 — the request of one installment: it carries the plan in its
// variables and its own link, and is sent once per installment (the occurrence key).
const INSTALLMENT_STABLE_KEY = 'installment_request';
// specs/payments/quote-full-or-installments.md rules 24-28 — the two installment notices ride the same pipeline as the request: the installment they name, its link, its reference.
const INSTALLMENT_MAIL_KEYS = new Set([INSTALLMENT_STABLE_KEY, ...require('../utils/defaultEmailTemplatesRegistry').INSTALLMENT_NOTICE_KEYS]);

// `installmentRequests` (utils/installmentRequests.js) is what this controller knows of the plan:
//   available() → a payment provider can mint links;  resolve(reservationId, occurrenceKey) → the installment
//   to ask for ({ id, occurrenceKey, context, openLink }) or null;  ensureLink(reservationId, installmentId);
//   markRequested(installmentId).
// `paymentRequests` (utils/paymentRequests.js), the same for the stay's own links:
//   available() → a payment provider can mint links;  ensureLink(reservationId, type) → { url, expiresAt }.
function buildController({ database, templatesModel, logModel, settingsModel, emailServiceFactory, manualQueueModel, paymentLinksModel, ledger, preferences, installmentRequests = null, paymentRequests = null, testMailer = null, datesTakenNotice = null, now = () => new Date() }) {
  // specs/emails/guest-email-sequence.md rules 12-13bis — the ledger key a sequence email is sent under
  // from this controller. Null for every other template (payment emails keep their own rules).
  // A season email sent by hand counts for the season that just passed or is coming.
  function sequencePlanFor(template, graph) {
    if (!ledger || !template || !SEQUENCE_STABLE_KEYS.includes(template.stableKey)) return null;
    const stableKey = template.stableKey;
    const reservationId = Number(graph.reservation.id);
    const clientId = graph.client ? Number(graph.client.id) : null;
    if (!SEASON_STABLE_KEYS.includes(stableKey)) {
      return { stableKey, dedupKey: stayDedupKey(stableKey, reservationId), reservationId, clientId, seasonKey: null };
    }
    const today = localTodayIso();
    const sendDate = nextSeasonDate(stableKey, addDays(today, -60));
    const seasonKey = seasonKeyOf(stableKey, sendDate);
    return { stableKey, dedupKey: seasonDedupKey(stableKey, clientId, seasonKey), reservationId, clientId, seasonKey, sendDate };
  }

  // specs/emails/guest-email-texts-made-simple.md rule 44 — the history and the pending list name a template
  // the way every other page does (« Merci et avis », not « Séquence — J+1 merci et avis »).
  function withDisplayNames(rows) {
    const names = new Map(templatesModel.list().map((t) => [Number(t.id), displayNameOf(t)]));
    return rows.map((row) => (names.has(Number(row.templateId)) ? { ...row, templateName: names.get(Number(row.templateId)) } : row));
  }

  function readSettings() {
    return settingsModel.read();
  }

  function smtpConfigured() {
    if (typeof settingsModel.smtpConfigured === 'function') {
      return settingsModel.smtpConfigured();
    }
    const s = readSettings();
    return Boolean(String(s.smtpHost || '').trim()) && Boolean(resolveEmailIdentity(s).fromEmail);
  }

  function buildEmailService() {
    const smtp = settingsModel.decryptedSmtpSettings();
    return emailServiceFactory(smtp);
  }

  // Explicit override wins, else the CLIENT's language, else the reservation's, else French.
  function guestLangOf(graph, lang) {
    return normaliseLang(lang || graph.client?.emailLanguage || graph.reservation.emailLanguage);
  }

  // specs/emails/site-quote-email.md rule 12 — the quote of a website request is written in the language of the request, as
  // the PDF it carries; an explicit choice of the dialog still wins.
  function mailLangOf(template, graph, lang) {
    return template && template.stableKey === SITE_QUOTE_KEY && !lang
      ? require('../utils/siteQuoteMail').languageOf(graph.reservation, graph.client)
      : guestLangOf(graph, lang);
  }

  // specs/payments/payment-link-lifecycle.md rules 8, 26 — a stored open link is shown only when the send would reuse
  // it: 24 h left at least, and not lapsing at the arrival (rule 51). A link with no known end is never reused,
  // so never shown.
  function reusableLink(link) {
    if (!link || !link.url) return null;
    const validity = validityOf(link, now());
    return validity.reusable && !lapsesAtArrival(database, link, now()) ? { url: link.url, expiresAt: validity.expiresAt } : null;
  }

  // The link variables of a payment e-mail: the link it carries and its end (rule 36), the placeholder when
  // only the send will create it, nothing when no link can be had (the template's no-link branch).
  function linkVariables(link, mintable, lang) {
    if (link) return { url: link.url, validUntil: formatMomentLong(link.expiresAt, lang) };
    if (mintable) return { url: LINK_AT_SEND, validUntil: VALID_UNTIL_AT_SEND };
    return { url: '', validUntil: '' };
  }

  // Review of #897 — the e-mail dialog posts the RENDERED preview as `overrides`: its placeholders, or a link of
  // the stay it showed (lapsed meanwhile, or replaced), give way to the link resolved at the send and its end.
  function relink(text, link, stayLinks, lang) {
    if (text == null) return text;
    const end = formatMomentLong(link.expiresAt, lang);
    let out = String(text);
    for (const old of stayLinks) {
      if (!old.url || old.url === link.url || !out.includes(old.url)) continue;
      const oldEnd = formatMomentLong(old.expiresAt, lang);
      out = out.split(old.url).join(link.url);
      if (oldEnd) out = out.split(oldEnd).join(end);
    }
    return out.split(LINK_AT_SEND).join(link.url).split(VALID_UNTIL_AT_SEND).join(end);
  }

  // Rule 17 — the quote's « Payer l'acompte » link, in the dialog's text: the placeholder or the link of an earlier send gives way to the one resolved now.
  function relinkDeposit(text, deposit, stayLinks) {
    if (text == null || !deposit) return text;
    let out = String(text);
    for (const old of stayLinks) {
      if (old.type === 'installment-deposit' && old.url && old.url !== deposit.url) out = out.split(old.url).join(deposit.url);
    }
    return out.split(DEPOSIT_LINK_AT_SEND).join(deposit.url);
  }

  // An edited preview that lost its link (the no-link branch, or the operator deleted it) cannot carry the one
  // the send would mint: refused before the mint rather than mailed without it.
  function overrideCarriesLink(overrides, stayLinks) {
    const text = `${overrides.subject == null ? '' : overrides.subject}\n${overrides.body == null ? '' : overrides.body}`;
    if (overrides.subject == null && overrides.body == null) return true;
    return text.includes(LINK_AT_SEND) || text.includes('{{paymentLink}}') || stayLinks.some((l) => l.url && text.includes(l.url));
  }

  // specs/payments/payment-link-lifecycle.md rules 55-57 — a request or reminder that carries a link is refused, before any
  // mint, on a platform stay, on closed nights, or while a payment received on a withdrawn link waits. Rule 60 —
  // the preview reads the same answer, so the dialog says it before « Envoyer ».
  // Rule 35 — the acompte reminder is also refused on nights another stay took (after rules 55-57).
  function linkRefusal(reservationId, stableKey = null) {
    const refusal = platformStayRefusal(database, Number(reservationId))
      || closedDatesRefusal(database, Number(reservationId))
      || unsettledWithdrawnRefusal(database, Number(reservationId))
      || (stableKey === DEPOSIT_REMINDER && takenByOf(database, Number(reservationId)) ? REMINDER_ON_TAKEN_DATES : null);
    return refusal ? { httpStatus: refusal.httpStatus, error: refusal.error, message: refusal.message } : null;
  }

  // Rule 35 — the refused reminder leaves the hand queue, is traced once as refused, and asks for the guest notice
  // (rule 43), which leaves at most once per stay. The trace is a `failed` row (review of #912, m2): it never dedups
  // the queue, so once the nights are free again the reminder is proposed as before.
  function skipReminderOnTakenDates(template, reservationId) {
    if (manualQueueModel) manualQueueModel.remove(Number(template.id), Number(reservationId), '');
    if (!logModel.hasFailure(Number(template.id), Number(reservationId), REMINDER_ON_TAKEN_DATES.error)) {
      logModel.insert({
        templateId: Number(template.id), reservationId: Number(reservationId), status: 'failed',
        errorMessage: REMINDER_ON_TAKEN_DATES.error, renderedSubject: template.subject || '', renderedBody: '', recipientEmail: '', occurrenceKey: '',
      });
    }
    const notice = datesTakenNotice || require('../../reservations/utils/datesTakenNotice');
    Promise.resolve(notice.notifyDatesTaken(Number(reservationId))).catch((err) => console.warn('[dates-taken] notice after a refused reminder:', (err && err.message) || err));
  }

  // Rule 14f — the text that leaves (the dialog's, else the template's own for the language) asks for a link only when it holds
  // it (or its placeholder).
  function quoteTextCarriesLink(template, overrides, stayLinks, lang) {
    const body = overrides && overrides.body != null ? overrides.body : pickTemplateSide(template, lang).body;
    return require('../utils/siteQuoteMail').textCarriesLink(body, stayLinks, [LINK_AT_SEND]);
  }

  const hasPlaceholder = (text) => String(text || '').includes(LINK_AT_SEND) || String(text || '').includes(VALID_UNTIL_AT_SEND) || String(text || '').includes(DEPOSIT_LINK_AT_SEND);

  function buildPreview(reservationId, templateId, overrides = {}, lang, extra = {}) {
    const settings = { ...readSettings(), ...(extra.settings || {}) };
    const template = templatesModel.findById(templateId);
    if (!template) return { error: 'TEMPLATE_NOT_FOUND', status: 404 };
    const graph = loadReservationGraph(database, reservationId);
    if (!graph) return { error: 'RESERVATION_NOT_FOUND', message: 'Réservation introuvable.', status: 404 };

    // Language resolution (specs/emails/email-client-language-and-fiche-polish.md §3 rule 2): explicit override
    // wins, else the CLIENT's language, else the reservation's (transitional fallback), else French.
    const useLang = mailLangOf(template, graph, lang);

    const installmentRef = INSTALLMENT_MAIL_KEYS.has(template.stableKey) && installmentRequests
      ? installmentRequests.resolve(reservationId, extra.occurrenceKey)
      : null;
    const context = buildContext({
      reservation: graph.reservation,
      client:      graph.client,
      property:    graph.property,
      options:     graph.options,
      resources:   graph.resources,
      customOptions: graph.customOptions,
      arrivalComplementDetail: graph.arrivalComplementDetail,
      bedLinenProvidedByDefault: graph.bedLinenProvidedByDefault,
      stayFacts:   graph.stayFacts,
      termsVersion: graph.termsVersion,
      cancellationKept: graph.cancellationKept,
      sequence:    sequenceContextFor({
        stableKey: template.stableKey, reservation: graph.reservation, client: graph.client,
        settings, preferences, sendDate: (sequencePlanFor(template, graph) || {}).sendDate,
      }),
      settings,
      lang:        useLang,
      installment: installmentRef ? installmentRef.context : null,
      // The local copy of the invitation: composing an email never reaches the house.
      pluginContext: pluginEmailContext(reservationId),
    });

    // specs/plugins/plugin-removal-resilience.md rule 6 — a stored open link is re-offered only while a payment
    // provider is live: nobody polls or reconciles it otherwise. The send hands the link it resolved.
    const providerLive = Boolean(paymentProviders.declared());
    const linkType = SEND_TIME_LINKS[template.stableKey];
    const refusal = INSTALLMENT_MAIL_KEYS.has(template.stableKey) || linkType ? linkRefusal(reservationId, template.stableKey) : null;
    if (installmentRef || linkType) {
      const stored = installmentRef
        ? installmentRef.openLink
        : paymentLinksModel && typeof paymentLinksModel.findOpenForStay === 'function' && paymentLinksModel.findOpenForStay(Number(reservationId), linkType);
      // Rules 57, 60 — a refused request prints no link and no placeholder; the send is refused 409.
      const payable = !refusal;
      const mintable = payable && Boolean(installmentRef ? installmentRequests.available() : paymentRequests && paymentRequests.available());
      const link = extra.paymentLink || (payable && providerLive ? reusableLink(stored) : null);
      const { url, validUntil } = linkVariables(link, mintable, useLang);
      context.vars.paymentLink = url;
      context.vars.paymentLinkValidUntil = validUntil;
      context.flags.hasPaymentLink = Boolean(url);
      context.flags.hasPaymentLinkValidUntil = Boolean(validUntil);
    }

    // specs/guest-app/guest-app-link-email.md rule 6 — the link of this very stay is the one the guest-app hands to the e-mails; a stay without one cannot send it, and only the
    // Modèles draft (`extra.sample`) shows a made-up address, never a send.
    let appLinkRefusal = null;
    if (template.stableKey === 'guest_app_link') {
      const { stayOccasion } = require('../utils/guestAppLinkMail');
      const own = context.flags.hasStayApp ? String(context.vars.stayAppUrl || '') : '';
      if (own) context.vars.appUrl = own;
      else if (extra.sample) context.vars.appUrl = 'https://sejour.example.com/s/AbCdEfGhIjKlMnOpQrStUv';
      else appLinkRefusal = APP_LINK_UNAVAILABLE;
      context.vars.appOccasion = stayOccasion(graph.reservation.startDate, graph.reservation.endDate, useLang);
    }

    let siteQuoteRefusal = null;
    if (template.stableKey === SITE_QUOTE_KEY) {
      const siteQuote = require('../utils/siteQuoteMail');
      // Rule 5 — preview and send judge the same: a mail that cannot leave shows why, and « Envoyer » is off.
      siteQuoteRefusal = siteQuote.siteQuoteRefusal(graph.reservation, graph.client, localTodayIso());
      const stored = extra.paymentLink || null;
      // Rule 14f — nothing is minted by a preview: the link only the send will create is shown as a placeholder.
      const type = stored ? stored.type : (extra.atSend ? null : siteQuote.canMint(reservationId));
      const shown = stored ? { url: stored.url, expiresAt: stored.expiresAt, amountCents: stored.amountCents, type, installmentDeposit: stored.installmentDeposit || null } : null;
      const placeholder = !stored && !extra.atSend && type ? {
        url: LINK_AT_SEND, validUntil: VALID_UNTIL_AT_SEND, type,
        installmentDeposit: siteQuote.canMintInstallmentDeposit(reservationId) ? { url: DEPOSIT_LINK_AT_SEND } : null,
      } : null;
      const added = siteQuote.contextExtras({ devisId: reservationId, lang: useLang, link: shown, placeholder });
      Object.assign(context.vars, added.vars);
      Object.assign(context.flags, added.flags);
    }

    // Loop r1 R16 — the receipt of a balance that is not paid says so in the preview, like a refused link.
    const receiptRefusal = template.stableKey === BALANCE_RECEIVED ? balanceReceivedRefusal(database, Number(reservationId)) : null;
    // Template side for the language (EN if filled, else FR fallback). Operator overrides still win.
    const side = pickTemplateSide(template, useLang);
    const useTemplate = {
      subject: overrides.subject != null ? String(overrides.subject) : side.subject,
      body:    overrides.body    != null ? String(overrides.body)    : side.body,
    };
    const { subject, body, missingVariables } = renderTemplate(useTemplate, context);
    // The HTML part the guest receives beside the text (specs/emails/guest-email-texts-made-simple.md rule 37), for the
    // preview, with the logo inline as a `data:` URI. What leaves is built again from `mail`, with `cid:` attachments
    // (specs/emails/guest-email-branding.md rule 8).
    const mail = { subject, text: body, settings, lang: useLang };
    const html = guestEmailPreviewHtml(mail);

    return {
      ok: true,
      template,
      graph,
      reservationId: Number(reservationId),
      clientId: graph.client?.id || null,
      to: String(graph.client?.email || '').trim(),
      subject,
      body,
      html,
      mail,
      vars: context.vars,
      missingVariables,
      lang: useLang,
      // specs/emails/site-quote-email.md rule 12 — the quote's language comes from the request, not the client's record.
      langFromRequest: template.stableKey === SITE_QUOTE_KEY && !lang,
      // specs/emails/email-language-fr-en.md rule 9 — shown, never sent.
      englishMissing: englishMissing(template, useLang),
      refusal: (refusal || receiptRefusal || siteQuoteRefusal || appLinkRefusal) ? { error: (refusal || receiptRefusal || siteQuoteRefusal || appLinkRefusal).error, message: (refusal || receiptRefusal || siteQuoteRefusal || appLinkRefusal).message } : null,
      occurrenceKey: installmentRef ? installmentRef.occurrenceKey : '',
      installmentId: installmentRef ? installmentRef.id : null,
      // Rule 8 — the PDF the send attaches, named; its bytes are built at the send.
      attachmentNames: template.stableKey === SITE_QUOTE_KEY ? [siteQuoteFileName(graph.reservation)] : [],
    };
  }

  function siteQuoteFileName(reservation) {
    const english = String(reservation.pdfLanguage || 'fr').toLowerCase() === 'en';
    return `${english ? 'Quote' : 'Devis'}-${reservation.devisNumber}.pdf`;
  }

  // Basic shape check — the authoritative guard before we store an operator-typed address
  // on the client record / hand it to the SMTP transport.
  function isValidEmail(value) {
    return isValidEmailAddress(value);
  }

  // Persist an operator-typed recipient onto a client that had no email on file
  // (specs/emails/email-automation.md §3 rule 10). Never overwrites an existing address.
  function persistClientEmailIfEmpty(clientId, email) {
    if (!clientId || !isValidEmail(email)) return;
    // Rule 17 of specs/resources/outside-booking-client-record.md — the address enters the client's history through the clients model.
    require('../../clients/models/clientsModel').create(database).setEmailIfEmpty(Number(clientId), email, { source: { type: 'label', label: 'Adresse saisie à l’envoi d’un e-mail' } });
  }

  // ---------- HTTP handlers ----------

  // Rule 24 of specs/emails/outside-stay-email-log.md — the e-mails of no stay are written for a sale or a passage: a reservation is never their recipient.
  const NOT_FOR_STAY = { error: 'TEMPLATE_NOT_FOR_STAY', message: 'Ce modèle ne s’envoie pas pour un séjour.' };
  const notForStay = (templateId) => {
    const template = templatesModel.findById(templateId);
    return Boolean(template && OUTSIDE_STAY_TEMPLATE_KEYS.includes(template.stableKey));
  };

  // Synchronous unless a logo has to be decoded first: the `await` below runs only then, so a warm preview answers in the same tick.
  async function preview(req, res) {
    const warming = warmEmailLogos(readSettings());
    if (warming) await warming;
    const { reservationId, templateId, lang, occurrenceKey } = req.query || {};
    if (!reservationId || !templateId) {
      return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Données invalides.', fields: ['reservationId', 'templateId'] });
    }
    if (notForStay(templateId)) return res.status(409).json(NOT_FOR_STAY);
    const result = buildPreview(Number(reservationId), Number(templateId), {}, lang, { occurrenceKey });
    if (result.error) return res.status(result.status).json({ error: result.error, message: result.message });
    return res.json({
      to: result.to,
      subject: result.subject,
      body: result.body,
      html: result.html,
      missingVariables: result.missingVariables,
      lang: result.lang,
      langFromRequest: result.langFromRequest,
      englishMissing: result.englishMissing,
      refusal: result.refusal,
      attachments: result.attachmentNames,
    });
  }

  async function send(req, res) {
    const { reservationId, templateId, overrides, lang, confirmResend, occurrenceKey } = req.body || {};
    if (!reservationId || !templateId) {
      return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Données invalides.', fields: ['reservationId', 'templateId'] });
    }
    if (notForStay(templateId)) return res.status(409).json(NOT_FOR_STAY);
    // A duplicate set aside is never written to; a cancelled stay still receives its cancellation mails.
    if (refuseIfReadOnly(res, database, reservationId, { cancelled: false })) return undefined;
    const wanted = templatesModel.findById(templateId);
    // specs/emails/email-language-fr-en.md rule 9 — a template without its English version never leaves for an
    // English-speaking guest, operator text or not; checked before any payment link is minted.
    const wantedGraph = wanted ? loadReservationGraph(database, reservationId) : null;
    if (wantedGraph && englishMissing(wanted, mailLangOf(wanted, wantedGraph, lang))) {
      return res.status(422).json({ error: ENGLISH_VERSION_MISSING, message: ENGLISH_VERSION_MISSING_ACTION });
    }
    const overrideTo = String((overrides && overrides.to) || '').trim();
    const isInstallment = Boolean(wanted && INSTALLMENT_MAIL_KEYS.has(wanted.stableKey) && installmentRequests);
    const linkType = wanted ? SEND_TIME_LINKS[wanted.stableKey] : null;
    const isSiteQuote = Boolean(wanted && wanted.stableKey === SITE_QUOTE_KEY);
    const siteQuote = isSiteQuote ? require('../utils/siteQuoteMail') : null;
    if (isSiteQuote) {
      const row = siteQuote.loadRow(reservationId);
      const closed = siteQuote.siteQuoteRefusal(row, siteQuote.loadClient(row), localTodayIso());
      if (closed) return res.status(closed.httpStatus).json({ error: closed.error, message: closed.message });
    }

    if (isInstallment || linkType) {
      const refusal = linkRefusal(reservationId, wanted.stableKey);
      if (refusal) {
        if (refusal.message === REMINDER_ON_TAKEN_DATES.message) skipReminderOnTakenDates(wanted, reservationId);
        return res.status(refusal.httpStatus).json({ error: refusal.error, message: refusal.message });
      }
    }
    if (wanted && wanted.stableKey === BALANCE_RECEIVED) {
      const receiptRefusal = balanceReceivedRefusal(database, Number(reservationId));
      if (receiptRefusal) return res.status(receiptRefusal.httpStatus).json({ error: receiptRefusal.error, message: receiptRefusal.message });
    }
    // A send that cannot leave is refused before a payment link is minted for it (review of #897).
    if ((isInstallment || linkType || isSiteQuote) && wantedGraph) {
      const early = String(wantedGraph.client?.email || '').trim() || overrideTo;
      if (!early) return res.status(404).json({ error: 'CLIENT_NO_EMAIL' });
      if (!isValidEmail(early)) return res.status(400).json({ error: 'INVALID_EMAIL' });
      if (!smtpConfigured()) {
        const draft = buildPreview(Number(reservationId), Number(templateId), overrides || {}, lang, { occurrenceKey });
        const failed = logModel.insert({
          templateId: Number(templateId), reservationId: Number(reservationId), status: 'failed', errorMessage: 'EMAIL_NOT_CONFIGURED',
          renderedSubject: draft.subject || '', renderedBody: draft.body || '', recipientEmail: early, occurrenceKey: draft.occurrenceKey || '',
        });
        return res.status(409).json({ error: 'EMAIL_NOT_CONFIGURED', emailLogId: failed.id });
      }
    }

    // An installment request goes out with its own link, minted (or reused) at its exact amount; a request
    // or the acompte reminder with the stay's link, resolved now (specs/payments/payment-link-lifecycle.md rules 26, 35).
    // The links of the stay are read before: the send may retire the one the preview showed.
    const stayLinks = (isInstallment || linkType || isSiteQuote) && paymentLinksModel && typeof paymentLinksModel.listForStay === 'function'
      ? paymentLinksModel.listForStay(Number(reservationId))
      : [];
    const willMint = isInstallment || Boolean(linkType && paymentRequests && paymentRequests.available());
    if (willMint && overrides && !overrideCarriesLink(overrides, stayLinks)) return res.status(409).json(LINK_MISSING);
    let paymentLink = null;
    try {
      if (isInstallment) {
        const target = installmentRequests.resolve(Number(reservationId), occurrenceKey);
        if (!target) return res.status(404).json({ error: 'INSTALLMENT_NOT_FOUND', message: 'Aucune échéance à demander.' });
        const link = await installmentRequests.ensureLink(Number(reservationId), target.id);
        paymentLink = { url: link.url, expiresAt: link.expiresAt };
      } else if (willMint) {
        const link = await paymentRequests.ensureLink(Number(reservationId), linkType);
        paymentLink = { url: link.url, expiresAt: link.expiresAt };
      } else if (linkType && paymentProviders.declared()) {
        paymentLink = reusableLink(paymentLinksModel && paymentLinksModel.findOpenForStay(Number(reservationId), linkType));
      } else if (isSiteQuote) {
        // Rule 14f — minted now, at the operator's click, never when the row was queued, and only when the text that
        // leaves carries the link: one the operator took out is neither minted nor recorded as a request sent.
        if (quoteTextCarriesLink(wanted, overrides, stayLinks, mailLangOf(wanted, wantedGraph, lang))) paymentLink = await siteQuote.resolveLink(Number(reservationId));
      }
    } catch (err) {
      return res.status(err.httpStatus || 502).json({ error: err.error || 'PAYMENT_LINK_FAILED', message: err.message || 'Lien de paiement impossible.' });
    }
    // Rule 26 — a request prints its link outside any condition: without one it does not leave.
    if (!paymentLink && wanted && LINK_REQUIRED.has(wanted.stableKey)) return res.status(409).json({ ...paymentProviders.NO_PROVIDER });
    const useLang = wantedGraph ? mailLangOf(wanted, wantedGraph, lang) : 'fr';
    let quoteOverrides = overrides;
    // Rule 14c — no link could be minted but the dialog's text still holds the placeholder: the unedited preview is written
    // again with the fallback sentence; a text the operator edited is refused, never sent with a hole.
    // Rule 17 — the same for the « Payer l'acompte » link alone: the first link was minted, the second could not be.
    const depositGap = Boolean(isSiteQuote && paymentLink && !paymentLink.installmentDeposit && overrides
      && [overrides.subject, overrides.body].some((text) => String(text || '').includes(DEPOSIT_LINK_AT_SEND)));
    if (isSiteQuote && overrides && ((!paymentLink && (hasPlaceholder(overrides.subject) || hasPlaceholder(overrides.body))) || depositGap)) {
      const shown = buildPreview(Number(reservationId), Number(templateId), {}, lang, { occurrenceKey });
      const unedited = (overrides.subject == null || overrides.subject === shown.subject) && (overrides.body == null || overrides.body === shown.body);
      if (!unedited) return res.status(409).json(NO_LINK_EDITED_TEXT);
      quoteOverrides = {};
    }
    // The stay's « Payer l'acompte » link is never rewritten by the first link's replacement (rule 17): each has its own.
    const firstLinks = stayLinks.filter((l) => l.type !== 'installment-deposit');
    const sentOverrides = paymentLink && overrides && !depositGap ? {
      ...overrides,
      subject: relinkDeposit(relink(overrides.subject, paymentLink, firstLinks, useLang), paymentLink.installmentDeposit, stayLinks),
      body: relinkDeposit(relink(overrides.body, paymentLink, firstLinks, useLang), paymentLink.installmentDeposit, stayLinks),
    } : (quoteOverrides || {});
    const result = buildPreview(Number(reservationId), Number(templateId), sentOverrides, lang, { occurrenceKey, paymentLink, atSend: true });
    if (result.error) return res.status(result.status).json({ error: result.error, message: result.message });
    if (result.template.stableKey === 'guest_app_link' && result.refusal) return res.status(409).json({ error: result.refusal.error, message: result.refusal.message });
    // Hard guard: a placeholder of the preview never reaches a guest.
    if (hasPlaceholder(result.subject) || hasPlaceholder(result.body)) return res.status(409).json(PLACEHOLDER_LEFT);
    const sentKey = result.occurrenceKey;

    // Resolve the recipient: the client's email on file wins; otherwise the operator may
    // type one in the send dialog (overrides.to) for a client that has none. That typed
    // address is persisted onto the client record after a successful send (§3 rule 9).
    const clientHadEmail = Boolean(result.to);
    const recipient = result.to || overrideTo;
    if (!recipient) return res.status(404).json({ error: 'CLIENT_NO_EMAIL' });
    if (!isValidEmail(recipient)) return res.status(400).json({ error: 'INVALID_EMAIL' });

    // Sequence email: one send per ledger key, whatever the path (rule 13). A deliberate resend is
    // the only exception and must say so (rule 13bis) — it gets a key of its own.
    const plan = sequencePlanFor(result.template, result.graph);
    if (plan) {
      const existing = ledger.findByKey(plan.dedupKey);
      if (existing && existing.status !== 'failed') {
        if (confirmResend !== true) {
          return res.status(409).json({ error: 'ALREADY_SENT', sentAt: existing.sentAt || existing.claimedAt, sentAtLabel: parisDateTimeLabel(existing.sentAt || existing.claimedAt), status: existing.status });
        }
        plan.dedupKey = ledger.nextResendKey(plan.dedupKey);
      }
      if (!ledger.claim(plan)) return res.status(409).json({ error: 'ALREADY_SENT' });
    }

    if (!smtpConfigured()) {
      // Audit trail: log the failure so the operator sees the trace on the history page.
      const failed = logModel.insert({
        templateId:      Number(templateId),
        reservationId:   Number(reservationId),
        status:          'failed',
        errorMessage:    'EMAIL_NOT_CONFIGURED',
        renderedSubject: result.subject,
        renderedBody:    result.body,
        recipientEmail:  recipient,
        occurrenceKey:   sentKey,
      });
      if (plan) ledger.markFailed(plan.dedupKey, 'EMAIL_NOT_CONFIGURED');
      return res.status(409).json({ error: 'EMAIL_NOT_CONFIGURED', emailLogId: failed.id });
    }

    try {
      const svc = buildEmailService();
      const attachments = isSiteQuote ? [await siteQuote.pdfOf(Number(reservationId))].filter(Boolean) : [];
      const icalEvent = stayCalendarPartFor({
        database, logModel, stableKey: result.template.stableKey, reservationId: Number(reservationId), lang: result.lang, vars: result.vars, settings: result.mail.settings, to: recipient,
      });
      await svc.send(await guestEmailMessage({ to: recipient, ...result.mail, attachments, icalEvent }));
      // The send succeeded with an operator-typed address → save it on the client so the
      // next email finds it on file.
      if (!clientHadEmail) persistClientEmailIfEmpty(result.clientId, recipient);
      const row = logModel.insert({
        templateId:      Number(templateId),
        reservationId:   Number(reservationId),
        status:          'sent',
        channel:         'smtp',
        errorMessage:    '',
        renderedSubject: result.subject,
        renderedBody:    result.body,
        recipientEmail:  recipient,
        occurrenceKey:   sentKey,
      });
      if (plan) ledger.markSent(plan.dedupKey, { recipientEmail: recipient, emailLogId: row.id });
      if (result.installmentId && result.template.stableKey === INSTALLMENT_STABLE_KEY) installmentRequests.markRequested(result.installmentId);
      // A manually-queued pair leaves the queue once sent (specs/emails/manual-email-from-template.md §3 rule 7).
      if (manualQueueModel) manualQueueModel.remove(Number(templateId), Number(reservationId), sentKey);
      // Rule 14d — a quote the operator sent is an operator act: the request is no longer « untouched » (not rewritten by a later request, not purged).
      if (isSiteQuote) {
        require('../../devis/models/devisModel').markOperatorSeen(Number(reservationId));
        siteQuote.recordSent(Number(reservationId));
      }
      return res.json({ ok: true, emailLogId: row.id, sentAt: row.sentAt });
    } catch (err) {
      const failed = logModel.insert({
        templateId:      Number(templateId),
        reservationId:   Number(reservationId),
        status:          'failed',
        errorMessage:    String(err?.message || 'unknown'),
        renderedSubject: result.subject,
        renderedBody:    result.body,
        recipientEmail:  recipient,
        occurrenceKey:   sentKey,
      });
      if (plan) ledger.markFailed(plan.dedupKey, String(err?.message || 'unknown'));
      const code = err?.code === 'EMAIL_NOT_CONFIGURED' ? 409 : 500;
      return res.status(code).json({
        error: err?.code === 'EMAIL_NOT_CONFIGURED' ? 'EMAIL_NOT_CONFIGURED' : 'EMAIL_SEND_FAILED',
        message: sendFailureMessage(err),
        emailLogId: failed.id,
      });
    }
  }

  function pending(req, res) {
    const simulated = req.query && req.query.today;
    // specs/tech/reservations-backend-mvc.md rule 13 (reading of 2026-11-02) — a simulated day is a real day in the window.
    const refusal = simulated ? entryDateMessage(String(simulated)) : null;
    if (refusal) return res.status(400).json({ error: refusal, field: 'today' });
    const today = simulated || localTodayIso();
    const lookbackDays = Number((req.query && req.query.lookbackDays) || 7);
    // Only the « manual » templates are proposed: an « auto » one leaves on its own
    // (specs/settings/settings-rationalization.md rule 17b).
    // An installment request needs a payment provider to mint its link: without one it is not proposed.
    // specs/payments/quote-full-or-installments.md rule 26 — a « Manuel » installment notice waits here: the queue is brought up to date before it is read.
    if (manualQueueModel) {
      try { require('../../payments/utils/installmentNoticeRunner').syncQueue({ database, templatesModel, logModel, queueModel: manualQueueModel }, { today }); } catch (err) { console.warn('[installment-notices] queue sync failed:', (err && err.message) || err); }
    }
    const dateDriven = logModel.listPending({ today, lookbackDays })
      .filter((row) => !row.occurrenceKey || (installmentRequests && installmentRequests.available()));
    // Manually-queued pairs are shown unconditionally (they bypass the sent/ack filter — that is
    // what allows a deliberate resend, specs/emails/manual-email-from-template.md §3 rule 6). Merge +
    // dedup by (templateId, reservationId): the manual flag wins so the UI can badge the row.
    const manual = (manualQueueModel ? manualQueueModel.listEnriched() : [])
      .filter((row) => !row.occurrenceKey || (installmentRequests && installmentRequests.available()));
    const key = (r) => `${r.templateId}:${r.reservationId}:${r.occurrenceKey || ''}`;
    const manualKeys = new Set(manual.map(key));
    const merged = [
      ...manual,
      ...dateDriven.filter((r) => !manualKeys.has(key(r))),
    ];
    merged.sort((a, b) => String(a.startDate).localeCompare(String(b.startDate))
      || Number(a.dayOffset) - Number(b.dayOffset));
    return res.json(withComposedPropertyLabel(database, withDisplayNames(merged), 'reservationId'));
  }

  function acknowledge(req, res) {
    const { templateId, reservationId } = req.params || {};
    if (!templateId || !reservationId) return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Données invalides.' });
    const occurrenceKey = String((req.query && req.query.occurrenceKey) || '');

    if (refuseIfReadOnly(res, database, reservationId, { cancelled: false })) return undefined;
    const template = templatesModel.findById(templateId);
    if (!template) return res.status(404).json({ error: 'TEMPLATE_NOT_FOUND' });
    const graph = loadReservationGraph(database, reservationId);
    if (!graph) return res.status(404).json({ error: 'RESERVATION_NOT_FOUND', message: 'Réservation introuvable.' });

    // Skipping always removes the pair from the manual queue, even when it was previously
    // sent/acknowledged (a re-queued pair must still be dismissable).
    if (manualQueueModel) manualQueueModel.remove(Number(templateId), Number(reservationId), occurrenceKey);
    // A skipped sequence email is closed in the ledger: the sequence never sends it afterwards.
    const skipPlan = sequencePlanFor(template, graph);
    if (skipPlan) ledger.recordOutsideSend({ ...skipPlan, status: 'skipped', note: 'ignoré par l\'opérateur' });
    if (template.stableKey === SITE_QUOTE_KEY) require('../../devis/models/devisModel').markOperatorSeen(Number(reservationId));

    // Idempotent: a second acknowledge for the same pair is a no-op (the pending list
    // already filters out any pair with an existing 'sent' or 'acknowledged-skip' row).
    if (logModel.existsFor(Number(templateId), Number(reservationId), ['sent', 'acknowledged-skip'], occurrenceKey)) {
      return res.json({ ok: true, alreadyHandled: true });
    }

    const context = buildContext({
      reservation: graph.reservation,
      client:      graph.client,
      property:    graph.property,
      options:     graph.options,
      resources:   graph.resources,
      customOptions: graph.customOptions,
      arrivalComplementDetail: graph.arrivalComplementDetail,
      bedLinenProvidedByDefault: graph.bedLinenProvidedByDefault,
      termsVersion: graph.termsVersion,
      cancellationKept: graph.cancellationKept,
      settings:    readSettings(),
      lang:        normaliseLang(graph.client?.emailLanguage || graph.reservation.emailLanguage),
      pluginContext: pluginEmailContext(reservationId),
    });
    const side = pickTemplateSide(template, normaliseLang(graph.client?.emailLanguage || graph.reservation.emailLanguage));
    const { subject, body } = renderTemplate(
      { subject: side.subject, body: side.body },
      context,
    );

    const row = logModel.insert({
      templateId:      Number(templateId),
      reservationId:   Number(reservationId),
      status:          'acknowledged-skip',
      errorMessage:    '',
      renderedSubject: subject,
      renderedBody:    body,
      recipientEmail:  String(graph.client?.email || '').trim(),
      occurrenceKey,
    });
    return res.json({ ok: true, emailLogId: row.id });
  }

  // Mark a pending email as sent OUTSIDE GuestFlow (e.g. via the platform's messaging)
  // — specs/emails/mark-email-sent-manually.md. Logs status='sent', channel='manual'; no SMTP, no
  // recipient required. Mirrors acknowledge's idempotency + queue-dequeue.
  function markSent(req, res) {
    const { templateId, reservationId } = req.params || {};
    if (!templateId || !reservationId) return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Données invalides.' });
    const occurrenceKey = String((req.query && req.query.occurrenceKey) || '');

    if (refuseIfReadOnly(res, database, reservationId, { cancelled: false })) return undefined;
    const template = templatesModel.findById(templateId);
    if (!template) return res.status(404).json({ error: 'TEMPLATE_NOT_FOUND' });
    const graph = loadReservationGraph(database, reservationId);
    if (!graph) return res.status(404).json({ error: 'RESERVATION_NOT_FOUND', message: 'Réservation introuvable.' });

    // Always dequeue, even if already handled (a re-queued pair must still leave the list).
    if (manualQueueModel) manualQueueModel.remove(Number(templateId), Number(reservationId), occurrenceKey);
    // Rule 14d — a quote the operator says they sent outside GuestFlow is an operator act too.
    if (template.stableKey === SITE_QUOTE_KEY) require('../../devis/models/devisModel').markOperatorSeen(Number(reservationId));
    // An installment asked for outside GuestFlow counts as requested: the row says so, no link behind it.
    if (occurrenceKey && installmentRequests) {
      const target = installmentRequests.resolve(Number(reservationId), occurrenceKey);
      if (target && template.stableKey === INSTALLMENT_STABLE_KEY) installmentRequests.markRequested(target.id);
    }
    const manualPlan = sequencePlanFor(template, graph);
    if (manualPlan) {
      ledger.recordOutsideSend({ ...manualPlan, status: 'sent', recipientEmail: String(graph.client?.email || '').trim(), note: 'envoyé hors GuestFlow' });
    }

    if (logModel.existsFor(Number(templateId), Number(reservationId), ['sent', 'acknowledged-skip'], occurrenceKey)) {
      return res.json({ ok: true, alreadyHandled: true });
    }

    const context = buildContext({
      reservation: graph.reservation,
      client:      graph.client,
      property:    graph.property,
      options:     graph.options,
      resources:   graph.resources,
      customOptions: graph.customOptions,
      arrivalComplementDetail: graph.arrivalComplementDetail,
      termsVersion: graph.termsVersion,
      cancellationKept: graph.cancellationKept,
      settings:    readSettings(),
      pluginContext: pluginEmailContext(reservationId),
    });
    const { subject, body } = renderTemplate(
      { subject: template.subject, body: template.body },
      context,
    );

    const row = logModel.insert({
      templateId:      Number(templateId),
      reservationId:   Number(reservationId),
      status:          'sent',
      channel:         'manual',
      errorMessage:    '',
      renderedSubject: subject,
      renderedBody:    body,
      recipientEmail:  String(graph.client?.email || '').trim(),
      occurrenceKey,
    });
    return res.json({ ok: true, emailLogId: row.id });
  }

  function history(req, res) {
    const { limit, offset, reservationId, templateId, status } = scalarQuery(req.query);
    const result = logModel.history({
      limit:         limit  != null ? Number(limit)  : 50,
      offset:        offset != null ? Number(offset) : 0,
      reservationId: reservationId != null ? Number(reservationId) : undefined,
      templateId:    templateId    != null ? Number(templateId)    : undefined,
      status,
    });
    // specs/emails/email-history-rolling-window.md rule 8 — the time as the operator lives it (Europe/Paris);
    // specs/emails/email-automation.md rule 15 — a failure in French, not the transport's own words.
    // specs/emails/outside-stay-email-log.md rule 6 — an e-mail of no stay names its model, its client and where it leads, and says whether it can be sent again.
    const rows = withComposedPropertyLabel(database, withDisplayNames(result.rows || []), 'reservationId').map((row) => ({
      ...row,
      outsideStay: outsideStayMailLog.shape(row, { templateName: row.templateName }),
      sentAtLabel: parisDateTimeLabel(row.sentAt),
      errorLabel: row.status === 'failed' ? failureLabel(row.errorMessage) : '',
      // specs/payments/payment-link-lifecycle.md rule 44 — the one e-mail that left without validation says so.
      ...(row.status === 'sent' && String(row.occurrenceKey || '').startsWith('dates-taken:') ? { statusLabel: 'Envoyé automatiquement (dates prises)' } : {}),
    }));
    return res.json({ ...result, rows });
  }

  // GET /history/:id/html — the e-mail of a history row as the guest read it: the HTML part is derived from the text that was sent
  // (utils/guestEmailHtml.js), so it is rebuilt from the stored text, with today's logo and colours.
  async function historyHtml(req, res) {
    const row = logModel.findById(req.params.id);
    if (!row) return res.status(404).json({ error: 'Email introuvable.' });
    const settings = readSettings();
    const warming = warmEmailLogos(settings);
    if (warming) await warming;
    const html = guestEmailPreviewHtml({ subject: row.renderedSubject, text: row.renderedBody, settings });
    return res.json({ html });
  }

  // POST /history/:id/resend — « Renvoyer » on an e-mail of no stay (specs/emails/outside-stay-email-log.md rules 9-11): the owner of its kind sends it again,
  // to the same address, with the data as it stands, and records a new row.
  const RESEND_STATUS = { NOT_OUTSIDE_STAY: 409, NO_OWNER: 409, REFUSED: 409, MAIL_FAILED: 502 };
  async function resendOutsideStay(req, res) {
    const row = logModel.findById(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'EMAIL_LOG_NOT_FOUND' });
    try {
      return res.json(await outsideStayMailLog.resend(row));
    } catch (error) {
      return res.status(RESEND_STATUS[error.code] || 500).json({ code: error.code || 'RESEND_FAILED', error: error.message });
    }
  }

  // Compact reservation list for the "Créer un email" picker
  // (specs/emails/manual-email-from-template.md §3 rule 2 + §4.3). All `kind='reservation'` rows,
  // most recent first, optionally filtered server-side by client / property name.
  function eligibleReservations(req, res) {
    const q = String((req.query && req.query.q) || '').trim();
    const params = [];
    let whereSearch = '';
    if (q) {
      whereSearch = `AND (
        LOWER(COALESCE(c.firstName,'') || ' ' || COALESCE(c.lastName,'')) LIKE ?
        OR LOWER(COALESCE(p.name,'')) LIKE ?
      )`;
      const like = `%${q.toLowerCase()}%`;
      params.push(like, like);
    }
    const rows = database.prepare(`
      SELECT
        r.id AS id,
        TRIM(COALESCE(c.firstName,'') || ' ' || COALESCE(c.lastName,'')) AS clientFullName,
        COALESCE(p.name,'') AS propertyName,
        r.startDate AS startDate,
        r.endDate   AS endDate
      FROM reservations r
      LEFT JOIN clients    c ON c.id = r.clientId
      LEFT JOIN properties p ON p.id = r.propertyId
      WHERE COALESCE(r.kind, 'reservation') = 'reservation'
      ${whereSearch}
      ORDER BY r.startDate DESC
    `).all(...params);
    return res.json(withComposedPropertyLabel(database, rows));
  }

  // Queue a (template, reservation) pair into "Emails à envoyer"
  // (specs/emails/manual-email-from-template.md §3 rules 4-6 + §4.3).
  function queue(req, res) {
    const { templateId, reservationId, force } = req.body || {};
    if (!templateId || !reservationId) {
      return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Données invalides.', fields: ['templateId', 'reservationId'] });
    }
    if (refuseIfReadOnly(res, database, reservationId, { cancelled: false })) return undefined;
    const template = templatesModel.findById(templateId);
    if (!template) return res.status(404).json({ error: 'TEMPLATE_NOT_FOUND' });
    if (OUTSIDE_STAY_TEMPLATE_KEYS.includes(template.stableKey)) return res.status(409).json(NOT_FOR_STAY);
    const graph = loadReservationGraph(database, reservationId);
    if (!graph) return res.status(404).json({ error: 'RESERVATION_NOT_FOUND', message: 'Réservation introuvable.' });

    // An installment request queued by hand is queued for the installment it will ask for: its key is stored,
    // so sending (which closes the entry under that key) really removes it.
    let occurrenceKey = '';
    if (INSTALLMENT_MAIL_KEYS.has(template.stableKey) && installmentRequests) {
      const target = installmentRequests.resolve(Number(reservationId), '');
      if (!target) return res.status(404).json({ error: 'INSTALLMENT_NOT_FOUND', message: 'Aucune échéance à demander.' });
      occurrenceKey = target.occurrenceKey;
    }

    // Already-sent guard: warn (with the last send date) unless the operator forces a resend.
    if (!force) {
      const lastSent = logModel.lastSentAt(Number(templateId), Number(reservationId), occurrenceKey);
      if (lastSent) {
        return res.json({ ok: false, alreadySent: true, lastSentAt: lastSent });
      }
    }

    manualQueueModel.add(Number(templateId), Number(reservationId), occurrenceKey);
    return res.json({ ok: true, queued: true });
  }

  // ---------- Draft preview and test send (specs/emails/guest-email-texts-made-simple.md rules 13–15) ----------

  const draftPreview = buildDraftPreview({ database, templatesModel, buildPreview, readSettings });

  async function previewDraft(req, res) {
    const warming = warmEmailLogos(readSettings());
    if (warming) await warming;
    const result = draftPreview.render(req.body || {});
    if (result.error) return res.status(result.status).json(result.body || { error: result.error, message: result.message });
    return res.json(result.payload);
  }

  // Rule 15 — the previewed email, to the company's own address, « [Test] » in front of the subject.
  // Nothing is written: no email_log row, no ledger key, no queue change. `testMailer` is the account
  // mailer, so a development instance's mail catcher (GUESTFLOW_MAIL_OUTBOX) receives the test too.
  async function sendTest(req, res) {
    if (!(testMailer ? testMailer.available() : smtpConfigured())) {
      return res.status(409).json({ error: 'EMAIL_NOT_CONFIGURED', message: 'SMTP non configuré : Paramètres › Emails' });
    }
    const result = draftPreview.render(req.body || {});
    if (result.error) return res.status(result.status).json(result.body || { error: result.error, message: result.message });
    const settings = readSettings();
    const to = String(settings.companyEmail || '').trim() || resolveEmailIdentity(settings).fromEmail;
    if (!to) return res.status(409).json({ error: 'NO_COMPANY_EMAIL', message: 'Email de l’entreprise manquant : Paramètres › Établissement' });
    try {
      const message = await guestEmailMessage({ to, ...result.mail, subject: `[Test] ${result.mail.subject}` });
      if (testMailer) await testMailer.send(message);
      else await buildEmailService().send(message);
      return res.json({ ok: true, to });
    } catch (err) {
      const notConfigured = err && err.code === 'EMAIL_NOT_CONFIGURED';
      return res.status(notConfigured ? 409 : 500).json({
        error: notConfigured ? 'EMAIL_NOT_CONFIGURED' : 'EMAIL_SEND_FAILED',
        message: sendFailureMessage(err),
      });
    }
  }

  return {
    previewDraft, sendTest,
    preview, send, pending, acknowledge, markSent, history, historyHtml, resendOutsideStay, queue, eligibleReservations,
    // Exposed for the scheduled task: it reuses the same render → send → log pipeline.
    buildPreview,
    smtpConfigured,
    buildEmailService,
  };
}

module.exports = { buildController };
