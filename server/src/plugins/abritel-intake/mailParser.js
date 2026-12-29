/**
 * Abritel's booking mail (plain text) → the fields of a booking (specs/platforms/abritel-mail-intake.md rules 2-5). Pure.
 *
 * A label sits on its line, its value on the next one (or on the same line). The guest's message is free text that can
 * imitate any label: the header fields are read only BEFORE « Message du vacancier », the money only from the LAST
 * « Paiement du voyageur », which Abritel prints after the message.
 */

const { toCentsStrict } = require('../sdk').coreModule('money');

// Every line is cut to this length before a pattern reads it (the message excepted, never matched): the parse stays linear.
const MAX_LINE = 300;
const MAX_MESSAGE = 4000;
const MAX_STAY_NIGHTS = 60;
const MONTHS = ['jan', 'fev', 'mar', 'avr', 'mai', 'juin', 'juil', 'aou', 'sep', 'oct', 'nov', 'dec'];
const AMOUNT = /(?:^|\s)([-−–]?\s?\d{1,3}(?: \d{3}){0,3},\d{2})(?:\s?€)?$/;
const DATES = /^(\d{1,2}) ([^\s\d]{3,10})(?: (\d{4}))? ?[-–] ?(\d{1,2}) ([^\s\d]{3,10}) (\d{4}), (\d{1,3}) nuits?$/;
const RULE_LINE = /^-{5,}$/;

const fullLines = (text) => String(text || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

// The value of `label` at the first line that opens with it: the rest of that line, else the next line.
function field(lines, label) {
  const at = lines.findIndex((l) => l.startsWith(label));
  if (at < 0) return '';
  const rest = lines[at].slice(label.length).replace(/^\*{0,2} ?:? ?/, '');
  return rest || lines[at + 1] || '';
}

const amountOf = (raw) => {
  const match = AMOUNT.exec(raw);
  return match ? Number(match[1].replace(/[−–]/, '-').replace(/ /g, '').replace(',', '.')) : null;
};
const money = (lines, label) => amountOf(field(lines, label));

// The priced lines above « Montant de la réservation »: « label amount », or the amount alone under its label.
function pricedLines(lines) {
  const out = [];
  let label = '';
  for (const line of lines) {
    const match = AMOUNT.exec(line);
    if (!match) { label = line; continue; } // eslint-disable-line no-continue
    out.push({ label: line.slice(0, match.index).trim() || label, amount: amountOf(line) });
    label = '';
  }
  return out;
}

function monthOf(word) {
  const key = word.normalize('NFD').replace(/[̀-ͯ.]/g, '').toLowerCase();
  return MONTHS.findIndex((m) => key.startsWith(m)) + 1;
}

function isoDay(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  return month && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null;
}

// « 3 janv. - 5 janv. 2027, 2 nuits »: a start with no year takes the end's, or the year before when it would fall after it.
function parseDates(raw) {
  const m = DATES.exec(raw);
  if (!m) return null;
  const endDate = isoDay(Number(m[6]), monthOf(m[5]), Number(m[4]));
  let startDate = isoDay(Number(m[3] || m[6]), monthOf(m[2]), Number(m[1]));
  if (!m[3] && endDate && startDate && startDate > endDate) startDate = isoDay(Number(m[6]) - 1, monthOf(m[2]), Number(m[1]));
  if (!startDate || !endDate) return null;
  const nights = (Date.parse(endDate) - Date.parse(startDate)) / 86400000;
  return nights === Number(m[7]) && nights >= 1 && nights <= MAX_STAY_NIGHTS ? { startDate, endDate } : null;
}

// Rule 4 — a word wholly in capitals beside one that is not is the last name; otherwise « first last ».
function parseName(raw) {
  const words = raw.split(' ').filter(Boolean);
  const capitals = (w) => w.length > 1 && w === w.toUpperCase() && w !== w.toLowerCase();
  const last = words.filter(capitals);
  if (last.length && last.length < words.length) return { firstName: words.filter((w) => !capitals(w)).join(' '), lastName: last.join(' ') };
  return words.length > 1 ? { firstName: words[0], lastName: words.slice(1).join(' ') } : { firstName: '', lastName: words[0] || '' };
}

// Rule 5 — spaces removed; a French number typed with its leading zero loses it. A number the client record would refuse is left out.
const parsePhone = (raw) => {
  const compact = raw.replace(/[\s.()-]/g, '');
  return /^(\+\d{8,15}|\d{10,15})$/.test(compact) ? compact.replace(/^\+330/, '+33') : '';
};

// Rule 2 — the whole first line: a reply opens with the guest's own name, which could be made to start like it.
const isBookingMail = (text) => {
  const body = String(text || '').trimStart();
  return /^Votre réservation est confirmée ?[.!]?$/.test(body.split('\n', 1)[0].slice(0, MAX_LINE).trim()) && body.includes('Numéro de réservation') && body.includes('Paiement estimé');
};

/** → `{ ok: true, booking }` or `{ ok: false, error }`. */
function parseAbritelMail(text) {
  const full = fullLines(text);
  const lines = full.map((l) => l.slice(0, MAX_LINE));
  const messageAt = lines.findIndex((l) => l.startsWith('Message du vacancier'));
  const paymentAt = lines.findLastIndex((l) => l.startsWith('Paiement du voyageur'));
  const fail = (error) => ({ ok: false, error });
  if (paymentAt < 0) return fail('Montants introuvables dans le mail');
  const head = lines.slice(0, messageAt >= 0 && messageAt < paymentAt ? messageAt : paymentAt);
  const pay = lines.slice(paymentAt + 1);

  const code = /^HA-[A-Z0-9]{4,20}/.exec(field(head, 'Numéro de réservation'));
  const listing = /\d{4,12}/.exec(field(head, 'Propriété'));
  const dates = parseDates(field(head, 'Dates de séjour'));
  const party = /^(\d{1,2}) adultes?(?:, (\d{1,2}) enfants?)?/.exec(field(head, 'Nombre de vacanciers'));
  const name = parseName(field(head, 'Nom du vacancier'));
  if (!code) return fail('Numéro de réservation illisible');
  if (!listing) return fail('Numéro d’annonce illisible');
  if (!dates) return fail('Dates du séjour illisibles ou incohérentes');
  if (!party || Number(party[1]) < 1) return fail('Nombre de vacanciers illisible');
  if (!name.lastName) return fail('Nom du vacancier illisible');

  const totalAt = pay.findIndex((l) => l.startsWith('Montant de la réservation'));
  const total = money(pay, 'Montant de la réservation');
  const commission = money(pay, 'Commission de base');
  const payout = money(pay, 'Paiement estimé');
  if (totalAt < 0 || total == null || commission == null || payout == null) return fail('Montants illisibles');
  const taxLine = field(pay, 'Taxes de séjour que nous reversons');
  const touristTax = taxLine ? amountOf(taxLine) : 0;
  if (touristTax == null) return fail('Taxe de séjour illisible');
  const items = pricedLines(pay.slice(0, totalAt));

  let message = '';
  if (messageAt >= 0 && messageAt < paymentAt) {
    const block = full.slice(messageAt + 1, paymentAt);
    if (RULE_LINE.test(block.at(-1) || '')) block.pop();
    message = block.join('\n').slice(0, MAX_MESSAGE);
  }

  return {
    ok: true,
    booking: {
      code: code[0],
      listingNumber: listing[0],
      ...dates,
      adults: Number(party[1]),
      children: Number(party[2] || 0),
      ...name,
      phone: parsePhone(field(head, 'Numéro de téléphone du vacancier')),
      message,
      items,
      total,
      cleaningFee: items.filter((i) => /nettoyage/i.test(i.label)).reduce((sum, i) => sum + toCentsStrict(i.amount), 0) / 100,
      touristTax,
      commission,
      transactionFee: money(pay, 'Frais de transaction') || 0,
      payout,
    },
  };
}

module.exports = { parseAbritelMail, isBookingMail };
