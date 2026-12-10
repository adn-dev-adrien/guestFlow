/**
 * The calendar invitation that goes with a session's confirmation (specs/emails/session-confirmation-warm-and-calendar.md rules 8-12): an iCalendar `METHOD:REQUEST`
 * the visitor's calendar offers to add — the hours at the house's clock (Europe/Paris), the address set in Réglages → Maison, a reminder the day before at 18 h, and, with
 * the house's GPS position, the pin and the « time to leave » alert of Apple Calendar.
 *
 *   buildSessionInvitation({ lang, now, settings, fromAddress, invitation, facts }) → `{ method: 'REQUEST', filename, content }` | null (no date or time to say)
 *       lang        'fr' | 'en' — the language of the mail the file travels with
 *       now         the send instant (DTSTAMP, and whether the reminder is already past)
 *       settings    the house: companyName, companyAddress, companyEmail, companyPhone, companyPosition
 *       fromAddress the SMTP sender, the organizer when the house has no e-mail
 *       invitation  `{ uid, date: 'YYYY-MM-DD', start: 'HH:MM', end: 'HH:MM', attendee: { name, email }, summaryName, sequence? }` — `uid` stable per booking, `sequence` = the sends of that booking so far (0 the first time)
 *       facts       the vars and flags the mail was rendered with (`sessionStartLabel`, `sessionEndLabel`, `sessionPeople`, `routeUrl`, `bringsTowel`, `providedBoth`…)
 *   foldLine(line)  RFC 5545 folding at 75 octets, never inside a UTF-8 character
 *   escapeText(text)
 *   parisToUtc(date, 'HH:MM') → Date
 *
 * Pure: nothing is read or written here.
 */

const { oneLineAddress } = require('./oneLineAddress');

const TIMEZONE = 'Europe/Paris';
const REMINDER_CLOCK = '18:00';
const MAX_OCTETS = 75;

const VTIMEZONE = Object.freeze([
  'BEGIN:VTIMEZONE',
  `TZID:${TIMEZONE}`,
  'BEGIN:STANDARD',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'END:STANDARD',
  'BEGIN:DAYLIGHT',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'END:DAYLIGHT',
  'END:VTIMEZONE',
]);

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

/** RFC 5545 §3.3.11 — `\`, `;`, `,` and the line breaks of a TEXT value. */
function escapeText(text) {
  return String(text == null ? '' : text)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** A parameter value is quoted, so it may hold `:` `;` `,`; a quote itself cannot be written, it is dropped. */
const quoted = (text) => `"${String(text == null ? '' : text).replace(/["\r\n]+/g, ' ').trim()}"`;

/** RFC 5545 §3.1 — a content line is at most 75 octets; the rest continues on lines that start with one space. Never cuts a UTF-8 character. */
function foldLine(line) {
  if (Buffer.byteLength(line, 'utf8') <= MAX_OCTETS) return line;
  const lines = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char, 'utf8');
    const room = lines.length === 0 ? MAX_OCTETS : MAX_OCTETS - 1;
    if (size + bytes > room) {
      lines.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  lines.push(current);
  return lines.join('\r\n ');
}

const pad = (n) => String(n).padStart(2, '0');
const stamp = (date) => `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
const localStamp = (date, clock) => `${date.replace(/-/g, '')}T${clock.replace(':', '')}00`;

const PARIS_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: TIMEZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** How far Europe/Paris is ahead of UTC at an instant, in milliseconds (the DST of that very day). */
function parisOffsetMs(instant) {
  const parts = Object.fromEntries(PARIS_PARTS.formatToParts(instant).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant a Paris wall clock (`2026-12-11`, `18:00`) is, DST included. */
function parisToUtc(date, clock) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = clock.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, min, 0);
  let instant = new Date(wall - parisOffsetMs(new Date(wall)));
  instant = new Date(wall - parisOffsetMs(instant));
  return instant;
}

const dayBefore = (isoDate) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  const before = new Date(Date.UTC(y, m - 1, d - 1));
  return `${before.getUTCFullYear()}-${pad(before.getUTCMonth() + 1)}-${pad(before.getUTCDate())}`;
};

const slug = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');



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
  lang = 'fr', now = new Date(), settings = {}, fromAddress = '', invitation = {}, facts = {},
}) {
  const { uid, date, start, end, attendee, summaryName } = invitation || {};
  const sequence = Number.isInteger(invitation && invitation.sequence) && invitation.sequence > 0 ? invitation.sequence : 0;
  if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || !/^\d{2}:\d{2}$/.test(String(start)) || !/^\d{2}:\d{2}$/.test(String(end))) return null;
  const words = TEXT[lang === 'en' ? 'en' : 'fr'];
  const house = String(settings.companyName || '').trim();
  const organizerAddress = String(settings.companyEmail || '').trim() || String(fromAddress || '').trim();
  const address = oneLineAddress(settings.companyAddress);
  const position = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(String(settings.companyPosition || '').trim());
  const phone = String(settings.companyPhone || '').trim();
  const title = [String(summaryName || '').trim(), house].filter(Boolean).join(' · ');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//GuestFlow//Session//${lang === 'en' ? 'EN' : 'FR'}`,
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    ...VTIMEZONE,
    'BEGIN:VEVENT',
    `UID:${uid}@guestflow`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART;TZID=${TIMEZONE}:${localStamp(date, start)}`,
    `DTEND;TZID=${TIMEZONE}:${localStamp(date, end)}`,
    `SUMMARY:${escapeText(title)}`,
  ];
  if (address) lines.push(`LOCATION:${escapeText(address)}`);
  if (position) {
    lines.push(`GEO:${position[1]};${position[2]}`);
    lines.push(`X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-ADDRESS=${quoted(address)};X-APPLE-RADIUS=100;X-TITLE=${quoted(address || house)}:geo:${position[1]},${position[2]}`);
    lines.push('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC');
  }
  lines.push(`DESCRIPTION:${escapeText(descriptionOf(words, facts, phone))}`);
  if (facts && facts.routeUrl) lines.push(`URL:${facts.routeUrl}`);
  lines.push('STATUS:CONFIRMED', 'TRANSP:OPAQUE');
  if (organizerAddress) lines.push(`ORGANIZER;CN=${quoted(house || organizerAddress)}:mailto:${organizerAddress}`);
  if (attendee && attendee.email) {
    lines.push(`ATTENDEE;CN=${quoted(attendee.name || attendee.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${attendee.email}`);
  }
  // Rule 10 — the day before at 18 h, Paris; a reminder already past is no reminder.
  // Said relative to the start (Outlook honours only relative triggers): the same instant, across a DST change too.
  const reminder = parisToUtc(dayBefore(date), REMINDER_CLOCK);
  if (reminder.getTime() > now.getTime()) {
    const minutes = Math.round((parisToUtc(date, start).getTime() - reminder.getTime()) / 60000);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(title)}`, `TRIGGER;RELATED=START:-PT${minutes}M`, 'END:VALARM');
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');

  const base = slug(summaryName) || 'session';
  return { method: 'REQUEST', filename: `${base}-${date}.ics`, content: `${lines.map(foldLine).join('\r\n')}\r\n` };
}

module.exports = {
  buildSessionInvitation, foldLine, escapeText, parisToUtc, TIMEZONE,
};
