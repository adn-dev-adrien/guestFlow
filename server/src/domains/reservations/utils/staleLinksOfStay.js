/**
 * The open payment links of a stay — and of the devis converted into it, whose links keep the devis id —
 * that bill an amount the stay no longer asks for are retired with the reason `'amount-changed'` and the
 * remote-deactivation marker, exactly as the fiche's save does (specs/payments/reservation-payment-ledger.md
 * rule 29, specs/site/public-online-payment.md rule 16). A paid link is never touched.
 *
 * Used when a devis converts and by the boot migration; synchronous, no provider call — the poll
 * deactivates the retired links at the provider and books any the guest paid anyway.
 */

const { withConvertedDevis } = require('../../clients/utils/deletionGuard');
const { linkAmountCents } = require('../../finance/utils/ledgerLinks');
const staleLinksOfStayModel = require('../models/staleLinksOfStayModel');

function retireStaleLinksOfStay(database, stayId) {
  // A schema without the links table (older test fixtures) has nothing to retire.
  if (!staleLinksOfStayModel.findSqliteMasterByTypeAndName(database)) return [];
  const stay = staleLinksOfStayModel.findReservationsById(database, Number(stayId));
  if (!stay || stay.kind !== 'reservation') return [];
  const owners = withConvertedDevis(database, [Number(stayId)]);
  const open = owners.flatMap((id) => staleLinksOfStayModel.listPaymentLinksByReservationIdAndStatus(database, id));
  const retire = database.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'amount-changed' WHERE id = ? AND status = 'open'");
  const at = new Date().toISOString();
  const retired = [];
  // specs/payments/quote-full-or-installments.md rule 17 — a devis converted (by hand or by a payment) keeps no « Payer l'acompte »
  // link open: paid later it would land on a stay with no Acompte to mark. Withdrawn as a settled link, never booked as an amount change.
  const retireOpenDeposit = database.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'settled' WHERE id = ? AND status = 'open'");
  for (const id of owners) {
    for (const link of staleLinksOfStayModel.listPaymentLinksByReservationIdAndStatus2(database, id)) {
      const pending = link.providerLinkId ? new Date().toISOString() : null;
      if (Number(retireOpenDeposit.run(pending, link.id).changes) > 0) {
        retired.push({ ...link, status: 'cancelled', remoteCancelPendingAt: pending, cancelReason: 'settled' });
      }
    }
  }
  for (const link of open) {
    const expected = linkAmountCents(link.type, stay);
    if (expected == null || Number(link.amountCents) === expected) continue;
    const pending = link.providerLinkId ? at : null;
    if (Number(retire.run(pending, link.id).changes) > 0) {
      retired.push({ ...link, status: 'cancelled', remoteCancelPendingAt: pending, cancelReason: 'amount-changed' });
    }
  }
  return retired;
}

/** Boot migration body: every stay converted from a devis. Returns the retired links. */
function retireStaleLinksOfConvertedDevis(database) {
  const stays = staleLinksOfStayModel.listReservationsByKindAndConvertedReservationId(database);
  return stays.flatMap((s) => retireStaleLinksOfStay(database, s.id));
}

module.exports = { retireStaleLinksOfStay, retireStaleLinksOfConvertedDevis };
