/**
 * The words of the bed assignment (specs/guest-app/guest-app-party-and-beds.md rules 15, 27, 30), in the guest's language: the home card, the freeze, the notice after a validation, the
 * lines of the fiche and the staff's push. Pure.
 */

const { lastOpenDay } = require('./bedPlan');

const PUSH_CHANNEL = 'guest-party';

const BED = Object.freeze({
  fr: { double: 'lit double', single: 'lit simple', bunk: 'superposés', extra: 'lit d’appoint', cot: 'lit bébé' },
  en: { double: 'double bed', single: 'single bed', bunk: 'bunk beds', extra: 'extra bed', cot: 'cot' },
});

const plural = {
  fr: (n, one, many) => `${n} ${n > 1 ? many : one}`,
  en: (n, one, many) => `${n} ${n > 1 ? many : one}`,
};
const travellersOf = (n, lang) => (lang === 'en' ? plural.en(n, 'traveller', 'travellers') : plural.fr(n, 'voyageur', 'voyageurs'));
const roomsOf = (n, lang) => (lang === 'en' ? plural.en(n, 'room', 'rooms') : plural.fr(n, 'chambre', 'chambres'));

/** « 24 décembre » / « 24 December » of a `YYYY-MM-DD`. */
const dayLabel = (ymd, lang) => new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long' }).format(new Date(`${ymd}T12:00:00Z`));

/** The label of a bed for a room line: `lit double`, `superposés`, an extra bed always `lit d'appoint`. */
const bedLabel = (bed, lang) => BED[lang === 'en' ? 'en' : 'fr'][bed.extra ? 'extra' : bed.type];

/** Rule 30 — one line per room that holds someone or a cot: `[{ roomId, room, text }]`, « lit double ×2, superposés ×2, lit bébé ×1 ». */
function lines({ rooms, beds, occ, cots }, lang = 'fr') {
  const words = BED[lang === 'en' ? 'en' : 'fr'];
  return rooms.map((room) => {
    const parts = beds.filter((b) => b.roomId === room.id && occ[b.id]).map((b) => `${bedLabel(b, lang)} ×${occ[b.id]}`);
    if (cots[room.id]) parts.push(`${words.cot} ×${cots[room.id]}`);
    return { roomId: room.id, room: room.name, text: parts.join(', ') };
  }).filter((line) => line.text);
}

/** « Modifiable jusqu’au 24 décembre. » */
const untilHint = (startDate, lang = 'fr') => (lang === 'en' ? `Can be changed until ${dayLabel(lastOpenDay(startDate), lang)}.` : `Modifiable jusqu’au ${dayLabel(lastOpenDay(startDate), lang)}.`);

/** Rule 15, 27, 28, 29 — the home card: `{ state, text, hint, cta }` (`cta` null when nothing can be done). */
function card({ state, travellers, placed, rooms, startDate }, lang = 'fr') {
  const en = lang === 'en';
  const until = dayLabel(lastOpenDay(startDate), lang);
  switch (state) {
    case 'done': return {
      state,
      text: en ? `✓ ${travellersOf(travellers, lang)} placed in ${roomsOf(rooms, lang)}` : `✓ ${travellersOf(travellers, lang)} répartis dans ${roomsOf(rooms, lang)}`,
      hint: untilHint(startDate, lang),
      cta: en ? 'View or change' : 'Voir ou modifier',
    };
    case 'partial': {
      const left = travellers - placed;
      return {
        state, text: en ? `${travellersOf(left, lang)} to place` : `${travellersOf(left, lang)} à placer`, hint: en ? `Before ${until}.` : `Avant le ${until}.`, cta: en ? 'Complete the plan' : 'Compléter la répartition',
      };
    }
    case 'redo': return {
      state,
      text: en ? 'The lodging’s bed plan has changed: please place your travellers again.' : 'Le plan des couchages du logement a changé : placez à nouveau vos voyageurs.',
      hint: en ? `Before ${until}.` : `Avant le ${until}.`,
      cta: en ? 'Place again' : 'Répartir à nouveau',
    };
    case 'closedDone': return {
      state, text: en ? `✓ ${travellersOf(placed, lang)} placed. The beds are made that way.` : `✓ ${travellersOf(placed, lang)} répartis. Les lits sont préparés ainsi.`, hint: null, cta: en ? 'View' : 'Voir',
    };
    case 'closed': return {
      state, text: en ? 'The bed plan is closed: the beds are prepared from your booking.' : 'La répartition est close : les lits sont préparés d’après votre réservation.', hint: null, cta: null,
    };
    default: return {
      state: 'todo',
      text: en ? `Who sleeps where? Place your ${travellersOf(travellers, lang)}, the beds will be made for you.` : `Qui dort où ? Placez vos ${travellersOf(travellers, lang)}, les lits seront faits pour vous.`,
      hint: en ? `Before ${until}.` : `Avant le ${until}.`,
      cta: en ? 'Place my travellers' : 'Répartir les couchages',
    };
  }
}

/** Rule 27 — « Figé depuis le 24 décembre : les lits sont en préparation. » */
const cotsSurplus = (n, lang = 'fr') => (lang === 'en'
  ? `${n > 1 ? `${n} baby cots` : '1 baby cot'} will be set up by us.`
  : `${n > 1 ? `${n} lits bébé seront installés` : '1 lit bébé sera installé'} par nos soins.`);
const frozenSentence = (startDate, lang = 'fr') => {
  const since = dayLabel(lastOpenDay(startDate), lang);
  return lang === 'en' ? `Closed since ${since}: the beds are being prepared.` : `Figé depuis le ${since} : les lits sont en préparation.`;
};

const notice = (lang = 'fr') => (lang === 'en' ? 'Saved: the beds will be made that way.' : 'C’est noté : les lits seront faits ainsi à votre arrivée.');

/** Rule 26 — the staff's push of a message new or changed (French, like every push). */
const pushOf = ({ lodging, message }) => ({ title: 'Voyageurs et couchages', body: `${lodging} · couchages : « ${message} »` });

module.exports = {
  PUSH_CHANNEL, bedLabel, card, cotsSurplus, frozenSentence, lines, notice, pushOf, untilHint,
};
