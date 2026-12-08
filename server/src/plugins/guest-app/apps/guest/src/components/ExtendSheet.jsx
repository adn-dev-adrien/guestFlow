/**
 * ExtendSheet — « Prolonger d'une heure » (specs/guest-app/guest-app-bath-session-access.md rule 19): the server's quote (the hour's price, the new end), the payment — card or « Régler sur place » —
 * and one button. The price is never computed here; a refusal (the next hour taken, too late) is the server's sentence. A card payment leaves for the payment page and returns to the order.
 *
 * Props: `open`, `onClose`, `onDone` (called once the extension is written, to read the session again).
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import BottomSheet from './BottomSheet';
import PaymentChoice from './PaymentChoice';
import ErrorAlert from './ErrorAlert';
import Skeleton from './Skeleton';
import { newKey } from './CartBody';
import { api } from '../services/api';
import { useT } from '../i18n';

export default function ExtendSheet({ open, onClose, onDone }) {
  const t = useT();
  const navigate = useNavigate();
  const [quote, setQuote] = useState(null);
  const [shop, setShop] = useState(null);
  const [error, setError] = useState(null);
  const [payment, setPayment] = useState('note');
  const [busy, setBusy] = useState(false);
  const key = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setQuote(null);
    setError(null);
    key.current = newKey();
    Promise.all([api.extendQuote(), api.shop()])
      .then(([q, s]) => { if (alive) { setQuote(q); setShop(s); setPayment(s.canPayCard ? 'card' : 'note'); } })
      .catch((err) => { if (alive) setError(err); });
    return () => { alive = false; };
  }, [open]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.extend(payment, { key: key.current });
      if (out.paymentUrl) { window.location.assign(out.paymentUrl); return; }
      await onDone();
      onClose();
      // A demo extension lands on the confirmation, which says nothing was ordered or paid (specs/guest-app/guest-app-demo-mode.md rule 30).
      if (out.orderId) navigate(`/commandes/${out.orderId}${out.demo ? '?confirmation=1' : ''}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={onClose} label={t('session.extend.title')}>
      <h3>{t('session.extend.title')}</h3>
      {error ? <ErrorAlert error={error} /> : null}
      {!quote && !error ? <Skeleton lines={3} label={t('common.loading')} /> : null}
      {quote ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <p>{t('session.extend.text', { end: quote.endTime.replace(':', ' h ').replace(/ h 00$/, ' h') })}</p>
          <p className="total"><span>{t('cart.total')}</span><b className="fig">{quote.totalLabel}</b></p>
          <PaymentChoice
            canNote
            canCard={Boolean(shop && shop.canPayCard)}
            noteLabel={shop && shop.noteLabel}
            value={payment}
            onChange={setPayment}
            onSite
          />
          <button type="button" className="btn block" disabled={busy} onClick={confirm}>
            {payment === 'card' ? t('cart.ctaCard', { total: quote.totalLabel }) : t('cart.ctaNote', { total: quote.totalLabel, label: (shop && shop.noteLabel) || t('session.onSite') })}
          </button>
        </div>
      ) : null}
    </BottomSheet>
  );
}
