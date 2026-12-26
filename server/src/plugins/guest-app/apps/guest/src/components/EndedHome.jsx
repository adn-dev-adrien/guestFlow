/**
 * EndedHome — the home once the stay window has closed (specs/guest-app/guest-app-feedback-4-14.md rules 9c-9d): a still picture of the stay's home — the hero, the
 * stay card and the tiles — dimmed, blurred and inert behind a centred card that thanks the guest and offers one action, the booklet. No tab bar (AppShell).
 * The picture is drawn from what a visitor session holds (the lodging's hero and tiles); nothing in it can be tapped, focused or read aloud.
 *
 * One screen for the lodgings and for « Mon bain » (specs/guest-app/guest-app-bath-session-access.md rule 9bis): the words and the actions are the caller's.
 *
 * Props: `lodging` (`/lodging`), `me` (`/me`), `title` / `text` / `note` (optional thank-you lines), `actions` (`[{ key, label, icon?, onClick? , href? }]`: a button, or a link when `href`;
 * the first of a list of links is the primary one), `brandSub` (the hero's sub-brand, « Mon séjour » by default), `heroTitle` (the hero's title, `me.welcome` by default).
 */
import HeroHeader from './HeroHeader';
import HomeTiles from './HomeTiles';
import QuickTile from './QuickTile';
import Icon from './Icon';
import { TILE_ICON } from '../constants/tiles';
import { useT } from '../i18n';

export const DEFAULT_HERO = '/img/hero-domaine.jpg';

export default function EndedHome({
  lodging, me, title, text, note, actions = [], brandSub = 'Mon séjour', heroTitle = me.welcome,
}) {
  const t = useT();
  const tiles = (lodging.modules || []).filter((m) => TILE_ICON[m.key]);
  return (
    <div className="endedhome">
      <div className="still" aria-hidden="true" inert>
        <HeroHeader photo={lodging.heroUrl || DEFAULT_HERO} sizes={lodging.heroUrl ? lodging.heroSizes : undefined} brand={me.appName || lodging.name} brandSub={brandSub} eyebrow={lodging.name} title={heroTitle} />
        <div className="stay"><div className="stay-top"><b>{lodging.name}</b></div></div>
        <HomeTiles tiles={tiles} renderTile={(tile) => <QuickTile key={tile.key} icon={TILE_ICON[tile.key]} label={tile.label} tabIndex={-1} />} wide={false} />
      </div>
      <section className="bye" aria-labelledby="bye-title">
        <p className="eb">{me.appName || lodging.name}</p>
        {title ? <h2 id="bye-title">{title}</h2> : null}
        {text ? <p id={title ? undefined : 'bye-title'}>{text}</p> : null}
        {note ? <p className="small">{note}</p> : null}
        {actions.map((action, index) => {
          const inner = <>{action.icon ? <Icon name={action.icon} /> : null}{action.label}</>;
          if (action.href) {
            return <a key={action.key} className={index ? 'byebtn' : 'byebtn primary'} href={action.href} target="_blank" rel="noopener noreferrer">{inner}</a>;
          }
          return <button key={action.key} type="button" className="byebtn" onClick={action.onClick}>{inner}</button>;
        })}
      </section>
    </div>
  );
}
