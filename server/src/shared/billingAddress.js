/**
 * The billing details of a site order (specs/accounting/sale-invoice-billing-address.md rules 1-2, 5-6; specs/resources/session-booking-billing-address.md rule 3): the fields the « Facturation » group asks, judged here — the page only hints.
 * `readBilling(raw, { name = true })` → `{ ok: true, value: { name?, street, postcode, city, country } }` | `{ ok: false, field, message: { fr, en } }` (`field` is `billing.<name>`).
 * `{ name: false }` skips the name (the session form already has the contact's).
 */

const COUNTRIES = Object.freeze(['FR', 'BE', 'CH', 'LU', 'DE', 'NL', 'GB', 'ES', 'IT']);
const MAX_TEXT = 200;
const MAX_FOREIGN_POSTCODE = 20;
const FRENCH_POSTCODE = /^\d{5}$/;
const FIELDS = Object.freeze(['name', 'street', 'postcode', 'city']);
const FIELDS_WITHOUT_NAME = FIELDS.filter((f) => f !== 'name');

const REQUIRED = { fr: 'Champ requis pour la facture.', en: 'Required for the invoice.' };
const TOO_LONG = { fr: `${MAX_TEXT} caractères au plus.`, en: `${MAX_TEXT} characters at most.` };
const POSTCODE_FR = { fr: 'Code postal : 5 chiffres.', en: 'Postcode: 5 digits.' };
const POSTCODE_LONG = { fr: `Code postal : ${MAX_FOREIGN_POSTCODE} caractères au plus.`, en: `Postcode: ${MAX_FOREIGN_POSTCODE} characters at most.` };
const COUNTRY_INVALID = { fr: 'Pays invalide.', en: 'Invalid country.' };

const refusal = (name, message) => ({ ok: false, field: `billing.${name}`, message });

function readBilling(raw, { name: withName = true } = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return refusal(withName ? 'name' : 'street', REQUIRED);
  const country = raw.country === undefined || raw.country === null || raw.country === '' ? 'FR' : raw.country;
  if (typeof country !== 'string' || !COUNTRIES.includes(country)) return refusal('country', COUNTRY_INVALID);
  const value = { country };
  for (const name of withName ? FIELDS : FIELDS_WITHOUT_NAME) {
    if (raw[name] !== undefined && raw[name] !== null && typeof raw[name] !== 'string') return refusal(name, REQUIRED);
    const text = String(raw[name] || '').trim();
    if (!text) return refusal(name, REQUIRED);
    if (text.length > MAX_TEXT) return refusal(name, TOO_LONG);
    value[name] = text;
  }
  if (country === 'FR' && !FRENCH_POSTCODE.test(value.postcode)) return refusal('postcode', POSTCODE_FR);
  if (value.postcode.length > MAX_FOREIGN_POSTCODE) return refusal('postcode', POSTCODE_LONG);
  return { ok: true, value };
}

module.exports = { readBilling, COUNTRIES };
