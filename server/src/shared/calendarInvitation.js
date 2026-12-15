/**
 * The generic calendar invitation of the core (specs/emails/stay-confirmation-calendar-invitation.md rules 1-2): every iCalendar mechanic — the `METHOD:REQUEST` or `METHOD:CANCEL`
 * envelope, the Europe/Paris `VTIMEZONE`, RFC 5545 escaping and folding, the Paris wall clocks (start and end may fall on different days), the location with the pin and the
 * « time to leave » alert of Apple Calendar, the organizer and the attendee, and an optional reminder the day before the start at 18 h. It takes the event already described and
 * knows nothing of sessions or stays.
 *
 *   buildCalendarInvitation({ method, product, lang, now, house, fromAddress, event }) → `{ method, filename, content }` | null (no start or end to say)
 *       method      'REQUEST' (default) | 'CANCEL' — a cancel keeps the UID, says `STATUS:CANCELLED`, drops the description and the reminder
 *       product     the PRODID word (`Session`, `Stay`)
 *       lang        'fr' | 'en' — the language of the mail the file travels with
 *       now         the send instant (DTSTAMP, and whether the reminder is already past)
 *       house       `{ name, email }` — the organizer; `fromAddress` (the SMTP sender) when the house has no e-mail
 *       event       `{ uid, sequence?, startDate, startTime, endDate, endTime, summary, location?, position? ('lat,lon'), description?, url?, attendee?: { name, email }, reminderDayBefore?, filename }`
 *   foldLine(line)  RFC 5545 folding at 75 octets, never inside a UTF-8 character
 *   escapeText(text)
 *   parisToUtc(date, 'HH:MM') → Date
 *
 * Pure: nothing is read or written here.
 */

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

const slug = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const dayBefore = (isoDate) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  const before = new Date(Date.UTC(y, m - 1, d - 1));
  return `${before.getUTCFullYear()}-${pad(before.getUTCMonth() + 1)}-${pad(before.getUTCDate())}`;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{2}:\d{2}$/;

function buildCalendarInvitation({
  method = 'REQUEST', product = 'Event', lang = 'fr', now = new Date(), house = {}, fromAddress = '', event = {},
}) {
  const {
    uid, startDate, startTime, endDate, endTime, summary, location, position: positionText, description, url, attendee, reminderDayBefore, filename,
  } = event || {};
  if (!uid || !ISO_DATE.test(String(startDate)) || !CLOCK.test(String(startTime)) || !ISO_DATE.test(String(endDate)) || !CLOCK.test(String(endTime))) return null;
  const cancel = method === 'CANCEL';
  const sequence = Number.isInteger(event.sequence) && event.sequence > 0 ? event.sequence : 0;
  const houseName = String(house.name || '').trim();
  const organizerAddress = String(house.email || '').trim() || String(fromAddress || '').trim();
  const address = String(location || '').trim();
  const position = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(String(positionText || '').trim());

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//GuestFlow//${product}//${lang === 'en' ? 'EN' : 'FR'}`,
    'CALSCALE:GREGORIAN',
    `METHOD:${cancel ? 'CANCEL' : 'REQUEST'}`,
    ...VTIMEZONE,
    'BEGIN:VEVENT',
    `UID:${uid}@guestflow`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART;TZID=${TIMEZONE}:${localStamp(startDate, startTime)}`,
    `DTEND;TZID=${TIMEZONE}:${localStamp(endDate, endTime)}`,
    `SUMMARY:${escapeText(summary)}`,
  ];
  if (address) lines.push(`LOCATION:${escapeText(address)}`);
  if (position) {
    lines.push(`GEO:${position[1]};${position[2]}`);
    lines.push(`X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-ADDRESS=${quoted(address)};X-APPLE-RADIUS=100;X-TITLE=${quoted(address || houseName)}:geo:${position[1]},${position[2]}`);
    lines.push('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC');
  }
  if (!cancel && description) lines.push(`DESCRIPTION:${escapeText(description)}`);
  if (url) lines.push(`URL:${url}`);
  lines.push(`STATUS:${cancel ? 'CANCELLED' : 'CONFIRMED'}`, 'TRANSP:OPAQUE');
  if (organizerAddress) lines.push(`ORGANIZER;CN=${quoted(houseName || organizerAddress)}:mailto:${organizerAddress}`);
  if (attendee && attendee.email) {
    lines.push(`ATTENDEE;CN=${quoted(attendee.name || attendee.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${attendee.email}`);
  }
  // The day before the start at 18 h, Paris; a reminder already past is no reminder.
  // Said relative to the start (Outlook honours only relative triggers): the same instant, across a DST change too.
  if (!cancel && reminderDayBefore) {
    const reminder = parisToUtc(dayBefore(startDate), REMINDER_CLOCK);
    if (reminder.getTime() > now.getTime()) {
      const minutes = Math.round((parisToUtc(startDate, startTime).getTime() - reminder.getTime()) / 60000);
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(summary)}`, `TRIGGER;RELATED=START:-PT${minutes}M`, 'END:VALARM');
    }
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');

  return { method: cancel ? 'CANCEL' : 'REQUEST', filename: filename || `event-${startDate}.ics`, content: `${lines.map(foldLine).join('\r\n')}\r\n` };
}

module.exports = {
  buildCalendarInvitation, foldLine, escapeText, parisToUtc, TIMEZONE, slug,
};
