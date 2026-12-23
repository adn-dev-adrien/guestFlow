/**
 * ArrivalTimeCard — the home's « Vos horaires » card (specs/guest-app/guest-app-early-late-booking.md rules 1-4, §6): the dawn ground, the eyebrow, the server's title and
 * line, one button; a card payment awaited adds « Changer l'heure » beside « Reprendre le paiement ». Before J-2 (`card.closable`) a cross hides it on this device;
 * from J-2 the server stops offering the cross. Every word is the server's (`/me` → `arrivalTime`).
 *
 *
 * On the arrival day the server adds `signal` (`/me.arrivalSignal`, specs/guest-app/guest-app-arrival-signal.md rules 3-4, 6): the card asks « Vous êtes arrivé ? » with its own planned-hour line, « Signaler mon arrivée »
 * is the main button and the hour's action goes second; once sent, the card says so and offers nothing more.
 *
 * Props: `card` (`/me.arrivalTime`: state choose | say | said | departure | pending, eyebrow, title, detail, action), `onAction(key, card)` with key ∈ say | change | resume (the departure-only card may carry no action), `signal` (`/me.arrivalSignal`), `onSignal`.
 */
import { useState } from 'react';
import { ArrivalSignalSent } from './ArrivalSignalSheet';
import { useT } from '../i18n';

export default function ArrivalTimeCard({
  card, onAction, signal = null, onSignal = () => {},
}) {
  const t = useT();
  const storeKey = `gf:hours-card-closed:${card.startDate || ''}`;
  const [closed, setClosed] = useState(() => {
    try { return Boolean(card.closable) && window.localStorage.getItem(storeKey) === '1'; } catch { return false; }
  });
  const close = () => {
    try { window.localStorage.setItem(storeKey, '1'); } catch { /* storage unavailable: the cross hides it for this visit only */ }
    setClosed(true);
  };
  if (closed && card.closable && !signal) return null;
  if (signal) {
    return (
      <section className={`bathcard arrivalcard signal-${signal.state}`} aria-label={card.eyebrow}>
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
      {card.closable ? <button type="button" className="card-x" aria-label={t('arrival.hide')} onClick={close}>×</button> : null}
      <div className="in">
        <em>{card.eyebrow}</em>
        <b>{card.title}</b>
        {card.detail ? <p>{card.detail}</p> : null}
        <div className="acts">
          {card.action ? <button type="button" className="btn block" onClick={() => onAction(card.action.key, card)}>{card.action.label}</button> : null}
          {card.state === 'pending' ? <button type="button" className="btn block light" onClick={() => onAction('change', card)}>{t('arrival.change')}</button> : null}
        </div>
      </div>
    </section>
  );
}
