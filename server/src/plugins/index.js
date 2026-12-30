/**
 * The built-in plugin modules (specs/plugins/plugins-phase-1-sdk.md rule 2). The only core file allowed to
 * import a plugin folder; everything else asks `sdk/registry`.
 */

module.exports = [
  require('./weather-alerts'),
  require('./school-holidays'),
  require('./google-calendar'),
  require('./tariff-recipes'),
  require('./gate-access'),
  require('./sas'),
  require('./website-booking'),
  require('./accounting-export'),
  require('./linen'),
  require('./online-payment'),
  require('./neat'),
  require('./meetch'),
  require('./hourly-resources'),
  require('./gites-de-france-intake'),
  require('./booking-intake'),
  require('./airbnb-intake'),
  require('./abritel-intake'),
  require('./google-vacation-rentals'),
  require('./guest-app'),
  require('./gift-vouchers'),
  require('./domain-privatization'),
  require('./promo-codes'),
  require('./stay-invoices'),
];
