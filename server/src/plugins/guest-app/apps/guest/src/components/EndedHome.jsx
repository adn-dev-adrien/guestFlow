/**
 * EndedHome — the home once the stay window has closed (specs/guest-app/guest-app-feedback-4-14.md rules 9c-9d): a still picture of the stay's home — the hero, the
 * stay card and the tiles — dimmed, blurred and inert behind a centred card that thanks the guest and offers one action, the booklet. No tab bar (AppShell).
 * The picture is drawn from what a visitor session holds (the lodging's hero and tiles); nothing in it can be tapped, focused or read aloud.
 *
 * Props: `lodging` (`/lodging`), `me` (`/me` of the visitor session), `onOpenBooklet` (omit when the lodging has no booklet).
 */
import HeroHeader from './HeroHeader';
import HomeTiles from './HomeTiles';
import QuickTile from './QuickTile';
import Icon from './Icon';
import { TILE_ICON } from '../constants/tiles';
import { useT } from '../i18n';

export const DEFAULT_HERO = '/img/hero-domaine.jpg';

export default function EndedHome({ lodging, me, onOpenBooklet }) {
  const t = useT();
  const tiles = (lodging.modules || []).filter((m) => TILE_ICON[m.key]);
  return (
    <div className="endedhome">
      <div className="still" aria-hidden="true" inert>
        <HeroHeader photo={lodging.heroUrl || DEFAULT_HERO} brand={me.appName || 'Domaine Solio'} brandSub="Mon séjour" eyebrow={lodging.name} title={me.welcome} />
        <div className="stay"><div className="stay-top"><b>{lodging.name}</b></div></div>
        <HomeTiles tiles={tiles} renderTile={(tile) => <QuickTile key={tile.key} icon={TILE_ICON[tile.key]} label={tile.label} tabIndex={-1} />} wide={false} />
      </div>
      <section className="bye" aria-labelledby="bye-title">
        <p className="eb">{me.appName || 'Domaine Solio'}</p>
        <h2 id="bye-title">{t('home.endedTitle')}</h2>
        <p>{t('home.endedText')}</p>
        <p className="small">{t('home.endedNote')}</p>
        {onOpenBooklet ? <button type="button" className="byebtn" onClick={onOpenBooklet}><Icon name="booklet" />{t('home.endedAction')}</button> : null}
      </section>
    </div>
  );
}
