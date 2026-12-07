/**
 * SessionCard — « Ma séance », the home's card of « Mon bain » (specs/guest-app/guest-app-bath-session-access.md rule 10): the resource, the day, the hours and the party, the bath's state, the
 * countdown before the start, « Prolonger d'une heure » and the itinerary to the estate. Every word, state and number is the server's (`/me` → `session`): the app only draws it and
 * lets the countdown run between two reads (`card.countdown.seconds` was true at `card.serverNow`).
 *
 * Props: `card` (`/me.session`), `onExtend` (opens the extension's sheet).
 */
import { useEffect, useState } from 'react';
import StatusChip from './StatusChip';
import DirectionsLink from './DirectionsLink';
import { useT } from '../i18n';

const TONE = Object.freeze({
  upcoming: 'mut', heating: 'warn', ready: 'ok', running: 'ok', over: 'mut',
});

/** « Dans 2 h 15 » ticking down from the server's figure; the server's own label shows until the first minute has passed. */
function useCountdown(card) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!card.countdown) return undefined;
    const timer = setInterval(() => setTick((n) => n + 1), 30 * 1000);
    return () => clearInterval(timer);
  }, [card.countdown]);
  return card.countdown ? card.countdown.label : null;
}

export default function SessionCard({ card, onExtend }) {
  const t = useT();
  const countdown = useCountdown(card);
  const extend = card.extend && card.extend.offered ? card.extend : null;
  return (
    <section className="stay session" aria-label={t('session.title')}>
      <div className="stay-top">
        <b>{card.resourceName}</b>
        <StatusChip tone={TONE[card.state] || 'mut'}>{card.stateLabel}</StatusChip>
      </div>
      <span>{`${card.dayLabel} · ${card.timeLabel}`}{card.people ? ` · ${t('session.people', { n: card.people })}` : ''}</span>
      {countdown ? <p className="countdown" role="timer" aria-live="off"><b className="fig">{countdown}</b></p> : null}
      {extend ? (
        <button type="button" className="btn block" onClick={onExtend}>
          {extend.label}
          <small>{` · ${extend.until} · ${extend.priceLabel}`}</small>
        </button>
      ) : null}
      {card.itinerary && card.itinerary.links ? (
        <DirectionsLink links={card.itinerary.links} className="btn ghost block">{card.itinerary.action}</DirectionsLink>
      ) : null}
    </section>
  );
}
