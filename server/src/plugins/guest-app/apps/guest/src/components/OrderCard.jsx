/**
 * OrderCard — one order (rule 38): number, the server's status chip and delivery chip, its lines and their
 * amounts, its notices; in detail the timeline, and for an unpaid card order « Reprendre le paiement » /
 * « Abandonner et revenir au panier ».
 *
 * The detail never says a thing twice: its timeline already states the payment, so the status chip stays in list rows (and for a
 * cancelled order); `untitled` drops the « Commande n° » title when the page's bar already carries the number.
 *
 * Props: `order`, `compact` (list row: no timeline), `untitled`, `onOpen`, `onAbandon`, `onResume`, `busy`.
 */
import Icon from './Icon';
import StatusChip from './StatusChip';
import OrderTimeline from './OrderTimeline';
import { useT } from '../i18n';

export function statusTone(status) {
  if (status === 'cancelled') return 'mut';
  if (status === 'awaiting_payment') return 'warn';
  if (status === 'paid_conflict') return 'bad';
  if (status === 'expired' || status === 'abandoned') return 'mut';
  return 'ok';
}

/** An arrival hour paid by card is an order of the shop with one `arrivalTime` line (guest-app-arrival-time.md rule 15). */
export const isPartyOrder = (order) => (order.lines || []).some((line) => line.kind === 'party');
export const isArrivalOrder = (order) => (order.lines || []).some((line) => line.kind === 'arrivalTime');

/** A bath moved alone by card rides on the same kind of order, worded as a bath move (rule 15). */
export const isBathOnlyOrder = (order) => (order.lines || []).some((line) => line.kind === 'arrivalTime' && line.bathOnly);

export default function OrderCard({ order, compact = false, untitled = false, onOpen, onAbandon, onResume, busy = false }) {
  const t = useT();
  const statusChip = order.demo
    ? <StatusChip tone="warn">{t('demo.chip')}</StatusChip>
    : (compact || order.status === 'cancelled') && <StatusChip tone={statusTone(order.status)}>{order.statusLabel}</StatusChip>;
  // The detail's timeline step « En préparation » carries the delivery words only when the order has no `promise` (OrderTimeline's rule; the promise above the card says them otherwise): the chip stays in list rows only.
  const timelineSaysDelivery = !compact && order.deliverAt && ['confirmed', 'paid', 'delivered'].includes(order.status);
  const deliveryChip = order.deliveryLabel && !timelineSaysDelivery ? <StatusChip tone={order.status === 'delivered' ? 'ok' : 'mut'}>{order.deliveryLabel}</StatusChip> : null;
  return (
    <article className="ocard" aria-label={t('order.title', { id: order.id })}>
      {untitled && !statusChip && !deliveryChip ? null : (
        <header style={untitled ? { justifyContent: 'flex-end' } : undefined}>
          {untitled ? null : <b>{t('order.title', { id: order.id })}</b>}
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {statusChip}
            {deliveryChip}
          </span>
        </header>
      )}
      <ul>
        {order.lines.map((line, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <li key={i}><span>{line.label}</span><span>{line.totalLabel}</span></li>
        ))}
        <li style={{ borderTop: '1px solid var(--line)', paddingTop: 6, marginTop: 4 }}><span>{t('cart.total')}</span><span>{order.totalLabel}</span></li>
      </ul>
      {order.amendedLabel ? <p className="notice">{order.amendedLabel}</p> : null}
      {(order.notices || []).map((n) => <p key={n} className="notice">{n}</p>)}
      {!compact ? <OrderTimeline order={order} /> : null}
      {!compact && order.status === 'awaiting_payment' ? (
        <div style={{ display: 'grid', gap: 6 }}>
          {onResume ? <button type="button" className="btn block" onClick={onResume} disabled={busy}>{t('orders.resume')}</button> : null}
          <button type="button" className="btn ghost block" onClick={onAbandon} disabled={busy}>{isPartyOrder(order) ? t('orders.abandonParty') : isArrivalOrder(order) ? t('orders.abandonArrival') : t('orders.abandon')}</button>
        </div>
      ) : null}
      {compact ? (
        <button type="button" className="btn text" style={{ justifySelf: 'start', minHeight: 44, padding: 0 }} onClick={onOpen}>
          {t('orders.details')}<Icon name="chev" />
        </button>
      ) : null}
    </article>
  );
}
