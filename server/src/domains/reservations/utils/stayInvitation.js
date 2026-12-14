/**
 * The calendar invitation of a stay (specs/emails/stay-confirmation-calendar-invitation.md rules 4-8): the confirmation carries one block from arrival to departure at the
 * arrival address, and the « Annulation » mail takes that block back — the same `UID`, `METHOD:CANCEL` — once a confirmation of the stay was sent. The iCalendar mechanics are
 * `utils/calendarInvitation`'s; this file only says the stay.
 *
 *   buildStayInvitation({ lang, now, settings, fromAddress, stay, vars, cancel? }) → `{ method, filename, content }` | null (no arrival or departure hour to say)
 *       stay   `{ reservationId, startDate, endDate, attendee: { name, email }, sequence }` — ISO dates; `sequence` = the confirmations already sent
 *       vars   the vars the mail was rendered with (`propertyWithArticle`, `propertyName`, `propertyAddress`, `startDate`, `endDate`, `checkInTime`, `checkOutTime`, `stayAppUrl`, `companyPhone`)
 *   stayCalendarPartFor({ database, logModel, stableKey, reservationId, lang, vars, settings, to?, fromAddress?, now? })
 *       → the request for `reservation_confirmation`, the cancel for `cancellation_notice` (only after a sent confirmation), null for any other mail
 *
 * The first is pure; the second reads the stay's dates and the history, never writes.
 */

const { buildCalendarInvitation, slug } = require('../../calendar/utils/calendarInvitation');
const { oneLineAddress } = require('../../catalogue/utils/oneLineAddress');
const { mapLinkOf } = require('../../emails/utils/stayContentContext');
const { houseVars } = require('../../emails/utils/outsideMailTemplates');
const stayInvitationModel = require('../models/stayInvitationModel');

const CONFIRMATION = 'reservation_confirmation';
const CANCELLATION = 'cancellation_notice';

const TEXT = Object.freeze({
  fr: {
    summary: (property) => `Séjour ${property}`,
    arrival: (date, time) => `Arrivée le ${date} à partir de ${time}.`,
    departure: (date, time) => `Départ le ${date} avant ${time}.`,
    directions: 'Itinéraire : ',
    app: 'Votre appli séjour : ',
    question: 'Une question ou un imprévu : ',
    file: 'sejour',
  },
  en: {
    summary: (property) => `Stay at ${property}`,
    arrival: (date, time) => `Arrival on ${date} from ${time}.`,
    departure: (date, time) => `Departure on ${date} before ${time}.`,
    directions: 'Directions: ',
    app: 'Your stay app: ',
    question: 'A question or something unexpected: ',
    file: 'stay',
  },
});

const text = (value) => String(value == null ? '' : value).trim();

function buildStayInvitation({
  lang = 'fr', now = new Date(), settings = {}, fromAddress = '', stay = {}, vars = {}, cancel = false,
}) {
  const words = TEXT[lang === 'en' ? 'en' : 'fr'];
  const house = text(settings.companyName);
  const address = oneLineAddress(vars.propertyAddress);
  // Rule 5 — the house's pin only where the stay is the house's: the address the mail prints is the house's own.
  const atHouse = address === oneLineAddress(settings.companyAddress);
  const route = atHouse ? houseVars(settings).vars.routeUrl : mapLinkOf(address, '');
  const checkIn = text(vars.checkInTime);
  const checkOut = text(vars.checkOutTime);
  if (!checkIn || !checkOut) return null;
  const appUrl = text(vars.stayAppUrl);
  const phone = text(vars.companyPhone);
  const summary = [words.summary(text(vars.propertyWithArticle)), house].filter(Boolean).join(' · ');
  return buildCalendarInvitation({
    method: cancel ? 'CANCEL' : 'REQUEST',
    product: 'Stay',
    lang,
    now,
    house: { name: house, email: settings.companyEmail },
    fromAddress,
    event: {
      uid: `stay-${stay.reservationId}`,
      sequence: stay.sequence,
      startDate: stay.startDate,
      startTime: checkIn,
      endDate: stay.endDate,
      endTime: checkOut,
      summary,
      location: address,
      position: atHouse ? settings.companyPosition : '',
      description: [
        words.arrival(text(vars.startDate), text(vars.checkInLabel) || checkIn),
        words.departure(text(vars.endDate), text(vars.checkOutLabel) || checkOut),
        ...(address ? ['', address] : []),
        ...(route ? [`${words.directions}${route}`] : []),
        ...(appUrl ? ['', `${words.app}${appUrl}`] : []),
        ...(phone ? ['', `${words.question}${phone}`] : []),
      ].join('\n'),
      url: route,
      attendee: stay.attendee,
      reminderDayBefore: false,
      filename: `${words.file}-${slug(vars.propertyName) || 'stay'}-${stay.startDate}.ics`,
    },
  });
}

/**
 * The calendar part a stay mail carries, or null (rules 4, 8). A calendar that cannot be built never costs the guest the mail: the failure is logged, the mail leaves without it.
 */
function stayCalendarPartFor(input) {
  try {
    return stayCalendarPart(input);
  } catch (error) {
    console.error('[stay-invitation] not built:', error && error.message); // eslint-disable-line no-console
    return null;
  }
}

function stayCalendarPart({
  database, logModel, stableKey, reservationId, lang = 'fr', vars = {}, settings = {}, to = '', fromAddress = '', now = new Date(),
}) {
  if (stableKey !== CONFIRMATION && stableKey !== CANCELLATION) return null;
  const reservation = stayInvitationModel.findReservationsById(database, Number(reservationId));
  const confirmation = stayInvitationModel.findEmailTemplatesByStableKey(database, CONFIRMATION);
  if (!reservation || !confirmation) return null;
  const sent = logModel.sentCountFor(confirmation.id, Number(reservationId));
  const cancel = stableKey === CANCELLATION;
  if (cancel && sent === 0) return null;
  const email = text(to) || text(vars.clientEmail);
  return buildStayInvitation({
    lang,
    now,
    settings,
    fromAddress: fromAddress || require('../../emails/utils/emailIdentity').resolveEmailIdentity(settings).fromEmail,
    stay: {
      reservationId: Number(reservationId),
      startDate: reservation.startDate,
      endDate: reservation.endDate,
      attendee: email ? { name: text(vars.clientFullName), email } : null,
      sequence: sent,
    },
    vars,
    cancel,
  });
}

module.exports = { buildStayInvitation, stayCalendarPartFor, CONFIRMATION, CANCELLATION };
