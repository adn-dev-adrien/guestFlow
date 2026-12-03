/**
 * ComeToEstateCard — the home's « Venir au domaine » card (specs/guest-app/guest-app-come-to-estate.md rules 1-2, 7, 10, §6): the bath card's form on a forest
 * ground, the server's words, one full-width button that is the app's `DirectionsLink`. Every word and link is the server's (`/me` → `comeToEstate`); it works
 * offline from the cached `/me`.
 *
 * Props: `card` (`/me.comeToEstate`: eyebrow, title, detail, action, links `{ google, googleApp, appleApp }`).
 */
import DirectionsLink from './DirectionsLink';

export default function ComeToEstateCard({ card }) {
  if (!card || !card.links || !card.links.google) return null;
  return (
    <section className="bathcard estatecard" aria-label={card.eyebrow}>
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
