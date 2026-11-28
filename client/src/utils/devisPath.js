/**
 * The page a devis opens: its reservation once converted, the devis editor otherwise
 * (specs/devis/devis-created-date-and-home-rows.md rule 7). Shared by the Devis list and the home's
 * website-request rows, so both land on the same page.
 */
export function devisPath(devis) {
  return devis.status === 'converted' && devis.convertedReservationId
    ? `/reservations/${devis.convertedReservationId}`
    : `/reservations/new?mode=devis&devisId=${devis.id}`;
}
