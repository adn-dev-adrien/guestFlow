/**
 * ComplementSheet — the detail of the complement notice (specs/sas/arrival-sas-rework.md rule 8): one line per item (label, its arithmetic when the server has it, amount), the total
 * and « Payer par carte » (rule 30), which opens the card link for what the note asks — when that is more than this complement (purchases beside it), the
 * button states the amount (`detail.payLabel`); no button when the lodging has no « Ma note » (`detail.atDesk`). Every figure is the server's.
 *
 * Props: `notice` (the complement notice, `{ detail: { lines, total } }`), `open`, `onClose`.
 */
import { useState } from 'react';
import BottomSheet from './BottomSheet';
import ErrorAlert from './ErrorAlert';
import { api } from '../services/api';
import { useT } from '../i18n';

export default function ComplementSheet({ notice, open, onClose }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!notice || !notice.detail) return null;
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
    <BottomSheet open={open} onClose={onClose} labelledBy="complement-title">
      <h3 id="complement-title">{notice.detail.title || t('complement.title')}</h3>
      <ul className="lines">
        {notice.detail.lines.map((l) => (
          <li key={`${l.label}-${l.amount}`}>
            <span>
              {l.detail ? l.label : `${l.quantity > 1 ? `${l.quantity} × ` : ''}${l.label}`}
              {l.detail ? <small>{l.detail}</small> : null}
            </span>
            <b className="fig">{l.amountLabel}</b>
          </li>
        ))}
      </ul>
      <p className="total"><span>{t('complement.total')}</span><b className="fig">{notice.detail.totalLabel}</b></p>
      {error ? <ErrorAlert error={error} /> : null}
      {notice.detail.atDesk ? null : (
        <button type="button" className="btn block" disabled={busy} onClick={pay}>{notice.detail.payLabel ? t('note.pay', { amount: notice.detail.payLabel }) : t('complement.pay')}</button>
      )}
    </BottomSheet>
  );
}
