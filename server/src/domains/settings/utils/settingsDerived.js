/**
 * Values the application works out from what the operator typed, so a field can stay empty
 * (specs/settings/settings-fewer-fields.md rules 13–15). One place, read by the settings response, the quote
 * PDF and the e-mails: what the screen captions is what the document prints.
 */

const safeStr = (v) => String(v == null ? '' : v).trim();

/** `FR` + key + SIREN, key = (12 + 3 × (SIREN mod 97)) mod 97. '' unless the SIRET is 14 digits. */
function tvaFromSiret(siret) {
  const digits = safeStr(siret).replace(/\s/g, '');
  if (!/^\d{14}$/.test(digits)) return '';
  const siren = digits.slice(0, 9);
  const key = (12 + 3 * (Number(siren) % 97)) % 97;
  return `FR${String(key).padStart(2, '0')}${siren}`;
}

/**
 * The number a document prints: the stored one, else the one computed from the SIRET. A company the VAT regime
 * does not subject (`notSubject`) has no number to compute: empty stays empty.
 */
function companyTvaOf(row, { notSubject = false } = {}) {
  const stored = safeStr(row.companyTva);
  if (stored) return stored;
  return notSubject ? '' : tvaFromSiret(row.companySiret);
}

/** The account holder a document prints: the typed one, else the company name. */
function bankAccountHolderOf(row) {
  return safeStr(row.companyBankName) || safeStr(row.companyName);
}

/** The review link: the typed one, else the one built from the Google identifier of « Venir au domaine ». */
function googleReviewUrlOf(row) {
  const typed = safeStr(row.googleReviewUrl);
  if (typed) return typed;
  const placeId = safeStr(row.arrivalGooglePlaceId);
  return placeId ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}` : '';
}

module.exports = { tvaFromSiret, companyTvaOf, bankAccountHolderOf, googleReviewUrlOf };
