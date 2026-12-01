/**
 * SasAnswerButtons — the Yes/No answer buttons of a SAS page (specs/design-system/ui-review-2026-10-19-operations.md rules 1-2): the footer stacks in reading order on a phone, so the
 * alternative (`bad`, rendered first) sits on top and the frequent, reassuring answer (`good`, filled) lands at the bottom, under the thumb — on the right from `sm`. The alternative is
 * a neutral tonal button, never red; `badTone="error"` is kept for « Dégât / litige » only, as an outlined error button. Used by the stay's SAS and the session's departure SAS
 * (specs/resources/outside-booking-fiche-page.md rule 39).
 *
 * Props: goodLabel, onGood, badLabel, onBad, badTone ('neutral' | 'error'), noLabel + onNo (a third, outlined error button drawn first).
 */
import React from 'react';
import { Button } from '@mui/material';
import { alpha } from '@mui/material/styles';

const neutralAnswerSx = (t) => ({
  bgcolor: alpha(t.palette.text.primary, 0.07),
  color: 'text.primary',
  boxShadow: 'none',
  '&:hover': { bgcolor: alpha(t.palette.text.primary, 0.12), boxShadow: 'none' },
});

export default function SasAnswerButtons({
  goodLabel, onGood, badLabel, onBad, badTone = 'neutral', noLabel, onNo,
}) {
  return (
    <>
      {noLabel && <Button variant="outlined" color="error" onClick={onNo}>{noLabel}</Button>}
      {badTone === 'error'
        ? <Button variant="outlined" color="error" onClick={onBad}>{badLabel}</Button>
        : <Button variant="contained" color="inherit" sx={neutralAnswerSx} onClick={onBad}>{badLabel}</Button>}
      <Button variant="contained" onClick={onGood}>{goodLabel}</Button>
    </>
  );
}
