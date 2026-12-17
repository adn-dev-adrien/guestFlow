/**
 * Calendar — what the pricing reads of the platforms and the iCal sources, owned by the calendar (above the pricing): the channels that count as
 * direct, and the owner's text of the three-way tourist-tax predicates over a stay. `db/bootstrap.js` (a composition root) wires it (the
 * specs/tech/owner-read-views.md, rule 6).
 *
 *   listDirectPlatformNames(db)                         `calendar/models/pricingCalendarReadsModel.js`
 *   weRemitPlatformSql() / taxOnArrivalPlatformSql()    idem: SQL fragments over a stay aliased `r`, embedded in the pricing's own queries
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PRICING_CALENDAR_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  listDirectPlatformNames: (...args) => wired().listDirectPlatformNames(...args),
  weRemitPlatformSql: (...args) => wired().weRemitPlatformSql(...args),
  taxOnArrivalPlatformSql: (...args) => wired().taxOnArrivalPlatformSql(...args),
};
