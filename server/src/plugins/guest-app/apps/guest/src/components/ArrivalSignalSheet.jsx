/**
 * ArrivalSignalSheet — « Prévenir l'équipe de votre arrivée ? » (specs/guest-app/guest-app-arrival-signal.md rules 5-9): the confirmation asked before anything is sent, shared by the stay's arrival card and
 * the bath's « Ma séance ». « Confirmer » posts the signal (the server answers the hour it stored, and the same one again to a second tap); no network keeps the sheet open with « Confirmer »,
 * nothing is queued. A refusal is the server's sentence and ends the offer: the home is read again and shows the true state.
 *
 * Also exports `ArrivalSignalSent`, the line « L'équipe est prévenue · 16 h 42 » both cards show once the signal is sent.
 *
 * Props: `open`, `onClose`, `onDone` (called once the signal is stored, or refused, to read the home again).
 */
import { useEffect, useState } from 'react';
import BottomSheet from './BottomSheet';
import ErrorAlert from './ErrorAlert';
import Icon from './Icon';
import { api } from '../services/api';
import { useT } from '../i18n';

const REFUSALS = new Set(['SIGNAL_CLOSED', 'ARRIVAL_DONE']);

export function ArrivalSignalSent({ label }) {
  return (
    <p className="sent" role="status">
      <Icon name="check" />
      <span>{label}</span>
    </p>
  );
}

export default function ArrivalSignalSheet({ open, onClose, onDone }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { if (open) setError(null); }, [open]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.signalArrival();
    } catch (err) {
      setError(err);
      if (REFUSALS.has(err.code)) await Promise.resolve(onDone()).catch(() => {});
      setBusy(false);
      return;
    }
    await Promise.resolve(onDone()).catch(() => {});
    setBusy(false);
    onClose();
  };

  const refused = Boolean(error) && REFUSALS.has(error.code);
  return (
    <BottomSheet open={open} onClose={onClose} label={t('signal.title')}>
      <h3>{t('signal.title')}</h3>
      <div style={{ display: 'grid', gap: 14 }}>
        <p>{t('signal.text')}</p>
        {error ? <ErrorAlert error={error} /> : null}
        {refused ? null : <button type="button" className="btn block" disabled={busy} onClick={confirm}>{t('signal.confirm')}</button>}
        <button type="button" className="btn ghost block" disabled={busy} onClick={onClose}>{t('signal.cancel')}</button>
      </div>
    </BottomSheet>
  );
}
