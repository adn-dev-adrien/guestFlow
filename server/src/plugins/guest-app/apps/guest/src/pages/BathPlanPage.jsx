/**
 * Scheduling the bath from the home (specs/guest-app/guest-app-bath-home-scheduling.md rules 8-19, §6): what the stay owns, « À la suite » /
 * « Réparties » when there are two hours or more, the server's blocks or the slot grid with its counter, the stepper « Heures en
 * plus », and the server's quote line by line under a sticky button that carries its total. At 0 € the sessions are placed at once
 * (`POST /orders`, nothing sold) once the terms the quote says are owed are ticked (rule 37 of specs/gift-vouchers/gift-voucher-campaigns.md, as in the cart); above, the line goes to the cart, whose payment choice is the app's own.
 *
 * Route: `/bain/programmer/:id`, `?ajout=1` opens it with one extra hour (« Ajouter une heure », « Réserver »). The shop's bath tile opens
 * this same page (`/boutique/bain[/:id]`, guest-shop-6): with no home card the page reads the shop's own bath item, and offers the bath's
 * equipment count per picked session (rule 21 of specs/resources/per-person-equipment.md) — the price stays the server's quote.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import AppBar from '../components/AppBar';
import SlotGrid, { slotKey } from '../components/SlotGrid';
import Segmented from '../components/Segmented';
import QuantityStepper from '../components/QuantityStepper';
import StatusChip from '../components/StatusChip';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import Banner from '../components/Banner';
import Skeleton from '../components/Skeleton';
import TermsAcceptance from '../components/TermsAcceptance';
import { newKey } from '../components/CartBody';
import { NeedNetwork, cartInfo, useShop } from './ShopPage';
import { useCart } from '../hooks/useCart';
import { useSession } from '../hooks/useSession';
import { useLoad } from '../hooks/useLoad';
import { useLineQuote } from '../hooks/useLineQuote';
import { useOwnSessionMove } from '../hooks/useOwnSessionMove';
import { useOnline } from '../hooks/useOnline';
import { api } from '../services/api';
import { useLang, useT } from '../i18n';
import { clockLabel } from '../utils/format';

const sameSession = (a, b) => a.date === b.date && a.start === b.start && a.end === b.end;
const keyOf = (s) => `${s.date}|${s.start}|${s.end}`;

/**
 * Rule 10 — the starts of one session of N hours, by day: day chips, then one chip per start. Rules 2-4 of guest-app-feedback-4-14: the guest's own
 * sessions of the day come first (« Votre séance », « Déplacer » while movable) and the day says « Réservé ».
 */
function Blocks({
  days, day, hours, onDay, picked, onPick, onOwn,
}) {
  const t = useT();
  const lang = useLang();
  const current = days.find((d) => d.date === day) || days[0];
  return (
    <>
      <div className="daysrow" role="group" aria-label={t('bath.day')}>
        {days.map((d) => {
          const [weekday, number] = String(d.label).split(' ');
          const booked = (d.own || []).length > 0;
          return (
            <button key={d.date} type="button" className="day" aria-pressed={current.date === d.date} aria-label={booked ? `${d.label} · ${t('bath.booked')}` : d.label} onClick={() => onDay(d.date)}>
              {weekday}<b>{number}</b>
              {booked ? <span className="bk">{t('bath.booked')}</span> : null}
            </button>
          );
        })}
      </div>
      {!current.starts.length && !(current.own || []).length ? <p className="hint">{t('bathPlan.noBlockDay', { n: hours })}</p> : null}
      <div className="slots">
        {(current.own || []).map((own) => {
          const inner = <div><b>{clockLabel(own.start, lang)} – {clockLabel(own.end, lang)}</b><span>{own.label}</span></div>;
          return own.movable
            ? <button key={own.id} type="button" className="slot own" onClick={() => onOwn(own, current)}>{inner}<span className="mv">{t('bath.move')}</span></button>
            : <div key={own.id} className="slot own">{inner}</div>;
        })}
        {current.starts.map((b) => {
          const session = { date: current.date, start: b.start, end: b.end };
          return (
            <button key={keyOf(session)} type="button" className={`slot ${b.eveningMinutes ? 'evening' : 'free'}`} aria-pressed={Boolean(picked && sameSession(picked, session))} onClick={() => onPick(session)}>
              <b>{clockLabel(b.start, lang)} – {clockLabel(b.end, lang)}</b>
              <span>{b.eveningMinutes ? t('bathPlan.withEvening', { n: b.eveningMinutes / 60 }) : t('bathPlan.dayOnly')}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

export default function BathPlanPage() {
  const t = useT();
  const navigate = useNavigate();
  const online = useOnline();
  const { id } = useParams();
  const [params] = useSearchParams();
  const { me, lang, reload } = useSession();
  const cart = useCart();
  const shop = useShop();
  // The shop's own bath article: the page's door when the home holds no card for it (a stay not yet offered the bath), and the source of the equipment.
  const shopItem = useMemo(() => {
    if (!shop.data) return null;
    return shop.data.categories.flatMap((c) => c.items.map((item) => ({ item, category: c.name })))
      .find(({ item }) => item.scheduling === 'hourly' && (!id || String(item.id) === String(id))) || null;
  }, [shop.data, id]);
  const wanted = id || (shopItem ? shopItem.item.id : null);
  const homeCard = (me.bath || []).find((c) => String(c.resourceId) === String(wanted)) || null;
  const card = homeCard || (shopItem ? {
    resourceId: shopItem.item.id, name: shopItem.item.title, eyebrow: shopItem.category, ownedMinutes: 0, offeredMinutes: 0, heldMinutes: 0, maxExtraHours: Math.max(1, Number(shopItem.item.maxQuantity) || 1), priceLine: null,
  } : null);
  const ownedHours = card ? Math.floor(card.ownedMinutes / 60) : 0;
  const minExtra = ownedHours > 0 ? 0 : 1;
  const maxExtra = card ? card.maxExtraHours : 1;
  // The sessions the cart already holds for this bath come back as picks (the quote still judges them), their equipment with them.
  const inCart = cart.lines.find((l) => l.kind === 'resource' && l.sessions && String(l.id) === String(wanted)) || null;
  const [extraRaw, setExtra] = useState(() => Math.max(minExtra, params.get('ajout') ? 1 : 0));
  // Derived, not clamped in an effect: an effect would let `target` dip to 0 for one commit and the trim below would drop the pick.
  const extra = Math.max(extraRaw, minExtra);
  // A held hour lost under the page (a refusal re-reads the session) moves into the extra hours, so `target` holds and the picks stay —
  // only while a pick or block survives: after a slot refusal nothing is held, and no paid hour is pre-set.
  // Adjusted while rendering: an effect would let `target` dip for one commit and the trim below would drop a pick.
  const [picked, setPicked] = useState([]);
  const [block, setBlock] = useState(null);
  const [seenHours, setSeenHours] = useState(ownedHours);
  if (seenHours !== ownedHours) {
    setSeenHours(ownedHours);
    if (ownedHours < seenHours && (picked.length || block)) setExtra(Math.min(maxExtra, extraRaw + (seenHours - ownedHours)));
  }
  const target = ownedHours + extra;
  // « À la suite » first when the screen opens on two hours or more; an hour added later never switches the mode under the finger.
  const [chosenMode, setMode] = useState(() => (target >= 2 ? 'suite' : 'spread'));
  const mode = target >= 2 ? chosenMode : 'spread';
  const [day, setDay] = useState(null);
  const [refused, setRefused] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [ticked, setTicked] = useState(() => new Set());
  const [equip, setEquip] = useState({});
  const preloaded = useRef(false);
  const keepBlock = useRef(null);
  const attempt = useRef(null);

  const slots = useLoad(() => (card && mode === 'spread' ? api.slots(card.resourceId) : Promise.resolve(null)), [card && card.resourceId, mode, lang]);
  const blocks = useLoad(() => (card && mode === 'suite' ? api.blocks(card.resourceId, target) : Promise.resolve(null)), [card && card.resourceId, mode, target, lang]);
  // The cart is read after the first render: its sessions for this bath come back once, as the page's picks (spread over the extra hours they need).
  useEffect(() => {
    if (preloaded.current || !inCart) return;
    preloaded.current = true;
    const own = inCart.sessions.map(({ equipment: _e, ...rest }) => rest);
    const hours = own.reduce((sum, s) => sum + (Number(s.end.slice(0, 2)) * 60 + Number(s.end.slice(3)) - Number(s.start.slice(0, 2)) * 60 - Number(s.start.slice(3))) / 60, 0);
    const newExtra = Math.min(maxExtra, Math.max(minExtra, Math.ceil(hours) - ownedHours));
    setExtra(newExtra);
    // One session longer than a slot is a « À la suite » block, not a pick of the grid.
    const asBlock = own.length === 1 && hours > 1 ? own[0] : null;
    if (asBlock) {
      setMode('suite');
      setPicked([]);
      if (ownedHours + newExtra === target && mode === 'suite') setBlock(asBlock); else keepBlock.current = { target: ownedHours + newExtra, block: asBlock };
    } else {
      setMode('spread');
      setPicked(own);
    }
    setEquip(Object.fromEntries(inCart.sessions.filter((s) => s.equipment > 0).map((s) => [keyOf(s), s.equipment])));
  }, [inCart]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const keep = keepBlock.current;
    if (keep && mode === 'suite' && target === keep.target) { keepBlock.current = null; setBlock(keep.block); return; }
    setBlock(null);
  }, [target, mode]);
  // The held hours can drop to 0 under the page (a refusal re-reads the session): the stepper's floor follows; a slot refusal keeps its message.
  useEffect(() => { setError((e) => (e && /^SLOT_/.test(e.code) ? e : null)); }, [ownedHours]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (picked.length > target) setPicked((cur) => cur.slice(0, target)); }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!refused) return undefined;
    const timer = setTimeout(() => setRefused(null), 4000);
    return () => clearTimeout(timer);
  }, [refused]);

  const sessions = (mode === 'suite' ? (block ? [block] : []) : picked).map((s) => (equip[keyOf(s)] > 0 ? { ...s, equipment: equip[keyOf(s)] } : s));
  const placedHours = sessions.reduce((sum, s) => sum + (Number(s.end.slice(0, 2)) * 60 + Number(s.end.slice(3)) - Number(s.start.slice(0, 2)) * 60 - Number(s.start.slice(3))) / 60, 0);
  const line = card && sessions.length ? { kind: 'resource', id: card.resourceId, sessions } : null;
  const { quote, loading: quoting, error: quoteError, reload: requote } = useLineQuote(line, Boolean(line));
  const move = useOwnSessionMove(card && card.resourceId, () => { slots.reload(); blocks.reload(); });
  const quoted = quote && quote.lines && quote.lines[0];
  const unavailable = quoted && quoted.sessions ? quoted.sessions.filter((s) => s.unavailable) : [];
  const selected = useMemo(() => new Set(picked.map(keyOf)), [picked]);

  const bar = <AppBar title={card ? card.name : t('bath.title')} back="/" />;
  if (!online && !card) return <NeedNetwork title={t('bath.title')} back="/" />;
  if (!card && (shop.loading || (!shop.data && !shop.error))) return <div className="scroll enter">{bar}<Skeleton lines={4} label={t('common.loading')} /></div>;
  if (!card) return <div className="scroll enter">{bar}<div className="pad"><EmptyState icon="bath" title={t('bath.none')} /></div></div>;

  const toggle = (slot, date) => {
    const session = { date, start: slot.start, end: slot.end };
    const key = slotKey(date, slot);
    setError(null);
    if (selected.has(key)) { setPicked((cur) => cur.filter((s) => keyOf(s) !== key)); setRefused(null); return; }
    // Rule 11 — the count reached: refused in place, with the two ways out.
    if (picked.length >= target) { setRefused(session); return; }
    setPicked((cur) => [...cur, session]);
    setRefused(null);
  };
  // A session the server no longer offers (taken since the cart): taken off the picks, and its hour off the extra ones.
  const dropSession = (s) => {
    setError(null);
    setBlock(null);
    if (mode === 'suite') return;
    setPicked((cur) => cur.filter((p) => !sameSession(p, s)));
    setExtra(Math.max(minExtra, extra - 1));
  };
  const addAndTake = () => {
    if (!refused || extra >= maxExtra) return;
    setError(null);
    setExtra(extra + 1);
    setPicked((cur) => [...cur, refused]);
    setRefused(null);
  };

  const ready = Boolean(quote) && !quoting && !unavailable.length && placedHours >= Math.max(1, extra) && placedHours <= target;
  // The order places the held hours first, then the offered minutes, and buys only what is placed beyond them.
  const leftToPlace = Math.max(0, ownedHours - placedHours);

  // Rule 37 — at 0 € the order goes straight from here, so the terms it owes are asked here; each tick is for the version named.
  const free = Boolean(quote) && quote.total === 0;
  const termsRequired = free ? quote.termsRequired || [] : [];
  const termsOpen = termsRequired.some((r) => !ticked.has(r.versionId));
  const toggleTerms = (versionId) => setTicked((prev) => {
    const next = new Set(prev);
    if (next.has(versionId)) next.delete(versionId); else next.add(versionId);
    return next;
  });

  const confirm = async () => {
    if (!ready || termsOpen) return;
    setError(null);
    if (quote.total > 0) {
      cart.replace(line, shopItem ? cartInfo(shopItem.item) : { title: card.name, item: { id: card.resourceId, scheduling: 'hourly' } });
      navigate('/panier');
      return;
    }
    setBusy(true);
    attempt.current = attempt.current || newKey();
    try {
      const acceptedTerms = termsRequired.map(({ activity, versionId }) => ({ activity, versionId }));
      const done = await api.order({ lines: [line], payment: 'none', ...(acceptedTerms.length ? { acceptedTerms } : {}) }, { key: attempt.current });
      attempt.current = null;
      reload();
      navigate(`/commandes/${done.orderId}`);
    } catch (err) {
      // A network failure, or the first send still being written, keeps the key: the next tap is the same order, not a second one refused as taken.
      if (err.code !== 'NETWORK' && err.code !== 'ORDER_IN_PROGRESS') attempt.current = null;
      setError(err);
      // Whatever the refusal, what the page holds is stale: the quote and the session card are asked again, and a session
      // the server no longer offers is dropped so the button closes until the guest chooses again.
      requote();
      reload();
      if (err.code === 'SLOT_TAKEN' || err.code === 'SLOT_UNAVAILABLE') { setPicked([]); setBlock(null); }
      slots.reload();
      blocks.reload();
    } finally {
      setBusy(false);
    }
  };

  const owned = [
    card.offeredMinutes ? <StatusChip key="o" tone="ok">{t('bathPlan.offered', { n: card.offeredMinutes / 60 })}</StatusChip> : null,
    card.heldMinutes ? <StatusChip key="h" tone="ok">{t('bathPlan.held', { n: card.heldMinutes / 60 })}</StatusChip> : null,
  ].filter(Boolean);

  let body;
  if (mode === 'suite') {
    if (blocks.error) body = <ErrorAlert error={blocks.error} onRetry={blocks.reload} />;
    else if (!blocks.data) body = <Skeleton lines={3} label={t('common.loading')} />;
    else if (!blocks.data.anyStart) {
      // specs/guest-app/guest-app-feedback-4-14.md rule 2 — with no block left anywhere, the guest's own sessions still show.
      body = (
        <>
          {blocks.data.days.length ? <Blocks days={blocks.data.days} day={day || blocks.data.days[0].date} hours={target} onDay={setDay} onOwn={move.onOwn} picked={null} onPick={() => {}} /> : null}
          <EmptyState icon="bath" title={t('bathPlan.noBlock', { n: target })}>
            <button type="button" className="btn ghost" onClick={() => setMode('spread')}>{t('bathPlan.spreadInstead')}</button>
          </EmptyState>
        </>
      );
    } else body = <Blocks days={blocks.data.days} day={day || blocks.data.openOn} hours={target} onDay={setDay} onOwn={move.onOwn} picked={block} onPick={(s) => { setError(null); setBlock(block && sameSession(block, s) ? null : s); }} />;
  } else if (slots.error) body = <ErrorAlert error={slots.error} onRetry={slots.reload} />;
  else if (!slots.data) body = <Skeleton lines={3} label={t('common.loading')} />;
  else if (slots.data.open === false) body = <EmptyState icon="bath" title={slots.data.closedReason} />;
  else {
    const days = slots.data.days || [];
    body = days.length ? (
      <>
        <SlotGrid days={days} day={day || slots.data.openOn || (days.find((d) => d.available) || days[0]).date} onDay={setDay} selected={selected} onToggle={toggle} refusedKey={refused ? keyOf(refused) : null} onOwn={move.onOwn} includedMinutes={slots.data.included ? Math.round((slots.data.included.total - slots.data.included.placed) * 60) : null} />
        <div className="counter"><span>{t('bathPlan.chosen')}</span><b>{t('bathPlan.count', { n: picked.length, total: target })}</b></div>
        {refused ? (
          <p className="refuse" role="alert">
            {extra < maxExtra
              ? <>{t('bathPlan.full', { n: target })} <button type="button" onClick={addAndTake}>{t('bathPlan.addOne')}</button>.</>
              : t('bathPlan.fullMax', { n: target })}
          </p>
        ) : null}
      </>
    ) : <EmptyState icon="bath" title={t('bath.none')} />;
  }

  const equipment = shopItem && shopItem.item.equipment ? shopItem.item.equipment : null;
  const labelOf = (session) => {
    const named = quoted && quoted.sessions ? quoted.sessions.find((q) => sameSession(q, session)) : null;
    return named && named.label ? named.label : `${session.date} ${session.start}`;
  };
  const closed = mode === 'spread' && slots.data && slots.data.open === false;

  let label = t('bathPlan.confirmFree');
  if (!line) label = t('bathPlan.pick');
  else if (quoting || (!quote && !quoteError)) label = t('cart.updating');
  else if (quote && quote.total > 0) label = t('bathPlan.confirmPay', { total: quote.totalLabel });

  return (
    <>
      <div className="scroll enter bathplan">
        {bar}
        <div className="pad">
          <p className="eb">{card.eyebrow}</p>
          {owned.length ? <div className="owned">{owned}</div> : null}
          {target >= 2 ? (
            <div>
              <Segmented label={t('bathPlan.mode')} value={mode} onChange={(v) => { setMode(v); setRefused(null); setError(null); }} options={[{ value: 'suite', label: t('bathPlan.suite') }, { value: 'spread', label: t('bathPlan.spread') }]} />
              <p className="hint seg-help">{mode === 'suite' ? t('bathPlan.suiteHelp', { n: target }) : t('bathPlan.spreadHelp', { n: target })}</p>
            </div>
          ) : null}
          {move.refusal}
          {body}
          <div className="extra">
            <div><b>{t('bathPlan.extra')}</b>{card.priceLine ? <span className="hint">{card.priceLine}</span> : null}</div>
            <QuantityStepper value={extra} min={minExtra} max={maxExtra} onChange={(n) => { setExtra(n); setRefused(null); setError(null); }} label={t('bathPlan.extra')} />
          </div>
          {equipment && sessions.length ? (
            <div className="equipment-counts">
              <p className="eb">{equipment.label}</p>
              {sessions.map((s) => (
                <div className="cline" key={keyOf(s)}>
                  <div className="ct">
                    <b>{labelOf(s)}</b>
                    <span className="hint">{t('bath.equipmentUnit', { price: equipment.unitLabel })}</span>
                  </div>
                  <QuantityStepper small min={0} max={equipment.max} value={s.equipment || 0} onChange={(n) => setEquip((cur) => ({ ...cur, [keyOf(s)]: n }))} label={`${equipment.label} · ${labelOf(s)}`} />
                </div>
              ))}
            </div>
          ) : null}
          {unavailable.map((s) => (
            <p key={keyOf(s)} className="hint bad" role="alert">
              {s.label} · {s.reasonLabel}{' '}
              <button type="button" className="btn text" onClick={() => dropSession(s)}>{t('common.remove')}</button>
            </p>
          ))}
          {quoted && quoted.breakdown && quoted.breakdown.length ? (
            <div className="quote">
              {quoted.breakdown.map((b) => <div key={b.key}><span>{b.label}</span><b>{b.amountLabel}</b></div>)}
              <div className="tot"><span>{t('bathPlan.due')}</span><b>{quote.totalLabel}</b></div>
            </div>
          ) : null}
          {free ? <TermsAcceptance required={termsRequired} accepted={quote.termsAccepted || []} checked={ticked} onToggle={toggleTerms} /> : null}
          {/* §6.5 « never a dead end » — a quote the server refuses says why, the button stays closed. */}
          {line && quoteError && !quoting ? <Banner tone="bad" role="alert">{quoteError.message || t('err.generic')}</Banner> : null}
          {error ? <Banner tone="bad" role="alert">{error.message || t('err.generic')}</Banner> : null}
        </div>
      </div>
      {move.sheet}
      {closed ? null : <div className="sticky-cta">
        {mode === 'spread' && line && leftToPlace > 0 ? <p className="hint" style={{ margin: '0 0 8px' }}>{t('bathPlan.left', { n: leftToPlace })}</p> : null}
        {ready && termsOpen ? <p className="hint" style={{ margin: '0 0 8px' }}>{t('cart.termsNeeded')}</p> : null}
        <button type="button" className="btn block" onClick={confirm} disabled={!ready || termsOpen || busy}>{busy ? t('common.loading') : label}</button>
      </div>}
    </>
  );
}
