/**
 * BreakfastSheet — the breakfast (rule 27bis; specs/sas/arrival-sas-rework.md rule 26), in two steps.
 *   1. « Combien de petits déjeuners ? » — a count from 1 to the party, with the mornings and the hour (a morning where that hour is not a
 *      delivery time says so);
 *   2. the composition, with that count N as a HARD ceiling per group — « Boisson » (café, thé, chocolat chaud, lait), « Viennoiserie ou
 *      céréales »: the « + » of a group is disabled once the group reaches N. The bread is the server's (N × ½ baguette), shown as a
 *      line. Lowering N lowers every group above it. An optional note. The server's total, « par personne et par matin ».
 *
 * The hours offered are the delivery times the server gives for this item (rule 41).
 *
 * Props: `item` (a `breakfast` shop item), `partySize`, `readOnly`, `closedReason` (the shop's own sentence, printed when closed), `open`, `onClose`, `onAdd(line)`, `initial` (the cart's line).
 */
import { useEffect, useMemo, useState } from 'react';
import BottomSheet from './BottomSheet';
import Photo from './Photo';
import QuantityStepper from './QuantityStepper';
import { GROUPS, clampComposition, defaultComposition, usedIn } from '../utils/breakfastComposition';
import Banner from './Banner';
import { PriceLine } from './ProductCard';
import { useLineQuote } from '../hooks/useLineQuote';
import { api } from '../services/api';
import { clockLabel } from '../utils/format';
import { useLang, useT } from '../i18n';

const PARIS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** The delivery picker's instants, read back as (Paris date, HH:MM) pairs: which hour each morning allows. */
function hoursByMorning(delivery) {
  const map = new Map();
  (delivery && delivery.days ? delivery.days : []).forEach((day) => day.times.forEach((slot) => {
    const parts = Object.fromEntries(PARIS.formatToParts(new Date(slot.at)).map((p) => [p.type, p.value]));
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    if (!map.has(date)) map.set(date, new Set());
    map.get(date).add(`${parts.hour}:${parts.minute}`);
  }));
  return map;
}

export default function BreakfastSheet({ item, partySize, readOnly, closedReason = '', open, onClose, onAdd, initial }) {
  const t = useT();
  const lang = useLang();
  const [mornings, setMornings] = useState([]);
  const [time, setTime] = useState(null);
  const [persons, setPersons] = useState(1);
  const [delivery, setDelivery] = useState(null);
  const [stage, setStage] = useState(1);
  const [comp, setComp] = useState(defaultComposition(1));

  useEffect(() => {
    if (!open || !item) return;
    setMornings(initial ? initial.mornings : (item.mornings || []).map((m) => m.date));
    setTime(initial ? initial.time : item.defaultTime);
    const count = initial ? initial.persons : Math.max(1, Math.min(partySize || 1, item.maxQuantity || partySize || 1));
    setPersons(count);
    setStage(1);
    setComp(initial && initial.composition ? { ...defaultComposition(count), ...initial.composition } : defaultComposition(count));
    if (!readOnly && item.needsStaff) api.deliverySlots([{ kind: 'breakfast', id: item.id }]).then(setDelivery).catch(() => setDelivery(null));
  }, [open, item, initial, partySize, readOnly]);

  const byMorning = useMemo(() => hoursByMorning(delivery), [delivery]);
  const staffTimes = item && item.needsStaff && delivery && delivery.needed;
  const hours = useMemo(() => {
    if (!staffTimes) return item && item.defaultTime ? [item.defaultTime] : [];
    return [...new Set([...byMorning.values()].flatMap((s) => [...s]))].sort();
  }, [staffTimes, byMorning, item]);
  // A time the delivery times no longer offer (the item's default, a cart line from yesterday) would strike every
  // morning with no hour left to pick: the first hour offered is taken instead.
  useEffect(() => {
    if (hours.length && !hours.includes(time)) setTime(hours[0]);
  }, [hours, time]);
  const fits = (date) => !staffTimes || (byMorning.get(date) || new Set()).has(time);
  const chosen = mornings.filter(fits);
  const line = item && chosen.length && time ? {
    kind: 'breakfast', id: item.id, mornings: chosen, time, persons, ...(stage === 2 ? { composition: comp } : {}),
  } : null;
  const { quote } = useLineQuote(line, open && !readOnly && Boolean(line));
  if (!item) return null;
  const maxPersons = Math.max(1, partySize || 1);
  // Lowering N lowers every group above it; raising it never invents a count, except the viennoiseries which follow N while they were at it.
  const changeCount = (next) => {
    setPersons(next);
    setComp((cur) => clampComposition(cur, next, persons));
  };
  const step = (key, value) => setComp((cur) => ({ ...cur, [key]: value }));
  const toggle = (date) => setMornings((cur) => (cur.includes(date) ? cur.filter((d) => d !== date) : [...cur, date]));

  return (
    <BottomSheet open={open} onClose={onClose} labelledBy="breakfast-title">
      <Photo src={item.imageUrl} style={{ height: 180, borderRadius: 4 }} />
      <h3 id="breakfast-title">{item.title}</h3>
      {item.shortDescription ? <p>{item.shortDescription}</p> : null}
      <div><PriceLine item={item} /></div>
      {readOnly ? <Banner tone="mut">{closedReason || t('cart.preArrival')}</Banner> : null}
      {!readOnly && item.unavailableReason ? <Banner tone="mut">{item.unavailableReason}</Banner> : null}
      {!readOnly && !item.unavailableReason && !(item.mornings || []).length ? <Banner tone="mut">{t('bk.noMorning')}</Banner> : null}
      {!readOnly && !item.unavailableReason && (item.mornings || []).length ? (
        <>
          <div className="dgroup" role="group" aria-label={t('bk.mornings')}>
            <small>{t('bk.mornings')}</small>
            <div className="dchips">
              {item.mornings.map((m) => (
                <button key={m.date} type="button" className="chip" aria-pressed={mornings.includes(m.date) && fits(m.date)} aria-disabled={!fits(m.date)} onClick={() => fits(m.date) && toggle(m.date)}>
                  {m.label}{fits(m.date) ? '' : ` · ${t('bk.notAt', { time: clockLabel(time, lang) })}`}
                </button>
              ))}
            </div>
          </div>
          {hours.length > 1 ? (
            <div className="dgroup" role="group" aria-label={t('bk.time')}>
              <small>{t('bk.time')}</small>
              <div className="dchips">
                {hours.map((h) => <button key={h} type="button" className="chip" aria-pressed={time === h} onClick={() => setTime(h)}>{clockLabel(h, lang)}</button>)}
              </div>
            </div>
          ) : null}
          {hours.length === 1 ? (
            <div className="dgroup">
              <small>{t('bk.time')}</small>
              <b className="fig">{clockLabel(hours[0], lang)}</b>
            </div>
          ) : null}
          {stage === 1 ? (
            <>
              <div className="dgroup">
                <small>{t('bk.count')}</small>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <span>{t('bk.partyOf', { n: maxPersons })}</span>
                  <QuantityStepper value={persons} max={maxPersons} onChange={changeCount} label={t('bk.count')} />
                </div>
              </div>
              <button type="button" className="btn block" disabled={!line} onClick={() => setStage(2)}>
                {!line ? t('bk.pickOne') : t('bk.continue')}
              </button>
            </>
          ) : (
            <>
              <p style={{ margin: 0 }}><b>{t(persons > 1 ? 'bk.countMany' : 'bk.countOne', { n: persons })}</b></p>
              {GROUPS.map((group) => (
                <div key={group.key} className="dgroup" role="group" aria-label={t(group.label)}>
                  <small>{t(group.label)} <span className="fig" style={{ float: 'right' }}>{usedIn(comp, group)} / {persons}</span></small>
                  {group.items.map((key) => (
                    <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                      <span>{t(`bk.${key}`)}</span>
                      <QuantityStepper value={comp[key]} min={0} max={comp[key] + (persons - usedIn(comp, group))} onChange={(v) => step(key, v)} label={t(`bk.${key}`)} />
                    </div>
                  ))}
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <span>{t('bk.bread')}</span>
                <b className="fig">{t(persons > 2 ? 'bk.breadMany' : 'bk.breadOne', { n: new Intl.NumberFormat(lang).format(persons / 2) })}</b>
              </div>
              <div className="field">
                <input aria-label={t('bk.note')} placeholder={t('bk.note')} maxLength={280} value={comp.note || ''} onChange={(e) => step('note', e.target.value)} />
              </div>
              <button type="button" className="btn block" disabled={!line} onClick={() => onAdd(line)}>
                {quote ? t('shop.addTotal', { total: quote.totalLabel }) : t('shop.add')}
              </button>
              <button type="button" className="btn ghost block" onClick={() => setStage(1)}>{t('bk.editCount')}</button>
            </>
          )}
        </>
      ) : null}
    </BottomSheet>
  );
}
