/**
 * `ctx.core.emails.renderForListing` (specs/platforms/airbnb-scheduled-messages.md rules 6-8): the context of a property, built by the very
 * builder a real stay's e-mail goes through (on a stay with no guest, no price, no option), then rendered by `platformMessageRender`.
 */

const { buildContext } = require('./emailContextBuilder');
const { renderPlatformMessage } = require('./platformMessageRender');
const { loadStayFacts } = require('../../reservations/models/stayFactsModel');
const { loadTermsVersion } = require('../../reservations/utils/reservationEmailGraph');
const reservationEmailGraphModel = require('../../reservations/models/reservationEmailGraphModel');
const { todayIso } = require('../../../shared/localDate');

/** → `{ ok: true, text, leftOut }` | `{ ok: false, reason: 'NO_TEMPLATE' | 'NO_PROPERTY' }`. */
function renderForListing({
  stableKey, propertyId, markers = {}, extraTokens = {}, extraFlags = {}, database = require('../../../database'),
  templates = require('../models/emailTemplatesModel'), settings = () => require('../../settings/models/settingsModel').read(),
}) {
  const template = templates.findByStableKey(stableKey);
  if (!template) return { ok: false, reason: 'NO_TEMPLATE' };
  const property = reservationEmailGraphModel.findPropertiesById(database, Number(propertyId));
  if (!property) return { ok: false, reason: 'NO_PROPERTY' };
  const day = todayIso();
  const reservation = { propertyId: property.id, startDate: day, endDate: day };
  const context = buildContext({
    reservation,
    client: {},
    property,
    settings: settings(),
    stayFacts: loadStayFacts(database, reservation),
    termsVersion: loadTermsVersion(database, 0),
    lang: 'fr',
    sequence: {},
    // The core builds its in-app paragraphs (J-2 « heure d'arrivée dans l'application ») from the link the caller gives.
    pluginContext: { tokens: extraTokens, flags: extraFlags },
  });
  return { ok: true, ...renderPlatformMessage({ template, ...context, markers, extraTokens, extraFlags }) };
}

module.exports = { renderForListing };
