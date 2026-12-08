/**
 * SessionHome — the home of « Mon bain » (specs/guest-app/guest-app-bath-session-access.md rules 9-11): the hero, « Ma séance », « Venir au domaine » (rule 10bis), the tiles the bath space shows (the gate, the shop, the
 * practical information, the contacts) and, once the window has closed, the thank-you with its two actions. Everything is what `/me` and `/lodging` answer; the card is read again every
 * minute so its state and its countdown follow the booking.
 */
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import HeroHeader from '../components/HeroHeader';
import SessionCard from '../components/SessionCard';
import ComeToEstateCard from '../components/ComeToEstateCard';
import ExtendSheet from '../components/ExtendSheet';
import HomeTiles from '../components/HomeTiles';
import QuickTile from '../components/QuickTile';
import BottomSheet from '../components/BottomSheet';
import DemoGateSheet from '../components/DemoGateSheet';
import LodgingContacts from '../components/LodgingContacts';
import InstallPrompt from '../components/InstallPrompt';
import { DEFAULT_HERO } from '../components/EndedHome';
import { useLayout } from '../hooks/useLayout';
import { useLoad } from '../hooks/useLoad';
import { useSession } from '../hooks/useSession';
import { api } from '../services/api';
import { TILE_ICON } from '../constants/tiles';
import { useT } from '../i18n';

const READ_MS = 60 * 1000;

export default function SessionHome() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const layout = useLayout();
  const { me, lodging, lang, reload } = useSession();
  const [sheet, setSheet] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), READ_MS);
    return () => clearInterval(timer);
  }, []);
  const card = useLoad(() => api.sessionCard(), [tick, lang, me.mode]);
  const current = card.data || me.session;

  const gateTile = (me.tiles || []).find((tile) => tile.key === 'gate');
  const gateUsable = Boolean(gateTile) && (gateTile.state === 'active' || gateTile.state === 'demo');
  // The Portail tab of a demo session lands here and opens the same keypad sheet as the tile (specs/guest-app/guest-app-demo-mode.md rule 31).
  const askedGate = Boolean(location.state && location.state.open === 'gate');
  useEffect(() => {
    if (!askedGate) return;
    if (gateTile && gateTile.state === 'demo') setSheet('gate');
    navigate('/', { replace: true, state: null });
  }, [askedGate, gateTile, navigate]);
  const open = {
    gate: () => {
      if (gateTile && gateTile.state === 'active' && gateTile.url) window.open(gateTile.url, '_blank', 'noopener');
      // Demo mode rule 31 — the fictitious gate opens an in-app sheet, never the gate app.
      if (gateTile && gateTile.state === 'demo') setSheet('gate');
    },
    shop: () => navigate('/boutique'),
    booklet: () => navigate('/livret'),
    contacts: () => setSheet('contacts'),
  };
  const renderTile = (tile, copyProps = {}) => (
    <QuickTile
      key={tile.key}
      icon={TILE_ICON[tile.key] || 'info'}
      label={tile.label}
      external={tile.key === 'gate' && gateTile.state !== 'demo'}
      disabled={tile.key === 'gate' && gateTile && !gateUsable}
      disabledReason={tile.key === 'gate' && gateTile && !gateUsable ? (gateTile.stateLabel || t('tile.preparing')) : null}
      onClick={open[tile.key]}
      {...copyProps}
    />
  );
  const ended = me.ended || null;
  const afterSession = async () => { await reload(); setTick((n) => n + 1); };

  return (
    <div className="scroll enter">
      <HeroHeader
        photo={lodging.heroUrl || DEFAULT_HERO}
        brand={me.appName || 'Domaine Solio'}
        brandSub={t('session.brand')}
        eyebrow={lodging.name}
        title={me.guest && me.guest.firstName ? t('home.hello', { name: me.guest.firstName }) : t('home.helloAnon')}
      />
      {ended ? (
        <div className="visit">
          <p>{ended.thanks}</p>
          {ended.actions.map((action, index) => (
            <a key={action.key} className={index ? 'btn ghost block' : 'btn block'} href={action.url} target="_blank" rel="noopener noreferrer">{action.label}</a>
          ))}
        </div>
      ) : current ? <SessionCard card={current} onExtend={() => setSheet('extend')} /> : null}
      {ended ? null : <ComeToEstateCard card={me.comeToEstate} />}
      <HomeTiles tiles={me.tiles || []} renderTile={renderTile} wide={layout.wide} />
      {ended ? null : <InstallPrompt />}
      <BottomSheet open={sheet === 'contacts'} onClose={() => setSheet(null)} label={t('contacts.title')}>
        <h3>{t('contacts.title')}</h3>
        <LodgingContacts />
      </BottomSheet>
      <DemoGateSheet open={sheet === 'gate'} onClose={() => setSheet(null)} label={gateTile ? gateTile.label : ''} code={gateTile && gateTile.code} />
      <ExtendSheet open={sheet === 'extend'} onClose={() => setSheet(null)} onDone={afterSession} />
    </div>
  );
}
