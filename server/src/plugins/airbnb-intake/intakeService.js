/**
 * The intake pass and the operator's actions on an intake (specs/platforms/airbnb-mail-intake.md §3).
 *
 *   read the mailbox → parse each new « Réservation confirmée » mail → match it to the iCal fiche of the
 *   listing's property → fill the fiche (untouched placeholder) or propose (fiche already edited).
 *
 * Every write to a reservation goes through `core.updateReservation` — the fiche's own save path.
 * Nothing here sends an e-mail.
 */

const { parseAirbnbMail, isBookingMail } = require('./mailParser');
const { paymentBlock } = require('./paymentBlock');
const { listingIdOf } = require('./listings');
const sdk = require('../sdk');

const { dayReached } = sdk.coreModule('stayClock');

const isAirbnb = (platform) => /airbnb/.test(String(platform || '').toLowerCase().replace(/[^a-z]/g, ''));
const isCleaning = (o) => o.autoOptionType === 'cleaning' || /ménage/i.test(String(o.title || ''));
const pad = (n) => String(n).padStart(2, '0');
const frDate = (iso) => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
const frDay = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function createIntakeService(deps) {
  const { intakes, settings, readMails, findReservations, propertyOptions, getReservation, clientHasPhone = () => false, core, parserVersion = null, now = () => new Date(), log = () => {} } = deps;
  // The accommodations' day: the process runs in their time zone (utils/localDate.js).
  const today = deps.today || (() => localDay(now()));

  // `settings.listings()` is `[[propertyId, listingId]]`: detected from the iCal feeds, overridable (rule 11).
  function propertyIdsForListing(listingId) {
    return settings.listings().filter(([, id]) => id === String(listingId)).map(([propertyId]) => propertyId);
  }

  // Rule 11 — one reservation: Airbnb, the listing's property, same dates, not cancelled. An unmapped
  // listing waits (`pending`) and reaches the dashboard after a day, with its id to copy.
  function match(booking) {
    const propertyIds = propertyIdsForListing(booking.listingId);
    if (propertyIds.length === 0) return { reservation: null };
    const rows = findReservations({ propertyIds, startDate: booking.startDate, endDate: booking.endDate })
      .filter((r) => r.kind === 'reservation' && !r.cancelledAt && isAirbnb(r.platform));
    if (rows.length > 1) return { error: 'Plusieurs fiches Airbnb sur ces dates' };
    return { reservation: rows[0] || null };
  }

  // Rule 12 — the iCal placeholder nobody has saved yet: a manual save locks the iCal sync.
  function isUntouched(r) {
    return r.sourceType === 'ical' && Number(r.icalSyncLocked || 0) !== 1
      && (r.platformGrossAmount == null || r.platformGrossAmount === '');
  }

  // Rule 12 — the guest's message, appended once under a dated line.
  function notesWith(existing, booking, receivedAt) {
    if (!booking.message) return existing || '';
    if (String(existing || '').toLowerCase().includes(booking.message.toLowerCase())) return existing || '';
    const block = `Airbnb, ${frDate(receivedAt)} :\n${booking.message}`;
    return existing && existing.trim() ? `${existing.trim()}\n\n${block}` : block;
  }

  // The fiche as the operator fills it by hand: a client of the guest's own, party, booking number,
  // message, the cleaning fee paid to the platform, and the payment block.
  function fullPatch(intake, reservation) {
    const booking = intake.parsed;
    const catalogue = propertyOptions(reservation.propertyId);
    const cleaning = catalogue.find(isCleaning);

    // Rule 35 — the lines as the fiche's own save sends them (SDK 2.21.0): a planning card keeps its moments.
    const stored = core.updateBody(reservation.id);
    const options = stored.options.map((o) => ({ ...o }));
    const customOptions = stored.customOptions.map((o) => ({ ...o }));
    let offered = stored.offeredOptionIds.map(Number);

    // Grouped-platform-listings rule 22 — a composed fiche already bills each property's own cleaning: the platform's cleaning fee adds no stay-level line there, it is
    // part of the statement's options amount (`platformOptionsAmount`, which the save settles against the lines).
    if (booking.cleaningFee > 0 && !core.composesStay?.(reservation.id)) {
      if (cleaning && Number(cleaning.price) === booking.cleaningFee) {
        const existing = options.find((o) => Number(o.optionId) === Number(cleaning.id));
        if (existing) Object.assign(existing, { quantity: 1, inComplement: 0 });
        else options.push({ optionId: cleaning.id, quantity: 1, inComplement: 0 });
        offered = offered.filter((id) => id !== Number(cleaning.id));
      } else {
        customOptions.push({ customKey: `airbnb_${booking.code}_cleaning`, description: 'Frais de ménage (Airbnb)', amount: booking.cleaningFee, offered: false, inComplement: 0 });
      }
    }

    const payment = paymentBlock(booking, {
      mode: core.touristTaxMode(reservation.propertyId, reservation.platform), platform: reservation.platform, platformCommission: core.platformCommission,
    });
    if (!payment.ok) return { error: payment.error };

    const beds = core.suggestBeds(reservation.propertyId, { adults: booking.adults, children: booking.children, teens: 0 });

    return {
      // Created by the core in the same transaction as the update: a refused fiche leaves no client behind.
      client: { firstName: booking.firstName, lastName: booking.lastName },
      patch: {
        reservationNumber: booking.code,
        adults: booking.adults,
        children: booking.children,
        teens: 0,
        babies: booking.babies,
        singleBeds: beds.singleBeds,
        doubleBeds: beds.doubleBeds,
        options,
        customOptions,
        offeredOptionIds: offered,
        notes: notesWith(stored.notes, booking, intake.receivedAt),
        ...payment.block,
        platformCommissionAmount: payment.commission,
      },
    };
  }

  function apply(intake, reservation) {
    // Rule 18 — the core refuses a started stay (PAST_RESERVATION); asking first keeps fullPatch from
    // creating a client record that no fiche would ever point to.
    if (dayReached(intake.parsed.startDate, today())) {
      const error = 'Séjour commencé : fiche à saisir à la main';
      intakes.setStatus(intake.id, { status: 'error', reservationId: reservation.id, error });
      return { status: 'error', error };
    }
    const planned = fullPatch(intake, reservation);
    if (planned.error) {
      intakes.setStatus(intake.id, { status: 'error', reservationId: reservation.id, error: planned.error });
      return { status: 'error', error: planned.error };
    }
    const result = core.updateReservation(reservation.id, planned.patch, { label: `Mail Airbnb du ${frDate(intake.receivedAt)}`, client: planned.client });
    if (result.status !== 200) {
      const error = (result.body && result.body.error) || `Erreur ${result.status}`;
      intakes.setStatus(intake.id, { status: 'error', reservationId: reservation.id, error });
      return { status: 'error', error };
    }
    intakes.setStatus(intake.id, { status: 'applied', reservationId: reservation.id, applied: true });
    return { status: 'applied' };
  }

  function processIntake(intake) {
    if (intakes.refAlreadyHandled(intake.confirmationCode, intake.id)) {
      intakes.setStatus(intake.id, { status: 'ignored', error: 'Réservation déjà traitée par un mail précédent' });
      return 'ignored';
    }
    // Rule 39 — the same nights sold again: the older booking was cancelled, its mail must not fill the next guest's fiche.
    const { listingId, startDate, endDate } = intake.parsed;
    if (intakes.listOpen().some((o) => o.senderVerified && o.confirmationCode !== intake.confirmationCode && o.receivedAt > intake.receivedAt
      && o.parsed.listingId === listingId && o.parsed.startDate === startDate && o.parsed.endDate === endDate)) {
      intakes.setStatus(intake.id, { status: 'ignored', error: 'Remplacée par une réservation plus récente aux mêmes dates' });
      return 'ignored';
    }
    const m = match(intake.parsed);
    if (m.error) { intakes.setStatus(intake.id, { status: 'error', error: m.error }); return 'error'; }
    if (!m.reservation) return 'pending';
    // Rule 22 — a mail whose sender is not authenticated is never applied on its own.
    if (!intake.senderVerified || !settings.autoApply() || !isUntouched(m.reservation)) {
      intakes.setStatus(intake.id, { status: 'proposed', reservationId: m.reservation.id });
      return 'proposed';
    }
    return apply(intake, m.reservation).status;
  }

  // Rule 2 — messages, reminders, payouts and reviews from the same sender are not intakes at all; rule 26 — a mail
  // that does not parse is `error` for a verified sender, `ignored` otherwise.
  function classify(mail) {
    if (!isBookingMail(mail.subject, mail.text)) return { ignored: 'Autre type de mail' };
    const parsed = parseAirbnbMail({ subject: mail.subject, text: mail.text, sentAt: mail.sentAt || mail.receivedAt });
    return parsed.ok ? { booking: parsed.booking, ref: parsed.booking.code } : { error: parsed.error };
  }

  // Rules 30–34 live in the SDK base; rule 17 — installed with every plugin: nothing is read until a property is tied to a listing.
  const runPass = () => sdk.mailIntake.readPass({
    intakes, settings, readMails, parserVersion, now, log, classify, process: processIntake,
    skipReason: () => (settings.listings().length === 0 ? 'Aucun logement relié à une annonce Airbnb' : null),
  });

  // Rule 38 (specs/platforms/airbnb-mail-intake.md) — why the sender was not recognised; null for a verified mail.
  const issueOf = (intake, withReference) => (intake.senderVerified ? null : sdk.mailIntake.senderIssue(intake.senderCheck, {
    senderAddress: settings.sender(), reference: withReference ? `la réservation ${intake.confirmationCode} sur Airbnb` : '',
  }));

  // What the fiche's banner renders (rule 14) — ready to display.
  function blockFor(reservationId) {
    const intake = intakes.latestForReservation(reservationId);
    if (!intake) return null;
    const booking = intake.parsed || {};
    return {
      id: intake.id,
      status: intake.status,
      error: intake.error,
      receivedLabel: frDate(intake.receivedAt),
      code: intake.confirmationCode,
      senderUnverified: !intake.senderVerified,
      senderIssue: issueOf(intake, true),
      // Read only when the banner's JSON is built: the platform-link lookup reads this block too and never needs it.
      get clientHasPhone() { return Boolean(clientHasPhone(reservationId)); },
      airbnbUrl: intake.senderVerified ? booking.reservationUrl || null : null,
      taxLeftEmpty: intake.status === 'applied' && booking.code ? (() => {
        const r = getReservation(reservationId) || {};
        return core.touristTaxMode(r.propertyId, r.platform) === 'owner';
      })() : false,
    };
  }

  // Dashboard (rule 15): one ready-to-print line per mail in error or still without a fiche after a day.
  function attention() {
    return intakes.listAttention(now().toISOString()).map((intake) => {
      const booking = intake.parsed || {};
      let text = intake.error;
      if (intake.status === 'proposed') text = (issueOf(intake) || { line: 'Expéditeur non vérifié' }).line;
      if (intake.status === 'pending') {
        text = propertyIdsForListing(booking.listingId).length === 0
          ? `Annonce inconnue : ${booking.listingTitle || 'sans titre'} (${booking.listingId})`
          : `Aucune fiche Airbnb du ${frDay(booking.startDate)} au ${frDay(booking.endDate)}`;
      }
      return {
        id: intake.id,
        reservationId: intake.reservationId || null,
        receivedLabel: frDate(intake.receivedAt),
        code: intake.confirmationCode,
        guest: booking.firstName ? `${booking.firstName} ${booking.lastName}` : null,
        text,
      };
    });
  }

  function applyFromBanner(intakeId) {
    const intake = intakes.get(intakeId);
    if (!intake || !intake.parsed) return { status: 'error', error: 'Saisie introuvable' };
    if (intake.dismissedAt) return { status: 'error', error: 'Saisie ignorée' };
    // Rule 14 — a second tab or a lost response: the fiche is never written twice, the banner reloads.
    if (intake.status === 'applied') return { status: 'applied' };
    const m = match(intake.parsed);
    if (m.error || !m.reservation) return { status: 'error', error: m.error || 'Fiche introuvable' };
    return apply(intake, m.reservation);
  }

  return { runPass, blockFor, applyFromBanner, dismiss: (id) => intakes.dismiss(id), attention };
}

module.exports = { createIntakeService, isAirbnb };
