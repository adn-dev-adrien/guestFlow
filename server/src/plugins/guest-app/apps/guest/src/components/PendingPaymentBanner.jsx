/**
 * PendingPaymentBanner — the card order still waiting for its payment, found again on the basket and the shop
 * (guest-app rule 35): « Paiement en attente — Reprendre le paiement / Revenir au panier ». The server lists
 * the order with its `paymentUrl` only while the 30 minutes live; an arrival-hour order is the home's business.
 *
 * Props: none (reads the guest's orders, silently shows nothing on a refusal or while offline).
 */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import Banner from './Banner';
import { isArrivalOrder } from './OrderCard';
import { useCart } from '../hooks/useCart';
import { useLoad } from '../hooks/useLoad';
import { useSession } from '../hooks/useSession';
import { api } from '../services/api';
import { useT } from '../i18n';

export default function PendingPaymentBanner() {
  const t = useT();
  const navigate = useNavigate();
  const cart = useCart();
  const { lang } = useSession();
  const [busy, setBusy] = useState(false);
  const list = useLoad(() => api.orders().catch(() => null), [lang]);
  const order = ((list.data && list.data.orders) || []).find((o) => o.status === 'awaiting_payment' && o.paymentUrl && !isArrivalOrder(o));
  if (!order) return null;

  const back = async () => {
    setBusy(true);
    try {
      const out = await api.abandon(order.id);
      if (out.cartLines) cart.restore(out.cartLines);
      list.reload();
      navigate('/panier');
    } catch {
      setBusy(false);
    }
  };

  return (
    <Banner tone="warn" icon="card">
      <b>{t('pending.title')}</b>
      <span className="chiprow">
        <button type="button" className="chip" onClick={() => window.location.assign(order.paymentUrl)} disabled={busy}>{t('orders.resume')}</button>
        <button type="button" className="chip" onClick={back} disabled={busy}>{t('pending.back')}</button>
      </span>
    </Banner>
  );
}
