/**
 * StayAppQrDialog — the QR of the stay's « Mon séjour » app, opened from the reservation page bar (specs/sas/arrival-sas-rework.md rule 19):
 * the QR, the line saying what the app is for, « Partager » / « Copier le lien », « Ouvrir » (the app in a new tab, fiche only) and
 * « Régénérer le lien » (confirmed first). Same body as the arrival SAS step.
 * When the server refuses the link (cancelled stay, lodging outside the app, no guest host) the dialog states the server's reason.
 *
 * Props (slot `reservation.barActions`, `Dialog`): open, onClose, reservationId
 */
import React from 'react';
import { FormDialog } from '../sdk';
import { StayAppQr } from './SasStayAppStep';

export default function StayAppQrDialog({ open, onClose, reservationId }) {
  return (
    <FormDialog open={open} onClose={onClose} title="QR Code de l’application « Mon Séjour »" hideSubmit cancelLabel="Fermer" maxWidth="xs">
      <StayAppQr reservationId={reservationId} showOpen />
    </FormDialog>
  );
}
