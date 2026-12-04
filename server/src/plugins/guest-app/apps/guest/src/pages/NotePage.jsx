/**
 * « Ma note » (specs/sas/arrival-sas-rework.md rules 14, 30-35) — what the stay owes and has paid, from the server: « À régler en fin de séjour »
 * (every pending amount, the total), what is settled at the departure, « Déjà réglé » (card orders, complements and notes already collected, with the
 * date). A cancelled order is struck through under its section. « Régler ma note · X € » opens the card link for exactly `payable`. The orders
 * themselves (delivery, status) stay below, each opening its own page — never an offered one (the included bath).
 */
import { useNavigate, useSearchParams } from 'react-router';
import { useState } from 'react';
import AppBar from '../components/AppBar';
import OrderCard from '../components/OrderCard';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import Skeleton from '../components/Skeleton';
import { useSession } from '../hooks/useSession';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { useT } from '../i18n';

const CURRENT = new Set(['confirmed', 'paid', 'awaiting_payment', 'paid_conflict']);

function Section({ title, lines, total, totalLabel }) {
  const t = useT();
  if (!lines.length) return null;
  return (
    <section className="notesec" aria-label={title}>
      <h2>{title}</h2>
      <ul className="lines">
        {lines.map((l, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <li key={i} className={l.cancelled ? 'cancelled' : undefined}>
            <span>
              {l.quantity > 1 ? `${l.quantity} × ` : ''}{l.label}
              {l.dateLabel ? <small>{l.dateLabel}</small> : null}
              {l.cancelled ? <small>{l.cancelledLabel || t('note.cancelled')}</small> : null}
            </span>
            <b className="fig">{l.amountLabel}</b>
          </li>
        ))}
      </ul>
      <p className="total"><span>{t('note.total')}</span><b className="fig">{totalLabel}</b></p>
    </section>
  );
}

export default function NotePage() {
  const t = useT();
  const navigate = useNavigate();
  const { lang } = useSession();
  const [params] = useSearchParams();
  const note = useLoad(() => api.note(), [lang, params.get('retour')]);
  const list = useLoad(() => api.orders(), [lang]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // An offered order (the bath the stay includes, any 0 € order: `payment: 'none'`) is nothing consumed: it is shown on its own card, never here.
  const orders = ((list.data && list.data.orders) || []).filter((o) => CURRENT.has(o.status) && o.payment !== 'none');
  const data = note.data;
  const empty = data && !data.due.lines.length && !data.paid.lines.length && !data.departure.lines.length && !orders.length;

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
    <div className="scroll enter">
      <AppBar title={t('orders.title')} back="/" />
      <div className="pad">
        {note.error && !data ? <ErrorAlert error={note.error} onRetry={note.reload} /> : null}
        {!data && !note.error ? <Skeleton lines={4} label={t('common.loading')} /> : null}
        {empty ? (
          <EmptyState icon="orders" title={t('note.none')} text={t('note.noneText')}>
            <button type="button" className="btn ghost" onClick={() => navigate('/boutique')}>{t('cart.seeShop')}</button>
          </EmptyState>
        ) : null}
        {data ? (
          <>
            <Section title={t('note.due')} lines={data.due.lines} total={data.due.total} totalLabel={data.due.totalLabel} />
            {data.payable ? (
              <>
                {error ? <ErrorAlert error={error} /> : null}
                <button type="button" className="btn block" disabled={busy} onClick={pay}>{t('note.pay', { amount: data.payable.amountLabel })}</button>
              </>
            ) : null}
            <Section title={t('note.departure')} lines={data.departure.lines} total={data.departure.total} totalLabel={data.departure.totalLabel} />
            <Section title={t('note.paid')} lines={data.paid.lines} total={data.paid.total} totalLabel={data.paid.totalLabel} />
          </>
        ) : null}
        {orders.length ? (
          <section className="notesec" aria-label={t('note.orders')}>
            <h2>{t('note.orders')}</h2>
            <div style={{ display: 'grid', gap: 12 }}>
              {orders.map((o) => <OrderCard key={o.id} order={o} compact onOpen={() => navigate(`/commandes/${o.id}`)} />)}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
