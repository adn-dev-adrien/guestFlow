/**
 * Booking-notification service (specs/site/site-booking-notifications.md §3 + §4.1).
 *
 * Sends a best-effort email when:
 *   - a new site-origin devis is created  → notifyNewSiteDevis(devisId)
 *   - a new iCal reservation is imported   → notifyNewIcalReservation(reservationId)
 *
 * Contract:
 *   - FROM the SMTP sender (smtpFromEmail); TO `notificationRecipientEmail` (empty → fall back to
 *     the sender). Gated by the `notificationsEnabled` master switch (default ON).
 *   - Best-effort: every failure (toggle off, SMTP not configured, send error, missing row) is
 *     swallowed and logged — it must NEVER break the booking-request response or the iCal sync.
 *   - The email link reuses the existing `publicUrl` setting; empty → no link.
 *
 * Pure-ish + injectable (db / settingsModel / email factory / logger) for unit tests.
 */

const realDb = require('../../../database');
const realSettingsModel = require('../../settings/models/settingsModel');
const { createEmailService } = require('./emailService');
const realPushService = require('./pushService');
const { buildNotificationDigest } = require('./notificationDigest');
const { platformDisplay } = require('../../calendar/utils/platformDisplay');
const { parisDateTimeLabel } = require('../../../shared/parisDateTime');
const { DEACTIVATION_ALERT_AFTER_HOURS } = require('../../finance/constants/paymentLinks');
const { roundMoneyOrZero } = require('../../../shared/money');
const { owedOnDuplicate, duplicatePayment } = require('../../pricing/utils/pricing/refunds/owed');
const { isDirectChannel } = require('../../calendar/utils/platformNameFormat');
const platformLinks = require('../../calendar/utils/platformLinks');

// The iCal source's own name, else the platform as every page writes it (« GreenGo », « Gîtes de
// France »), never the stored key (2026-10-27 spec review).
function platformNameOf(resa) {
  return String(resa.sourceName || '').trim() || platformDisplay(resa.platform || resa.sourcePlatformKey);
}

// specs/site/public-request-abuse-and-grouping.md rule 9 — website requests are mailed one at a time only
// for the first of a 15-minute window; the following ones wait for one summary.
const SITE_DEVIS_DIGEST = 'site-devis';

// specs/site/public-request-abuse-and-grouping.md rule 33 — a value typed by a visitor or read from a feed is one
// line of an operator e-mail: a line break would forge lines of its own (a fake instruction, a fake link).
// The mails here are plain text; control characters and Unicode line separators become a space.
function oneLine(value) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\p{Cf}/gu, '').replace(/ {2,}/g, ' ').trim();
}

function euro(n) {
  return `${roundMoneyOrZero(n).toFixed(2).replace('.', ',')} €`;
}

// ISO (YYYY-MM-DD) → DD/MM/YYYY for human-facing notification copy; pass through anything else.
function frDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}

// Whole nights between two ISO dates (UTC midnight diff); 0 when either is missing/invalid.
function nightsBetween(startDate, endDate) {
  const ms = new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.round(ms / 86400000));
}

// ISO → DD/MM, the short form of a date change line.
function frDay(iso) {
  const m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${m[2]}/${m[1]}` : String(iso || '');
}

function nightsLabel(n) {
  return `${n} nuit${n > 1 ? 's' : ''}`;
}

function joinUrl(base, path) {
  const b = String(base || '').trim().replace(/\/+$/, '');
  if (!b) return '';
  return `${b}${path}`;
}

function buildNotificationService({
  db = realDb,
  settingsModel = realSettingsModel,
  emailServiceFactory = createEmailService,
  pushService = realPushService,
  logger = console,
  digest = null,
} = {}) {
  // Built lazily: a suite that injects a minimal database without the digest tables never reaches it.
  let digestStore = digest;
  // The summaries already pushed (by their first row id), so a retried e-mail never pushes again.
  const pushed = new Set();
  const siteDigest = () => {
    if (!digestStore) digestStore = buildNotificationDigest({ db });
    return digestStore;
  };
  // Fire a Web Push for a new booking, independently of the email settings (it's gated by the
  // per-user push preferences, not by SMTP/recipient). Fully isolated — never throws.
  async function pushNewReservation(payload) {
    try { await pushService.sendToPref('newReservation', payload); }
    catch (err) { logger.warn('[notificationService.push]', err && err.message ? err.message : err); }
  }
  // Resolve the common send context, or a reason to skip. Never throws.
  function resolveContext() {
    const notif = settingsModel.notificationSettings();
    if (!notif.enabled) return { skip: 'disabled' };
    if (!settingsModel.smtpConfigured()) return { skip: 'smtp_not_configured' };
    const recipient = notif.recipientEmail || notif.fromEmail;
    if (!recipient) return { skip: 'no_recipient' };
    return { recipient, publicUrl: notif.publicUrl };
  }

  async function deliver({ recipient, subject, text, replyTo }) {
    const svc = emailServiceFactory(settingsModel.decryptedSmtpSettings());
    if (!svc.isConfigured) return { sent: false, skipped: 'smtp_not_configured' };
    await svc.send({ to: recipient, subject, text, ...(replyTo ? { replyTo } : {}) });
    return { sent: true };
  }

  function loadDevis(devisId) {
    const row = db.prepare(`
      SELECT r.*, c.firstName, c.lastName, c.email AS clientEmail, c.phone AS clientPhone,
             p.name AS propertyName
        FROM reservations r
        LEFT JOIN clients c    ON c.id = r.clientId
        LEFT JOIN properties p ON p.id = r.propertyId
       WHERE r.id = ? AND r.kind = 'devis'
    `).get(Number(devisId));
    if (!row) return null;
    row.options = db.prepare(`
      SELECT o.title, o.showsPlanningCard, ro.quantity, ro.totalPrice, ro.offered
        FROM reservation_options ro
        LEFT JOIN options o ON o.id = ro.optionId
       WHERE ro.reservationId = ?
    `).all(Number(devisId));
    row.resources = db.prepare(`
      SELECT r.name, rr.quantity, rr.totalPrice, rr.offered
        FROM reservation_resources rr
        LEFT JOIN resources r ON r.id = rr.resourceId
       WHERE rr.reservationId = ?
    `).all(Number(devisId));
    return row;
  }

  function lineLabel(name, totalPrice, offered) {
    const label = oneLine(name) || 'Élément';
    return `  - ${label} : ${Number(offered) === 1 ? 'offert (0 €)' : euro(totalPrice)}`;
  }

  function buildDevisEmail(devis, publicUrl, { updated = false, messageDropped = false } = {}) {
    const client = oneLine(`${devis.firstName || ''} ${devis.lastName || ''}`);
    const ref = devis.devisNumber ? ` #${oneLine(devis.devisNumber)}` : '';
    const subject = `${updated ? 'Demande de devis mise à jour' : 'Nouvelle demande de devis'}${ref} — ${oneLine(devis.propertyName)}`.trim();

    const lines = [
      updated
        ? 'Le client a renvoyé sa demande depuis le site : le devis a été mis à jour.'
        : 'Nouvelle demande de devis reçue depuis le site.',
      // specs/site/public-request-abuse-and-grouping.md rule 22.
      ...(messageDropped ? ['Son message n’a pas été ajouté : 10 messages déjà ajoutés à ce devis.'] : []),
      '',
      `Logement : ${oneLine(devis.propertyName)}`,
      `Client : ${client || '—'}`,
      `Email : ${oneLine(devis.clientEmail) || '—'}`,
      `Téléphone : ${oneLine(devis.clientPhone) || '—'}`,
      `Séjour : du ${frDate(devis.startDate)} au ${frDate(devis.endDate)}`,
      `Voyageurs : ${Number(devis.adults || 0)} adulte(s), ${Number(devis.teens || 0)} ado(s), ${Number(devis.children || 0)} enfant(s), ${Number(devis.babies || 0)} bébé(s)`,
    ];
    if (devis.options && devis.options.length) {
      lines.push('', 'Options :');
      for (const o of devis.options) lines.push(lineLabel(o.title, o.totalPrice, o.offered));
    }
    // Planning-card options booked from the site have no scheduled slot — the operator must contact the
    // guest to arrange the time (specs/site/public-planning-options.md §3 rule 5).
    const toSchedule = (devis.options || []).filter((o) => o.showsPlanningCard);
    if (toSchedule.length) {
      lines.push('', 'À planifier avec le client (horaire à convenir) :');
      for (const o of toSchedule) lines.push(`- ${oneLine(o.title)} ×${Number(o.quantity || 1)}`);
    }
    if (devis.resources && devis.resources.length) {
      lines.push('', 'Ressources :');
      for (const r of devis.resources) lines.push(lineLabel(r.name, r.totalPrice, r.offered));
    }
    lines.push('', `Montant du séjour : ${euro(devis.finalPrice)}`);
    if (Number(devis.touristTaxTotal || 0) > 0) lines.push(`Taxe de séjour : ${euro(devis.touristTaxTotal)}`);

    const link = joinUrl(publicUrl, `/reservations/new?mode=devis&devisId=${Number(devis.id)}`);
    if (link) lines.push('', `Ouvrir le devis : ${link}`);

    return { subject, text: lines.join('\n') };
  }

  function loadReservation(reservationId) {
    return db.prepare(`
      SELECT r.*, c.firstName, c.lastName, p.name AS propertyName, s.name AS sourceName
        FROM reservations r
        LEFT JOIN clients c       ON c.id = r.clientId
        LEFT JOIN properties p    ON p.id = r.propertyId
        LEFT JOIN ical_sources s  ON s.id = r.sourceIcalSourceId
       WHERE r.id = ?
    `).get(Number(reservationId));
  }

  function buildReservationEmail(resa, publicUrl) {
    const guest = oneLine(resa.icalOriginalSummary) || oneLine(`${resa.firstName || ''} ${resa.lastName || ''}`);
    const platform = oneLine(platformNameOf(resa));
    const subject = `Nouvelle réservation ${platform} — ${oneLine(resa.propertyName)}`.trim();
    const nights = nightsBetween(resa.startDate, resa.endDate);
    const lines = [
      'Nouvelle réservation importée via iCal.',
      '',
      `Plateforme : ${platform || '—'}`,
      `Logement : ${oneLine(resa.propertyName)}`,
      `Client : ${guest || '—'}`,
      `Séjour : du ${frDate(resa.startDate)} au ${frDate(resa.endDate)}${nights ? ` (${nightsLabel(nights)})` : ''}`,
    ];
    const link = joinUrl(publicUrl, `/reservations/${Number(resa.id)}`);
    if (link) lines.push('', `Ouvrir la réservation : ${link}`);
    return { subject, text: lines.join('\n') };
  }

  /**
   * A website request, new or updated in place (`{ updated: true }`, rule 16). The first of a 15-minute
   * window is pushed and mailed at once; the following ones are kept for one summary at the end of the
   * window (rule 9), sent by `flushDueDigests`. Never refuses anything, never throws.
   */
  async function notifyNewSiteDevis(devisId, { updated = false, messageDropped = false } = {}) {
    try {
      const devis = loadDevis(devisId);
      if (!devis) return { sent: false, skipped: 'not_found' };
      await flushDueDigests();
      // The grouping is best effort too: a store it cannot read mails this request on its own.
      let admission = { immediate: true };
      try {
        admission = siteDigest().admit({ key: SITE_DEVIS_DIGEST, refId: devis.id, kind: updated ? (messageDropped ? 'updated-capped' : 'updated') : 'new' });
      } catch (err) {
        logger.warn('[notificationService.digest]', err && err.message ? err.message : err);
      }
      if (!admission.immediate) return { sent: false, queued: true };
      // Push (independent of email settings).
      const client = `${String(devis.firstName || '').trim()} ${String(devis.lastName || '').trim()}`.trim();
      const clientProperty = [client, devis.propertyName].map((s) => String(s || '').trim()).filter(Boolean).join(' · ');
      await pushNewReservation({
        title: updated ? 'Demande de devis mise à jour' : 'Nouvelle demande de devis',
        body: clientProperty,
        url: `/reservations/new?mode=devis&devisId=${Number(devis.id)}`,
      });
      // Email (its own gating).
      const ctx = resolveContext();
      if (ctx.skip) return { sent: false, skipped: ctx.skip };
      const { subject, text } = buildDevisEmail(devis, ctx.publicUrl, { updated, messageDropped });
      return await deliver({ recipient: ctx.recipient, subject, text });
    } catch (err) {
      logger.warn('[notificationService.notifyNewSiteDevis]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  /**
   * One line per quote, not per request (fixed at the 2026-10-27 spec review: one stay sent 13 times
   * read as 13 lines). A quote counts as new when one of its requests created it in the window, as
   * updated otherwise; its line says how many requests it gathered.
   */
  function groupDigestItems(items) {
    const groups = [];
    const byRef = new Map();
    items.forEach((item) => {
      const key = item.refId ? Number(item.refId) : null;
      let group = key !== null ? byRef.get(key) : null;
      if (!group) {
        group = { refId: item.refId, created: false, updates: 0, capped: false };
        groups.push(group);
        if (key !== null) byRef.set(key, group);
      }
      if (String(item.kind).startsWith('updated')) group.updates += 1;
      else group.created = true;
      if (item.kind === 'updated-capped') group.capped = true;
    });
    return groups;
  }

  function digestTag(group) {
    const updates = `${group.updates} mise${group.updates > 1 ? 's' : ''} à jour`;
    let tag;
    if (group.created) tag = group.updates ? `nouvelle, puis ${updates}` : 'nouvelle';
    else tag = group.updates > 1 ? updates : 'mise à jour';
    return group.capped ? `${tag}, message non ajouté : limite atteinte` : tag;
  }

  function buildSiteDigestEmail(items, publicUrl) {
    const groups = groupDigestItems(items);
    const fresh = groups.filter((g) => g.created).length;
    const updatedCount = groups.length - fresh;
    const parts = [];
    if (fresh) parts.push(`${fresh} nouvelle${fresh > 1 ? 's' : ''} demande${fresh > 1 ? 's' : ''} du site`);
    if (updatedCount) parts.push(`${updatedCount} demande${updatedCount > 1 ? 's' : ''} mise${updatedCount > 1 ? 's' : ''} à jour`);
    const subject = parts.join(', ');
    const lines = [`${subject.charAt(0).toUpperCase()}${subject.slice(1)} depuis le dernier e-mail.`, ''];
    groups.forEach((group) => {
      const devis = group.refId ? loadDevis(group.refId) : null;
      const tag = digestTag(group);
      if (!devis) { lines.push(`- (${tag}) demande supprimée depuis`); return; }
      const client = oneLine(`${devis.firstName || ''} ${devis.lastName || ''}`) || '—';
      const ref = devis.devisNumber ? `#${devis.devisNumber} ` : '';
      lines.push(`- ${ref}(${tag}) ${client} — ${oneLine(devis.propertyName)}, du ${frDate(devis.startDate)} au ${frDate(devis.endDate)}, ${euro(devis.finalPrice)}`);
    });
    const link = joinUrl(publicUrl, '/devis');
    if (link) lines.push('', `Voir les devis : ${link}`);
    return { subject: `${subject.charAt(0).toUpperCase()}${subject.slice(1)}`, text: lines.join('\n') };
  }

  /**
   * The summaries whose 15-minute window has ended (rule 9): one push and one e-mail each. Called by
   * the scheduler every minute and before every new notification. Best effort, never throws.
   */
  async function flushDueDigests() {
    let due = [];
    try { due = siteDigest().takeDue(); } catch (err) {
      logger.warn('[notificationService.flushDueDigests]', err && err.message ? err.message : err);
      return { sent: 0 };
    }
    let sent = 0;
    for (const { key, items, ids } of due) {
      if (key !== SITE_DEVIS_DIGEST) continue;
      // The rows go once the summary left — or when nothing could ever send it (notifications off, no
      // SMTP): a failed send keeps them for the next flush, a sent one is never sent twice.
      try {
        const ctx = resolveContext();
        const email = buildSiteDigestEmail(items, ctx.publicUrl || '');
        // The push has its own gating, as on the immediate path: an operator who reads pushes only
        // still gets the summary. Sent once, before the e-mail, which alone may be retried.
        if (!pushed.has(ids[0])) {
          if (pushed.size > 1000) pushed.clear();
          pushed.add(ids[0]);
          await pushNewReservation({ title: email.subject, body: 'Demandes de devis du site', url: '/devis' });
        }
        if (ctx.skip) { siteDigest().settle(ids, true); continue; }
        const result = await deliver({ recipient: ctx.recipient, subject: email.subject, text: email.text });
        siteDigest().settle(ids, true);
        if (result.sent) sent += 1;
      } catch (err) {
        try { siteDigest().settle(ids, false); } catch { /* the stale mark frees them later */ }
        logger.warn('[notificationService.flushDueDigests]', err && err.message ? err.message : err);
      }
    }
    return { sent };
  }

  async function notifyNewIcalReservation(reservationId) {
    try {
      const resa = loadReservation(reservationId);
      if (!resa) return { sent: false, skipped: 'not_found' };
      // Push (independent of the email settings + the iCal email channel toggle). Body shows the
      // guest + property + start date (specs/guest-app/pwa-push-notifications.md §3.3 rule 11).
      const platform = platformNameOf(resa);
      const guest = String(resa.icalOriginalSummary || '').trim()
        || `${String(resa.firstName || '').trim()} ${String(resa.lastName || '').trim()}`.trim();
      const guestProperty = [guest, resa.propertyName].map((s) => String(s || '').trim()).filter(Boolean).join(' · ');
      // Body shows the guest + property + the stay dates + the number of nights (request 2026-06-25).
      const nights = nightsBetween(resa.startDate, resa.endDate);
      const stay = resa.startDate
        ? ` — du ${frDate(resa.startDate)} au ${frDate(resa.endDate)}${nights ? ` · ${nightsLabel(nights)}` : ''}`
        : '';
      await pushNewReservation({
        title: `Nouvelle réservation${platform ? ` ${platform}` : ''}`,
        body: `${guestProperty}${stay}`.trim(),
        url: `/reservations/${Number(resa.id)}`,
      });
      // Email — per-channel switch (spec site-booking-notifications §3 rule 9b) + master gating.
      if (!settingsModel.notificationSettings().icalReservationEnabled) {
        return { sent: false, skipped: 'ical_disabled' };
      }
      const ctx = resolveContext();
      if (ctx.skip) return { sent: false, skipped: ctx.skip };
      const { subject, text } = buildReservationEmail(resa, ctx.publicUrl);
      return await deliver({ recipient: ctx.recipient, subject, text });
    } catch (err) {
      logger.warn('[notificationService.notifyNewIcalReservation]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  // specs/platforms/ical-date-change-auto-approval.md rule 9 — a date change was applied to a platform stay (by the
  // sync, or by « Approuver »). A platform that leaves its amounts to the operator gets « Montants à mettre à jour »,
  // with the platform link when a plugin knows it. Never throws, never mails the guest.
  async function notifyIcalDateChange(reservationId, { previousStart, previousEnd, auto = false } = {}) {
    try {
      const resa = loadReservation(reservationId);
      if (!resa) return { sent: false, skipped: 'not_found' };
      const platform = platformNameOf(resa);
      const amountsOpen = !isDirectChannel(resa.platform) && !platformLinks.updatesAmountsItself(resa.platform);
      const platformUrl = amountsOpen ? platformLinks.linkFor(resa) : null;
      const guest = String(resa.icalOriginalSummary || '').trim()
        || `${String(resa.firstName || '').trim()} ${String(resa.lastName || '').trim()}`.trim();
      const guestProperty = [guest, resa.propertyName].map((s) => String(s || '').trim()).filter(Boolean).join(' · ');
      const delta = nightsBetween(resa.startDate, resa.endDate) - nightsBetween(previousStart, previousEnd);
      const deltaLabel = delta === 0 ? '' : ` (${nightsLabel(Math.abs(delta))} de ${delta > 0 ? 'plus' : 'moins'})`;
      let action = '';
      if (amountsOpen) action = platformUrl ? platformLinks.actionLabelFor(resa.platform) : 'À mettre à jour à la main dans la fiche';
      const ficheUrl = `/reservations/${Number(resa.id)}`;
      await pushNewReservation({
        title: `Dates modifiées${platform ? ` · ${platform}` : ''}${amountsOpen ? ' — montants à mettre à jour' : ''}`,
        body: `${guestProperty} — du ${frDay(previousStart)} au ${frDay(previousEnd)} → du ${frDay(resa.startDate)} au ${frDay(resa.endDate)}${deltaLabel}${action ? `. ${action}` : ''}`.trim(),
        url: platformUrl || ficheUrl,
      });
      if (!settingsModel.notificationSettings().icalReservationEnabled) return { sent: false, skipped: 'ical_disabled' };
      const ctx = resolveContext();
      if (ctx.skip) return { sent: false, skipped: ctx.skip };
      const lines = [
        `Dates modifiées par ${oneLine(platform) || 'la plateforme'}, ${auto ? 'appliquées automatiquement' : 'approuvées'}.`,
        '',
        `Logement : ${oneLine(resa.propertyName)}`,
        `Client : ${oneLine(guest) || '—'}`,
        `Avant : du ${frDate(previousStart)} au ${frDate(previousEnd)}`,
        `Maintenant : du ${frDate(resa.startDate)} au ${frDate(resa.endDate)}${deltaLabel}`,
      ];
      if (amountsOpen) lines.push('', 'Les montants de la plateforme sont à mettre à jour.');
      if (platformUrl) lines.push(`${action} : ${platformUrl}`);
      const link = joinUrl(ctx.publicUrl, ficheUrl);
      if (link) lines.push(`Ouvrir la fiche : ${link}`);
      return await deliver({
        recipient: ctx.recipient,
        subject: `Dates modifiées ${oneLine(platform)} — ${oneLine(resa.propertyName)}`.trim(),
        text: lines.join('\n'),
      });
    } catch (err) {
      logger.warn('[notificationService.notifyIcalDateChange]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  // `origin` — 'payment' (a paid online booking landed on taken dates) or 'ical' (a feed event overlaps
  // nights already held, specs/platforms/lodgify-decommission.md §3 rule 8, every feed since
  // specs/platforms/ical-import-hardening.md rule 3).
  const CONFLICT_COPY = {
    payment: {
      title: 'Conflit de dates — paiement en ligne',
      lines: [
        'Un paiement en ligne a été réglé pour un séjour dont les dates ne sont plus disponibles.',
        'La réservation a été créée (le client a payé) mais ses dates chevauchent une autre réservation.',
        'Action requise : remboursement ou relogement.',
      ],
    },
    // specs/platforms/ical-import-hardening.md rule 3 — any feed, not only Booking's: the platform is named.
    ical: (resa) => {
      const platform = String(resa.platform || resa.sourceName || '').trim() || 'iCal';
      return {
        title: `Conflit de dates — flux ${platform}`,
        lines: [
          `Le flux iCal ${platform} annonce un séjour qui chevauche des nuits déjà prises dans GuestFlow.`,
          'La réservation a été créée pour ne rien perdre : ce peut être deux séjours accolés ou un surbooking.',
          `Action requise : vérifier sur ${platform}, puis supprimer le doublon ou reloger.`,
        ],
      };
    },
  };
  const conflictCopy = (resa, origin) => {
    const copy = CONFLICT_COPY[origin] || CONFLICT_COPY.payment;
    return typeof copy === 'function' ? copy(resa) : copy;
  };

  // specs/payments/payment-link-lifecycle.md rule 39 — a platform booking on nights another stay holds (an acompte paid,
  // or another platform's stay): an over-booking, said as such, naming the stay that holds them.
  function heldCopyOf(resa, origin) {
    if (origin !== 'ical') return null;
    let holder = null;
    try {
      const { heldOverlaps, stayRefs } = require('../../reservations/utils/datesTaken');
      const [row] = heldOverlaps(db, { ...resa, excludeIds: [resa.id] });
      if (row) holder = { row, ref: stayRefs(db, [row], String(resa.startDate || '').slice(0, 4))[0] };
    } catch { holder = null; }
    if (!holder) return null;
    const platform = String(resa.platform || resa.sourceName || '').trim() || 'iCal';
    const { isDirectChannel } = require('../../calendar/utils/platformNameFormat');
    const by = isDirectChannel(holder.row.platform)
      ? `Dates réservées par l’acompte de ${holder.ref.label}.`
      : `Dates réservées par la réservation ${String(holder.row.platform || '').trim()} ${holder.ref.label}.`;
    return {
      title: `Surbooking : ${platform} sur des dates réservées`,
      lines: [
        `Le flux iCal ${platform} annonce un séjour sur des dates déjà réservées dans GuestFlow.`,
        `${by} Annuler l’une des deux réservations.`,
      ],
      heldBy: holder.ref,
    };
  }

  function buildConflictEmail(resa, publicUrl, origin = 'payment') {
    const copy = heldCopyOf(resa, origin) || conflictCopy(resa, origin);
    const guest = oneLine(`${resa.firstName || ''} ${resa.lastName || ''}`);
    const subject = `⚠️ ${copy.title} (${oneLine(resa.propertyName)})`;
    const lines = [
      ...copy.lines,
      '',
      `Logement : ${oneLine(resa.propertyName)}`,
      `Client : ${guest || '—'}`,
      `Séjour : du ${frDate(resa.startDate)} au ${frDate(resa.endDate)}`,
    ];
    if (copy.heldBy) lines.push(`Réservation qui tient ces dates : ${copy.heldBy.label}`);
    const link = joinUrl(publicUrl, `/reservations/${Number(resa.id)}`);
    if (link) lines.push('', `Ouvrir la réservation : ${link}`);
    if (copy.heldBy) {
      const other = joinUrl(publicUrl, copy.heldBy.url);
      if (other) lines.push(`Ouvrir la réservation qui tient ces dates : ${other}`);
    }
    return { subject, text: lines.join('\n') };
  }

  // Admin alert when a paid online full-payment was converted onto now-unavailable dates
  // (specs/site/public-online-payment.md §3 rule 5). Best-effort: never throws.
  async function notifyBookingConflict(reservationId, { origin = 'payment' } = {}) {
    try {
      const resa = loadReservation(reservationId);
      if (!resa) return { sent: false, skipped: 'not_found' };
      await pushNewReservation({
        title: `⚠️ ${(heldCopyOf(resa, origin) || conflictCopy(resa, origin)).title}`,
        body: [`${String(resa.firstName || '').trim()} ${String(resa.lastName || '').trim()}`.trim(), resa.propertyName].map((s) => String(s || '').trim()).filter(Boolean).join(' · '),
        url: `/reservations/${Number(resa.id)}`,
      });
      const ctx = resolveContext();
      if (ctx.skip) return { sent: false, skipped: ctx.skip };
      const { subject, text } = buildConflictEmail(resa, ctx.publicUrl, origin);
      return await deliver({ recipient: ctx.recipient, subject, text });
    } catch (err) {
      logger.warn('[notificationService.notifyBookingConflict]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  // specs/plugins/plugins-phase-3a-online-payment.md rule 8 — a link GuestFlow had abandoned (stay cancelled,
  // amount replaced) but could not deactivate was paid anyway. Nothing is recorded on the stay: the
  // admin refunds from the provider. Best-effort: never throws.
  // Rule 23 — `settledOn`: the link was retired because its amount was already settled another way on
  // that earlier day; the payment may be a second one, or the same money recorded by hand: to check.
  const PAID_AFTER_CANCEL_TITLE = '⚠️ Paiement reçu sur un lien annulé';
  const PAID_AFTER_SETTLED_TITLE = '⚠️ Paiement à vérifier sur un lien retiré';
  // A link paid for an amount other than the one its quote asks today (quote re-priced after the link
  // was minted, or a link older than the current amount rules): the payment is booked at what the guest
  // really paid, the rest stays due.
  const PAID_TWICE_TITLE = '⚠️ Devis payé deux fois';
  const PAID_OTHER_AMOUNT_TITLE = '⚠️ Paiement reçu d’un autre montant que le devis';
  const eurosFr = (cents) => (Number(cents || 0) / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  // specs/payments/payment-link-lifecycle.md rule 42 (re-review of #902, R1) — a link withdrawn by hand, paid before, booked
  // later on nights closed since (`closed`) or taken by another stay (`taken`): the treatment of rule 33.
  const PAID_UNAVAILABLE_TITLES = { closed: '⚠️ Paiement reçu sur des dates fermées', taken: '⚠️ Paiement reçu sur des dates déjà prises' };
  // specs/payments/payment-link-lifecycle.md rule 63 (audit R11 M1) — beside an installment plan the payment is not the stay's.
  const PAID_BESIDE_PLAN_TITLE = '⚠️ Paiement à rembourser : échéancier en place';
  function buildPaidAfterCancelEmail(resa, link, publicUrl, { settledOn = null, amountMismatch = null, doublePaid = false, duplicateCents, confirmationSent = true, nightsUnavailable = null, datesTaken = false, takenBy = null, livePayment = false, installmentPlan = false } = {}) {
    const amount = eurosFr(doublePaid && duplicateCents != null ? owedOnDuplicate({ paidCents: link.amountCents, ...duplicatePayment(duplicateCents) }).owedCents : link.amountCents);
    const owner = String(resa.kind) === 'devis' ? 'le devis' : 'le séjour';
    const ref = resa.devisNumber || `#${Number(resa.id)}`;
    const title = (installmentPlan && PAID_BESIDE_PLAN_TITLE) || PAID_UNAVAILABLE_TITLES[nightsUnavailable]
      || (doublePaid ? PAID_TWICE_TITLE : amountMismatch ? PAID_OTHER_AMOUNT_TITLE : (settledOn ? PAID_AFTER_SETTLED_TITLE : PAID_AFTER_CANCEL_TITLE));
    const subject = `${title} — ${ref} · ${amount}`;
    const soldeLine = amountMismatch && amountMismatch.balanceSettled
      ? `solde déjà perçu (${eurosFr(amountMismatch.balanceCents)})`
      : amountMismatch && `solde porté à ${eurosFr(amountMismatch.balanceCents)}`;
    // specs/payments/payment-link-lifecycle.md rule 33 — a link withdrawn because its dates were taken, paid before its
    // deactivation reached the provider.
    const intro = installmentPlan
      ? [
        'Un lien retiré parce que ces dates venaient d’être réservées a été payé, alors que le séjour a un échéancier.',
        'Le paiement n’est pas enregistré sur le séjour : l’échéancier porte déjà tout le montant avant l’arrivée.',
        'Action requise : rembourser ce paiement, ou supprimer l’échéancier pour l’enregistrer sur le séjour.',
      ]
      : datesTaken
      ? [
        `Un lien retiré parce que ces dates venaient d’être réservées${takenBy ? ` (${oneLine(takenBy)})` : ''} a été payé avant sa désactivation.`,
        'Le paiement est enregistré sur le séjour, en conflit de dates. Aucun e-mail de confirmation n’a été envoyé au client.',
        'Action requise : déplacer le séjour ou le rembourser.',
      ]
      : livePayment && nightsUnavailable === 'closed'
      ? [
        'Un lien de paiement a été payé pour des nuits où le logement est fermé.',
        'Le paiement est enregistré sur le séjour. Aucun e-mail de confirmation n’a été envoyé au client.',
        'Action requise : déplacer le séjour ou le rembourser.',
      ]
      : PAID_UNAVAILABLE_TITLES[nightsUnavailable]
      ? [
        nightsUnavailable === 'closed'
          ? 'Un lien retiré à la main avait été payé avant son retrait ; le logement est depuis fermé sur ces dates.'
          : 'Un lien retiré à la main avait été payé avant son retrait ; ces dates sont depuis réservées par un autre séjour.',
        'Le paiement est enregistré sur le séjour. Aucun e-mail de confirmation n’a été envoyé au client.',
        'Action requise : déplacer le séjour ou le rembourser.',
      ]
      : doublePaid
      ? [
        'Deux liens de paiement du même devis ont été payés.',
        duplicateCents != null
          ? `Seule la part de l’acompte (${amount}) est payée deux fois ; le reste est enregistré comme solde.`
          : 'Le second paiement n’est pas enregistré une seconde fois sur le séjour.',
        duplicateCents != null
          ? 'Action requise : rembourser cette part depuis l’espace du prestataire de paiement.'
          : 'Action requise : rembourser ce paiement depuis l’espace du prestataire de paiement.',
      ]
      : amountMismatch && amountMismatch.balanceCents != null
      ? [
        ...(amountMismatch.depositReenabled
          ? [
            `Un lien d’acompte a été payé ${amount} alors que le séjour était passé sans acompte.`,
            'Acompte réactivé : payé par un lien retiré.',
            `Acompte enregistré à ${eurosFr(amountMismatch.receivedCents)} ; ${soldeLine}.`,
          ]
          : [
            `Un lien de paiement a été payé ${amount} alors que ${owner} demande aujourd’hui ${eurosFr(amountMismatch.expectedCents)}.`,
            `Acompte enregistré à ${eurosFr(amountMismatch.receivedCents)} (${eurosFr(amountMismatch.expectedCents)} demandés) ; ${soldeLine}.`,
          ]),
        ...(amountMismatch.excessCents ? [`Trop-perçu de ${eurosFr(amountMismatch.excessCents)} à rembourser.`] : []),
        ...(confirmationSent === false
          ? ['Aucun e-mail de confirmation n’a été envoyé au client. À vérifier : envoyer la confirmation au client.']
          : []),
      ]
      : amountMismatch
      ? [
        Number(amountMismatch.expectedCents) === Number(link.amountCents || 0)
          ? `Un lien de paiement a été payé ${amount} après un nouveau calcul du séjour.`
          : `Un lien de paiement a été payé ${amount} alors que ${owner} demande aujourd’hui ${eurosFr(amountMismatch.expectedCents)}.`,
        'Le séjour est enregistré au montant réellement reçu. Aucun e-mail de confirmation n’a été envoyé au client.',
        Number(amountMismatch.expectedCents) > Number(link.amountCents || 0)
          ? `Le reste (${eurosFr(Number(amountMismatch.expectedCents) - Number(link.amountCents || 0))}) est à percevoir : il est porté sur le complément d’arrivée.`
          : Number(amountMismatch.expectedCents) === Number(link.amountCents || 0)
            ? 'Le montant reçu couvre ce que le séjour demande.'
            : `Trop-perçu de ${eurosFr(Number(link.amountCents || 0) - Number(amountMismatch.expectedCents))} à rembourser.`,
        Number(amountMismatch.expectedCents) === Number(link.amountCents || 0)
          ? 'À vérifier : envoyer la confirmation au client.'
          : 'À vérifier : envoyer la confirmation au client une fois la différence réglée.',
      ]
      : settledOn
      ? [
        `Un lien de paiement a été payé alors que ce montant était déjà noté réglé le ${settledOn.split('-').reverse().join('/')}.`,
        'Le paiement n’est pas enregistré une seconde fois sur le séjour.',
        'À vérifier : s’il s’agit d’un double paiement, le rembourser depuis l’espace du prestataire de paiement.',
      ]
      : [
        'Un client a payé un lien de paiement que GuestFlow avait annulé mais n’avait pas pu désactiver.',
        'Le paiement n’est pas enregistré sur le séjour.',
        'Action requise : rembourser ce paiement depuis votre espace du prestataire de paiement.',
      ];
    const lines = [
      ...intro,
      '',
      `Réservation : ${ref}`,
      `Montant : ${amount}`,
      `Logement : ${resa.propertyName || ''}`,
      `Séjour : du ${frDate(resa.startDate)} au ${frDate(resa.endDate)}`,
      ...(datesTaken && takenBy ? [`Dates prises par : ${oneLine(takenBy)}`] : []),
    ];
    const url = joinUrl(publicUrl, `/reservations/${Number(resa.id)}`);
    if (url) lines.push('', `Ouvrir la réservation : ${url}`);
    return { subject, text: lines.join('\n') };
  }

  // specs/payments/payment-link-lifecycle.md rule 4 — a payment on a link whose stay row is gone. There is no fiche
  // to open, so the mail names everything the refund needs and carries no link at all.
  const ORPHAN_PAID_TITLE = 'Paiement reçu sur un lien sans séjour';
  const LINK_TYPE_LABELS = { deposit: 'acompte', balance: 'solde', full: 'séjour', installment: 'échéance', complement: 'complément' };
  const parisDay = (value) => (value ? parisDateTimeLabel(value).split(' ')[0] : '');
  function buildOrphanPaidEmail(link, { paidAt = null, providerPaymentId = null } = {}) {
    const amount = eurosFr(link.amountCents);
    const subject = `${ORPHAN_PAID_TITLE} — ${amount}`;
    const lines = [
      'Un client a payé un lien de paiement dont le séjour n’existe plus dans GuestFlow.',
      'Le paiement n’est enregistré sur aucun séjour et aucun e-mail de confirmation n’a été envoyé.',
      'Action requise : retrouver le client et rembourser ce paiement depuis votre espace du prestataire de paiement.',
      '',
      `Lien : #${Number(link.id)}`,
      `Type : ${LINK_TYPE_LABELS[link.type] || oneLine(link.type)}`,
      `Montant : ${amount}`,
      `Créé le : ${parisDay(link.createdAt)}`,
      `Payé le : ${parisDay(paidAt || link.paidAt)}`,
      `Prestataire : ${oneLine(link.provider)}`,
      `Identifiant du lien chez le prestataire : ${oneLine(link.providerLinkId)}`,
      `Identifiant du paiement : ${oneLine(providerPaymentId || link.providerPaymentId)}`,
      `Ancien séjour : ${Number(link.reservationId)} (séjour supprimé)`,
    ];
    return { subject, text: lines.join('\n') };
  }

  async function notifyOrphanPaid(link, options) {
    const email = buildOrphanPaidEmail(link, options);
    await pushNewReservation({ title: ORPHAN_PAID_TITLE, body: email.subject.slice(`${ORPHAN_PAID_TITLE} — `.length) });
    const ctx = resolveContext();
    if (ctx.skip) return { sent: false, skipped: ctx.skip };
    return await deliver({ recipient: ctx.recipient, subject: email.subject, text: email.text });
  }

  // the outside-visit spec rule 41 — a link of an outside sale paid beyond what its document asks: booked in full, the surplus owed back.
  const STANDALONE_REFUND_TITLE = 'Paiement à rembourser sur une vente hors séjour';
  function buildStandaloneRefundEmail(link, { surplusCents = 0, cancelled = false } = {}) {
    const surplus = eurosFr(surplusCents);
    const subject = `${STANDALONE_REFUND_TITLE} — ${surplus}`;
    const lines = [
      cancelled
        ? 'Un client a payé un lien de paiement dont la vente hors séjour a été annulée depuis.'
        : 'Un client a payé un lien de paiement pour un montant supérieur à ce que sa vente hors séjour demande aujourd’hui.',
      'Le paiement est enregistré en entier sur la vente ; l’excédent est un remboursement dû.',
      'Action requise : rembourser l’excédent depuis votre espace du prestataire de paiement.',
      '',
      `Vente : ${oneLine(link.saleRef)}`,
      `Lien : #${Number(link.id)}`,
      `Montant payé : ${eurosFr(link.amountCents)}`,
      `Excédent à rembourser : ${surplus}`,
      `Identifiant du paiement : ${oneLine(link.providerPaymentId)}`,
    ];
    return { subject, text: lines.join('\n') };
  }

  async function notifyStandaloneRefund(link, options) {
    const email = buildStandaloneRefundEmail(link, options.standaloneSale);
    await pushNewReservation({ title: STANDALONE_REFUND_TITLE, body: email.subject.slice(`${STANDALONE_REFUND_TITLE} — `.length) });
    const ctx = resolveContext();
    if (ctx.skip) return { sent: false, skipped: ctx.skip };
    return await deliver({ recipient: ctx.recipient, subject: email.subject, text: email.text });
  }

  async function notifyPaidAfterCancel(link, options = {}) {
    try {
      if (link.saleRef) return await notifyStandaloneRefund(link, options);
      const resa = options.orphan ? null : loadReservation(link.reservationId);
      if (!resa) return await notifyOrphanPaid(link, options);
      const { subject } = buildPaidAfterCancelEmail(resa, link, '', options);
      const title = subject.split(' — ')[0];
      await pushNewReservation({ title, body: subject.slice(`${title} — `.length), url: `/reservations/${Number(resa.id)}` });
      const ctx = resolveContext();
      if (ctx.skip) return { sent: false, skipped: ctx.skip };
      const email = buildPaidAfterCancelEmail(resa, link, ctx.publicUrl, options);
      return await deliver({ recipient: ctx.recipient, subject: email.subject, text: email.text });
    } catch (err) {
      logger.warn('[notificationService.notifyPaidAfterCancel]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  // specs/payments/payment-link-lifecycle.md rule 20 — a lapsed link GuestFlow could not deactivate for 24 hours is
  // still payable at the provider: the admin deactivates it by hand (plugins-phase-3a rule 9 wording). A
  // payment on it would still be booked (rule 14), so this is a chore, not a money alert.
  function buildDeactivationStuckEmail(resa, link, publicUrl, providerLabel) {
    const amount = eurosFr(link.amountCents);
    const action = `Lien de paiement encore actif chez ${providerLabel} : à désactiver depuis ${providerLabel}.`;
    const lines = [
      action,
      `GuestFlow n’a pas pu désactiver ce lien expiré depuis plus de ${DEACTIVATION_ALERT_AFTER_HOURS} heures. Un paiement reçu dessus reste enregistré sur le séjour.`,
      '',
      `Lien : #${Number(link.id)} (${LINK_TYPE_LABELS[link.type] || oneLine(link.type)}, ${amount})`,
      `Identifiant du lien chez le prestataire : ${oneLine(link.providerLinkId)}`,
    ];
    if (resa) {
      lines.push(`Réservation : ${resa.devisNumber || `#${Number(resa.id)}`}`, `Logement : ${oneLine(resa.propertyName)}`);
      const url = joinUrl(publicUrl, `/reservations/${Number(resa.id)}`);
      if (url) lines.push('', `Ouvrir la réservation : ${url}`);
    }
    return { subject: `Lien de paiement encore actif chez ${providerLabel} — ${amount}`, text: lines.join('\n'), action };
  }

  async function notifyDeactivationStuck(link, { providerLabel = 'le prestataire de paiement' } = {}) {
    try {
      const resa = loadReservation(link.reservationId);
      const { action } = buildDeactivationStuckEmail(resa, link, '', providerLabel);
      await pushNewReservation({ title: 'Lien de paiement encore actif', body: action, ...(resa ? { url: `/reservations/${Number(resa.id)}` } : {}) });
      const ctx = resolveContext();
      if (ctx.skip) return { sent: false, skipped: ctx.skip };
      const email = buildDeactivationStuckEmail(resa, link, ctx.publicUrl, providerLabel);
      return await deliver({ recipient: ctx.recipient, subject: email.subject, text: email.text });
    } catch (err) {
      logger.warn('[notificationService.notifyDeactivationStuck]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  // specs/payments/payment-link-lifecycle.md rule 64 (re-review of #912, R1) — a link withdrawn for taken dates still shows a
  // payment in flight 24 h later: GuestFlow stops reading it and the guest is not told; the admin checks it by hand.
  const PAYMENT_IN_FLIGHT_ACTION = 'Paiement en cours depuis 24 h sur un lien retiré : à vérifier chez le prestataire.';
  function buildPaymentInFlightEmail(resa, link, publicUrl) {
    const lines = [
      PAYMENT_IN_FLIGHT_ACTION,
      'Ce lien a été retiré parce que ses dates ont été prises par une autre réservation. Le client n’a pas été prévenu automatiquement.',
      '',
      `Lien : #${Number(link.id)} (${LINK_TYPE_LABELS[link.type] || oneLine(link.type)}, ${eurosFr(link.amountCents)})`,
      `Identifiant du lien chez le prestataire : ${oneLine(link.providerLinkId)}`,
    ];
    if (resa) {
      lines.push(`Réservation : ${resa.reservationNumber || resa.devisNumber || `#${Number(resa.id)}`}`, `Logement : ${oneLine(resa.propertyName)}`);
      const url = joinUrl(publicUrl, `/reservations/${Number(resa.id)}`);
      if (url) lines.push('', `Ouvrir la réservation : ${url}`);
    }
    return { subject: `Paiement en cours sur un lien retiré — ${eurosFr(link.amountCents)}`, text: lines.join('\n') };
  }

  async function notifyPaymentInFlight(link) {
    try {
      const resa = loadReservation(link.reservationId);
      await pushNewReservation({ title: 'Paiement en cours sur un lien retiré', body: PAYMENT_IN_FLIGHT_ACTION, ...(resa ? { url: `/reservations/${Number(resa.id)}` } : {}) });
      const ctx = resolveContext();
      if (ctx.skip) return { sent: false, skipped: ctx.skip };
      const email = buildPaymentInFlightEmail(resa, link, ctx.publicUrl);
      return await deliver({ recipient: ctx.recipient, subject: email.subject, text: email.text });
    } catch (err) {
      logger.warn('[notificationService.notifyPaymentInFlight]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  /**
   * Tells the operator of something that happened outside a stay (specs/site/site-outside-resource-booking.md rule 23): one push on `channel` (the toggle governs
   * the push only) and one e-mail to the notification address typed by the operator (none typed: no e-mail; « notifications par email » off: none either), with a link on `publicUrl` built from `url`. Every value is a single line, whoever typed it.
   * `{ channel, title, body, url?, subject, lines }` → never throws.
   */
  async function notifyOperator({
    channel, title, body, url = '', subject, lines = [],
  }) {
    try {
      try {
        await pushService.sendToPref(channel, { title: oneLine(title), body: oneLine(body), ...(url ? { url } : {}) });
      } catch (err) { logger.warn('[notificationService.notifyOperator.push]', err && err.message ? err.message : err); }
      // The e-mail goes to the notification address when the operator typed one — never to the sender's own address — and does not depend on the push toggle;
      // « Activer les notifications par email » is the operator's master switch for every e-mail of this kind.
      const notif = settingsModel.notificationSettings();
      if (!notif.enabled) return { sent: false, skipped: 'disabled' };
      if (!settingsModel.smtpConfigured()) return { sent: false, skipped: 'smtp_not_configured' };
      if (!notif.explicitRecipientEmail) return { sent: false, skipped: 'no_recipient' };
      const link = url ? joinUrl(notif.publicUrl, url) : '';
      const text = [...lines.map(oneLine), ...(link ? ['', `Ouvrir dans GuestFlow : ${link}`] : [])].join('\n');
      return await deliver({ recipient: notif.explicitRecipientEmail, subject: oneLine(subject), text });
    } catch (err) {
      logger.warn('[notificationService.notifyOperator]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  /**
   * A message typed in the site's contact form, e-mailed at once to the notification address typed by the
   * operator, Reply-To the visitor (specs/site/site-welcome-badges-groups-contact.md rules 30-31). It is the only
   * copy: unlike every other operator e-mail this one says whether it left, and never swallows a failure —
   * `{ sent: true }`, or `{ sent: false, skipped }` (`disabled`, `smtp_not_configured`, `no_recipient`, `error`).
   * Never throws.
   */
  async function notifySiteContactMessage({ subject, text, replyTo }) {
    try {
      const notif = settingsModel.notificationSettings();
      if (!notif.enabled) return { sent: false, skipped: 'disabled' };
      if (!settingsModel.smtpConfigured()) return { sent: false, skipped: 'smtp_not_configured' };
      if (!notif.explicitRecipientEmail) return { sent: false, skipped: 'no_recipient' };
      return await deliver({ recipient: notif.explicitRecipientEmail, subject, text, replyTo });
    } catch (err) {
      logger.warn('[notificationService.notifySiteContactMessage]', err && err.message ? err.message : err);
      return { sent: false, skipped: 'error' };
    }
  }

  return { notifyOperator, notifySiteContactMessage, notifyNewSiteDevis, flushDueDigests, notifyNewIcalReservation, notifyIcalDateChange, notifyBookingConflict, notifyPaidAfterCancel, notifyDeactivationStuck, notifyPaymentInFlight, __test: { buildDevisEmail, buildSiteDigestEmail, buildReservationEmail, buildConflictEmail, buildPaidAfterCancelEmail, buildOrphanPaidEmail, buildStandaloneRefundEmail, buildDeactivationStuckEmail, buildPaymentInFlightEmail } };
}

const defaultService = buildNotificationService();
defaultService.buildNotificationService = buildNotificationService;

module.exports = defaultService;
