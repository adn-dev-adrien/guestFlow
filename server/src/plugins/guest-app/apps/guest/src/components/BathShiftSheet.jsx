/**
 * BathShiftSheet — « Changer une séance » (specs/guest-app/guest-app-arrival-time.md rules 32-38; guest-app-bath-home-scheduling.md rule 23), and the
 * picker the arrival sheet's bath step shares with it.
 *
 * `BathShiftPicker` (named export): for each session the server lists, its sentence and the later starts it allows on the `.slots` grid, or the reason it cannot
 * move; only what the server answers is drawn (a session moves later only, one hour at most in total: the server judges).
 * Props: `sessions` ([{ key, label, message?, movable, reasonMessage?, targets: [{ start, label, priceLabel, supplement }] }]), `picks` ({ [key]: start }), `onPick(key, start)`.
 *
 * Default export, the sheet of the home's bath card: choose the session when several are to come, then the new start; a start that owes the evening
 * difference goes through the payment step (the card first, the terms when owed), as the arrival hour does. Props: `open`, `onClose`, `card` (the `/me` bath
 * card: `resourceId`, `upcoming`), `onDone()` (the session changed: `/me` is read again).
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import BottomSheet from './BottomSheet';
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

export function BathShiftPicker({ sessions, picks, onPick }) {
  const t = useT();
  return (
    <>
      {sessions.map((s) => (
        <section className="shiftbox" key={s.key} aria-label={s.label}>
          {s.message ? <Banner tone="warn">{s.message}</Banner> : null}
          <p className="hint"><b>{s.label}</b></p>
          {s.movable ? (
            <>
              <p className="hint">{t('arrival.bathNew')}</p>
              <div className="slots" role="group" aria-label={s.label}>
                {s.targets.map((target) => (
                  <button key={target.start} type="button" className={`slot${target.supplement > 0 ? ' evening' : ''}`} aria-pressed={picks[s.key] === target.start} onClick={() => onPick(s.key, target.start)}>
                    <b>{target.label}</b>
                    <span>{target.priceLabel}</span>
                  </button>
                ))}
              </div>
            </>
          ) : <Banner tone="bad">{s.reasonMessage}</Banner>}
        </section>
      ))}
    </>
  );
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
  const target = found.data && (found.data.targets || []).find((x) => x.start === pick);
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
    if (['SLOT_TAKEN', 'SLOT_UNAVAILABLE', 'SESSION_MOVE_LOCKED'].includes(err.code)) { setPick(null); setStep('pick'); found.reload(); onDone(); return; }
    if (err.code === 'SESSION_NOT_FOUND') { setChosen(null); setPick(null); setStep('pick'); onDone(); return; }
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
      date: chosen.date, start: chosen.start, to: target.start, ...(needsPay ? { payment } : {}), acceptedTotal: total, ...(acceptedTerms.length ? { acceptedTerms } : {}),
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
    targets: found.data.targets || [],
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
            {sessions.map((s) => <button key={`${s.date}${s.start}`} type="button" className="slot" onClick={() => { setChosen(s); setPick(null); setError(null); }}><b>{s.label}</b></button>)}
          </div>
        </>
      ) : null}
      {step === 'pick' && chosen ? (
        <>
          <p>{t('shift.intro')}</p>
          {found.error && !found.data ? <Banner tone="bad" role="alert">{messageOf(t, found.error)}</Banner> : null}
          {!found.data && !found.error ? <p className="hint">{t('common.loading')}</p> : null}
          <BathShiftPicker sessions={view} picks={picks} onPick={(key, start) => { setPick(start); setError(null); }} />
          {found.data && !found.data.movable ? <button type="button" className="btn text" onClick={() => setContacts(true)}>{t('arrival.callUs')}</button> : null}
          {why ? <p className="hint bad">{why}</p> : null}
          <button type="button" className="btn block" disabled={!target || busy || Boolean(why)} aria-busy={busy} onClick={() => (supplement > 0 || terms.length ? setStep('pay') : submit())}>
            {target && supplement > 0 ? t('shift.continue') : t('shift.confirm')}
          </button>
          {sessions.length > 1 ? <button type="button" className="btn ghost block" onClick={() => { setChosen(null); setPick(null); setError(null); }}>{t('arrival.back')}</button> : null}
        </>
      ) : null}
      {step === 'pay' && target ? (
        <>
          <div className="sum">
            <div><span>{t('shift.from')}</span><b>{chosen.label}</b></div>
            <div><span>{t('shift.to')}</span><b>{target.label}</b></div>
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
