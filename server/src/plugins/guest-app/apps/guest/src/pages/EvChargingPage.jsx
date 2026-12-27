/**
 * « Recharge » (specs/guest-app/guest-app-ev-charging.md rules 14-16) — the garage socket seen by the stay: the price and « demandez-nous » while it is not
 * the payer; the charge in progress (kWh, amount, state, the reading's time) read again every 30 s while the page is visible; the stay's finished charges,
 * each in the state of its own line (to pay, paid, offered), with « Régler maintenant » for what the note asks. Every figure and sentence is the server's.
 */
import AppBar from '../components/AppBar';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import Icon from '../components/Icon';
import NotePayButton from '../components/NotePayButton';
import Skeleton from '../components/Skeleton';
import { useSession } from '../hooks/useSession';
import { useLoad } from '../hooks/useLoad';
import { useVisiblePolling } from '../hooks/useHome';
import { api } from '../services/api';
import { useT } from '../i18n';

const REFRESH_MS = 30 * 1000;

export default function EvChargingPage() {
  const t = useT();
  const { lang } = useSession();
  const charge = useLoad(() => api.evCharging(), [lang]);
  const note = useLoad(() => api.note(), [lang]);
  useVisiblePolling(charge.reload, REFRESH_MS);
  const view = charge.data;
  const owed = view && view.past.some((c) => c.state === 'due') && note.data && note.data.payable ? note.data.payable : null;
  const active = view && view.active;

  return (
    <div className="scroll enter">
      <AppBar title={t('ev.title')} back="/" />
      <div className="pad">
        {charge.error && !view ? <ErrorAlert error={charge.error} onRetry={charge.reload} /> : null}
        {!view && !charge.error ? <Skeleton lines={4} label={t('common.loading')} /> : null}
        {view && !active ? (
          <EmptyState icon="evCharging" title={view.priceLabel} text={view.activateText} />
        ) : null}
        {active ? (
          <section className={`evlive${active.stale ? ' stale' : ''}`} aria-label={t('ev.title')} aria-live="polite">
            <p className="evamount fig">{active.amountLabel}</p>
            <p className="evkwh fig">{active.energyLabel}</p>
            <p className="evmeta">{active.priceLabel} · {active.sinceLabel}</p>
            <p className="evstate"><Icon name="evCharging" /> {active.stateLabel}</p>
            <p className="evread">{active.readLabel}</p>
          </section>
        ) : null}
        {view && view.past.length ? (
          <section className="notesec" aria-label={t('ev.past')}>
            <h2>{t('ev.past')}</h2>
            <ul className="lines">
              {view.past.map((c) => (
                <li key={c.endedAt}>
                  <span>{c.energyLabel}<small>{c.dateLabel} · {t(`ev.${c.state}`)}</small></span>
                  <b className="fig">{c.amountLabel}</b>
                </li>
              ))}
            </ul>
            {owed ? <NotePayButton label={t('ev.pay', { amount: owed.amountLabel })} /> : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
