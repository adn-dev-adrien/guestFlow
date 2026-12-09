const BRACKETED_TRUNK = /^((?:\+|00)\s*\d{1,3})\s*\(0\)/;

/** « +33 06 12 … » / « 0033 06 12 … »: a French number typed with its trunk 0 behind the country code loses it (digits only). */
const frenchTrunkDropped = (digits) => digits.replace(/^((?:\+|00)33)0(\d{9})$/, '$1$2');

/**
 * The digits of a number for a `tel:` link (rule 19): `+` and digits kept as typed — a short number (« 15 », « 112 ») stays itself —
 * with the trunk 0 dropped behind a country code, bracketed or not (« +33 (0)6 … », « 0033 06 … »). A bare « (0)6 … » is a national number.
 */
function telDigits(phone) {
  const text = String(phone).trim().replace(BRACKETED_TRUNK, '$1').replace(/\(0\)/g, '0');
  return frenchTrunkDropped(text.replace(/[^0-9+]/g, ''));
}

/**
 * One reading of a typed phone number (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 19):
 * its international digits, with no `+`, no `00` prefix and no trunk 0 (a bracketed `(0)` included). A 10-digit number starting with 0 is French
 * (the estate is in France) → `33` + the 9 digits; `+44 …` keeps `44…`. Used by the WhatsApp link and by the
 * migration's duplicate key, so « 06 12 », « +33 6 12 » and « 0033 6 12 » are one number everywhere.
 */
function internationalDigits(phone) {
  // « +33 (0)6 … »: the bracketed trunk 0 is dropped only behind a country prefix; a bare « (0)6 … » is a French number.
  const text = String(phone).trim().replace(BRACKETED_TRUNK, '$1').replace(/\(0\)/g, '0');
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) return frenchTrunkDropped(`+${digits}`).slice(1);
  if (digits.startsWith('00')) return frenchTrunkDropped(digits).slice(2);
  if (/^0\d{9}$/.test(digits)) return `33${digits.slice(1)}`;
  return digits;
}

module.exports = { internationalDigits, telDigits };
