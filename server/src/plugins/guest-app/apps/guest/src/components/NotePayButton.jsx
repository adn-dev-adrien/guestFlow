/**
 * NotePayButton — the card link for exactly what the note's `payable` says (specs/sas/arrival-sas-rework.md rule 35): one request, then the
 * browser leaves for the payment page. Shared by « Ma note » and the « Recharge » page.
 *
 * Props: `label` (the button's words, the server's amount in them).
 */
import { useState } from 'react';
import ErrorAlert from './ErrorAlert';
import { api } from '../services/api';

export default function NotePayButton({ label }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.payNote();
      window.location.assign(out.paymentUrl);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <>
      {error ? <ErrorAlert error={error} /> : null}
      <button type="button" className="btn block" disabled={busy} onClick={pay}>{label}</button>
    </>
  );
}
