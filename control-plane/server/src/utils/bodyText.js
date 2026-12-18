/**
 * Reading a JSON body's fields (specs/hosting/control-plane-plans-and-access.md rule 48): `asText`, `fieldText` and `numeric` are the
 * instance's (`server/src/shared/bodyText.js`, through `gf.js`); `text` is the console's own. `String()` and `Number()` throw
 * on {"toString":1} and turn `null` or `{}` into stored text; only a string is text, only a number or a string is
 * a number. Absent and `null` read as empty, so a form's untouched optional field stays fine.
 */

const { httpError } = require('./httpError');
const { asText, fieldText, numeric } = require('./gf').bodyText;

const NOT_TEXT = 'Texte attendu.';
const isAbsent = (value) => value === undefined || value === null;

/** An optional field: a non-string is that field's 400. */
function text(body, key) {
  const value = body[key];
  if (isAbsent(value)) return '';
  if (typeof value !== 'string') throw httpError(400, 'INVALID', NOT_TEXT, { errors: { [key]: NOT_TEXT } });
  return value;
}

module.exports = { asText, text, fieldText, numeric };
