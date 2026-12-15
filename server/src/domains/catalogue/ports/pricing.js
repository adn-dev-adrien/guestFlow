/**
 * Pricing — the pure tariff helpers and the settings reader the catalogue's property forms use, owned by the pricing domain (above
 * the catalogue). `db/bootstrap.js` (a composition root) wires them; each function is the one of the same name in the pricing domain.
 *
 *   normalizeDateRanges / getBoundsFromDateRanges / parseRuleDateRanges / addDaysToIsoDate / normalizeProgressiveTiers / buildProgressivePreview
 *                                    `pricing/utils/pricing.js`
 *   grossFromNet(net, commissionPercent, options)   `pricing/utils/pricing/platformPrice.js`
 *   settingsProvider(db)             `reservations/ports/settingsProvider.js` (`create(db)`: `.for(component, scope)`)
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('CATALOGUE_PRICING_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  normalizeDateRanges: (...args) => wired().normalizeDateRanges(...args),
  getBoundsFromDateRanges: (...args) => wired().getBoundsFromDateRanges(...args),
  parseRuleDateRanges: (...args) => wired().parseRuleDateRanges(...args),
  addDaysToIsoDate: (...args) => wired().addDaysToIsoDate(...args),
  normalizeProgressiveTiers: (...args) => wired().normalizeProgressiveTiers(...args),
  buildProgressivePreview: (...args) => wired().buildProgressivePreview(...args),
  grossFromNet: (...args) => wired().grossFromNet(...args),
  settingsProvider: (db) => wired().settingsProvider(db),
};
