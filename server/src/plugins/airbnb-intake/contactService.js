/**
 * Completes the guest's phone, e-mail language and city from the host page the userscript read
 * (specs/platforms/airbnb-contact-userscript.md §3.3). Only the client is written, through the core's own save
 * path; the reservation is never touched, so a stay already started is accepted.
 */

const { parseAirbnbPage } = require('./pageParser');
const { isAirbnb } = require('./intakeService');

// 06 12 34 56 78 = +33 6 12 34 56 78 = 0033612345678
const phoneKey = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('0033')) return `0${d.slice(4)}`;
  if (d.startsWith('33') && d.length === 11) return `0${d.slice(2)}`;
  return d;
};

const LANGUAGE_LABEL = { fr: 'français', en: 'anglais' };

/**
 * deps: `findByCode(code)` → `[{ id, clientId, platform }]`; `clientOf(id)` → `{ phone, city, emailLanguage }`;
 * `clientShared(clientId, reservationId)`; `updateClient(id, patch)`; `intakes.recordContact(code, outcome)`.
 */
function createContactService({ intakes, findByCode, clientOf, clientShared, updateClient }) {
  function handlePage({ code, text, manageText }) {
    const done = (status, message, outcome, reservationId) => {
      intakes.recordContact(code, outcome);
      return { status, message, ...(reservationId ? { reservationId } : {}) };
    };
    const refused = (message, outcome) => done('refused', message, outcome);

    const parsed = parseAirbnbPage({ code, text, manageText });
    if (!parsed.ok) return refused(parsed.message, parsed.code);

    // Rule 12 — the fiche is the Airbnb reservation whose booking number is the code.
    const rows = findByCode(code).filter((r) => isAirbnb(r.platform));
    if (rows.length === 0) return refused(`Aucune fiche avec le code ${code} — mail Airbnb pas encore lu ?`, 'NO_FICHE');
    if (rows.length > 1) return refused(`Plusieurs fiches avec le code ${code} : à saisir à la main`, 'AMBIGUOUS_FICHE');
    const [fiche] = rows;

    // Rule 14 — a client another reservation uses (or none yet) says nothing about this guest.
    if (!fiche.clientId || clientShared(fiche.clientId, fiche.id)) return refused('Client partagé : téléphone à saisir à la main', 'SHARED_CLIENT');
    const client = clientOf(fiche.clientId) || {};
    const hasPhone = Boolean(String(client.phone || '').trim());
    if (hasPhone && parsed.phone) {
      return phoneKey(client.phone) === phoneKey(parsed.phone)
        ? done('same', 'GuestFlow : déjà à jour', 'same', fiche.id)
        : refused('Téléphone différent sur la fiche : rien n’a été écrit', 'PHONE_DIFFERENT');
    }
    if (hasPhone) return refused('Téléphone non trouvé sur la page', 'NO_PHONE');

    // Rule 15 — language and city ride along with the phone, the city only when the client has none. Without a
    // phone on the page (dialog not opened) they still apply.
    const patch = {};
    if (parsed.phone) patch.phone = parsed.phone;
    if (parsed.emailLanguage && parsed.emailLanguage !== client.emailLanguage) patch.emailLanguage = parsed.emailLanguage;
    if (parsed.city && !String(client.city || '').trim()) patch.city = parsed.city;
    if (Object.keys(patch).length === 0) return refused('Téléphone non trouvé sur la page', 'NO_PHONE');
    updateClient(fiche.clientId, patch);
    const extras = [patch.emailLanguage && `langue : ${LANGUAGE_LABEL[patch.emailLanguage]}`, patch.city && `ville : ${patch.city}`, !patch.phone && 'téléphone non trouvé sur la page'].filter(Boolean);
    const head = patch.phone ? `téléphone ajouté à la fiche ${fiche.id} ✓` : `fiche ${fiche.id} complétée ✓`;
    return done('applied', `GuestFlow : ${head}${extras.length ? ` (${extras.join(', ')})` : ''}`, 'applied', fiche.id);
  }

  return { handlePage };
}

module.exports = { createContactService };
