/**
 * The intake pass and the operator's actions on an intake (specs/platforms/abritel-mail-intake.md rules 6-8).
 *
 *   read the mailbox → parse each new booking mail → match it to the iCal fiche of the listing's property → fill the
 *   fiche (untouched placeholder) or propose (fiche already edited, sender not proven).
 *
 * Every write to a reservation goes through `core.updateReservation` — the fiche's own save path. Nothing here sends an e-mail.
 */

const { parseAbritelMail, isBookingMail } = require('./mailParser');
const { paymentBlock } = require('./paymentBlock');
const sdk = require('../sdk');

const { dayReached } = sdk.coreModule('stayClock');

const RELAY_ADDRESS = /^[^\s@<>]+@messages\.homeaway\.com$/;
const isAbritel = (platform) => /abritel/.test(String(platform || '').toLowerCase());
const isCleaning = (o) => o.autoOptionType === 'cleaning' || /ménage/i.test(String(o.title || ''));
const pad = (n) => String(n).padStart(2, '0');
const frDate = (iso) => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function createIntakeService(deps) {
  const { intakes, settings, readMails, findReservations, propertyOptions, getReservation, core, parserVersion = null, now = () => new Date(), log = () => {} } = deps;
  // The accommodations' day: the process runs in their time zone (utils/localDate.js).
  const today = deps.today || (() => localDay(now()));

  function propertyIdsForListing(listingNumber) {
    return Object.entries(settings.listingNumbers())
      .filter(([, number]) => String(number).trim() === String(listingNumber))
      .map(([propertyId]) => Number(propertyId));
  }

  // Rule 7 — one reservation: Abritel, the listing's property, same dates, not cancelled. A listing no property is
  // tied to yet waits, its number in the reason, until the operator types it in the property sheet.
  function match(booking) {
    const propertyIds = propertyIdsForListing(booking.listingNumber);
    if (propertyIds.length === 0) return { reservation: null, unmapped: `Aucun logement n’est relié à l’annonce Abritel n°${booking.listingNumber}` };
    const rows = findReservations({ propertyIds, startDate: booking.startDate, endDate: booking.endDate })
      .filter((r) => r.kind === 'reservation' && !r.cancelledAt && isAbritel(r.platform));
    if (rows.length > 1) return { error: 'Plusieurs fiches Abritel sur ces dates' };
    return { reservation: rows[0] || null };
  }

  // Rule 8 — the iCal placeholder nobody has saved yet, its guest with no contact to lose.
  function isUntouched(r) {
    return r.sourceType === 'ical' && Number(r.icalSyncLocked || 0) !== 1
      && (r.platformGrossAmount == null || r.platformGrossAmount === '');
  }
  const contactOf = (reservationId) => {
    const { email, phone } = getReservation(reservationId) || {};
    return { email: String(email || '').trim(), phone: String(phone || '').trim() };
  };

  // The guest's message, appended once under a dated line.
  function notesWith(existing, booking, receivedAt) {
    if (!booking.message) return existing || '';
    if (String(existing || '').toLowerCase().includes(booking.message.toLowerCase())) return existing || '';
    const block = `Abritel, ${frDate(receivedAt)} :\n${booking.message}`;
    return existing && existing.trim() ? `${existing.trim()}\n\n${block}` : block;
  }

  // The fiche as the operator fills it by hand: guest, party, booking number, message, cleaning paid to the platform, payment block.
  function fullPatch(intake, reservation) {
    const booking = intake.parsed;
    const cleaning = propertyOptions(reservation.propertyId).find(isCleaning);

    // The lines as the fiche's own save sends them: a planning card keeps its moments.
    const stored = core.updateBody(reservation.id);
    const options = stored.options.map((o) => ({ ...o }));
    const customOptions = stored.customOptions.map((o) => ({ ...o }));
    let offered = stored.offeredOptionIds.map(Number);

    // A composed fiche already bills each property's own cleaning: the platform's fee stays in the statement's options amount.
    if (booking.cleaningFee > 0 && !core.composesStay?.(reservation.id)) {
      if (cleaning && Number(cleaning.price) === booking.cleaningFee) {
        const existing = options.find((o) => Number(o.optionId) === Number(cleaning.id));
        if (existing) Object.assign(existing, { quantity: 1, inComplement: 0 });
        else options.push({ optionId: cleaning.id, quantity: 1, inComplement: 0 });
        offered = offered.filter((id) => id !== Number(cleaning.id));
      } else {
        customOptions.push({ customKey: `abritel_${booking.code}_cleaning`, description: 'Frais de nettoyage (Abritel)', amount: booking.cleaningFee, offered: false, inComplement: 0 });
      }
    }

    const payment = paymentBlock(booking, { platform: reservation.platform, platformCommission: core.platformCommission });
    if (!payment.ok) return { error: payment.error };

    const beds = core.suggestBeds(reservation.propertyId, { adults: booking.adults, children: booking.children, teens: 0 });

    return {
      // Rule 6 — a guest who already has an e-mail keeps their record; otherwise the core creates (or finds by the
      // relay address) the client in the same transaction as the update.
      client: contactOf(reservation.id).email ? undefined
        : { firstName: booking.firstName, lastName: booking.lastName, email: booking.email, phone: booking.phone },
      patch: {
        reservationNumber: booking.code,
        adults: booking.adults,
        children: booking.children,
        teens: 0,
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

  function fail(intake, reservation, error) {
    intakes.setStatus(intake.id, { status: 'error', reservationId: reservation.id, error });
    return { status: 'error', error };
  }

  function apply(intake, reservation) {
    // The core refuses a started stay; asking first keeps a client record that no fiche would point to from being made.
    if (dayReached(intake.parsed.startDate, today())) return fail(intake, reservation, 'Séjour commencé : fiche à saisir à la main');
    const planned = fullPatch(intake, reservation);
    if (planned.error) return fail(intake, reservation, planned.error);
    const result = core.updateReservation(reservation.id, planned.patch, { label: `Mail Abritel du ${frDate(intake.receivedAt)}`, client: planned.client, reuseByEmail: intake.senderVerified });
    if (result.status !== 200) return fail(intake, reservation, (result.body && result.body.error) || `Erreur ${result.status}`);
    intakes.setStatus(intake.id, { status: 'applied', reservationId: reservation.id, applied: true });
    return { status: 'applied' };
  }

  function processIntake(intake) {
    if (intakes.refAlreadyHandled(intake.bookingNumber, intake.id)) {
      intakes.setStatus(intake.id, { status: 'ignored', error: 'Réservation déjà traitée par un mail précédent' });
      return 'ignored';
    }
    // Rule 7 — the same nights sold again: the older booking was cancelled, its mail must not fill the next guest's fiche.
    const { listingNumber, startDate, endDate } = intake.parsed;
    if (intakes.listOpen().some((o) => o.senderVerified && o.receivedAt > intake.receivedAt && o.parsed.listingNumber === listingNumber
      && o.parsed.startDate === startDate && o.parsed.endDate === endDate)) {
      intakes.setStatus(intake.id, { status: 'ignored', error: 'Remplacée par une réservation plus récente aux mêmes dates' });
      return 'ignored';
    }
    const m = match(intake.parsed);
    if (m.error) { intakes.setStatus(intake.id, { status: 'error', error: m.error }); return 'error'; }
    if (!m.reservation) {
      const reason = m.unmapped || null;
      if ((intake.error || null) !== reason) intakes.setStatus(intake.id, { status: 'pending', error: reason });
      return 'pending';
    }
    const propose = (error) => {
      intakes.setStatus(intake.id, { status: 'proposed', reservationId: m.reservation.id, error });
      return 'proposed';
    };
    if (!intake.senderVerified || !settings.autoApply() || !isUntouched(m.reservation)) return propose(null);
    const contact = contactOf(m.reservation.id);
    if (contact.email || contact.phone) return propose('E-mail ou téléphone déjà renseigné sur la fiche');
    return apply(intake, m.reservation).status;
  }

  // Rules 2, 6 — message replies and cancellations of the same sender are not intakes; the relay address is kept only
  // from an authenticated mail, on Abritel's relay domain.
  function classify(mail) {
    if (!isBookingMail(mail.text)) return { ignored: 'Autre type de mail' };
    const parsed = parseAbritelMail(mail.text);
    if (!parsed.ok) return { error: parsed.error };
    const email = mail.authenticated === true && RELAY_ADDRESS.test(mail.replyTo || '') ? mail.replyTo : '';
    return { booking: { ...parsed.booking, email }, ref: parsed.booking.code };
  }

  // Installed on an existing base, nothing is read until a property is tied to a listing.
  const runPass = () => sdk.mailIntake.readPass({
    intakes, settings, readMails, parserVersion, now, log, classify, process: processIntake,
    skipReason: () => (Object.values(settings.listingNumbers()).every((n) => !String(n || '').trim()) ? 'Aucun logement relié à une annonce Abritel' : null),
  });

  const issueOf = (intake, withReference) => (intake.senderVerified ? null : sdk.mailIntake.senderIssue(intake.senderCheck, {
    senderAddress: settings.sender(), reference: withReference ? `la réservation ${intake.bookingNumber} sur Abritel` : '',
  }));

  // What the fiche's banner renders — ready to display.
  function blockFor(reservationId) {
    const intake = intakes.latestForReservation(reservationId);
    if (!intake) return null;
    return {
      id: intake.id,
      status: intake.status,
      error: intake.error,
      reason: intake.status === 'proposed' ? intake.error : null,
      // Rule 6 — no usable relay address in the mail, and none typed since.
      emailMissing: intake.status === 'applied' && !contactOf(reservationId).email,
      receivedLabel: frDate(intake.receivedAt),
      bookingNumber: intake.bookingNumber,
      senderUnverified: !intake.senderVerified,
      senderIssue: issueOf(intake, true),
    };
  }

  function applyFromBanner(intakeId) {
    const intake = intakes.get(intakeId);
    if (!intake || !intake.parsed) return { status: 'error', error: 'Saisie introuvable' };
    if (intake.dismissedAt) return { status: 'error', error: 'Saisie ignorée' };
    // A second tab or a lost response: the fiche is never written twice, the banner reloads.
    if (intake.status === 'applied') return { status: 'applied' };
    const m = match(intake.parsed);
    if (m.error || !m.reservation) return { status: 'error', error: m.error || m.unmapped || 'Fiche introuvable' };
    return apply(intake, m.reservation);
  }

  const attention = () => intakes.listAttention(now().toISOString()).map((intake) => ({
    ...intake, senderLine: intake.status === 'proposed' && issueOf(intake) ? issueOf(intake).line : null,
  }));

  return { runPass, blockFor, applyFromBanner, dismiss: (id) => intakes.dismiss(id), attention };
}

module.exports = { createIntakeService, isAbritel };
