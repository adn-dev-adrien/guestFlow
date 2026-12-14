/**
 * Paid online payments left without a stay: `payment_links` carries no foreign key, so a stay deleted
 * before the delete guard (specs/plugins/plugins-phase-3a-online-payment.md rule 27) left its money record
 * behind. A link retired after the guest paid it keeps its `paidAt` (rule 8), so it counts too.
 */

const paidPaymentLinksModel = require('../models/paidPaymentLinksModel');
function countOrphanPaidLinks(db) {
  if (!paidPaymentLinksModel.findSqliteMasterByTypeAndName(db)) return 0;
  return paidPaymentLinksModel.countPaymentLinksByStatusAndPaidAt(db).n;
}

module.exports = { countOrphanPaidLinks };
