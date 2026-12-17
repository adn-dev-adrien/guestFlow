/**
 * renderSasStayLink — the stay payment link block of the SAS dialog. A plain render function of the dialog's state
 * (see renderSasDepartureRecap).
 */

import SasStayPaymentLink from './SasStayPaymentLink';
import { SalePaymentLink } from '../sdk';

// specs/resources/outside-booking-fiche-page.md rule 34 — « Envoyer un lien de paiement » beside the stay's settlement buttons. Only on a direct stay with an amount at the door
// and no installment plan; it bills the STORED bucket, so it waits while the SAS holds a change of the stay amount (the plan's figures differ from the served ones).
export default function renderSasStayLink({
  data, recap, preview, sasLock, r, setStayPayMode,
}) {
  const stored = data?.stayPayment;
  const shown = recap ? recap.stayPayment : stored;
  // A failed recompute leaves the stay's amount unknown: the link is not offered on it until the next answer (no live money control on an unknown amount).
  if (preview.failed || !stored || !shown || stored.channel !== 'direct' || !(Number(shown.total) > 0) || Number(shown.installments?.due || 0) > 0 || sasLock) return null;
  const changed = Boolean(recap) && (Number(recap.stayPayment.total) !== Number(stored.total) || Number(recap.stayPayment.deposit?.collectible) !== Number(stored.deposit?.collectible));
  const nothingPaid = Number(stored.deposit?.due || 0) > 0 && Number(stored.balance?.due || 0) > 0;
  return <SasStayPaymentLink Block={SalePaymentLink} reservationId={r.id} type={nothingPaid ? 'full' : 'balance'} dirty={changed} hasEmail={Boolean(r.email)} onSent={() => setStayPayMode('defer')} />;
}
