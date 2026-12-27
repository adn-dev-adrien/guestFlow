/**
 * The facts of the two confirmations a bath visitor gets once a session is booked — `session_booking_confirmation` (paid on the site) and `voucher_use_confirmation` (« Mon bain »)
 * (specs/emails/session-confirmation-warm-and-calendar.md rules 3 and 5): the day, the hours, the party, what is provided and what to bring, each said ready to print in the mail's
 * language. The words are the stored templates; nothing here is a sentence of the letter. Both plugins call this one place, so the two mails can never disagree.
 *
 *   sessionMailFacts({ lang, db, names?, resource, resourceName, people, date, start, end, lines?, drink?, firstName? }) → { vars, flags }
 *       resource      the resource row (`equipmentArticleRef`: the per-person article — the bathrobes)
 *       resourceName  its name in the mail's language
 *       lines         `[{ articleRef, label, qty }]` the order's lines the visitor took or the voucher includes, labels already in the mail's language; a session line (`resource:…`), a line
 *                     without article and the equipment article itself are not « compris »
 *       drink         true when the voucher offers a drink
 *   clockLabel(hhmm, lang) · dayLabel(date, lang) · dateLong(date, lang) · moneyText(cents, lang) · firstNameOf(text)
 *
 * Towels are told by the catalogue's data — an option counting towels per person (`towel*PerPerson` > 0) — never by a search on a word.
 */

const { renderText } = require('../../reservations/utils/stayTextCatalogue');
const emailLookupsModel = require('../models/emailLookupsModel');
const { oneLineAddress } = require('../../catalogue/utils/oneLineAddress');

const FR_DAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const FR_LONG = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const EN_WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
const EN_MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' });
const at = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);

function clockLabel(hhmm, lang = 'fr') {
  const [hour, minute] = String(hhmm).split(':').map(Number);
  const mm = String(minute).padStart(2, '0');
  if (lang !== 'en') return minute ? `${hour} h ${mm}` : `${hour} h`;
  const h12 = hour % 12 || 12;
  return `${minute ? `${h12}:${mm}` : h12} ${hour < 12 ? 'am' : 'pm'}`;
}

/** « samedi 12 décembre » / « Saturday 12 December ». */
function dayLabel(date, lang = 'fr') {
  if (lang !== 'en') return FR_DAY.format(at(date));
  return `${EN_WEEKDAY.format(at(date))} ${at(date).getUTCDate()} ${EN_MONTH.format(at(date))}`;
}

/** « samedi 12 décembre 2026 » / « Saturday 12 December 2026 ». */
function dateLong(date, lang = 'fr') {
  return lang === 'en' ? `${dayLabel(date, 'en')} ${at(date).getUTCFullYear()}` : FR_LONG.format(at(date));
}

/** « 80,00 € » / « €80.00 » — the amount paid, whole and cents. */
function moneyText(cents, lang = 'fr') {
  const abs = Math.abs(Math.round(Number(cents) || 0));
  const whole = String(Math.floor(abs / 100));
  const rest = String(abs % 100).padStart(2, '0');
  const sign = Number(cents) < 0 ? '-' : '';
  if (lang === 'en') return `${sign}€${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${rest}`;
  return `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${rest} €`;
}

const firstNameOf = (text) => String(text == null ? '' : text).trim().split(/\s+/)[0] || '';

const lowerFirst = (text) => {
  const value = String(text || '').trim();
  return /^[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]/.test(value) ? value[0].toLowerCase() + value.slice(1) : value;
};

const FR_JOINERS = new Set(['de', 'du', 'des', 'd’', 'd\'', 'à', 'au', 'aux', 'en', 'pour', 'avec', 'sans', 'sur']);

function pluralWord(word, lang) {
  if (lang === 'en') {
    if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
    if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
    return `${word}s`;
  }
  if (/[sxz]$/i.test(word)) return word;
  if (/(eau|eu|au)$/i.test(word)) return `${word}x`;
  if (/al$/i.test(word)) return `${word.slice(0, -2)}aux`;
  return `${word}s`;
}

/**
 * The catalogue holds one name per article, so the plural is made from it: English takes the « s » on the last word (« bath towel »); French on every word before the first « de / à / en… »
 * (« serviette de bain » → « serviettes de bain », « boisson chaude » → « boissons chaudes »), the noun and the adjectives agreeing.
 */
function pluralOf(label, lang) {
  const words = lowerFirst(label).split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  if (lang === 'en') {
    words[words.length - 1] = pluralWord(words[words.length - 1], 'en');
    return words.join(' ');
  }
  const joiner = words.findIndex((word, index) => index > 0 && FR_JOINERS.has(word.toLowerCase()));
  const end = joiner > 0 ? joiner : words.length;
  for (let i = 0; i < end; i += 1) if (/^\p{L}{3,}$/u.test(words[i])) words[i] = pluralWord(words[i], 'fr');
  return words.join(' ');
}

const optionIdOf = (articleRef) => {
  const match = /^option:([1-9]\d*)$/.exec(String(articleRef || ''));
  return match ? Number(match[1]) : null;
};

/** What an option row says of towels: an article counted as bathroom linen, with a towel count — the catalogue's own data, never its wording. Every option carries towel
 * counts by schema default (1/0/1); only `countsAsBathroomLinen` makes them mean anything (plugins/linen/laundryModel.js). */
function countsTowels(row) {
  return Boolean(row) && Number(row.countsAsBathroomLinen) === 1 && ['towelLargePerPerson', 'towelMediumPerPerson', 'towelSmallPerPerson'].some((column) => Number(row[column]) > 0);
}

function sessionMailFacts({
  lang = 'fr', db, names = null, resource = null, resourceName = '', people = 0, date, start, end, lines = [], drink = false, firstName = '',
}) {
  const language = lang === 'en' ? 'en' : 'fr';
  const resolver = names || (language === 'en' ? require('./translationResolver').forLang('en') : null);
  const rowOf = (id) => (db && id ? emailLookupsModel.optionLinenRow(db, id) || null : null);
  const count = Number(people) > 0 ? Number(people) : 0;
  const said = (qty, label) => {
    const n = Number(qty) > 0 ? Number(qty) : 0;
    if (!n) return pluralOf(label, language);
    return `${n} ${n > 1 ? pluralOf(label, language) : lowerFirst(label)}`;
  };

  // Rule 3 — the bathrobes: the resource has a per-person equipment, one per person.
  const equipmentId = resource ? optionIdOf(resource.equipmentArticleRef) : null;
  const equipment = rowOf(equipmentId);
  const equipmentTitle = equipment ? (resolver ? resolver.optionTitle(equipment.id, equipment.title) : equipment.title) : '';
  const robes = Boolean(equipment);

  const provided = [];
  let towels = false;
  for (const line of lines || []) {
    const id = optionIdOf(line && line.articleRef);
    if (!id || id === equipmentId || !(Number(line.qty) > 0)) continue;
    if (countsTowels(rowOf(id))) {
      towels = true;
      provided.push(said(line.qty, line.label));
    } else {
      provided.push(Number(line.qty) > 1 ? `${Number(line.qty)} × ${line.label}` : String(line.label || ''));
    }
  }
  const items = [
    ...(robes ? [said(count, equipmentTitle)] : []),
    ...provided,
    ...(drink ? [language === 'en' ? 'a drink offered' : 'une boisson offerte'] : []),
  ];

  // The resource's own « phrase une fois réservée » (its words about the activity, `{{slots}}` = the session's day and hours): the letter holds no sentence about a bath.
  const slots = language === 'en' ? `on ${dayLabel(date, 'en')} from ${clockLabel(start, 'en')} to ${clockLabel(end, 'en')}` : `le ${dayLabel(date, 'fr')} de ${clockLabel(start, 'fr')} à ${clockLabel(end, 'fr')}`;
  const bookedText = resource ? renderText(String((language === 'en' && resource.emailBookedTextEn) || resource.emailBookedText || ''), { slots }, {
    bringsTowel: !towels, providedBoth: robes && towels, providedRobesOnly: robes && !towels, providedTowelsOnly: !robes && towels, providedNone: !robes && !towels,
  }).trim() : '';
  const name = String(resourceName || '').trim();
  const first = String(firstName == null ? '' : firstName).trim();
  return {
    vars: {
      clientFirstName: first,
      resourceName: name,
      resourceNameLower: lowerFirst(name),
      sessionDayLabel: dayLabel(date, language),
      sessionDateLong: dateLong(date, language),
      sessionStartLabel: clockLabel(start, language),
      sessionEndLabel: clockLabel(end, language),
      sessionPeople: count ? (language === 'en' ? `${count} ${count > 1 ? 'people' : 'person'}` : `${count} personne${count > 1 ? 's' : ''}`) : '',
      sessionProvided: items.join(', '),
      sessionResourceText: bookedText,
    },
    flags: {
      hasClientFirstName: first.length > 0,
      hasSessionPeople: count > 0,
      hasSessionProvided: items.length > 0,
      hasSessionResourceText: bookedText.length > 0,
      bringsTowel: !towels,
      providedBoth: robes && towels,
      providedRobesOnly: robes && !towels,
      providedTowelsOnly: !robes && towels,
      providedNone: !robes && !towels,
    },
  };
}

module.exports = {
  oneLineAddress, sessionMailFacts, clockLabel, dayLabel, dateLong, moneyText, firstNameOf, pluralOf, lowerFirst,
};
