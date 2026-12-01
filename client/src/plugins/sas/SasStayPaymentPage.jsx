/**
 * SasStayPaymentPage — « Séjour à régler » step of the arrival SAS
 * (specs/collect-stay-payment-at-check-in.md §3.2).
 *
 * A last-minute booking arrives unpaid: the whole stay is handed over at the door, so the wizard
 * announces the amount and records how it was settled. Everything shown here is computed server-side
 * (the latest preview’s `stayPayment`: the acompte and solde the commit leaves, pricing-components rule 117 — never the stored row) —
 * this page renders it and owns no arithmetic.
 *
 * Props:
 *   stayPayment  { total, deposit: { due }, balance: { due }, channel, platformLabel } — the preview's block
 *   pending      boolean — no preview answered yet: `stayPayment` is then the SAS payload's served block, read for the page's shape only
 *                (the platform notice, whether the acompte and solde lines are drawn), and every amount reads « — » until the plan's
 *                figures fill it — so the answer fills the page instead of pushing it (loop t21 UI21-1). The dialog also passes it while the
 *                preview fails, and then draws the settlement buttons disabled: nothing is chosen on « — » (loop t22 UI22-3)
 *   value        current settlement mode: 'card' | 'cash' | 'defer' (= « Pas maintenant »)
 *   onChange     (mode) => void
 *   children     the shared PaymentModeButtons element, injected by the dialog
 */

import React from 'react';
import { Alert } from '@mui/material';
import { formatCurrency, SasPaymentStep } from '../sdk';

const MODE_CAPTION = {
  card: 'Encaissé par CB ou chèque.',
  cash: 'Encaissé en caisse interne (hors comptabilité).',
  defer: "Le séjour reste dû (rien n'est encaissé).",
};

export default function SasStayPaymentPage({ stayPayment, pending = false, value, children }) {
  const stay = stayPayment || {};
  // `collectible` — what is owed, or what this SAS already collected when the wizard is re-opened.
  const depositDue = Number(stay.deposit?.collectible || 0);
  const balanceDue = Number(stay.balance?.collectible || 0);
  // The per-bucket lines only earn their place when BOTH are owed — a lone bucket would just repeat
  // the hero amount underneath itself.
  const showBuckets = depositDue > 0 && balanceDue > 0;
  const amount = (cents) => (stayPayment && !pending ? formatCurrency(cents) : '—');

  return (
    <SasPaymentStep
      title="Séjour à régler :"
      amount={amount(stay.total)}
      lines={showBuckets ? [{ label: 'Acompte', text: amount(depositDue) }, { label: 'Solde', text: amount(balanceDue) }] : []}
      // On a platform booking the solde is the payout the OTA wires after the stay, not the guest's money: say so before showing an amount someone could tick as collected.
      notice={stay.channel === 'platform' ? (
        <Alert severity="warning" sx={{ alignItems: 'flex-start' }}>
          Ce solde est versé par la plateforme après le séjour. À n'encaisser que si le client paie sur place.
        </Alert>
      ) : null}
      sectionTitle="Règlement du séjour"
      caption={MODE_CAPTION[value] || MODE_CAPTION.defer}
      pending={pending}
    >
      {children}
    </SasPaymentStep>
  );
}
