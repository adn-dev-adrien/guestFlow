/**
 * Home (rules 10-15bis, §6.6; specs/guest-app/guest-app-bath-session-access.md rule 9bis): one home for the lodgings and for « Mon bain » — the same hero, top card slot, two-column
 * grid, blocks, sheets and ended screen; a bath puts « Ma séance » in the top slot and shows only the blocks its modules allow. The hero with the greeting, the stay card (or the visitor's welcome), the
 * lodging's tiles in its order, the single highlight, one activity suggestion, the orders in progress, the
 * booklet strip and, from the second visit, « Installer l'app ». Everything shown is what `/me`, `/lodging`,
 * `/gate`, `/orders` and `/booklet` answer: the app picks no tile, no highlight and no wording itself.
 */
import { Fragment, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import HeroHeader from '../components/HeroHeader';
import NoticeList from '../components/NoticeList';
import ComplementSheet from '../components/ComplementSheet';
import ShareButton from '../components/ShareButton';
import StayCard from '../components/StayCard';
import SessionCard from '../components/SessionCard';
import ExtendSheet from '../components/ExtendSheet';
import QuickTile from '../components/QuickTile';
import HomeTiles from '../components/HomeTiles';
import MomentCard from '../components/MomentCard';
import BathPlanCard from '../components/BathPlanCard';
import ArrivalTimeCard from '../components/ArrivalTimeCard';
import ComeToEstateCard from '../components/ComeToEstateCard';
import BabyBedOfferCard from '../components/BabyBedOfferCard';
import BedsCard from '../components/BedsCard';
import ArrivalTimeSheet from '../components/ArrivalTimeSheet';
import ArrivalSignalSheet from '../components/ArrivalSignalSheet';
import BathShiftSheet from '../components/BathShiftSheet';
import LodgingContacts from '../components/LodgingContacts';
import CallUsButton from '../components/CallUsButton';
import PhotoCard from '../components/PhotoCard';
import Icon from '../components/Icon';
import InstallPrompt from '../components/InstallPrompt';
import BottomSheet from '../components/BottomSheet';
import DemoGateSheet from '../components/DemoGateSheet';
import ErrorAlert from '../components/ErrorAlert';
import WifiBlock from '../components/blocks/WifiBlock';
import EndedHome, { DEFAULT_HERO } from '../components/EndedHome';
import { useToast } from '../components/Toast';
import { useModules, useSession } from '../hooks/useSession';
import { useActions } from '../hooks/useActions';
import { useLoad } from '../hooks/useLoad';
import { useLayout } from '../hooks/useLayout';
import { useSessionCard } from '../hooks/useSessionCard';
import { api } from '../services/api';
import { warmBooklet, whenIdle } from '../services/warmBooklet';
import { device, tappedTiles } from '../services/device';
import { TILE_ICON } from '../constants/tiles';
import { hasEnded } from '../utils/stayState';
import { useT } from '../i18n';
import { copyText, stayDatesLabel } from '../utils/format';

// specs/guest-app/guest-app-local-amenities.md rule 19: the grid of rule 10 holds six tiles.
export { DEFAULT_HERO };

// A gate read without network is not « Accès en préparation »: the tile says the connection is needed.
function useGate(enabled, lang) {
  return useLoad(() => (enabled ? api.gate().catch((err) => ({ state: err.code === 'NETWORK' ? 'offline' : 'preparing', error: err })) : Promise.resolve(null)), [enabled, lang]);
}

export default function HomePage() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const layout = useLayout();
  const { me, lodging, lang, reload } = useSession();
  const { has } = useModules();
  const { openSoliomap, soliomapEmbedded } = useActions();
  const [sheet, setSheet] = useState(null);
  const [refused, setRefused] = useState(null);
  const [shiftCard, setShiftCard] = useState(null);
  const [bedDone, setBedDone] = useState(null);
  // Rule 9 of guest-app-feedback-4-14 — a tap on a new tile is remembered on the device; the mark also ends with the day the server named, whichever comes first.
  const [, setTapped] = useState(0);
  const newUntils = (me.tiles || []).map((tile) => tile.newUntil).filter(Boolean).sort().join(',');
  useEffect(() => {
    const waits = newUntils.split(',').filter(Boolean).map((until) => Date.parse(until) - Date.now()).filter((wait) => wait > 0 && wait <= 24 * 3600 * 1000);
    if (!waits.length) return undefined;
    const timer = setTimeout(() => setTapped((n) => n + 1), Math.min(...waits) + 500);
    return () => clearTimeout(timer);
  }, [newUntils]);
  const isNewTile = (tile) => Boolean(tile.newUntil) && Date.parse(tile.newUntil) > Date.now() && !tappedTiles.has(tile.key, tile.newUntil);
  // Rule 23 — a refusal is about the session as `/me` showed it: a fresh `/me` (the session ended, the card changed) drops it.
  // Tied to that `/me` rather than reset by an effect, which could run after the refusal and erase it.
  const moveRefusal = refused && refused.me === me ? refused.error : null;
  const stay = me.mode === 'stay' || me.mode === 'preArrival';
  // « Mon bain » — a session opened from an outside booking's link; its card is read again every minute.
  const isSession = me.kind === 'session';
  const sessionCard = useSessionCard(isSession);
  const ended = isSession ? Boolean(me.ended) : hasEnded(me);
  const ordersShown = (stay || (isSession && !ended)) && has('orders');
  // Rule 13 — the gate tile carries its state in `/me`; older servers answer it at `/gate`.
  const gateTile = (me.tiles || []).find((tile) => tile.key === 'gate');
  const gateInMe = Boolean(gateTile && gateTile.state);
  const gate = useGate(has('gate') && !gateInMe, lang);
  const orders = useLoad(() => (ordersShown ? api.orders() : Promise.resolve(null)), [me.mode, lang]);
  const booklet = useLoad(() => (has('booklet') ? api.booklet() : Promise.resolve(null)), [lang]);
  // Rule 21 — the booklet is kept for the weak coverage as soon as the home knows it, not only once « Livret » was opened.
  useEffect(() => { if (booklet.data) return whenIdle(() => warmBooklet(booklet.data, lang)); return undefined; }, [booklet.data, lang]);

  const gateInfo = gateInMe ? gateTile : gate.data;
  const gateState = gateInfo ? gateInfo.state : null;
  const openGate = () => {
    if (gateInfo && gateInfo.state === 'active' && gateInfo.url) window.open(gateInfo.url, '_blank', 'noopener');
    // Demo mode rule 12 — the fictitious gate opens an in-app sheet, never the gate app.
    if (gateInfo && gateInfo.state === 'demo') setSheet('gate');
  };

  const tileAction = {
    gate: openGate,
    wifi: () => setSheet('wifi'),
    shop: () => navigate('/boutique'),
    bath: () => navigate('/boutique/bain'),
    soliomap: () => openSoliomap(),
    places: () => navigate('/pratique'),
    booklet: () => navigate('/livret'),
    contacts: () => setSheet('contacts'),
    home: () => navigate('/domotique'),
    evCharging: () => navigate('/recharge'),
    estate: () => navigate('/domaine'),
  };
  const tiles = (me.tiles || []).filter((tile) => !(tile.key === 'gate' && gateState === 'outside'));

  // specs/guest-app/guest-app-come-to-estate.md rule 18 — the J-2 e-mail's link (`/s/<token>?ouvrir=venir`) arrives here with `state.open`; the request is
  // forgotten once served, or at once when there is no card to show, so a later read of `/me` never replays it.
  const asked = Boolean(location.state && location.state.open === 'venir');
  const revealEstate = asked && Boolean(me.comeToEstate && stay);
  const doneRevealing = () => navigate('/', { replace: true, state: null });
  useEffect(() => {
    if (asked && !revealEstate) navigate('/', { replace: true, state: null });
  }, [asked, revealEstate, navigate]);

  // The Voyageurs page lands here with the server's notice once travellers are written (rule 8); it is shown once, then forgotten.
  const partyNotice = location.state && location.state.partyNotice;
  useEffect(() => {
    if (!partyNotice) return;
    toast(partyNotice);
    navigate('/', { replace: true, state: null });
  }, [partyNotice, toast, navigate]);

  // The Portail tab of a demo session lands here and opens the same keypad sheet as the tile.
  const askedGate = Boolean(location.state && location.state.open === 'gate');
  useEffect(() => {
    if (!askedGate) return;
    if (gateState === 'demo') setSheet('gate');
    navigate('/', { replace: true, state: null });
  }, [askedGate, gateState, navigate]);

  const hl = me.highlight;
  const hlAction = hl && (() => {
    if (hl.module === 'orders') navigate('/commandes');
    else if (hl.page) navigate(`/livret/${encodeURIComponent(hl.page)}`);
  });

  const live = ((orders.data && orders.data.orders) || []).filter((o) => o.inProgress);
  const latest = live[0];
  const pages = ((booklet.data && booklet.data.pages) || []).slice(0, 6);

  const card = stay ? (
    <StayCard
      datesLabel={me.stay.datesLabel || stayDatesLabel(me.stay.arrival, me.stay.departure, lang)}
      partyLabel={me.stay.partyLabel || (me.stay.partySize ? t('home.party', { n: me.stay.partySize }) : null)}
      onParty={me.stay.partyLabel ? () => navigate('/voyageurs') : undefined}
      partyAria={t('party.open')}
      statusLine={me.stay.statusLine}
      nights={me.stay.nights || null}
      progressLabel={me.stay.nights ? t('home.nights', me.stay.nights) : undefined}
    />
  ) : isSession ? (
    sessionCard.current ? <SessionCard card={sessionCard.current} onExtend={() => setSheet('extend')} onSignal={() => setSheet('signal')} /> : null
  ) : (
    <div className="visit">
      <p>{t('home.visitorText')}</p>
      <button type="button" className="btn text" style={{ justifySelf: 'start', padding: 0 }} onClick={() => navigate('/retrouver')}>{t('home.findStay')}</button>
    </div>
  );

  // Rules 7, 9 — a locked tile answers its tap with the server's words; a new one is marked until it is tapped once.
  const renderTile = (tile, copyProps = {}) => {
    if (tile.locked) {
      return <QuickTile key={tile.key} icon={TILE_ICON[tile.key] || 'info'} label={tile.label} locked onClick={() => toast(tile.lockedMessage, 'clock')} {...copyProps} />;
    }
    const fresh = isNewTile(tile);
    const act = () => {
      if (fresh) { tappedTiles.add(tile.key, tile.newUntil); setTapped((n) => n + 1); }
      tileAction[tile.key]();
    };
    return (
      <QuickTile
        key={tile.key}
        icon={TILE_ICON[tile.key] || 'info'}
        label={tile.label}
        isNew={fresh}
        external={(tile.key === 'gate' && gateState !== 'demo') || (tile.key === 'soliomap' && !soliomapEmbedded)}
        disabled={tile.key === 'gate' && (!gateState || gateState === 'offline')}
        disabledReason={tile.key !== 'gate' ? null
          : gateState === 'offline' ? t('net.needed')
            : gateState === 'preparing' ? ((gateInfo && gateInfo.stateLabel) || t('tile.preparing')) : null}
        onClick={act}
        {...copyProps}
      />
    );
  };
  const tilesBlock = <HomeTiles tiles={tiles} renderTile={renderTile} wide={layout.wide} />;

  const highlight = hl ? (
    <MomentCard
      photo={hl.imageUrl || null}
      fallback="forest"
      eyebrow={hl.eyebrow || t(`hl.${hl.key}`)}
      title={hl.text}
      onClick={hlAction}
    />
  ) : null;

  const s = me.suggestion;
  const suggestion = s ? (
    <>
      <div className="rowh"><h2>{t('home.suggestion')}</h2></div>
      <MomentCard
        style={{ marginTop: 0 }}
        photo={s.imageUrl || null}
        eyebrow={[s.dateLabel, s.driveLabel].filter(Boolean).join(' · ')}
        title={s.name}
        text={[s.category, t('home.onSoliomap')].filter(Boolean).join(' · ')}
        external={!soliomapEmbedded}
        onClick={() => openSoliomap(s.url)}
      />
    </>
  ) : null;

  const ongoing = latest ? (
    <>
      <div className="rowh"><h2>{t('home.current')}</h2></div>
      <button type="button" className="ongoing" onClick={() => navigate(`/commandes/${latest.id}`)}>
        <div><b>{t('home.order', { id: latest.id })}</b><span>{latest.promise || latest.deliveryLabel || latest.statusLabel}</span></div>
        <Icon name="chev" />
      </button>
    </>
  ) : null;

  const strip = pages.length ? (
    <>
      <div className="rowh"><h2>{t('home.booklet')}</h2><button type="button" className="lnk" onClick={() => navigate('/livret')}>{t('home.seeAll')}</button></div>
      <div className="strip">
        {pages.map((p) => <PhotoCard key={p.slug} variant="strip" cover={p.cover} title={p.title} onClick={() => navigate(`/livret/${encodeURIComponent(p.slug)}`)} />)}
      </div>
    </>
  ) : null;

  // Rule 23 — « Changer une séance » asks GuestFlow first: a session being lit, or lit, cannot be moved, and the app says so instead of opening the change.
  // specs/guest-app/guest-app-arrival-time.md rule 35 — a session that can move opens the later-only shift (the contacts stay reachable from it).
  const changeSession = async (bathCard) => {
    setRefused(null);
    try {
      const check = await api.moveCheck(bathCard.resourceId);
      if (check && check.movable === false) { setRefused({ me, error: { code: 'SESSION_MOVE_LOCKED', message: check.message, resourceId: bathCard.resourceId } }); return; }
    } catch { /* the server refuses a move anyway: the shift sheet says why */ }
    setShiftCard(bathCard);
  };
  // specs/guest-app/guest-app-arrival-time.md rule 3 — the arrival card: a payment awaited resumes on its own link, every other action opens the hour sheet.
  const arrivalAction = (key, arrival) => {
    if (key === 'resume' && arrival.pending && arrival.pending.paymentUrl) window.location.assign(arrival.pending.paymentUrl);
    else setSheet('arrival');
  };
  const arrivalCard = me.arrivalTime && stay ? <ArrivalTimeCard card={me.arrivalTime} onAction={arrivalAction} signal={me.arrivalSignal} onSignal={() => setSheet('signal')} /> : null;
  // specs/guest-app/guest-app-bath-home-scheduling.md rules 4-6, Q2 — hours to schedule sit right under the stay card; once scheduled, or as an
  // offer, the card comes after the tiles.
  const bathAction = (key, bathCard) => {
    if (key === 'change') changeSession(bathCard);
    else navigate(`/bain/programmer/${bathCard.resourceId}${key === 'add' ? '?ajout=1' : ''}`);
  };
  // Rule 23 — the refusal sits right above the card that was tapped: the scheduled card is below the tiles, a banner at the top of the page would be off-screen.
  const bathCards = (me.bath || []).map((c) => ({
    c,
    node: (
      <Fragment key={c.resourceId}>
        {moveRefusal && moveRefusal.resourceId === c.resourceId ? <div className="pad"><ErrorAlert error={moveRefusal} /></div> : null}
        <BathPlanCard card={c} onAction={bathAction} />
      </Fragment>
    ),
  }));
  const bathFirst = bathCards.filter(({ c }) => c.state === 'toSchedule').map(({ node }) => node);
  const bathAfter = bathCards.filter(({ c }) => c.state !== 'toSchedule').map(({ node }) => node);

  // Bath rule 10bis — a session reads the card off « Ma séance », re-read every minute, so it leaves on time with the app left open.
  const estate = isSession ? (sessionCard.current && sessionCard.current.comeToEstate) || null : me.comeToEstate;
  const estateCard = estate && (stay || (isSession && !ended)) ? <ComeToEstateCard card={estate} reveal={revealEstate} onRevealed={doneRevealing} /> : null;
  // specs/guest-app/guest-app-baby-bed-offer.md rule 6 — once booked, the confirmation holds the card's place for the rest of the page.
  const babyBedCard = stay && (me.babyBedOffer || bedDone) ? (
    <BabyBedOfferCard
      offer={me.babyBedOffer}
      confirmation={bedDone}
      onBook={async (count) => { const done = await api.bookBabyBed(count); setBedDone(done.confirmation); await reload(); }}
      onClosed={reload}
    />
  ) : null;
  // specs/guest-app/guest-app-party-and-beds.md rule 15 — « Couchages »: the server's card, only when the lodging has a plan and the stay a bed linen option.
  const bedsCard = stay && me.bedsCard ? <BedsCard card={me.bedsCard} onOpen={() => navigate('/couchages')} /> : null;
  const noticeList = stay ? <NoticeList notices={me.notices} onOpen={(n) => setSheet(`notice:${n.kind}`)} /> : null;
  const complementNotice = (me.notices || []).find((n) => n.kind === 'complement') || null;
  const noteLine = stay && me.noteBalance ? (
    <button type="button" className="noteline" onClick={() => navigate('/commandes')}>
      <span>{me.noteBalance.text}</span>
      <Icon name="chev" />
    </button>
  ) : null;
  const evLine = stay && me.evCharge ? (
    <button type="button" className="noteline" onClick={() => navigate('/recharge')}>
      <span>{me.evCharge.label}</span>
      <Icon name="chev" />
    </button>
  ) : null;
  const left = <>{noticeList}{arrivalCard}{estateCard}{bedsCard}{babyBedCard}{evLine}{bathFirst}{tilesBlock}{noteLine}{bathAfter}{highlight}<InstallPrompt /></>;
  const right = <>{ongoing}{suggestion}{strip}</>;

  // Rules 9c-9d — the window has closed: the farewell card above a still copy of the home.
  if (ended && isSession) {
    const thanks = me.ended;
    return (
      <EndedHome
        lodging={lodging}
        me={me}
        brandSub={t('session.brand')}
        heroTitle={me.guest && me.guest.firstName ? t('home.hello', { name: me.guest.firstName }) : t('home.helloAnon')}
        text={thanks.thanks}
        actions={[
          ...(thanks.actions || []).map((action) => ({ key: action.key, label: action.label, href: action.url })),
          ...(has('booklet') ? [{ key: 'booklet', label: t('home.endedAction'), icon: 'booklet', onClick: () => navigate('/livret') }] : []),
          ...(has('estate') ? [{ key: 'estate', label: t('estate.title'), icon: 'estate', onClick: () => navigate('/domaine') }] : []),
        ]}
      />
    );
  }
  if (ended) {
    return (
      <EndedHome
        lodging={lodging}
        me={me}
        title={t('home.endedTitle', { name: me.appName || lodging.name })}
        text={t('home.endedText')}
        note={t('home.endedNote')}
        actions={has('booklet') ? [{ key: 'booklet', label: t('home.endedAction'), icon: 'booklet', onClick: () => navigate('/livret') }] : []}
      />
    );
  }

  return (
    <div className="scroll enter">
      <HeroHeader
        photo={lodging.heroUrl || DEFAULT_HERO}
        sizes={lodging.heroUrl ? lodging.heroSizes : undefined}
        brand={me.appName || lodging.name}
        brandSub={isSession ? t('session.brand') : 'Mon séjour'}
        eyebrow={lodging.name}
        share={me.stay && me.stay.shareUrl ? <ShareButton url={me.stay.shareUrl} title={t('share.nativeTitle')} text={t('share.text', { name: me.appName || lodging.name })} /> : null}
        title={stay || isSession ? (me.guest && me.guest.firstName ? t('home.hello', { name: me.guest.firstName }) : t('home.helloAnon')) : me.welcome}
      />
      {card}
      {layout.wide ? <div className="homegrid"><div>{left}</div><div>{right}</div></div> : <>{left}{right}</>}
      {/* guest-stay-8 — « Nous contacter » at the foot of the home while no contacts tile says it already. */}
      {stay && !tiles.some((tile) => tile.key === 'contacts') ? <div className="callus"><CallUsButton onClick={() => setSheet('contacts')} /></div> : null}
      <BottomSheet open={sheet === 'wifi'} onClose={() => setSheet(null)} label={t('wifi.title')}>
        <h3>{t('wifi.title')}</h3>
        {lodging.wifi ? <WifiBlock block={{ available: true, ...lodging.wifi }} onCopy={async (text) => { if (await copyText(text)) toast(t('common.copied')); }} /> : null}
      </BottomSheet>
      <DemoGateSheet open={sheet === 'gate'} onClose={() => setSheet(null)} label={gateTile ? gateTile.label : ''} code={gateInfo && gateInfo.code} />
      <BottomSheet open={sheet === 'contacts'} onClose={() => setSheet(null)} label={t('contacts.title')}>
        <h3>{t('contacts.title')}</h3>
        <LodgingContacts />
      </BottomSheet>
      <ComplementSheet notice={complementNotice} open={sheet === 'notice:complement'} onClose={() => setSheet(null)} />
      <ArrivalTimeSheet open={sheet === 'arrival'} onClose={() => setSheet(null)} onDone={reload} />
      <ArrivalSignalSheet open={sheet === 'signal'} onClose={() => setSheet(null)} onDone={async () => { await reload(); if (isSession) sessionCard.refresh(); }} />
      <BathShiftSheet open={Boolean(shiftCard)} card={shiftCard} onClose={() => setShiftCard(null)} onDone={reload} />
      {isSession ? <ExtendSheet open={sheet === 'extend'} onClose={() => setSheet(null)} onDone={async () => { await reload(); sessionCard.refresh(); }} /> : null}
    </div>
  );
}
