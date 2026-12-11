/**
 * ArrivalSignalChip — « Arrivé 16 h 42 » on the planning card of a guest who told the team they had arrived, until the arrival SAS is validated (specs/guest-app/guest-app-arrival-signal.md rule 15).
 * Contributed to `planning.arrivalChip` (prop `reservationId` on a stay's card, `bookingId` on an outside bath's). One read of `GET /api/guest-app/arrival-signals/pending` serves every card of the
 * planning: the answer is kept 15 s and read again every minute, so a signal sent while the planning is open shows up. The cards drop the slot once their SAS is validated (rule 16).
 * The server decides which cards carry a chip; a card it does not name shows nothing.
 */
import React, { useEffect, useState } from 'react';
import { Chip } from '@mui/material';
import guestAppApi from './guestAppApi';

const KEEP_MS = 15 * 1000;
const REREAD_MS = 60 * 1000;
let cached = null;

function readPending() {
  if (cached && Date.now() - cached.at < KEEP_MS) return cached.promise;
  const promise = Promise.resolve().then(() => guestAppApi.getPendingArrivalSignals())
    .then((body) => (body && body.signals) || [])
    .catch(() => []);
  cached = { at: Date.now(), promise };
  return promise;
}

/** Forgets the shared answer (tests). */
export function forgetPendingSignals() { cached = null; }

const chipOf = (signals, { reservationId, bookingId }) => {
  const found = signals.find((s) => (bookingId ? s.resourceBookingId === Number(bookingId) : s.reservationId === Number(reservationId)));
  return found ? found.chip : null;
};

export default function ArrivalSignalChip({ reservationId = null, bookingId = null }) {
  const [label, setLabel] = useState(null);
  useEffect(() => {
    let alive = true;
    const read = () => readPending().then((signals) => { if (alive) setLabel(chipOf(signals, { reservationId, bookingId })); });
    read();
    const timer = setInterval(read, REREAD_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [reservationId, bookingId]);
  if (!label) return null;
  return (
    <Chip
      label={label}
      size="small"
      data-testid="arrival-signal-chip"
      sx={(t) => ({
        height: 22, fontSize: 12, fontWeight: 700, bgcolor: t.palette.success.soft, color: t.palette.success.text,
      })}
    />
  );
}
