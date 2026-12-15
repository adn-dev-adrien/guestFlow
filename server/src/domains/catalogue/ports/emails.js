/**
 * Emails — what the catalogue asks of the e-mail domain (above the catalogue): the English texts of the translation catalogue, the
 * key of an entry, and the template-token checks of a resource's e-mail text. `db/bootstrap.js` (a composition root) wires it.
 *
 *   englishValues(db)                          `emails/models/translationsModel.js` (`valuesFor('en')`)
 *   optionKey(id, field) / resourceKey(id)     `emails/utils/translationCollector.js`
 *   tokenError(field, text, allowed) / lengthError(field, text)   `emails/utils/templateTokens.js`
 *   resourceBookedTokens()                     `RESOURCE_BOOKED` of `reservations/utils/stayTextCatalogue.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CATALOGUE_EMAILS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  englishValues: (db) => wired().englishValues(db),
  optionKey: (id, field) => wired().optionKey(id, field),
  resourceKey: (id) => wired().resourceKey(id),
  tokenError: (field, text, allowed) => wired().tokenError(field, text, allowed),
  lengthError: (...args) => wired().lengthError(...args),
  resourceBookedTokens: () => wired().resourceBookedTokens(),
};
