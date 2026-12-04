/**
 * useOwnSessionMove — what tapping one's own bath session does (specs/guest-app/guest-app-feedback-4-14.md rule 4): the same check and the same sheet as the
 * home's « Changer une séance » (guest-bath-session-move.md). `onOwn(own, day)` goes to `SlotGrid`; `sheet` is rendered once by the page, `refusal` right
 * above the grid. `onMoved` runs after the session was moved (the page reads its slots again).
 */
import { useState } from 'react';
import BathShiftSheet from '../components/BathShiftSheet';
import ErrorAlert from '../components/ErrorAlert';
import { useSession } from './useSession';
import { api } from '../services/api';
import { useLang } from '../i18n';
import { clockLabel } from '../utils/format';

export function useOwnSessionMove(resourceId, onMoved) {
  const lang = useLang();
  const { reload } = useSession();
  const [card, setCard] = useState(null);
  const [refused, setRefused] = useState(null);

  const onOwn = async (own, day) => {
    setRefused(null);
    try {
      const check = await api.moveCheck(resourceId);
      if (check && check.movable === false) { setRefused({ code: 'SESSION_MOVE_LOCKED', message: check.message }); return; }
    } catch { /* the server refuses a move anyway: the shift sheet says why */ }
    setCard({
      resourceId,
      upcoming: [{ date: day.date, start: own.start, end: own.end, label: `${day.label}, ${clockLabel(own.start, lang)} – ${clockLabel(own.end, lang)}` }],
    });
  };

  return {
    onOwn,
    refusal: refused ? <ErrorAlert error={refused} /> : null,
    sheet: <BathShiftSheet open={Boolean(card)} card={card} onClose={() => setCard(null)} onDone={() => { reload(); if (onMoved) onMoved(); }} />,
  };
}
