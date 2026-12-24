/**
 * BedsCard — the home's « Couchages » card (specs/guest-app/guest-app-party-and-beds.md rules 15, 27-29): the server's sentence, its hint and the one button it allows.
 * Every word is the server's (`/me` → `bedsCard`: `{ state, text, hint, cta }`); a closed plan has no button.
 *
 * Props: `card` (`/me.bedsCard`), `onOpen` (the page « Couchages »).
 */
import { useT } from '../i18n';

export default function BedsCard({ card, onOpen }) {
  const t = useT();
  if (!card) return null;
  return (
    <section className={`bedscard ${card.state}`} aria-label={t('home.beds')}>
      <em className="eb">{t('home.beds')}</em>
      <p className="txt">{card.text}</p>
      {card.hint ? <p className="hint">{card.hint}</p> : null}
      {card.cta ? <button type="button" className={`btn${['done', 'closedDone'].includes(card.state) ? ' ghost' : ''}`} onClick={onOpen}>{card.cta}</button> : null}
    </section>
  );
}
