/**
 * ArrivalTimeCard — the home's arrival card (specs/guest-app/guest-app-arrival-time.md rules 1-4, §6): the dawn ground, the eyebrow, the server's title and
 * line, one button; a card payment awaited adds « Changer l'heure » beside « Reprendre le paiement ». Every word is the server's (`/me` → `arrivalTime`).
 *
 *
 * On the arrival day the server adds `signal` (`/me.arrivalSignal`, specs/guest-app/guest-app-arrival-signal.md rules 3-4, 6): the card asks « Vous êtes arrivé ? » with its own planned-hour line, « Signaler mon arrivée »
 * is the main button and the hour's action goes second; once sent, the card says so and offers nothing more.
 *
 * Props: `card` (`/me.arrivalTime`: state say | said | pending, eyebrow, title, detail, action), `onAction(key, card)` with key ∈ say | change | resume, `signal` (`/me.arrivalSignal`), `onSignal`.
 */
import { ArrivalSignalSent } from './ArrivalSignalSheet';
import { useT } from '../i18n';

export default function ArrivalTimeCard({
  card, onAction, signal = null, onSignal = () => {},
}) {
  const t = useT();
  if (signal) {
    return (
      <section className={`bathcard arrivalcard signal ${signal.state}`} aria-label={card.eyebrow}>
        <div className="bg" aria-hidden="true" />
        <div className="in">
          <em>{card.eyebrow}</em>
          <b>{signal.title}</b>
          <p>{signal.detail}</p>
          {signal.state === 'sent' ? <ArrivalSignalSent label={signal.label} /> : (
            <div className="acts">
              <button type="button" className="btn block" onClick={onSignal}>{signal.label}</button>
              {card.state === 'pending' ? <button type="button" className="btn block light" onClick={() => onAction('resume', card)}>{card.action.label}</button> : null}
              <button type="button" className="btn block light" onClick={() => onAction('change', card)}>{t('arrival.change')}</button>
            </div>
          )}
        </div>
      </section>
    );
  }
  return (
    <section className={`bathcard arrivalcard ${card.state}`} aria-label={card.eyebrow}>
      <div className="bg" aria-hidden="true" />
      <div className="in">
        <em>{card.eyebrow}</em>
        <b>{card.title}</b>
        {card.detail ? <p>{card.detail}</p> : null}
        <div className="acts">
          <button type="button" className="btn block" onClick={() => onAction(card.action.key, card)}>{card.action.label}</button>
          {card.state === 'pending' ? <button type="button" className="btn block light" onClick={() => onAction('change', card)}>{t('arrival.change')}</button> : null}
        </div>
      </div>
    </section>
  );
}
