/**
 * Dashboard controller — aggregate endpoints feeding the Dashboard page. The linen shortage alert
 * belongs to the `linen` plugin (specs/plugins/plugins-phase-2-hosts.md rule 15).
 */

const emailLookupsModel = require('../../emails/models/emailLookupsModel');
const reservationsModel = require('../../reservations/models/reservationsModel');
const icalDateDriftModel = require('../../calendar/models/icalDateDriftModel');
const icalCancellationModel = require('../../calendar/models/icalCancellationModel');
const { emit: defaultEmitPluginEvent } = require('../../../plugins/sdk/eventBus');
const { validateApprovalCompensation } = require('../../reservations/utils/cancellationCompensations');
const { buildPaymentDeadlineRows } = require('../../payments/utils/paymentDeadlines');
const { decorateDeadlineRows } = require('../../payments/utils/pluginPaymentDeadlineDecorators');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const platformsModel = require('../../calendar/models/platformsModel');
const { DEFAULT_PAYOUT_DUE_DAYS } = require('../../../shared/platformPayout');
const { prepaidBadges } = require('../../pricing/utils/paymentTenders');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');

const { newBookingStatus } = require('../utils/newBookingStatus');

const datetimeKey = (value) => String(value || '').replace('T', ' ').slice(0, 19);

function buildController({
  reservationsModel: injectedReservationsModel = reservationsModel,
  listNewBookings = (window) => require('../../reservations/utils/newBookings').list(window),
  // voucher-paid-badge rule 4 — the prepaid tenders of the listed stays (one statement), badged by `prepaidBadges`.
  prepaidTendersOf = (ids) => require('../../payments/models/paymentSettlementsModel').buildModel(require('../../../database')).prepaidTendersOf(ids),
  // dashboard-ical-new-reservations rule 18 — the stored rows and book refunds of the listed stays (one statement each:
  // the home's statements never grow with the bookings), and the fiche's own headline of a row.
  stayRowsOf = (ids) => injectedReservationsModel.getRows?.(ids) || [],
  refundsOf = (ids) => require('../../finance/models/refundsModel').totalsByReservationIds(ids),
  headlineOf = (row, refunded) => require('../../reservations/controllers/reservationsSupport').storedHeadlineOf(row, refunded),
  icalDateDriftModel: injectedIcalDateDriftModel = icalDateDriftModel,
  icalCancellationModel: injectedIcalCancellationModel = icalCancellationModel,
  emitPluginEvent = defaultEmitPluginEvent,
  // Links abandoned by an approved cancellation are deactivated at the provider after the commit; a failure
  // leaves their retry marker (specs/plugins/plugins-phase-3a-online-payment.md rule 8).
  deactivateLinks = (links) => require('../../payments/utils/paymentLinkDeactivation').deactivateAbandonedLinks(links, { paymentLinksModel: require('../../payments/models/paymentLinksModel') }),
  notifyBookingConflict = (id, options) => require('../../emails/utils/notificationService').notifyBookingConflict(id, options),
  // specs/platforms/ical-date-change-auto-approval.md rule 9 — an approved date change tells the operator to update the amounts.
  notifyIcalDateChange = (id, options) => require('../../emails/utils/notificationService').notifyIcalDateChange(id, options),
  // Injected so the deadline endpoints stay testable without Qonto/SMTP: production wires the real
  // payments controller lazily (it pulls the Qonto client, which must not load with the dashboard).
  sendDepositRequest = (id) => require('../../payments/controllers/paymentsController').sendDepositRequestFor(id),
  sendBalanceRequest = (id) => require('../../payments/controllers/paymentsController').sendBalanceRequestFor(id),
  // specs/plugins/plugins-phase-3a-online-payment.md rule 5 — a request is a payment link: without a provider
  // the row offers no « Envoyer la demande / Relancer » and the endpoint refuses.
  hasPaymentProvider = () => Boolean(require('../../payments/utils/paymentProviders').active()),
  // specs/plugins/plugins-phase-3a-online-payment.md rule 25 — without a provider the request leaves as an
  // email the operator reads first: the id of the template that reads well without a link, or null.
  requestTemplateId = (type, requestSent) => {
    const { draftTemplateFor } = require('../../payments/utils/paymentRequestDraft');
    const templates = emailLookupsModel.paymentRequestTemplates(require('../../../database'));
    return draftTemplateFor(templates, type, requestSent);
  },
  // specs/payments/direct-installments.md rule 22 — the unpaid installments three days past their due date.
  lateInstallments = (today) => require('../../payments/controllers/installmentsController').lateInstallments(today),
  // specs/payments/payment-schedule-and-cancellation.md rule 60 — what cancelling now would keep, from the cancel's own figures.
  cancellationPreviewFor = (id) => require('../../reservations/controllers/reservationCancellationController').previewFor(id),
  // specs/payments/online-payment-notices.md rule 5 — the online payments recorded in the last 24 hours, one line each.
  receivedPayments = () => require('../../payments/utils/paymentsReceived').listReceived(require('../../../database')),
  today: injectedToday = null,
} = {}) {
  const resolveToday = () => injectedToday || getTodayIsoDate();
  // Rule 60 — a row offering the cancellation says what it would keep: the cancel's own figure, or no offer when the
  // cancel would refuse.
  const withCancellationPreview = (row) => {
    if (!row.canCancel) return { ...row, retainedDepositAmount: 0, keptFromGuest: 0 };
    const preview = cancellationPreviewFor(row.reservationId);
    return preview && preview.ok
      ? { ...row, retainedDepositAmount: preview.retainedDepositAmount, keptFromGuest: Number(preview.keptFromGuest) || 0 }
      : { ...row, canCancel: false, retainedDepositAmount: 0, keptFromGuest: 0 };
  };
  // One stay that fails to compute is drawn without its amount; it never breaks the card.
  const moneyOf = (row, refunds) => {
    try {
      return row ? newBookingStatus(row, headlineOf(row, refunds[row.id]?.book || 0)) : {};
    } catch (err) {
      console.error(`[newReservations] stay ${row.id}:`, err && err.message);
      return {};
    }
  };
  return {
    /**
     * GET /api/dashboard/ical-date-drift
     *
     * Returns every pending date-drift approval for iCal-locked reservations
     * (specs/platforms/ical-sync-override-locked-dates.md §4.3). Empty `alerts: []` when nothing pending.
     */
    icalDateDrift(req, res) {
      const alerts = injectedIcalDateDriftModel.listPending();
      return res.json({ alerts });
    },

    /**
     * POST /api/dashboard/ical-date-drift/:id/approve
     *
     * Applies the narrow date override on the reservation and flips the drift row to
     * outcome='approved' (atomic). Maps domain error codes to HTTP statuses.
     */
    approveIcalDateDrift(req, res) {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'INVALID_ID' });
      const result = injectedIcalDateDriftModel.approve(id);
      if (result.error) return res.status(result.status || 400).json({ error: result.error, ...(result.code ? { code: result.code } : {}), ...(result.field ? { field: result.field } : {}) });
      res.json({ ok: true });
      // Approved date override → plugins react after the response, so the committed approval can
      // never be turned into a 500 by them (specs/plugins/plugins-phase-1-sdk.md rule 9).
      if (result.reservationId) emitPluginEvent('reservation.updated', { reservationId: result.reservationId });
      if (result.conflict) Promise.resolve(notifyBookingConflict(result.reservationId, { origin: 'ical' })).catch(() => {});
      if (result.reservationId) {
        Promise.resolve(notifyIcalDateChange(result.reservationId, { previousStart: result.previousStart, previousEnd: result.previousEnd, auto: false })).catch(() => {});
      }
      return undefined;
    },

    /**
     * POST /api/dashboard/ical-date-drift/:id/reject
     *
     * Flips the drift row to outcome='rejected' without touching the reservation.
     */
    rejectIcalDateDrift(req, res) {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'INVALID_ID' });
      const result = injectedIcalDateDriftModel.reject(id);
      if (result.error) return res.status(result.status || 400).json({ error: result.error });
      return res.json({ ok: true });
    },

    /**
     * GET /api/dashboard/amounts-to-update
     *
     * The stays whose dates a platform changed and whose platform amounts are still to update
     * (specs/platforms/ical-date-change-auto-approval.md rule 11).
     */
    amountsToUpdate(req, res) {
      return res.json({ items: injectedIcalDateDriftModel.listAmountsToUpdate({ today: resolveToday() }) });
    },

    /**
     * POST /api/dashboard/amounts-to-update/:reservationId/done — « Montants à jour » (rule 11).
     */
    markAmountsToUpdateDone(req, res) {
      const reservationId = Number(req.params.reservationId);
      if (!Number.isInteger(reservationId) || reservationId <= 0) return res.status(400).json({ error: 'INVALID_ID' });
      if (injectedIcalDateDriftModel.markAmountsUpdated(reservationId) === 0) return res.status(404).json({ error: 'INTROUVABLE' });
      return res.json({ ok: true });
    },

    /**
     * GET /api/dashboard/ical-cancellation
     *
     * Returns every pending cancellation approval for iCal-imported reservations whose UID
     * has fallen out of every source feed (specs/platforms/ical-cancellation-approval.md §4.3).
     * Empty `alerts: []` when nothing pending.
     */
    icalCancellation(req, res) {
      const alerts = injectedIcalCancellationModel.listPending();
      return res.json({ alerts });
    },

    /**
     * POST /api/dashboard/ical-cancellation/:id/approve
     *
     * Atomically deletes the reservation + its ical_import_events mappings + writes a
     * history audit entry + flips the alert to outcome='approved' — and, when the body carries
     * `{ compensation: { expectedAmount, expectedDate?, notes? } }`, records the indemnity the
     * platform owes for the cancelled stay in that same transaction. Returns 200 with
     * `outcome: 'reservation_gone'` (idempotent shape) when the reservation was already
     * manually deleted between the sync and the approve click.
     */
    approveIcalCancellation(req, res) {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'INVALID_ID' });
      // Optional compensation block (specs/payments/cancellation-compensation.md §3.2): when the platform
      // owes an indemnity for the cancelled stay, it is created in the SAME transaction as the
      // deletion. Absent body ⇒ `null` ⇒ the historical delete-only behaviour, untouched.
      const parsedCompensation = validateApprovalCompensation((req.body || {}).compensation);
      if (!parsedCompensation.ok) {
        return res.status(400).json({ error: parsedCompensation.error, field: parsedCompensation.field });
      }
      const result = injectedIcalCancellationModel.approve(id, parsedCompensation.value);
      if (result.error) return res.status(result.status || 400).json({ error: result.error });
      res.json({ ok: true, outcome: result.outcome, compensationId: result.compensationId ?? null });
      // Approved cancellation → plugins react after the response (specs/plugins/plugins-phase-1-sdk.md
      // rule 9). Also fired on 'reservation_gone': a Google event may still exist as an orphan.
      if (result.reservationId) emitPluginEvent('reservation.cancelled', { reservationId: result.reservationId });
      if (result.cancelledLinks && result.cancelledLinks.length > 0) Promise.resolve(deactivateLinks(result.cancelledLinks)).catch(() => {});
      return undefined;
    },

    /**
     * POST /api/dashboard/ical-cancellation/:id/reject
     *
     * Flips the alert to outcome='rejected' without touching the reservation. The
     * dropped iCal mappings stay dropped (they were removed during the sync that raised
     * the alert and we don't restore them — spec §8).
     */
    rejectIcalCancellation(req, res) {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'INVALID_ID' });
      const result = injectedIcalCancellationModel.reject(id);
      if (result.error) return res.status(result.status || 400).json({ error: result.error });
      return res.json({ ok: true });
    },

    /**
     * GET /api/dashboard/new-reservations
     *
     * Returns every reservation created during the last 24 hours, whatever its origin, fully shaped
     * for display (specs/planning/dashboard-ical-new-reservations.md). Read-only notification card — empty
     * `alerts: []` when nothing arrived.
     */
    newReservations(req, res) {
      const listed = injectedReservationsModel.listNewReservations();
      const ids = listed.map((stay) => stay.reservationId);
      const tenders = prepaidTendersOf(ids);
      const rows = new Map(stayRowsOf(ids).map((row) => [row.id, row]));
      const refunds = refundsOf(ids);
      const stays = listed.map((stay) => ({
        ...stay, ...moneyOf(rows.get(stay.reservationId), refunds), prepaid: prepaidBadges(tenders.get(Number(stay.reservationId))),
      }));
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
      const alerts = [...stays, ...listNewBookings({ since })].sort(
        (a, b) => datetimeKey(b.createdAt).localeCompare(datetimeKey(a.createdAt)),
      );
      return res.json({ alerts });
    },

    /**
     * GET /api/dashboard/payments-received
     *
     * The online payments recorded on a stay during the last 24 hours (specs/payments/online-payment-notices.md rule 5),
     * every word written by the server. A stay listed in « Nouvelles réservations » is left out: its row says it all
     * (dashboard-ical-new-reservations rule 17). Empty `alerts: []` → no card.
     */
    paymentsReceived(req, res) {
      const listed = new Set(injectedReservationsModel.listNewReservations().map((stay) => Number(stay.reservationId)));
      return res.json({ alerts: receivedPayments().filter((line) => !listed.has(Number(line.reservationId))) });
    },

    /**
     * GET /api/dashboard/devis-transfer-to-link
     *
     * specs/payments/quote-full-or-installments.md rules 18-19 — the credits that name a devis without confirming it. Every word written by the server
     * (utils/devisPaymentsHome). Empty `alerts: []` → no card.
     */
    devisTransferToLink(req, res) {
      return res.json({ alerts: require('../../devis/utils/devisPaymentsHome').transfersCard(require('../../../database')) });
    },

    /**
     * GET /api/dashboard/repaired-reservation-numbers
     *
     * The stays the boot repair numbered (specs/reservations/reservation-number-and-search.md rule 15), ready to
     * render. Empty `alerts: []` once every one has been checked.
     */
    repairedReservationNumbers(req, res) {
      return res.json({ alerts: injectedReservationsModel.listRepairedNumbers() });
    },

    /**
     * POST /api/dashboard/repaired-reservation-numbers/:id/acknowledge
     *
     * « Vu » — the operator checked the stay; it leaves the card. 404 when it was not listed.
     */
    acknowledgeRepairedReservationNumber(req, res) {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'INVALID_ID' });
      if (!injectedReservationsModel.acknowledgeRepairedNumber(id)) return res.status(404).json({ error: 'NOT_FOUND' });
      return res.json({ ok: true });
    },

    /**
     * GET /api/dashboard/dates-taken
     *
     * The stays whose dates another stay took, told or not (specs/payments/payment-link-lifecycle.md rule 43): one row per
     * stay, every word written by the server (utils/datesTakenNotice.datesTakenCard). Empty `alerts: []` → no card.
     */
    datesTaken(req, res) {
      const { datesTakenCard } = require('../../reservations/utils/datesTakenNotice');
      return res.json({ alerts: datesTakenCard(require('../../../database'), { today: resolveToday() }) });
    },

    /**
     * POST /api/dashboard/dates-taken/:id/acknowledge
     *
     * « Vu » — the row leaves the card. 404 when it was not listed (or already seen).
     */
    acknowledgeDatesTaken(req, res) {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'INVALID_ID' });
      const { acknowledgeDatesTaken } = require('../../reservations/utils/datesTakenNotice');
      if (!acknowledgeDatesTaken(require('../../../database'), id)) return res.status(404).json({ error: 'NOT_FOUND' });
      return res.json({ ok: true });
    },

    /**
     * GET /api/dashboard/payment-deadlines
     *
     * Every direct reservation with a missed payment deadline (specs/payments/payment-schedule-and-cancellation.md
     * §3.4). Rows arrive ready to render: state, severity, amounts, days late, and which actions apply.
     * Empty `rows: []` when nothing is late — the card then draws nothing.
     */
    paymentDeadlines(req, res) {
      const today = resolveToday();
      // specs/platforms/platform-payout-due-date.md rule 12bis — the payout deadline is derived from the
      // departure and the PLATFORM's delay, so each candidate carries its platform's setting. Resolved
      // here (one lookup per distinct channel) to keep `paymentDeadlines` pure and clock-free.
      const payoutDaysByPlatform = new Map();
      const candidates = injectedReservationsModel.listPaymentDeadlineCandidates(today).map((row) => {
        const key = String(row.platform || 'direct').toLowerCase();
        if (!payoutDaysByPlatform.has(key)) {
          try { payoutDaysByPlatform.set(key, platformsModel.getPayoutDueDays(row.platform)); }
          catch (_) { payoutDaysByPlatform.set(key, DEFAULT_PAYOUT_DUE_DAYS); }
        }
        return { ...row, payoutDueDays: payoutDaysByPlatform.get(key) };
      });
      const canRequest = hasPaymentProvider();
      const rows = buildPaymentDeadlineRows(candidates, today, lateInstallments(today)).map(withCancellationPreview).map((row) => {
        if (canRequest || !row.remindType) return row;
        // Rule 25: no payment link to mint, so « Envoyer la demande » opens the request email as a draft.
        const templateId = requestTemplateId(row.remindType, Boolean(row.requestSent));
        return templateId
          ? { ...row, remindByEmail: true, remindTemplateId: templateId, remindNote: 'Aucun paiement en ligne : demande par email.' }
          : { ...row, remindType: null };
      });
      return res.json({ rows: decorateDeadlineRows(rows) });
    },

    /**
     * POST /api/dashboard/payment-deadlines/:id/snooze — { days? }
     *
     * Hides one row for a while. The échéances themselves never move (rule 18): what the guest was
     * promised — and the date the stay may be cancelled — is unchanged.
     */
    snoozePaymentDeadline(req, res) {
      const id = Number(req.params.id);
      const requested = Number(req.body && req.body.days);
      const days = Number.isFinite(requested) && requested > 0 ? Math.min(Math.round(requested), 60) : 7;
      const snoozedUntil = addDaysToIsoDate(resolveToday(), days);
      injectedReservationsModel.snoozePaymentAlert(id, snoozedUntil);
      return res.json({ ok: true, snoozedUntil });
    },

    /**
     * POST /api/dashboard/payment-deadlines/:id/remind — { type: 'deposit' | 'balance' }
     *
     * Re-sends the matching payment request (fresh Qonto link + templated email), relaying the
     * payment service's own status and error shape verbatim.
     */
    async remindPaymentDeadline(req, res) {
      const id = Number(req.params.id);
      const type = String((req.body && req.body.type) || 'balance');
      if (type !== 'deposit' && type !== 'balance') {
        return res.status(400).json({ error: 'INVALID_TYPE', message: 'Type de relance invalide (deposit/balance).' });
      }
      // specs/platforms/platform-payout-due-date.md rule 20 — a platform booking is paid by the platform, never
      // by the guest. The card already hides the button; refusing here means the email cannot be sent
      // by hand either, whatever a stale client or a direct API call asks for. Checked BEFORE the
      // provider: the reason a platform stay gets no reminder does not depend on the configuration.
      const platform = injectedReservationsModel.getPlatform(id);
      if (platform !== null && !isDirectChannel(platform)) {
        return res.status(400).json({
          error: 'PLATFORM_RESERVATION',
          message: "Cette réservation est réglée par la plateforme : aucune relance n'est envoyée au client.",
        });
      }
      if (!hasPaymentProvider()) return res.status(409).json(require('../../payments/utils/paymentProviders').NO_PROVIDER);
      try {
        const { httpStatus, body } = type === 'deposit'
          ? await sendDepositRequest(id)
          : await sendBalanceRequest(id);
        return res.status(httpStatus).json(body);
      } catch (err) {
        // specs/payments/payment-link-lifecycle.md rule 50 — a refusal of the request service (409 LINK_ALREADY_PAID booked
        // the payment) keeps its status and code, so the card re-reads its rows; only an unknown failure is a 502.
        if (err && err.httpStatus) return res.status(err.httpStatus).json({ error: err.error, message: err.message });
        return res.status(502).json({ error: 'REMINDER_FAILED', message: String((err && err.message) || err) });
      }
    },
  };
}

module.exports = buildController();
module.exports.buildController = buildController;
