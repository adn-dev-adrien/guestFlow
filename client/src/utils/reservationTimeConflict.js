/**
 * The fiche's turnover hint: does the arrival or departure time leave the property's cleaning window next to the stays it touches?
 * Mirrors `reservationsModel.validateAvailability` (specs/reservations/domain-privatization.md rule 12bis): a hold that is not
 * occupied (a « Bloqué seulement » property of a privatization, `occupied === false`) adds no cleaning window, so it never
 * shadows a real neighbour and never refuses a turnover the server accepts.
 */

function timeToHour(timeStr) {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return h + (m || 0) / 60;
}

const isOccupied = (stay) => stay.occupied !== false;

export function computeTimeConflict({ form, others, cleaning }) {
  const none = { arrivalMessage: '', departureMessage: '', message: '' };
  if (!form.startDate || !form.endDate) return none;

  const newCheckInHour = timeToHour(form.checkInTime || '15:00');
  const newCheckOutHour = timeToHour(form.checkOutTime || '10:00');

  const prevRes = others.find((r) => isOccupied(r) && r.endDate === form.startDate);
  if (prevRes) {
    const availableFrom = timeToHour(prevRes.checkOutTime || '10:00') + cleaning;
    if (newCheckInHour < availableFrom) {
      const availH = String(Math.floor(availableFrom)).padStart(2, '0');
      const availM = availableFrom % 1 >= 0.5 ? '30' : '00';
      const message = `Impossible : le logement n'est disponible qu'à partir de ${availH}:${availM} (départ ${prevRes.checkOutTime || '10:00'} + ${cleaning}h de ménage). Heure d'arrivée possible à partir de ${availH}:${availM}.`;
      return { arrivalMessage: message, departureMessage: '', message };
    }
  }

  const nextRes = others.find((r) => isOccupied(r) && r.startDate === form.endDate);
  if (nextRes) {
    const nextCheckInHour = timeToHour(nextRes.checkInTime || '15:00');
    if (newCheckOutHour + cleaning > nextCheckInHour) {
      const maxCheckOutHour = nextCheckInHour - cleaning;
      const maxH = String(Math.floor(maxCheckOutHour)).padStart(2, '0');
      const maxM = maxCheckOutHour % 1 >= 0.5 ? '30' : '00';
      const message = `Impossible : le départ à ${form.checkOutTime || '10:00'} + ${cleaning}h de ménage empêche l'arrivée du client suivant à ${nextRes.checkInTime || '15:00'}. L'heure de départ maximale pour cette réservation est ${maxH}:${maxM}.`;
      return { arrivalMessage: '', departureMessage: message, message };
    }
  }

  return none;
}
