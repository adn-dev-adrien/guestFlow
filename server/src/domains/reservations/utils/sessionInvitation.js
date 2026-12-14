/**
 * The calendar invitation that goes with a session's confirmation (specs/emails/session-confirmation-warm-and-calendar.md rules 8-12): an iCalendar `METHOD:REQUEST`
 * the visitor's calendar offers to add — the hours at the house's clock (Europe/Paris), the address set in Réglages → Maison, a reminder the day before at 18 h, and, with
 * the house's GPS position, the pin and the « time to leave » alert of Apple Calendar.
 *
 *   buildSessionInvitation({ lang, now, settings, fromAddress, invitation, facts, cancel? }) → `{ method: 'REQUEST' | 'CANCEL', filename, content }` | null (no date or time to say)
 *       cancel      true → the same event taken back (specs/emails/stay-confirmation-calendar-invitation.md rule 9): same `uid`, `METHOD:CANCEL`, no description, no reminder
 *       lang        'fr' | 'en' — the language of the mail the file travels with
 *       now         the send instant (DTSTAMP, and whether the reminder is already past)
 *       settings    the house: companyName, companyAddress, companyEmail, companyPhone, companyPosition
 *       fromAddress the SMTP sender, the organizer when the house has no e-mail
 *       invitation  `{ uid, date: 'YYYY-MM-DD', start: 'HH:MM', end: 'HH:MM', attendee: { name, email }, summaryName, sequence? }` — `uid` stable per booking, `sequence` = the sends of that booking so far (0 the first time)
 *       facts       the vars and flags the mail was rendered with (`sessionStartLabel`, `sessionEndLabel`, `sessionPeople`, `routeUrl`, `bringsTowel`, `providedBoth`…)
 *   foldLine, escapeText, parisToUtc — re-exported from `utils/calendarInvitation`, which owns every iCalendar mechanic; this file only says the session's words
 *
 * Pure: nothing is read or written here.
 */

const { oneLineAddress } = require('../../catalogue/utils/oneLineAddress');
const {
  buildCalendarInvitation, foldLine, escapeText, parisToUtc, TIMEZONE, slug,
} = require('../../calendar/utils/calendarInvitation');

const TEXT = Object.freeze({
  fr: {
    session: (start, end, people) => `Séance de ${start} à ${end}${people ? `, ${people}` : ''}.`,
    early: 'Arrivez une dizaine de minutes avant, le temps de vous installer.',
    bag: 'Dans votre sac : ',
    swimsuit: 'un maillot de bain',
    swimsuitTowel: 'un maillot de bain et une serviette',
    both: ' Peignoirs, serviettes et chaussures vous attendront sur place.',
    robes: ' Peignoirs et chaussures vous attendront sur place.',
    towels: ' Serviettes et chaussures vous attendront sur place.',
    none: ' Les chaussures vous attendront sur place.',
    directions: 'Itinéraire : ',
    question: 'Une question ou un imprévu : ',
  },
  en: {
    session: (start, end, people) => `Session from ${start} to ${end}${people ? `, ${people}` : ''}.`,
    early: 'Arrive about ten minutes early, to settle in.',
    bag: 'In your bag: ',
    swimsuit: 'a swimsuit',
    swimsuitTowel: 'a swimsuit and a towel',
    both: ' Bathrobes, towels and shoes will be waiting for you.',
    robes: ' Bathrobes and shoes will be waiting for you.',
    towels: ' Towels and shoes will be waiting for you.',
    none: ' Shoes will be waiting for you.',
    directions: 'Directions: ',
    question: 'A question or something unexpected: ',
  },
});

function descriptionOf(words, facts, phone) {
  const f = facts || {};
  const waiting = f.providedBoth ? words.both : f.providedRobesOnly ? words.robes : f.providedTowelsOnly ? words.towels : words.none;
  const bag = `${words.bag}${f.bringsTowel ? words.swimsuitTowel : words.swimsuit}.${waiting}`;
  return [
    words.session(f.sessionStartLabel, f.sessionEndLabel, f.sessionPeople),
    words.early,
    bag,
    ...(f.routeUrl ? ['', `${words.directions}${f.routeUrl}`] : []),
    ...(phone ? [`${words.question}${phone}`] : []),
  ].join('\n');
}

function buildSessionInvitation({
  lang = 'fr', now = new Date(), settings = {}, fromAddress = '', invitation = {}, facts = {}, cancel = false,
}) {
  const { uid, date, start, end, attendee, summaryName } = invitation || {};
  const words = TEXT[lang === 'en' ? 'en' : 'fr'];
  const house = String(settings.companyName || '').trim();
  const phone = String(settings.companyPhone || '').trim();
  const title = [String(summaryName || '').trim(), house].filter(Boolean).join(' · ');
  return buildCalendarInvitation({
    method: cancel ? 'CANCEL' : 'REQUEST',
    product: 'Session',
    lang,
    now,
    house: { name: house, email: settings.companyEmail },
    fromAddress,
    event: {
      uid,
      sequence: invitation && invitation.sequence,
      startDate: date,
      startTime: start,
      endDate: date,
      endTime: end,
      summary: title,
      location: oneLineAddress(settings.companyAddress),
      position: settings.companyPosition,
      description: descriptionOf(words, facts, phone),
      url: facts && facts.routeUrl,
      attendee,
      reminderDayBefore: true,
      filename: `${slug(summaryName) || 'session'}-${date}.ics`,
    },
  });
}

module.exports = {
  buildSessionInvitation, foldLine, escapeText, parisToUtc, TIMEZONE,
};
