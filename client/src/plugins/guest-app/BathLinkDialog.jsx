/**
 * BathLinkDialog — the « Lien Mon bain » of an outside booking, opened from the fiche « Passage »'s page bar (specs/guest-app/guest-app-bath-session-access.md rule 4):
 * the shared `AppLinkPanel` — the QR, « Partager » / « Copier le lien », « Ouvrir », « Régénérer le lien » (confirmed first) and « Envoyer par e-mail »
 * (specs/guest-app/guest-app-link-email.md rule 4: the short « Lien de l’application » mail, on the operator's click only). When the server refuses the link (the resource is
 * not in the app, no guest host) the dialog states its reason.
 *
 * Props (slot `outsideBooking.barActions`, `Dialog`): open, onClose, bookingId
 */
import React, { useMemo } from 'react';
import { FormDialog } from '../sdk';
import AppLinkPanel from './AppLinkPanel';
import { bathLinkSource } from './appLinkSources';

export default function BathLinkDialog({ open, onClose, bookingId }) {
  const source = useMemo(() => bathLinkSource(bookingId), [bookingId]);
  return (
    <FormDialog open={open} onClose={onClose} title="Lien Mon bain" hideSubmit cancelLabel="Fermer" maxWidth="xs">
      {open && bookingId ? <AppLinkPanel key={bookingId} source={source} /> : null}
    </FormDialog>
  );
}
