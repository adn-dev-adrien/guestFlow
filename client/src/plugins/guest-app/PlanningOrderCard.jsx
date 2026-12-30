/**
 * PlanningOrderCard — a « Commande client » on the planning day of its delivery time (specs/guest-app/guest-app.md rules 41bis,
 * 43), drawn as one `PlanningLine` (specs/planning/planning-two-views.md rule 9): the time (« À retirer 18 h » in pickup
 * mode), the guest, the lodging and how it is paid, and the « Livrée » / « Retirée » tick. What to prepare and the fiche link
 * open with the line. Ticking it marks the order delivered for the guest too (« Mes commandes »); there is no way back from the
 * planning, as on the « Commandes clients » page.
 *
 * Props (slot `planning.days`, timed): entry `{ item }`, reload(), onOpenReservation?(reservationId)
 */
import React, { useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import RoomServiceOutlinedIcon from '@mui/icons-material/RoomServiceOutlined';
import { ARRIVAL_COPY, PlanningLine, useToast } from '../sdk';
import guestAppApi from './guestAppApi';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';

export default function PlanningOrderCard({ entry, reload, onOpenReservation }) {
  const card = entry.item;
  const { showError } = useToast();
  const [done, setDone] = useState(Boolean(card.delivered));
  const [busy, setBusy] = useState(false);
  const markTitle = card.fulfilment === 'pickup' ? 'Marquer retirée' : 'Marquer livrée';
  const tickLabel = done ? card.doneLabel : markTitle;

  const mark = async () => {
    if (done || busy) return;
    setBusy(true);
    setDone(true);
    try {
      await guestAppApi.markDelivered(card.orderId);
      reload();
    } catch (e) {
      setDone(false);
      showError(e.message || 'La commande n’a pas pu être marquée.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PlanningLine
      data-kind="order"
      time={card.timeLabel}
      icon={<RoomServiceOutlinedIcon />}
      tone="info"
      title={card.guest || 'Commande client'}
      meta={[card.lodging, card.paymentLabel, `commande n° ${card.orderId}`].filter(Boolean).join(' · ')}
      done={done}
      ticks={[{ label: `${tickLabel} — commande n° ${card.orderId}`, checked: done, disabled: done || busy, onChange: mark, tooltip: tickLabel }]}
      detail={(
        <>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {(card.lines || []).map((line, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <Typography key={i} component="li" variant="body2" sx={{ overflowWrap: 'anywhere' }}>{line}</Typography>
            ))}
          </Box>
          {onOpenReservation && (
            <Box sx={{ mt: 0.5 }}><Button size="small" variant="outlined" color="inherit" startIcon={<ArticleOutlinedIcon />} onClick={() => onOpenReservation(card.reservationId)}>{ARRIVAL_COPY.openFiche}</Button></Box>
          )}
        </>
      )}
    />
  );
}
