/**
 * ComeToEstateCard — the home's « Venir au domaine » card (specs/guest-app/guest-app-come-to-estate.md rules 1-2, 7, 10, §6): the bath card's form on a forest
 * ground, the server's words, one full-width button that is the app's `DirectionsLink`. Every word and link is the server's (`/me` → `comeToEstate`); it works
 * offline from the cached `/me`.
 *
 * `reveal` (rule 18, the J-2 e-mail's link): once the card is on screen it scrolls into view (smooth only when motion is welcome), puts the focus on its link and
 * is highlighted for a moment (a still ring under `prefers-reduced-motion`), then calls `onRevealed` — once, whatever later reads of `/me` bring.
 *
 * Props: `card` (`/me.comeToEstate`: eyebrow, title, detail, action, links `{ google, googleApp, appleApp }`), `reveal` (boolean), `onRevealed` (called once it did).
 */
import { useEffect, useRef, useState } from 'react';
import DirectionsLink from './DirectionsLink';

const HIGHLIGHT_MS = 2200;
const reducedMotion = () => typeof window !== 'undefined' && Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

export default function ComeToEstateCard({ card, reveal = false, onRevealed }) {
  const section = useRef(null);
  const [lit, setLit] = useState(false);
  const shown = Boolean(card && card.links && card.links.google);

  useEffect(() => {
    const el = section.current;
    if (!reveal || !shown || !el) return undefined;
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    const link = el.querySelector('a');
    if (link) link.focus({ preventScroll: true });
    setLit(true);
    if (onRevealed) onRevealed();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one reveal per request: `onRevealed` clears it
  }, [reveal, shown]);

  useEffect(() => {
    if (!lit) return undefined;
    const timer = setTimeout(() => setLit(false), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [lit]);

  if (!shown) return null;
  return (
    <section ref={section} className={`bathcard estatecard${lit ? ' reveal' : ''}`} aria-label={card.eyebrow}>
      <div className="bg" aria-hidden="true" />
      <div className="in">
        <em>{card.eyebrow}</em>
        <b>{card.title}</b>
        {card.detail ? <p>{card.detail}</p> : null}
        <div className="acts">
          <DirectionsLink links={card.links} className="btn block">{card.action}</DirectionsLink>
        </div>
      </div>
    </section>
  );
}
