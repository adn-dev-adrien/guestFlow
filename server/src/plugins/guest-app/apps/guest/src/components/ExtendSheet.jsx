/**
 * ExtendSheet — « Prolonger d'une heure » (specs/guest-app/guest-app-bath-session-access.md rule 19): the server's quote (the hour's price, the new end, the ways to pay — whatever the shop module), the payment — card or « Régler sur place » —
 * and one button. The price is never computed here; a refusal (the next hour taken, too late) is the server's sentence. A card payment leaves for the payment page and returns to the order.
 *
 * The ask carries the end the quote showed: a session that changed since is refused (EXTENSION_STALE) and the sheet shows the new proposal. The idempotency key follows the cart's pattern (new on a
 * changed payment, dropped after any refusal but a lost answer); a refused card leaves « Régler sur place » only.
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
  const [error, setError] = useState(null);
  const [payment, setPayment] = useState('note');
  const [busy, setBusy] = useState(false);
  const attempt = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setQuote(null);
    setError(null);
    attempt.current = null;
    api.extendQuote()
      .then((q) => { if (alive) { setQuote(q); setPayment(q.canPayCard ? 'card' : 'note'); } })
      .catch((err) => { if (alive) setError(err); });
    return () => { alive = false; };
  }, [open]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    // The same ask sent again (a lost answer, a second tap) keeps its key; another payment is a new order with a new key (like the cart).
    const signature = `${payment}|${quote.endTime}`;
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { signature, key: newKey() };
    try {
      const out = await api.extend(payment, { key: attempt.current.key, endTime: quote.endTime });
      attempt.current = null;
      if (out.paymentUrl) { window.location.assign(out.paymentUrl); return; }
      await onDone();
      onClose();
      // A demo extension lands on the confirmation, which says nothing was ordered or paid (specs/guest-app/guest-app-demo-mode.md rule 30).
      if (out.orderId) navigate(`/commandes/${out.orderId}${out.demo ? '?confirmation=1' : ''}`);
    } catch (err) {
      // Only a lost answer (or a first send still being written) keeps the key; any refusal is a new attempt.
      if (err.code !== 'NETWORK' && err.code !== 'ORDER_IN_PROGRESS') attempt.current = null;
      if (err.code === 'CARD_UNAVAILABLE') { setQuote((q) => ({ ...q, canPayCard: false })); setPayment('note'); }
      // The session changed since the quote: the guest is told, and shown the server's new proposal.
      if (err.code === 'EXTENSION_STALE') api.extendQuote().then((q) => { setQuote(q); setPayment((p) => (p === 'card' && !q.canPayCard ? 'note' : p)); }).catch(() => {});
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
          <p>{t('session.extend.text', { end: quote.untilLabel })}</p>
          <p className="total"><span>{t('cart.total')}</span><b className="fig">{quote.totalLabel}</b></p>
          <PaymentChoice
            canNote
            canCard={Boolean(quote.canPayCard)}
            noteLabel={quote.noteLabel}
            value={payment}
            onChange={setPayment}
            onSite
          />
          <button type="button" className="btn block" disabled={busy} onClick={confirm}>
            {payment === 'card' ? t('cart.ctaCard', { total: quote.totalLabel }) : t('cart.ctaNote', { total: quote.totalLabel, label: quote.noteLabel || t('session.onSite') })}
          </button>
        </div>
      ) : null}
    </BottomSheet>
  );
}
