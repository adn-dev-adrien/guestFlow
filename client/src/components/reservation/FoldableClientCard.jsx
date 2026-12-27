/**
 * FoldableClientCard — the « Client » card of a stored reservation, read like « Séjour » and « Voyageurs »: « Changer le client » and
 * « Nouveau client » sit behind « Modifier » on the title row, closed at each opening (specs/reservations/reservation-fiche-declutter.md rule 27).
 * Every prop goes to `ClientSectionCard`.
 */
import React, { useState } from 'react';
import ClientSectionCard from '../fiche/ClientSectionCard';
import FoldToggle from '../FoldToggle';

export default function FoldableClientCard(props) {
  const [open, setOpen] = useState(false);
  return (
    <ClientSectionCard
      {...props}
      folded={!open}
      aside={<FoldToggle expanded={open} onToggle={() => setOpen((v) => !v)}>{open ? 'Replier' : 'Modifier'}</FoldToggle>}
    />
  );
}
