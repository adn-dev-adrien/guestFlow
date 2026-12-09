/**
 * The name a stay goes by in the app and in the staff's notifications (specs/reservations/composed-stay-guest-lifecycle.md rule 2): the lodging's
 * own for a one-property stay, the composer's for a composed one (« Le domaine », « La Granja et Estiva ») — the house facts stay the lead's.
 *
 *   composedNameOf(stay, lang)        → `{ name, to }` of a composed stay (`to` follows a preposition), or null; a demo stay is never one
 *   stayLodgingName(stay, lodgingName, lang) → the name to print where the lodging's would be
 */

const sdk = require('../sdk');

const change = () => sdk.coreModule('arrivalTimeChange');

function composedNameOf(stay, lang = 'fr') {
  if (!stay || stay.demo || !Number(stay.id)) return null;
  const name = change().stayName(stay.id, lang, { composedOnly: true });
  return name ? { name, to: change().stayName(stay.id, lang, { composedOnly: true, after: true }) } : null;
}

const stayLodgingName = (stay, lodgingName, lang = 'fr') => {
  const composed = composedNameOf(stay, lang);
  return composed ? composed.name : lodgingName;
};

module.exports = { composedNameOf, stayLodgingName };
