/**
 * BathShiftSheet — « Changer une séance » (specs/guest-app/guest-bath-session-move.md; guest-app-arrival-time.md rules 32-38; guest-app-bath-home-scheduling.md rule 23), and the
 * picker the arrival sheet's bath step shares with it.
 *
 * `BathShiftPicker` (named export): for each session the server lists, its sentence and the targets it allows on the shared `SlotGrid` (day chips and free slots before heating;
 * the later starts of the day, with the server's notice, while it heats), or the reason it cannot move; only what the server answers is drawn.
 * Props: `sessions` ([{ key, label, message?, movable, notice?, reasonMessage?, days: [{ date, label, available, reasonLabel?, slots }] }]), `picks` ({ [key]: { date, start, end } }), `onPick(key, { date, start, end })`.
 *
 * Default export, the sheet of the home's bath card: choose the session when several are to come, then the new start; a start that owes the evening
 * difference goes through the payment step (the card first, the terms when owed), as the arrival hour does. Props: `open`, `onClose`, `card` (the `/me` bath
 * card: `resourceId`, `upcoming`), `onDone()` (the session changed: `/me` is read again).
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import BottomSheet from './BottomSheet';
import SlotGrid, { slotKey } from './SlotGrid';
import Banner from './Banner';
import PaymentChoice from './PaymentChoice';
import TermsAcceptance from './TermsAcceptance';
import LodgingContacts from './LodgingContacts';
import { newKey } from './CartBody';
import { useToast } from './Toast';
import { useLoad } from '../hooks/useLoad';
import { useOnline } from '../hooks/useOnline';
import { api } from '../services/api';
import { useT } from '../i18n';

const sessionKey = (s) => `${s.resourceId || ''}|${s.date}|${s.start}`;

/** The target a pick names, with its day, in a session's days. */
export const targetOf = (session, pick) => {
  const day = pick && (session.days || []).find((d) => d.date === pick.date);
  return day ? day.slots.find((slot) => slot.start === pick.start) || null : null;
};

function SessionPicker({ session, pick, onPick }) {
  const t = useT();
  const days = session.days || [];
  const [day, setDay] = useState(null);
  const shown = day || (pick && pick.date) || (days.find((d) => d.available) || days[0] || {}).date;
  const chosen = targetOf(session, pick);
  return (
    <section className="shiftbox" aria-label={session.label}>
      {session.message ? <Banner tone="warn">{session.message}</Banner> : null}
      <p className="hint"><b>{session.label}</b></p>
      {session.movable ? (
        <>
          <p className="hint">{t('arrival.bathNew')}</p>
          {session.notice ? <p className="hint">{session.notice}</p> : null}
          <SlotGrid
            days={days}
            day={shown}
            onDay={setDay}
            selected={new Set(pick ? [slotKey(pick.date, pick)] : [])}
            onToggle={(slot, date) => onPick(session.key, { date, start: slot.start, end: slot.end })}
          />
          {chosen && chosen.noteChangeLabel ? <p className="hint" role="status">{chosen.noteChangeLabel}</p> : null}
        </>
      ) : <Banner tone="bad">{session.reasonMessage}</Banner>}
    </section>
  );
}

export function BathShiftPicker({ sessions, picks, onPick }) {
  return sessions.map((s) => <SessionPicker key={s.key} session={s} pick={picks[s.key] || null} onPick={onPick} />);
}

const messageOf = (t, err) => (err.code === 'NETWORK' ? t('err.network') : err.status === 429 ? t('err.429') : (err.message || t(`err.${err.code}`)));

function ShiftFlow({ card, onClose, onDone }) {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const online = useOnline();
  const sessions = card.upcoming || [];
  const [chosen, setChosen] = useState(sessions.length === 1 ? sessions[0] : null);
  const [pick, setPick] = useState(null);
  const [step, setStep] = useState('pick');
  const [payment, setPayment] = useState('card');
  const [shop, setShop] = useState(null);
  const [owed, setOwed] = useState(null);
  const [terms, setTerms] = useState([]);
  const [ticked, setTicked] = useState(() => new Set());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [contacts, setContacts] = useState(false);
  const attempt = useRef(null);
  const inflight = useRef(false);

  const found = useLoad(() => (chosen ? api.shifts(card.resourceId, { date: chosen.date, start: chosen.start }) : Promise.resolve(null)), [chosen && chosen.date, chosen && chosen.start]);
  const target = found.data ? targetOf(found.data, pick) : null;
  const supplement = target ? target.supplement || 0 : 0;
  // A price the server corrected (PRICE_CHANGED) replaces what the target said.
  const total = owed ? owed.total : supplement;
  const totalLabel = owed ? owed.totalLabel : target && target.supplementLabel;
  const needsPay = total > 0;

  useEffect(() => {
    if (step !== 'pay' || shop || !needsPay) return;
    api.shop().then((s) => { setShop(s); setPayment(s.canPayCard ? 'card' : 'note'); }).catch((err) => setError(err));
  }, [step, shop, needsPay]);

  const termsOpen = terms.some((r) => !ticked.has(r.versionId));
  const toggleTerms = (versionId) => setTicked((prev) => {
    const next = new Set(prev);
    if (next.has(versionId)) next.delete(versionId); else next.add(versionId);
    return next;
  });

  const refuse = (err) => {
    setError(err);
    if (err.code === 'PRICE_CHANGED' && err.details) { setOwed({ total: err.details.total, totalLabel: err.details.totalLabel }); setStep('pay'); return; }
    if (['SLOT_TAKEN', 'SLOT_UNAVAILABLE', 'SESSION_MOVE_LOCKED'].includes(err.code)) { setPick(null); setOwed(null); setStep('pick'); found.reload(); onDone(); return; }
    if (err.code === 'SESSION_NOT_FOUND') { setChosen(null); setPick(null); setOwed(null); setStep('pick'); onDone(); return; }
    if (err.code === 'CARD_UNAVAILABLE') { setShop((s) => (s ? { ...s, canPayCard: false } : s)); setPayment('note'); return; }
    if (err.code === 'TERMS_NOT_ACCEPTED' || err.code === 'TERMS_OUTDATED') {
      setTicked(new Set());
      api.terms('resource').then((r) => { setTerms([{ activity: r.activity, label: r.label, versionId: r.versionId, url: `/terms/${r.activity}` }]); setStep('pay'); }).catch(() => {});
      return;
    }
    setContacts(true);
  };

  const submit = async () => {
    if (inflight.current || !target) return;
    inflight.current = true;
    setBusy(true);
    setError(null);
    const acceptedTerms = terms.map(({ activity, versionId }) => ({ activity, versionId }));
    const body = {
      date: chosen.date, start: chosen.start, to: target.start, ...(pick.date !== chosen.date ? { toDate: pick.date } : {}), ...(needsPay ? { payment } : {}), acceptedTotal: total, ...(acceptedTerms.length ? { acceptedTerms } : {}),
    };
    const signature = JSON.stringify(body);
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { signature, key: newKey() };
    let leaving = false;
    try {
      const out = await api.saveShift(card.resourceId, body, { key: attempt.current.key });
      attempt.current = null;
      if (out.paymentUrl) { leaving = true; window.location.assign(out.paymentUrl); return; }
      await onDone();
      if (out.orderId) { leaving = true; navigate(`/commandes/${out.orderId}?confirmation=1`); return; }
      toast(t('shift.done'));
      onClose();
    } catch (err) {
      if (err.code !== 'NETWORK' && err.code !== 'ORDER_IN_PROGRESS') attempt.current = null;
      refuse(err);
    } finally {
      if (!leaving) { inflight.current = false; setBusy(false); }
    }
  };

  const view = found.data && chosen ? [{
    key: sessionKey({ ...chosen, resourceId: card.resourceId }),
    label: chosen.label,
    movable: found.data.movable,
    reasonMessage: found.data.message,
    notice: found.data.notice,
    days: found.data.days || [],
  }] : [];
  const picks = view.length && pick ? { [view[0].key]: pick } : {};
  const why = !online ? t('net.needed') : '';

  return (
    <>
      <h3>{t('shift.title')}</h3>
      {error ? <Banner tone="bad" role="alert">{messageOf(t, error)}</Banner> : null}
      {step === 'pick' && !chosen ? (
        <>
          <p>{t('shift.pickSession')}</p>
          <div className="shiftlist">
            {sessions.map((s) => <button key={`${s.date}${s.start}`} type="button" className="slot" onClick={() => { setChosen(s); setPick(null); setOwed(null); setError(null); }}><b>{s.label}</b></button>)}
          </div>
        </>
      ) : null}
      {step === 'pick' && chosen ? (
        <>
          <p>{t('shift.intro')}</p>
          {found.error && !found.data ? <Banner tone="bad" role="alert">{messageOf(t, found.error)}</Banner> : null}
          {!found.data && !found.error ? <p className="hint">{t('common.loading')}</p> : null}
          <BathShiftPicker sessions={view} picks={picks} onPick={(key, chosenSlot) => { setPick(chosenSlot); setOwed(null); setError(null); }} />
          {found.data && !found.data.movable ? <button type="button" className="btn text" onClick={() => setContacts(true)}>{t('arrival.callUs')}</button> : null}
          {why ? <p className="hint bad">{why}</p> : null}
          <button type="button" className="btn block" disabled={!target || busy || Boolean(why)} aria-busy={busy} onClick={() => (supplement > 0 || terms.length ? setStep('pay') : submit())}>
            {target && supplement > 0 ? t('shift.continue') : t('shift.confirm')}
          </button>
          {sessions.length > 1 ? <button type="button" className="btn ghost block" onClick={() => { setChosen(null); setPick(null); setOwed(null); setError(null); }}>{t('arrival.back')}</button> : null}
        </>
      ) : null}
      {step === 'pay' && target ? (
        <>
          <div className="sum">
            <div><span>{t('shift.from')}</span><b>{chosen.label}</b></div>
            <div><span>{t('shift.to')}</span><b>{pick.date !== chosen.date ? `${(found.data.days.find((d) => d.date === pick.date) || {}).label}, ` : ''}{target.label}</b></div>
            {needsPay ? <div><span>{t('arrival.surcharge')}</span><b>{totalLabel}</b></div> : null}
          </div>
          {needsPay && shop ? <PaymentChoice canNote={Boolean(shop.canPayNote)} canCard={Boolean(shop.canPayCard)} noteLabel={shop.noteLabel} value={payment} onChange={setPayment} /> : null}
          <TermsAcceptance required={terms} checked={ticked} onToggle={toggleTerms} />
          {why ? <p className="hint bad">{why}</p> : null}
          <button type="button" className="btn block" disabled={busy || Boolean(why) || termsOpen || (needsPay && !shop)} aria-busy={busy} onClick={submit}>
            {needsPay ? (payment === 'card' ? t('arrival.acceptPay', { total: totalLabel }) : t('arrival.acceptNote', { total: totalLabel })) : t('shift.confirm')}
          </button>
          <button type="button" className="btn ghost block" onClick={() => { setStep('pick'); setError(null); setOwed(null); }}>{t('arrival.back')}</button>
        </>
      ) : null}
      {contacts ? <LodgingContacts /> : null}
    </>
  );
}

export default function BathShiftSheet({
  open, onClose, card, onDone,
}) {
  const t = useT();
  return (
    <BottomSheet open={open} onClose={onClose} label={t('shift.title')}>
      {card ? <ShiftFlow card={card} onClose={onClose} onDone={onDone} /> : null}
    </BottomSheet>
  );
}
