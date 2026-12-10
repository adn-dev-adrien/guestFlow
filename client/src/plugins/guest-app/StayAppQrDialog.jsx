/**
 * StayAppQrDialog — the QR of the stay's « Mon séjour » app, opened from the reservation page bar (specs/sas/arrival-sas-rework.md rule 19):
 * the shared `AppLinkPanel` — the QR, the line saying what the app is for, « Partager » / « Copier le lien », « Ouvrir », « Régénérer le lien »
 * (confirmed first) and « Envoyer par e-mail » (specs/guest-app/guest-app-link-email.md rule 3).
 * When the server refuses the link (cancelled stay, lodging outside the app, no guest host) the dialog says so and offers no send.
 *
 * Props (slot `reservation.barActions`, `Dialog`): open, onClose, reservationId
 */
import React, { useMemo } from 'react';
import { FormDialog } from '../sdk';
import AppLinkPanel from './AppLinkPanel';
import { stayLinkSource } from './appLinkSources';

export default function StayAppQrDialog({ open, onClose, reservationId }) {
  const source = useMemo(() => stayLinkSource(reservationId), [reservationId]);
  return (
    <FormDialog open={open} onClose={onClose} title="QR Code de l’application « Mon Séjour »" hideSubmit cancelLabel="Fermer" maxWidth="xs">
      <AppLinkPanel key={reservationId} source={source} />
    </FormDialog>
  );
}
