/**
 * Reads the text of Airbnb's host reservation page (specs/platforms/airbnb-contact-userscript.md §3.2).
 * Pure: the userscript parses nothing, so a change of wording at Airbnb is fixed here and never by reinstalling.
 *
 * `text` is `document.body.innerText` of the stay page, `manageText` the innerText of its « Gérer la réservation » dialog.
 */

const FRENCH_SPEAKING = new Set(['france', 'belgique', 'suisse', 'luxembourg', 'monaco']);
const NOT_RECOGNISED = 'Page non reconnue : la réservation doit s’afficher en français';

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Rule 7 — wide spaces become spaces, zero-width and bidi marks disappear.
const normalise = (raw) => String(raw || '')
  .replace(/[  ]/g, ' ')
  .replace(/[​‪-‮⁦-⁩]/g, '');

const linesOf = (raw) => normalise(raw).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

const refuse = (code, message) => ({ ok: false, code, message });

const META = /Responsable de la réservation|^Voyageur\b|Lieu de résidence|^\+\d+$/;
const END_OF_LIST = /adulte|enfant|bébé|Code de confirmation/i;

// Rule 8 — who is on the trip, and whose residence is whose.
function readParty(lines) {
  const at = lines.findIndex((l) => /^Qui participe ?\?$/.test(l));
  if (at < 0) return null;
  let booker = null;
  let current = null; // 'booker' | 'other'
  const residences = { booker: null, other: null };
  for (const line of lines.slice(at + 1)) {
    if (END_OF_LIST.test(line)) break;
    for (const part of line.split(' · ')) {
      const residence = part.match(/Lieu de résidence\s*:\s*(.+)$/);
      if (residence) {
        if (current && !residences[current]) residences[current] = residence[1].trim();
      } else if (!META.test(part)) {
        if (!booker) { booker = part; current = 'booker'; } else current = 'other';
      }
    }
  }
  return booker ? { booker, residences } : null;
}

const splitResidence = (residence) => {
  const cut = residence.lastIndexOf(',');
  return cut < 0
    ? { city: '', country: residence.trim() }
    : { city: residence.slice(0, cut).trim(), country: residence.slice(cut + 1).trim() };
};

// Rule 10 — the e-mail language, from the booker's residence, else a co-traveller's; none → untouched.
function languageOf(residences) {
  const residence = residences.booker || residences.other;
  if (!residence) return null;
  return FRENCH_SPEAKING.has(fold(splitResidence(residence).country)) ? 'fr' : 'en';
}

// Rule 8 — the line after « Numéro de téléphone : <Prénom> ».
function readPhone(manageText) {
  const lines = linesOf(manageText);
  const at = lines.findIndex((l) => /^Numéro de téléphone\s*:/.test(l));
  if (at < 0) return null;
  const owner = lines[at].replace(/^Numéro de téléphone\s*:/, '').trim();
  const digits = String(lines[at + 1] || '').replace(/[\s.()-]/g, '');
  return { owner, phone: /^\+\d{8,15}$/.test(digits) ? digits : null };
}

function parseAirbnbPage({ code, text, manageText }) {
  const lines = linesOf(text);
  const label = lines.findIndex((l) => /^Code de confirmation$/.test(l));
  const party = readParty(lines);
  if (label < 0 || !party) return refuse('PAGE_NOT_RECOGNISED', NOT_RECOGNISED);

  // Rule 9 — consistency gate.
  if (lines[label + 1] !== code) return refuse('CODE_MISMATCH', 'Code de la page ≠ code de l’adresse');
  const bookerFirstName = party.booker.split(/\s+/)[0];
  const found = readPhone(manageText);
  if (found && !found.phone) return refuse('PHONE_UNREADABLE', 'Numéro illisible');
  if (found && fold(found.owner) !== fold(bookerFirstName)) return refuse('PHONE_OTHER_GUEST', 'Téléphone d’un autre voyageur ?');

  return {
    ok: true,
    code,
    bookerFirstName,
    phone: found ? found.phone : null,
    emailLanguage: languageOf(party.residences),
    // Rule 11 — only the booker's own residence gives the city.
    city: party.residences.booker ? splitResidence(party.residences.booker).city || null : null,
  };
}

module.exports = { parseAirbnbPage, languageOf, NOT_RECOGNISED };
