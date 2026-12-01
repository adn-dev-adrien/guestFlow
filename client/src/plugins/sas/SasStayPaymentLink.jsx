/**
 * SasStayPaymentLink — « Envoyer un lien de paiement » beside the settlement buttons of the stay arrival SAS (specs/resources/outside-booking-fiche-page.md rule 34, amends
 * specs/sas/collect-stay-payment-at-check-in.md and specs/sas/sas-recap-payment-buttons.md).
 *
 * The click mints (or reuses) the reservation's payment link through the core payment-link path — no e-mail leaves — and shows it with « Copier le lien » and « Envoyer par e-mail »;
 * the e-mail goes only on that second click, to the client's address, in the client's language. The link bills the STORED bucket, so the action is disabled while the SAS holds an
 * uncommitted change of the stay amount (« Enregistrez d'abord … »). After the e-mail the page reads « Lien envoyé — en attente du paiement » and the operator goes on as with « Pas maintenant ».
 *
 * Props: Block (the SDK's SalePaymentLink, handed in by the dialog that gates its sale blocks on `useSaleComponentsReady`), reservationId, type ('full' | 'balance' — the link's type: the whole pre-arrival amount when nothing is paid, else the solde), dirty, hasEmail, onSent (optional, the dialog learns the link left).
 */
import React, { useState } from 'react';
import { api } from '../sdk';

const TEXTS = Object.freeze({
  action: 'Envoyer un lien de paiement',
  dirty: 'Enregistrez d’abord les modifications du séjour.',
  waiting: 'Lien envoyé — en attente du paiement',
  failed: 'Lien impossible.',
});

export default function SasStayPaymentLink({ Block, reservationId, type, dirty = false, hasEmail = true, onSent = null }) {
  const [state, setState] = useState({ open: null, busy: false, error: null, sentTo: null });

  const mint = async () => {
    setState((prev) => ({ ...prev, busy: true, error: null }));
    try {
      const link = await api.createStayPaymentLink(reservationId, type);
      setState((prev) => ({ ...prev, busy: false, open: { id: link.id, url: link.url, amountCents: link.amountCents, expiresLabel: link.expiresAt ? new Date(link.expiresAt).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : null } }));
    } catch (e) {
      setState((prev) => ({ ...prev, busy: false, error: e.message || TEXTS.failed }));
    }
  };

  const sendEmail = async () => {
    setState((prev) => ({ ...prev, busy: true, error: null }));
    try {
      const res = await api.sendPaymentRequestOfType(reservationId, type);
      setState((prev) => ({ ...prev, busy: false, sentTo: (res && res.recipientEmail) || 'le client' }));
      if (onSent) onSent();
    } catch (e) {
      setState((prev) => ({ ...prev, busy: false, error: e.message || TEXTS.failed }));
    }
  };

  return (
    <Block
      link={{ available: true, reason: null, hasEmail, open: state.open }}
      busy={state.busy}
      error={state.error}
      sentTo={state.sentTo}
      disabled={dirty}
      actionLabel={TEXTS.action}
      waitingNote={TEXTS.waiting}
      hint={dirty ? TEXTS.dirty : null}
      onMint={mint}
      onSendEmail={sendEmail}
    />
  );
}
