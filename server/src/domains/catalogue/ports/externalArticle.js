/**
 * ExternalArticle — the « Vendable hors séjour » fields of an option or a resource, validated and written by payments (above the
 * catalogue): they hold the external VAT rate of a class (`vat_external_rates`) and read the VAT regime. `db/bootstrap.js` wires it.
 *
 *   validate(body, { kind, stored }) / persist(kind, id, body)   `payments/utils/externalArticleFields.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CATALOGUE_EXTERNAL_ARTICLE_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  validate: (body, context) => wired().validate(body, context),
  persist: (kind, id, body) => wired().persist(kind, id, body),
};
