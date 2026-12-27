/**
 * The lines of « Fermetures & absences » (specs/pricing/closures-absences-split.md rules 5, 19): the core words only what it owns
 * (the nights); a live plugin adds its own « stops / goes on » lines and purposes through `ports/absenceImpact.js`.
 * « Absences » is offered only when a live plugin answers « what is booked inside an absence ».
 */
const NIGHTS_STOP = 'Réservation des nuits : site, plateformes et iCal';
const OCCUPANCY_STOP = 'Nuits retirées du taux d’occupation';
const REFUSED_GO = 'Refusée s’il existe déjà une réservation sur ces dates';
const NIGHTS_GO = 'Réservation des nuits, partout';
const HONOURED_GO = 'Ce qui est déjà réservé est honoré';
const EMPTY_MESSAGE = 'Indiquez quand personne n’est sur place';

/** `wording` is the port's answer; → `{ closures: { stops, goes }, absences: null | { stops, goes, emptyMessage } }`. */
function composeWording(wording) {
  const { closures, absences, listed } = wording;
  const purposes = absences.purposes.length ? ` pour ${absences.purposes.join(' ou ')}` : '';
  return {
    closures: { stops: [NIGHTS_STOP, ...closures.stops, OCCUPANCY_STOP], goes: [...closures.goes, REFUSED_GO] },
    absences: listed
      ? { stops: absences.stops, goes: [NIGHTS_GO, ...absences.goes, HONOURED_GO], emptyMessage: `${EMPTY_MESSAGE}${purposes}.` }
      : null,
  };
}

module.exports = { composeWording };
