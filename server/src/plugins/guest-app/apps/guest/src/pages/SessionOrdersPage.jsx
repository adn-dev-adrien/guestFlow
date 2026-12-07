/**
 * SessionOrdersPage — « Mes commandes » of « Mon bain » (specs/guest-app/guest-app-bath-session-access.md rules 15, 18): the orders of the session, each opening its own page. No
 * account, no complement: what is paid is paid, the rest is settled on the spot.
 */
import { useNavigate } from 'react-router';
import AppBar from '../components/AppBar';
import OrderCard from '../components/OrderCard';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import Skeleton from '../components/Skeleton';
import { useSession } from '../hooks/useSession';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { useT } from '../i18n';

const SHOWN = new Set(['confirmed', 'paid', 'delivered', 'awaiting_payment', 'paid_conflict']);

export default function SessionOrdersPage() {
  const t = useT();
  const navigate = useNavigate();
  const { lang } = useSession();
  const list = useLoad(() => api.orders(), [lang]);
  const orders = ((list.data && list.data.orders) || []).filter((o) => SHOWN.has(o.status));
  return (
    <div className="scroll enter">
      <AppBar title={t('session.orders')} back="/" />
      <div className="pad">
        {list.error && !list.data ? <ErrorAlert error={list.error} onRetry={list.reload} /> : null}
        {!list.data && !list.error ? <Skeleton lines={4} label={t('common.loading')} /> : null}
        {list.data && !orders.length ? (
          <EmptyState icon="orders" title={t('session.noOrders')} text={t('session.noOrdersText')}>
            <button type="button" className="btn ghost" onClick={() => navigate('/boutique')}>{t('cart.seeShop')}</button>
          </EmptyState>
        ) : null}
        <div style={{ display: 'grid', gap: 12 }}>
          {orders.map((o) => <OrderCard key={o.id} order={o} compact onOpen={() => navigate(`/commandes/${o.id}`)} />)}
        </div>
      </div>
    </div>
  );
}
