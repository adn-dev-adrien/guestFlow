/**
 * Email auto-send runner — invoked by the daily 08:00 pass that `utils/emailAutoSendScheduler`
 * schedules (specs/emails/email-automation.md §3 rule 7). Iterates every enabled `auto` template + every
 * matching reservation;
 * skips pairs that already produced a `sent` row in `email_log`; renders + sends + logs.
 *
 * Pure orchestration — DB, SMTP and renderer all injected so the test harness can swap
 * them out (no need to spin up nodemailer in a unit test).
 *
 * Returns `{ sentCount, skippedCount, failedCount, results: [{ templateId, reservationId,
 * status, errorMessage? }] }` so the caller can log a one-line summary + the test can
 * assert behaviour. Adds `blocked: true` when the operator has not authorised automatic sending
 * (specs/emails/no-automatic-email-without-approval.md §3 rule 2) — the pass then does nothing at all.
 */

const { renderTemplate } = require('./emailTemplateRenderer');
const { buildContext }   = require('./emailContextBuilder');
const { loadTermsVersion, loadArrivalComplementDetail } = require('../../reservations/utils/reservationEmailGraph');
const { emailContext: pluginEmailContext } = require('../../../plugins/sdk/eventBus');
const { normaliseLang, pickTemplateSide, englishMissing, ENGLISH_VERSION_MISSING } = require('./emailTemplateLanguage');
const { registerDirectChannelSql } = require('../../calendar/utils/platformNameFormat');
const { templateAutoSends, anyTemplateAutoSends } = require('./autoSendPolicy');
const { SEQUENCE_STABLE_KEYS } = require('./guestEmailSequence');
const { EVENT_TRIGGERED_STABLE_KEYS } = require('./defaultEmailTemplatesRegistry');
const { todayIso } = require('../../../shared/localDate');
const { guestEmailMessage } = require('./guestEmailHtml');
const { notDepartureCharge } = require('../../reservations/utils/departureChargeLines');

/**
 * @param {{ database, templatesModel, logModel, settingsModel, emailServiceFactory,
 *           today?: string }} deps
 */
async function performAutoEmailPass(deps) {
  const { database, templatesModel, logModel, settingsModel, emailServiceFactory } = deps;
  const today = deps.today || todayIso();

  // 0. No template in « auto » mode (specs/settings/settings-rationalization.md rule 17b) → this pass is a
  // no-op: nothing is listed, nothing is rendered, no SMTP connection is opened and no `email_log`
  // row is written. The day's due « manual » templates are not lost — `emailLogModel.listPending`
  // surfaces them in the « à valider » queue, where one click sends them.
  // Defence in depth: the scheduler does not register a timer while no template is auto. It stays
  // because a pass that mails guests must decide for itself, whatever scheduled it — and the caller
  // shuts the timer down on `blocked`.
  if (!anyTemplateAutoSends(templatesModel)) {
    return { blocked: true, sentCount: 0, skippedCount: 0, failedCount: 0, results: [] };
  }

  const settings = settingsModel.read();

  // 1. List every enabled auto template once. Manual templates are out of the cron's scope —
  // they surface on the dashboard pending list instead.
  // The six guest-sequence templates have their own scheduler and ledger (specs/emails/guest-email-sequence.md
  // rule 19): this legacy dayOffset pass never touches them, so a sequence email has one sender only.
  const templates = templatesModel.listEnabled()
    .filter(templateAutoSends)
    .filter((t) => !SEQUENCE_STABLE_KEYS.includes(t.stableKey))
    // Event-triggered templates have their own sender (utils/reservationEmailSender): never a date-driven pass.
    .filter((t) => !EVENT_TRIGGERED_STABLE_KEYS.includes(t.stableKey));
  if (templates.length === 0) {
    return { sentCount: 0, skippedCount: 0, failedCount: 0, results: [] };
  }

  // 2. Reservations matching `<anchor date> + dayOffset = today`. One query per anchor, picked per
  // template, so each template's offset stays independent (specs/emails/email-automation.md §3 rule 7 +
  // specs/payments/payment-schedule-and-cancellation.md §3.7 rule 41).
  //   • 'start'          → the arrival date (legacy default);
  //   • 'depositDueDate' → the acompte deadline, and only while the acompte is still unpaid;
  //   • 'balanceDueDate' → the solde deadline, same guard.
  // A payment anchor whose échéance gets paid stops matching immediately: the dunning email cannot
  // chase money that has arrived, dedup or no dedup.
  // The own channels are platformNameFormat's, read at query time (specs/plugins/plugins-phase-p-productisation.md rule 19).
  registerDirectChannelSql(database);
  const findReservationsStmt = database.prepare(`
    SELECT * FROM reservations
    WHERE COALESCE(kind, 'reservation') = 'reservation'
      AND date(startDate, ? || ' days') = ?
  `);
  // specs/platforms/platform-payout-due-date.md §3.3 rules 22-23 — a MONEY template never leaves for a platform
  // booking. Its acompte and solde are the platform's, not the guest's: asking an Airbnb guest for a
  // solde they already paid Airbnb is wrong whatever the date. This mirrors the filter
  // `balanceRequestRunner.selectEligible` has always had; without it the `balance_reminder` template
  // (auto, enabled, offset +3) reached OTA guests. The `start` anchor is deliberately NOT filtered:
  // arrival emails (welcome, check-in instructions…) are legitimate on any channel.
  const paymentAnchorStmt = (anchor, amountColumn, paidColumn) => database.prepare(`
    SELECT * FROM reservations
    WHERE COALESCE(kind, 'reservation') = 'reservation'
      AND ${anchor} IS NOT NULL
      AND COALESCE(${amountColumn}, 0) > 0
      AND COALESCE(${paidColumn}, 0) != 1
      AND date(${anchor}, ? || ' days') = ?
      AND is_direct_channel(platform) = 1
  `);
  // Each anchor carries the extra bound parameters ITS query needs, after the shared (offset, today).
  const statementsByAnchor = {
    start: { statement: findReservationsStmt, extraParams: [] },
    depositDueDate: {
      statement: paymentAnchorStmt('depositDueDate', 'depositAmount', 'depositPaid'),
      extraParams: [],
    },
    balanceDueDate: {
      statement: paymentAnchorStmt('balanceDueDate', 'balanceAmount', 'balancePaid'),
      extraParams: [],
    },
  };
  const findClient   = database.prepare('SELECT * FROM clients WHERE id = ?');
  const findProperty = database.prepare('SELECT * FROM properties WHERE id = ?');
  const findOptions  = database.prepare(`
    SELECT ro.*, o.title, o.autoOptionType, o.displayToClient
    FROM reservation_options ro
    JOIN options o ON o.id = ro.optionId
    WHERE ro.reservationId = ?
  `);
  const findResources = database.prepare(`
    SELECT rr.*, res.name
    FROM reservation_resources rr
    JOIN resources res ON res.id = rr.resourceId
    WHERE rr.reservationId = ?
  `);
  const findCustomOptions = database.prepare(`
    SELECT * FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}
  `);
  // Property provides bed linen by default? (specs/emails/j1-linen-default-message.md §3 rule 1)
  const findBedLinenDefault = database.prepare(`
    SELECT 1 FROM property_option_defaults d
    JOIN options o ON o.id = d.optionId
    WHERE d.propertyId = ? AND o.autoOptionType = 'bed_linen' AND d.offered = 1
    LIMIT 1
  `);

  // Build the email service lazily: a misconfigured SMTP must not crash the cron —
  // every send attempt logs `failed` with the actionable error code.
  let serviceCache = null;
  function getService() {
    if (serviceCache) return serviceCache;
    serviceCache = emailServiceFactory(settingsModel.decryptedSmtpSettings());
    return serviceCache;
  }

  const results = [];
  let sentCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const template of templates) {
    // An unknown anchor (a 'validUntil' template flipped to `auto` by hand — the devis queue is
    // manual by design) has no auto-send query: skip it rather than silently mailing the wrong set.
    const anchorQuery = statementsByAnchor[template.anchor || 'start'];
    if (!anchorQuery) {
      results.push({ templateId: template.id, status: 'skipped-unsupported-anchor', anchor: template.anchor });
      continue;
    }
    const reservations = anchorQuery.statement.all(String(template.dayOffset), today, ...anchorQuery.extraParams);
    for (const reservation of reservations) {
      // Skip pairs we've already shipped.
      if (logModel.existsFor(template.id, reservation.id, ['sent'])) {
        skippedCount += 1;
        results.push({ templateId: template.id, reservationId: reservation.id, status: 'skipped-already-sent' });
        continue;
      }

      const client   = reservation.clientId   ? findClient.get(reservation.clientId)     : null;
      const property = reservation.propertyId ? findProperty.get(reservation.propertyId) : null;
      const options  = findOptions.all(reservation.id);
      const resources = findResources.all(reservation.id);
      // The English names come from the translation catalogue (specs/site/translation-catalogue.md rule 2).
      require('./translationResolver').attachEnglishNames(database, { options, resources });
      require('../../reservations/models/stayFactsModel').attachResourceSentences(database, resources);
      const customOptions = findCustomOptions.all(reservation.id);
      const bedLinenProvidedByDefault = reservation.propertyId
        ? Boolean(findBedLinenDefault.get(reservation.propertyId))
        : false;

      // specs/emails/email-client-language-and-fiche-polish.md §3 rule 2: render in the CLIENT's language (then the
      // reservation as a transitional fallback, then FR). EN body if filled, else FR.
      const lang = normaliseLang((client && client.emailLanguage) || reservation.emailLanguage);
      // specs/emails/j2-email-coffee-and-sas-complement.md — same arrival-complement breakdown as the SAS recap.
      // Guarded: getByIdWithDetails needs the full schema (minimal test schemas → null → inline fallback).
      const arrivalComplementDetail = loadArrivalComplementDetail(database, reservation.id);
      const termsVersion = loadTermsVersion(database, reservation.id);
      const context = buildContext({
        reservation, client, property, options, resources, customOptions,
        bedLinenProvidedByDefault, settings, lang, arrivalComplementDetail, termsVersion,
        // specs/payments/payment-schedule-and-cancellation.md rule 61 — the sum a cancellation keeps, its own figure.
        cancellationKept: require('./cancellationKeptForEmail').cancellationKeptForEmail(database, reservation),
        pluginContext: pluginEmailContext(reservation.id),
      });
      const side = pickTemplateSide(template, lang);
      const { subject, body } = renderTemplate(
        { subject: side.subject, body: side.body },
        context,
      );
      const to = String(client?.email || '').trim();

      // specs/emails/email-language-fr-en.md rule 9 — no English version, no e-mail to an English-speaking
      // guest: the pass skips it and the history says why.
      if (englishMissing(template, lang)) {
        const row = logModel.insert({
          templateId:      template.id,
          reservationId:   reservation.id,
          status:          'failed',
          errorMessage:    ENGLISH_VERSION_MISSING,
          renderedSubject: subject,
          renderedBody:    body,
          recipientEmail:  to,
        });
        failedCount += 1;
        results.push({ templateId: template.id, reservationId: reservation.id, status: 'failed', errorMessage: ENGLISH_VERSION_MISSING, emailLogId: row.id });
        continue;
      }

      if (!to) {
        const row = logModel.insert({
          templateId:      template.id,
          reservationId:   reservation.id,
          status:          'failed',
          errorMessage:    'CLIENT_NO_EMAIL',
          renderedSubject: subject,
          renderedBody:    body,
          recipientEmail:  '',
        });
        failedCount += 1;
        results.push({ templateId: template.id, reservationId: reservation.id, status: 'failed', errorMessage: 'CLIENT_NO_EMAIL', emailLogId: row.id });
        continue;
      }

      try {
        const svc = getService();
        await svc.send(await guestEmailMessage({ to, subject, text: body, settings, lang }));
        const row = logModel.insert({
          templateId:      template.id,
          reservationId:   reservation.id,
          status:          'sent',
          channel:         'smtp',
          errorMessage:    '',
          renderedSubject: subject,
          renderedBody:    body,
          recipientEmail:  to,
        });
        sentCount += 1;
        results.push({ templateId: template.id, reservationId: reservation.id, status: 'sent', emailLogId: row.id });
      } catch (err) {
        const errMsg = err?.code === 'EMAIL_NOT_CONFIGURED' ? 'EMAIL_NOT_CONFIGURED' : String(err?.message || 'unknown');
        const row = logModel.insert({
          templateId:      template.id,
          reservationId:   reservation.id,
          status:          'failed',
          errorMessage:    errMsg,
          renderedSubject: subject,
          renderedBody:    body,
          recipientEmail:  to,
        });
        failedCount += 1;
        results.push({ templateId: template.id, reservationId: reservation.id, status: 'failed', errorMessage: errMsg, emailLogId: row.id });
      }
    }
  }

  return { sentCount, skippedCount, failedCount, results };
}

module.exports = {
  performAutoEmailPass,
};
