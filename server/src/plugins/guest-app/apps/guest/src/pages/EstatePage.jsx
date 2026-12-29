/**
 * Le domaine — the satellite map of the estate whose points open illustrated cards (specs/guest-app/guest-app-estate-map.md rules
 * 1-12c). The server says which cards are locked and sends nothing of their content. Without WebGL or network the cards are a
 * list; a card opens in the same sheet.
 */
import { Suspense, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import AppBar from '../components/AppBar';
import ChunkBoundary from '../components/ChunkBoundary';
import { BlockList } from '../components/BlockRenderer';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import EstateSheet from '../components/EstateSheet';
import Icon from '../components/Icon';
import { srcSetOf } from '../components/Photo';
import Skeleton from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { estateMapChunk } from './estateMapChunk';
import { useActions } from '../hooks/useActions';
import { hasPreviousScreen } from '../hooks/useInAppHistory';
import { useLayout } from '../hooks/useLayout';
import { useLoad } from '../hooks/useLoad';
import { useOnline } from '../hooks/useOnline';
import { useSession } from '../hooks/useSession';
import { api } from '../services/api';
import { device } from '../services/device';
import { hasWebGL, thumbOf } from '../utils/estateView';
import { useT } from '../i18n';

const SEEN = 'estateSeen';
const RAISE_MS = 900;
const WAIT_MS = 6000;
const RETRY_MS = 30000;
// setTimeout holds a delay in 32 bits.
const MAX_DELAY = 2 ** 31 - 1;
const SIDE_WIDTH = 420;

const reducedMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

export default function EstatePage() {
  const t = useT();
  const toast = useToast();
  const online = useOnline();
  const { lang } = useSession();
  const { wide } = useLayout();
  const { followTarget } = useActions();
  const navigate = useNavigate();
  const { data, error, reload } = useLoad(() => api.estate(), [lang]);
  const [openId, setOpenId] = useState(null);
  const [raised, setRaised] = useState(false);
  const [waiting, setWaiting] = useState(null);
  const [diving, setDiving] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [webgl] = useState(hasWebGL);
  const page = useRef(null);
  const map = useRef(null);
  const raise = useRef(null);
  const sheetCard = useRef(null);
  const waitCard = useRef(null);

  const cards = (data && data.cards) || [];
  const open = cards.find((card) => card.id === openId && !card.locked) || null;
  if (open) sheetCard.current = open;
  const card = sheetCard.current;
  // Both keep their last content while they slide out.
  if (waiting) waitCard.current = waiting;
  const reachable = cards.filter((c) => !c.locked);
  const mapShown = online && webgl && !mapFailed;

  // Rule 12c — read again at the next opening instant and when the app comes back to the front.
  useEffect(() => {
    const opening = cards.filter((c) => c.locked).map((c) => Date.parse(c.opensAt));
    if (!opening.length) return undefined;
    // Still locked past its instant: this device's clock is ahead of the server's.
    const wait = Math.min(...opening) - Date.now();
    const timer = setTimeout(reload, Math.min(wait > 0 ? wait + 250 : RETRY_MS, MAX_DELAY));
    return () => clearTimeout(timer);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [reload]);

  // The map can leave in the middle of its descent (network lost).
  useEffect(() => { if (!mapShown) setDiving(false); }, [mapShown]);
  useEffect(() => () => clearTimeout(raise.current), []);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setWaiting(null), WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const reset = () => {
    clearTimeout(raise.current);
    setOpenId(null);
    setRaised(false);
  };
  const close = () => {
    const id = openId;
    reset();
    map.current?.overview();
    page.current?.querySelector(`[data-estate-card="${id}"]`)?.focus({ preventScroll: true });
  };
  // A card taken offline, or locked again, by the next read.
  useEffect(() => { if (openId !== null && !open) reset(); }, [openId, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const show = (next) => {
    setWaiting(null);
    if (next.locked) {
      if (openId !== null) close();
      setWaiting(next);
      return;
    }
    clearTimeout(raise.current);
    setOpenId(next.id);
    const padding = wide ? { right: SIDE_WIDTH } : { top: 50, bottom: Math.round((page.current?.clientHeight || 0) * 0.47) };
    map.current?.flyTo(next, { padding });
    // A first card lets the flight be seen before the sheet covers half of it.
    if (openId !== null || wide || !mapShown || reducedMotion()) setRaised(true);
    else raise.current = setTimeout(() => setRaised(true), RAISE_MS);
  };
  const step = (delta) => {
    const at = reachable.findIndex((c) => c.id === openId);
    return reachable[(at + delta + reachable.length) % reachable.length];
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (waiting) setWaiting(null);
      else if (openId !== null) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const title = t('estate.title');
  if (!data || !cards.length) {
    let empty = <Skeleton lines={6} label={t('common.loading')} />;
    if (data) empty = <EmptyState icon="estate" title={t('estate.none')} />;
    else if (error) empty = <div className="pad"><ErrorAlert error={error} onRetry={reload} /></div>;
    return <div className="scroll enter"><AppBar title={title} back="/" />{empty}</div>;
  }

  const sheet = (
    <EstateSheet
      shown={Boolean(open) && raised}
      side={wide}
      title={card ? card.title : ''}
      teaser={card ? card.teaser : ''}
      contentKey={card ? card.id : null}
      onClose={close}
      footer={card && reachable.length > 1 && openId !== null ? (
        <nav className="est-nav" aria-label={t('estate.cardNav')}>
          <button type="button" onClick={() => show(step(-1))}>‹ {step(-1).title}</button>
          <button type="button" onClick={() => show(step(1))}>{step(1).title} ›</button>
        </nav>
      ) : null}
    >
      {card ? (
        <div key={card.id}>
          {card.cover && card.cover.url ? <img className="est-cover" src={card.cover.url} srcSet={srcSetOf(card.cover.sizes)} sizes={wide ? `${SIDE_WIDTH}px` : '100vw'} alt={card.cover.alt || ''} /> : null}
          <BlockList blocks={card.blocks} onNavigate={followTarget} onCopy={(text) => navigator.clipboard?.writeText(text)} />
        </div>
      ) : null}
    </EstateSheet>
  );

  const wait = (
    <div className={`est-wait${waiting ? ' show' : ''}`} role="status">
      {waitCard.current ? <><b>{waitCard.current.title}</b><p>{t('estate.wait')}</p></> : null}
    </div>
  );

  if (!mapShown) {
    return (
      <div className="est-page est-listpage" ref={page}>
        <div className="scroll enter">
          <AppBar title={title} back="/" />
          <ul className="est-list">
            {cards.map((c) => (
              <li key={c.id}>
                <button type="button" className={c.locked ? 'locked' : undefined} data-estate-card={c.id} onClick={() => show(c)}>
                  {thumbOf(c.cover) ? <img src={thumbOf(c.cover)} alt="" /> : <i />}
                  <span><b>{c.title}</b><small>{c.locked ? t('estate.locked') : c.teaser}</small></span>
                  <Icon name={c.locked ? 'lock' : 'chev'} />
                </button>
              </li>
            ))}
          </ul>
        </div>
        {wait}
        {sheet}
      </div>
    );
  }

  return (
    <div className="est-page" ref={page}>
      <h1 className="sr-only">{title}</h1>
      <ChunkBoundary chunk={estateMapChunk} compact>
        {(MapView) => (
          <Suspense fallback={<div className="est-mapbox" aria-busy="true" />}>
            <MapView
              ref={map}
              cards={cards}
              center={data.center}
              selectedId={openId}
              onSelect={show}
              intro={!device.get(SEEN)}
              onIntroStart={() => { device.set(SEEN, true); setDiving(true); }}
              onIntroEnd={() => setDiving(false)}
              onMapClick={() => setWaiting(null)}
              onLocateError={() => toast(t('estate.locateFailed'))}
              onFail={() => setMapFailed(true)}
            />
          </Suspense>
        )}
      </ChunkBoundary>
      <div className="est-top">
        <button type="button" className="back" aria-label={t('common.back')} onClick={() => (hasPreviousScreen() ? navigate(-1) : navigate('/'))}><Icon name="back" /></button>
        <div className="est-ctl">
          <button type="button" aria-label={t('estate.whole')} onClick={() => (openId !== null ? close() : map.current?.overview())}><Icon name="whole" /></button>
          <button type="button" aria-label={t('estate.locate')} onClick={() => map.current?.locate()}><Icon name="locate" /></button>
        </div>
      </div>
      {diving ? <button type="button" className="est-skip" onClick={() => map.current?.skipIntro()}>{t('estate.skip')}</button> : null}
      {wait}
      {sheet}
    </div>
  );
}
