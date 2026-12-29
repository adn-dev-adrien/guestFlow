/**
 * The intake pass and the operator's actions on an intake (specs/platforms/gites-de-france-mail-intake.md §3).
 *
 *   read the mailbox → parse each new mail → match it to the iCal fiche → fill the fiche (untouched
 *   placeholder) or propose (fiche already edited) → wait for the rent when two rents fit the net.
 *
 * Every write to a reservation goes through `core.updateReservation` — the fiche's own save path.
 * Nothing here sends an e-mail.
 */

const { parseGitesDeFranceMail } = require('./mailParser');
const { rentCandidates } = require('./rentFromNet');

const isGitesDeFrance = (platform) => /gites?defrance/.test(String(platform || '').normalize('NFD')
  .replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, ''));
const isCleaning = (o) => o.autoOptionType === 'cleaning' || /ménage/i.test(String(o.title || ''));
const sdk = require('../sdk');
const { dayReached } = sdk.coreModule('stayClock');
const { roundMoneyStrict: round2, eurosWithSpaces, toCents } = sdk.coreModule('money');
const CONTACT_KEPT = 'E-mail ou téléphone déjà renseigné sur la fiche';
const frDate = (iso) => { const d = new Date(iso); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;


function createIntakeService(deps) {
  const { intakes, settings, readMails, findReservations, commissionPercent, propertyOptions, getReservation, core, parserVersion = null, now = () => new Date(), log = () => {} } = deps;
  // The accommodations' day: the process runs in their time zone (utils/localDate.js).
  const today = deps.today || (() => localDay(now()));

  function propertyIdsForGite(giteNumber) {
    return Object.entries(settings.giteNumbers())
      .filter(([, gite]) => String(gite).trim() === String(giteNumber))
      .map(([propertyId]) => Number(propertyId));
  }

  // Rule 9 — one reservation: Gîtes de France, the gîte's property, same dates, not cancelled. A gîte no
  // property is tied to yet waits (`pending`, its reason kept) until the operator maps it (rule 18).
  function match(booking) {
    const propertyIds = propertyIdsForGite(booking.giteNumber);
    if (propertyIds.length === 0) return { reservation: null, unmapped: `Aucun logement n’est relié au gîte n°${booking.giteNumber}` };
    const rows = findReservations({ propertyIds, startDate: booking.startDate, endDate: booking.endDate })
      .filter((r) => r.kind === 'reservation' && !r.cancelledAt && isGitesDeFrance(r.platform));
    if (rows.length > 1) return { error: 'Plusieurs fiches Gîtes de France sur ces dates' };
    return { reservation: rows[0] || null };
  }

  // Rule 21 — the fiche's guest already has an e-mail or a phone: applying the mail would swap them.
  const hasContact = (r) => {
    const details = getReservation(r.id) || {};
    return Boolean(String(details.email || '').trim() || String(details.phone || '').trim());
  };

  // Rule 10 — the iCal placeholder nobody has saved yet: a manual save locks the iCal sync.
  function isUntouched(r) {
    return r.sourceType === 'ical' && Number(r.icalSyncLocked || 0) !== 1
      && (r.platformGrossAmount == null || r.platformGrossAmount === '');
  }

  function candidatesFor(booking, reservation) {
    return rentCandidates(booking.netRent, commissionPercent(reservation.platform));
  }

  // Rules 1 and 19 of specs/platforms/platform-host-statement-and-commission-vat.md — « Location » is the rent, « Options » the supplements, the box the tax the
  // centrale collected and remits itself: the host amount is their sum, never the guest-paid total.
  function paymentPatch(booking, rent) {
    return {
      platformGrossAmount: round2(rent + booking.optionsTotal),
      platformOptionsAmount: booking.optionsTotal,
      platformTouristTaxAmount: booking.touristTax,
      platformPayoutAmount: booking.totalNet,
      platformCommissionAmount: core.platformCommission({ basis: 'rentOnly', rent, netRent: booking.netRent }),
    };
  }

  // The fiche as the operator fills it by hand (skill reference gites-de-france.md): guest, party,
  // booking number, the centrale's supplements paid to the platform (« Forcer en complément » off).
  function stayPatch(booking, reservation) {
    const catalogue = propertyOptions(reservation.propertyId);
    const cleaning = catalogue.find(isCleaning);

    // Rule 35 — the lines as the fiche's own save sends them (SDK 2.21.0): a planning card keeps its moments.
    const stored = core.updateBody(reservation.id);
    const options = stored.options.map((o) => ({ ...o }));
    const customOptions = stored.customOptions.map((o) => ({ ...o }));
    let offered = stored.offeredOptionIds.map(Number);
    const asCustomLines = [];
    // What the lines this patch sets bill: a catalogue line once, however many supplements name it, and each free line.
    let linesTotal = 0;
    let cleaningSet = false;

    // Grouped-platform-listings rule 22 — on a composed fiche the centrale's cleaning is no stay-level line: each property bills its own, the supplement stays in the
    // statement's options amount (`platformOptionsAmount`, settled against the lines on save).
    const composed = core.composesStay?.(reservation.id);
    booking.supplements.forEach((s, i) => {
      if (composed && /ménage/i.test(s.label)) {
        linesTotal += s.amount;
      } else if (cleaning && /ménage/i.test(s.label) && Number(cleaning.price) === s.amount) {
        if (!cleaningSet) linesTotal += s.amount;
        cleaningSet = true;
        const existing = options.find((o) => Number(o.optionId) === Number(cleaning.id));
        if (existing) Object.assign(existing, { quantity: 1, inComplement: 0 });
        else options.push({ optionId: cleaning.id, quantity: 1, inComplement: 0 });
        offered = offered.filter((id) => id !== Number(cleaning.id));
      } else {
        customOptions.push({ customKey: `gdf_${booking.dossierNumber}_${i + 1}`, description: s.label, amount: s.amount, offered: false, inComplement: 0 });
        asCustomLines.push(s.label);
        linesTotal += s.amount;
      }
    });

    const beds = core.suggestBeds(reservation.propertyId, { adults: booking.adults, children: booking.children, teens: 0 });

    return {
      // Created by the core in the same transaction as the update: a refused fiche leaves no client behind.
      client: {
        firstName: booking.firstName, lastName: booking.lastName, email: booking.email, phone: booking.phone, emailLanguage: 'fr',
      },
      patch: {
        reservationNumber: booking.dossierNumber,
        checkInTime: booking.checkInTime,
        checkOutTime: booking.checkOutTime,
        adults: booking.adults,
        children: booking.children,
        teens: 0,
        babies: booking.babies,
        singleBeds: beds.singleBeds,
        doubleBeds: beds.doubleBeds,
        options,
        customOptions,
        offeredOptionIds: offered,
      },
      asCustomLines,
      linesTotal,
    };
  }

  function apply(intake, reservation, { rent } = {}) {
    const booking = intake.parsed;
    const candidates = candidatesFor(booking, reservation);
    if (candidates.length === 0) {
      intakes.setStatus(intake.id, { status: 'error', reservationId: reservation.id,
        error: `Aucun loyer ne donne ${booking.netRent} € net avec la commission de la plateforme : vérifier son taux` });
      return { status: 'error' };
    }
    const chosen = rent != null ? Number(rent) : (candidates.length === 1 ? candidates[0] : null);
    if (chosen != null && !candidates.includes(chosen)) return { status: 'error', error: 'Loyer hors des valeurs possibles' };
    // The core refuses a started stay (PAST_RESERVATION); asking first keeps stayPatch from creating
    // a client record that no fiche would ever point to.
    if (dayReached(booking.startDate, today())) {
      const error = 'Séjour commencé : fiche à saisir à la main';
      intakes.setStatus(intake.id, { status: 'error', reservationId: reservation.id, error });
      return { status: 'error', error };
    }

    const { patch, client, linesTotal } = stayPatch(booking, reservation);
    // Rule 19 — the supplements the fiche now bills must be the options of the statement, to the cent.
    if (round2(linesTotal) !== round2(booking.optionsTotal)) {
      const error = `Options GdF ${eurosWithSpaces(toCents(booking.optionsTotal))} non retrouvées sur la fiche`;
      intakes.setStatus(intake.id, { status: 'error', reservationId: reservation.id, error });
      return { status: 'error', error };
    }
    const full = chosen != null ? { ...patch, ...paymentPatch(booking, chosen) } : patch;
    const result = core.updateReservation(reservation.id, full, { label: `Mail Gîtes de France du ${frDate(intake.receivedAt)}`, client, reuseByEmail: intake.senderVerified });
    if (result.status !== 200) {
      intakes.setStatus(intake.id, { status: 'error', reservationId: reservation.id, error: (result.body && result.body.error) || `Erreur ${result.status}` });
      return { status: 'error', error: result.body && result.body.error };
    }
    const status = chosen != null ? 'applied' : 'needs_rent';
    intakes.setStatus(intake.id, { status, reservationId: reservation.id, applied: true });
    return { status };
  }

  // The rent chosen on the banner: only the payment block moves, whatever the fiche became since.
  function chooseRent(intake, rent) {
    const reservation = getReservation(intake.reservationId);
    if (!reservation) return { status: 'error', error: 'Réservation introuvable' };
    const candidates = candidatesFor(intake.parsed, reservation);
    if (!candidates.includes(Number(rent))) return { status: 'error', error: 'Loyer hors des valeurs possibles' };
    const result = core.updateReservation(reservation.id, paymentPatch(intake.parsed, Number(rent)), { label: `Loyer Gîtes de France : ${rent} €` });
    if (result.status !== 200) return { status: 'error', error: (result.body && result.body.error) || `Erreur ${result.status}` };
    intakes.setStatus(intake.id, { status: 'applied', applied: true });
    return { status: 'applied' };
  }

  function processIntake(intake) {
    if (intakes.refAlreadyHandled(intake.dossierNumber, intake.id)) {
      intakes.setStatus(intake.id, { status: 'ignored', error: 'Dossier déjà traité par un mail précédent' });
      return 'ignored';
    }
    // Rule 38 — the same nights sold again: the older booking was cancelled, its mail must not fill the next guest's fiche.
    const { giteNumber, startDate, endDate } = intake.parsed;
    if (intakes.listOpen().some((o) => o.senderVerified && o.dossierNumber !== intake.dossierNumber && o.receivedAt > intake.receivedAt
      && o.parsed.giteNumber === giteNumber && o.parsed.startDate === startDate && o.parsed.endDate === endDate)) {
      intakes.setStatus(intake.id, { status: 'ignored', error: 'Remplacé par une réservation plus récente aux mêmes dates' });
      return 'ignored';
    }
    const m = match(intake.parsed);
    if (m.error) { intakes.setStatus(intake.id, { status: 'error', error: m.error }); return 'error'; }
    if (!m.reservation) {
      const reason = m.unmapped || null;
      if ((intake.error || null) !== reason) intakes.setStatus(intake.id, { status: 'pending', error: reason });
      return 'pending';
    }
    // Rules 20–21 — a mail whose sender is not authenticated is never applied on its own, and neither is
    // one that would replace the e-mail or phone already on the fiche.
    if (!intake.senderVerified || !settings.autoApply() || !isUntouched(m.reservation)) {
      intakes.setStatus(intake.id, { status: 'proposed', reservationId: m.reservation.id });
      return 'proposed';
    }
    if (hasContact(m.reservation)) {
      intakes.setStatus(intake.id, { status: 'proposed', reservationId: m.reservation.id, error: CONTACT_KEPT });
      return 'proposed';
    }
    return apply(intake, m.reservation).status;
  }

  // Another kind of mail from the centrale (invoice, newsletter) is not an intake at all; rule 25 — a mail that does
  // not parse is `error` for a verified sender, `ignored` otherwise.
  function classify(mail) {
    const parsed = parseGitesDeFranceMail(mail.text);
    if (parsed.ok) return { booking: parsed.booking, ref: parsed.booking.dossierNumber };
    if (!/nouvelle réservation/i.test(`${mail.subject || ''} ${mail.text}`)) return { ignored: 'Autre type de mail' };
    return { error: parsed.error };
  }

  // Rules 30–34 live in the SDK base; installed with every plugin on an existing base: nothing is read until a property is tied to a gîte.
  const runPass = () => sdk.mailIntake.readPass({
    intakes, settings, readMails, parserVersion, now, log, classify, process: processIntake,
    skipReason: () => (Object.values(settings.giteNumbers()).every((g) => !String(g || '').trim()) ? 'Aucun logement relié à un numéro de gîte' : null),
  });

  // Rule 37 (specs/platforms/gites-de-france-mail-intake.md) — why the sender was not recognised; null for a verified mail.
  const issueOf = (intake, withReference) => (intake.senderVerified ? null : sdk.mailIntake.senderIssue(intake.senderCheck, {
    senderAddress: settings.sender(), reference: withReference ? `le dossier ${intake.dossierNumber} sur Gîtes de France` : '',
  }));

  // What the fiche's banner renders (rule 12) — ready to display, nothing to compute client-side.
  function blockFor(reservationId) {
    const intake = intakes.latestForReservation(reservationId);
    if (!intake) return null;
    const booking = intake.parsed || {};
    const reservation = getReservation(reservationId);
    const rents = reservation && booking.netRent != null ? candidatesFor(booking, reservation) : [];
    const catalogue = reservation ? propertyOptions(reservation.propertyId) : [];
    const cleaning = catalogue.find(isCleaning);
    return {
      id: intake.id,
      status: intake.status,
      error: intake.error,
      receivedAt: intake.receivedAt,
      receivedLabel: `${frDate(intake.receivedAt)} à ${new Date(intake.receivedAt).toTimeString().slice(0, 5)}`,
      dossierNumber: intake.dossierNumber,
      senderUnverified: !intake.senderVerified,
      senderIssue: issueOf(intake, true),
      reason: intake.status === 'proposed' ? intake.error : null,
      netRent: booking.netRent,
      rentCandidates: rents.map((rent) => ({ rent, commission: core.platformCommission({ basis: 'rentOnly', rent, netRent: booking.netRent }) })),
      customLines: (booking.supplements || [])
        .filter((s) => !(cleaning && /ménage/i.test(s.label) && Number(cleaning.price) === s.amount))
        .map((s) => ({ label: s.label, amount: s.amount })),
      iteaUrl: intake.dossierNumber ? `https://prop.itea.fr/v5/liste_resas.php?goto=${String(booking.startDate || '').slice(0, 4)}_${intake.dossierNumber}_centrale_${booking.giteNumber}` : null,
    };
  }

  function applyFromBanner(intakeId, { rent } = {}) {
    const intake = intakes.get(intakeId);
    if (!intake || !intake.parsed) return { status: 'error', error: 'Saisie introuvable' };
    const written = intake.status === 'needs_rent' || intake.status === 'applied';
    if (written && rent != null) return chooseRent(intake, rent);
    if (intake.dismissedAt) return { status: 'error', error: 'Saisie ignorée' };
    // Rule 12 — a second tab or a lost response: the fiche is never written twice, the banner reloads.
    if (written) return { status: intake.status };
    const m = match(intake.parsed);
    if (m.error || !m.reservation) return { status: 'error', error: m.error || m.unmapped || 'Fiche introuvable' };
    return apply(intake, m.reservation, { rent });
  }

  return { runPass, blockFor, applyFromBanner, dismiss: (id) => intakes.dismiss(id), attention: () => intakes.listAttention(now().toISOString()).map((intake) => ({ ...intake, senderLine: intake.status === 'proposed' && issueOf(intake) ? issueOf(intake).line : null })), isGitesDeFrance };
}

module.exports = { createIntakeService };
