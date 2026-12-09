/**
 * One reading of a typed phone number (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 19):
 * its international digits, with no `+`, no `00` prefix and no trunk 0 (a bracketed `(0)` included). A 10-digit number starting with 0 is French
 * (the estate is in France) → `33` + the 9 digits; `+44 …` keeps `44…`. Used by the WhatsApp link and by the
 * migration's duplicate key, so « 06 12 », « +33 6 12 » and « 0033 6 12 » are one number everywhere.
 */
function internationalDigits(phone) {
  // « +33 (0)6 … »: the bracketed trunk 0 is dropped only behind a country prefix; a bare « (0)6 … » is a French number.
  const text = String(phone).trim().replace(/^((?:\+|00)\s*\d{1,3})\s*\(0\)/, '$1').replace(/\(0\)/g, '0');
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) return digits;
  if (digits.startsWith('00')) return digits.slice(2);
  if (/^0\d{9}$/.test(digits)) return `33${digits.slice(1)}`;
  return digits;
}

module.exports = { internationalDigits };
