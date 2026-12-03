/**
 * ArrivalTimeCard — the home's arrival card (specs/guest-app/guest-app-arrival-time.md rules 1-4, §6): the dawn ground, the eyebrow, the server's title and
 * line, one button; a card payment awaited adds « Changer l'heure » beside « Reprendre le paiement ». Every word is the server's (`/me` → `arrivalTime`).
 *
 * Props: `card` (`/me.arrivalTime`: state say | said | pending, eyebrow, title, detail, action), `onAction(key, card)` with key ∈ say | change | resume.
 */
import { useT } from '../i18n';

export default function ArrivalTimeCard({ card, onAction }) {
  const t = useT();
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
