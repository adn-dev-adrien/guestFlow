/**
 * ArrivalTimeSheet — « Vos horaires »: the guest says or changes the arrival and the departure hour (specs/guest-app/guest-app-early-late-booking.md rules 6-16, §6;
 * guest-app-arrival-time.md rules 32-40 for the bath). On `BottomSheet`: two `HourPicker`s (the arrival one gone when the server sends none), the server's quote under them
 * at once on each change (one line per paying hour, the total), the footnote, then — each only when the server's quote asks for it — the bath placed before the
 * arrival (`BathShiftPicker`), and the payment step (the lines, the total, the refund sentence, `PaymentChoice` with the card first, the terms when owed), with a way back. Nothing is computed here: the hours, the amounts, the refusals and their words are the server's.
 *
 * Refusals: PRICE_CHANGED asks the quote again and shows the new amount to accept; CURRENT_CHANGED (the fiche's hour moved since the list was read) reads the list again; TIME_UNAVAILABLE / SLOT_TAKEN reload what was listed and drop a stale choice; ARRIVAL_DONE closes the
 * sheet and reads `/me` again; the others say why, with the lodging's contacts. A double tap sends once (one Idempotency-Key per request body).
 *
 * Props: `open`, `onClose`, `onDone()` (the hour changed or the arrival is done: `/me` is read again).
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import BottomSheet from './BottomSheet';
import Banner from './Banner';
import PaymentChoice from './PaymentChoice';
import HourPicker from './HourPicker';
import TermsAcceptance from './TermsAcceptance';
import LodgingContacts from './LodgingContacts';
import CallUsButton from './CallUsButton';
import { BathShiftPicker, targetOf } from './BathShiftSheet';
import { newKey } from './CartBody';
import { useToast } from './Toast';
import { useLoad } from '../hooks/useLoad';
import { useOnline } from '../hooks/useOnline';
import { api } from '../services/api';
import { useT } from '../i18n';

const messageOf = (t, err) => (err.code === 'NETWORK' ? t('err.network') : err.status === 429 ? t('err.429') : (err.message || t(`err.${err.code}`)));
const keyOf = (s) => `${s.resourceId}|${s.date}|${s.start}`;
const needsStep = (q) => q.total > 0 || (q.termsRequired || []).length > 0;

function ArrivalFlow({ onClose, onDone }) {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const online = useOnline();
  const listing = useLoad(() => api.arrivalTime(), []);
  const [arrivalPicked, setArrivalPicked] = useState(undefined);
  const [departurePicked, setDeparturePicked] = useState(undefined);
  const [openPicker, setOpenPicker] = useState(null);
  const [live, setLive] = useState(null);
  const liveCall = useRef(0);
  const [step, setStep] = useState('times');
  const [quote, setQuote] = useState(null);
  const [picks, setPicks] = useState({});
  const [payment, setPayment] = useState('card');
  const [ticked, setTicked] = useState(() => new Set());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [contacts, setContacts] = useState(false);
  const attempt = useRef(null);
  const inflight = useRef(false);

  const data = listing.data;
  const arrival = (data && data.arrival) || null;
  const departure = (data && data.departure) || null;
  // The hours the stay already has are the first choices, so confirming them is one tap; a choice the list no longer holds is dropped.
  const chosenOf = (part, picked) => {
    if (!part) return null;
    const wanted = picked === undefined ? part.current : picked;
    return part.times.some((e) => e.time === wanted) ? wanted : null;
  };
  const arrivalPick = chosenOf(arrival, arrivalPicked);
  const departurePick = chosenOf(departure, departurePicked);
  const hoursBody = () => ({
    ...(arrival ? { time: arrivalPick } : {}),
    ...(departure ? { checkOutTime: departurePick } : {}),
  });
  const changed = (arrival && arrivalPick !== arrival.current) || (departure && departurePick !== departure.current);
  const ready = (!arrival || arrivalPick) && (!departure || departurePick);

  // Rule 10 — the server's quote, at once on each change; an answer that arrives after a newer request is dropped.
  useEffect(() => {
    if (!data || !ready || !changed) { setLive(null); return undefined; }
    liveCall.current += 1;
    const mine = liveCall.current;
    api.quoteArrival(hoursBody()).then((q) => { if (liveCall.current === mine) { setLive(q); setError(null); } })
      .catch((err) => { if (liveCall.current === mine) { setLive(null); if (err.code === 'TIME_UNAVAILABLE') { setArrivalPicked(undefined); setDeparturePicked(undefined); listing.reload(); } else setError(err); } });
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, arrivalPick, departurePick]);

  const termsRequired = (quote && quote.termsRequired) || [];
  const termsOpen = termsRequired.some((r) => !ticked.has(r.versionId));
  const toggleTerms = (versionId) => setTicked((prev) => {
    const next = new Set(prev);
    if (next.has(versionId)) next.delete(versionId); else next.add(versionId);
    return next;
  });
  const movable = quote && quote.bath ? quote.bath.sessions.filter((s) => s.movable) : [];
  const sessions = quote && quote.bath ? quote.bath.sessions.map((s) => ({ ...s, key: keyOf(s) })) : [];
  const shiftsOf = (chosen) => sessions.filter((s) => chosen[s.key]).map((s) => ({
    resourceId: s.resourceId, date: s.date, start: s.start, to: chosen[s.key].start, ...(chosen[s.key].date !== s.date ? { toDate: chosen[s.key].date } : {}),
  }));

  const run = async (work) => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError(null);
    let leaving = false;
    try {
      leaving = await work();
    } catch (err) {
      await refuse(err);
    } finally {
      if (!leaving) { inflight.current = false; setBusy(false); }
    }
  };

  /** What each refusal asks the sheet to do (the codes never move: the server's tests pin them). */
  async function refuse(err) {
    setError(err);
    const { code } = err;
    if (code === 'ARRIVAL_DONE') { toast(messageOf(t, err)); onDone(); onClose(); return; }
    if (code === 'ARRIVAL_CLOSED') { setContacts(true); onDone(); return; }
    // The price moved: the quote is asked again, so the amount, the card and the note are the server's of now, not the old ones with a new figure.
    if (code === 'PRICE_CHANGED' && quote) {
      try {
        const shifts = shiftsOf(picks);
        const fresh = await api.quoteArrival({ ...hoursBody(), ...(shifts.length ? { bathShifts: shifts } : {}) });
        setQuote(fresh);
        setPayment((current) => (current === 'card' && !fresh.canCard ? 'note' : current));
        setError({ message: t('arrival.priceChanged', { total: fresh.totalLabel }) });
        setStep('pay');
      } catch (again) {
        setError(again);
      }
      return;
    }
    // Someone moved the hour on the fiche since the sheet read it: the hours are read again, the choice starts from the new one.
    if (code === 'CURRENT_CHANGED') {
      setArrivalPicked(undefined); setDeparturePicked(undefined); setStep('times'); setQuote(null); setPicks({});
      listing.reload();
      setError({ message: messageOf(t, err) });
      return;
    }
    if (code === 'TIME_UNAVAILABLE' || code === 'DEPARTURE_CLOSED' || code === 'FULL_NIGHT_LOCKED') { setArrivalPicked(undefined); setDeparturePicked(undefined); setStep('times'); setQuote(null); listing.reload(); return; }
    if (code === 'SLOT_TAKEN' || code === 'SLOT_UNAVAILABLE' || code === 'SESSION_MOVE_LOCKED') {
      setPicks({});
      try { setQuote(await api.quoteArrival(hoursBody())); setStep('bath'); } catch { setArrivalPicked(undefined); setStep('times'); listing.reload(); }
      return;
    }
    if (code === 'TERMS_NOT_ACCEPTED' || code === 'TERMS_OUTDATED') {
      try { setQuote(await api.quoteArrival({ ...hoursBody(), ...(shiftsOf(picks).length ? { bathShifts: shiftsOf(picks) } : {}) })); setTicked(new Set()); setStep('pay'); } catch { /* the error stays shown */ }
      return;
    }
    if (code === 'CARD_UNAVAILABLE') { setQuote((q) => (q ? { ...q, canCard: false } : q)); setPayment('note'); return; }
    if (!['NETWORK', 'RATE_LIMITED'].includes(code) && err.status !== 429) setContacts(true);
  }

  const save = async (q, chosen) => {
    const shifts = shiftsOf(chosen);
    const acceptedTerms = (q.termsRequired || []).map(({ activity, versionId }) => ({ activity, versionId }));
    const body = {
      ...hoursBody(),
      expectedCurrent: { ...(arrival ? { time: arrival.current } : {}), ...(departure ? { checkOutTime: departure.current } : {}) },
      ...(shifts.length ? { bathShifts: shifts } : {}),
      payment: q.total > 0 ? payment : 'none',
      acceptedTotal: q.total,
      ...(acceptedTerms.length ? { acceptedTerms } : {}),
    };
    const signature = JSON.stringify(body);
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { signature, key: newKey() };
    try {
      const out = await api.saveArrival(body, { key: attempt.current.key });
      attempt.current = null;
      if (out.paymentUrl) { window.location.assign(out.paymentUrl); return true; }
      await onDone();
      if (out.orderId) { navigate(`/commandes/${out.orderId}?confirmation=1`); return true; }
      toast([t('hours.saved'), ...(out.notes || [])].join(' '));
      onClose();
      return true;
    } catch (err) {
      if (err.code !== 'NETWORK' && err.code !== 'ORDER_IN_PROGRESS') attempt.current = null;
      throw err;
    }
  };

  const advance = (q, chosen) => {
    setQuote(q);
    if (step === 'times' && q.bath && q.bath.sessions.length) { setPicks({}); setStep('bath'); return false; }
    if (needsStep(q)) { setPayment(q.canCard ? 'card' : 'note'); setTicked(new Set()); setStep('pay'); return false; }
    return save(q, chosen);
  };

  const onContinue = () => run(async () => advance(await api.quoteArrival(hoursBody()), {}));
  const onBathConfirm = () => run(async () => {
    const shifts = shiftsOf(picks);
    const q = await api.quoteArrival({ ...hoursBody(), ...(shifts.length ? { bathShifts: shifts } : {}) });
    setQuote(q);
    if (needsStep(q)) { setPayment(q.canCard ? 'card' : 'note'); setTicked(new Set()); setStep('pay'); return false; }
    return save(q, picks);
  });
  const onAccept = () => run(() => save(quote, picks));

  const why = !online ? t('net.needed') : '';
  const back = () => { setStep(step === 'pay' && quote && quote.bath && quote.bath.sessions.length ? 'bath' : 'times'); setError(null); };

  const header = <h3>{step === 'pay' && quote && quote.total > 0 ? t('hours.payTitle') : step === 'bath' ? t('arrival.bathTitle') : t('hours.title')}</h3>;
  const errorBanner = error ? <Banner tone="bad" role="alert">{error.message && !error.code ? error.message : messageOf(t, error)}</Banner> : null;
  const contactBlock = contacts ? <LodgingContacts /> : null;
  const total = live && live.total > 0 ? live.totalLabel : null;

  if (step === 'times') {
    return (
      <>
        {header}
        {listing.error && !data ? <Banner tone="bad" role="alert">{messageOf(t, listing.error)}</Banner> : null}
        {!data && !listing.error ? <p className="hint">{t('common.loading')}</p> : null}
        {listing.error && !data ? <button type="button" className="btn ghost" onClick={listing.reload}>{t('common.retry')}</button> : null}
        {data ? (
          <>
            {arrival ? (
              <HourPicker
                label={t('hours.arrival')}
                times={arrival.times}
                value={arrivalPick}
                onChange={(time) => { setArrivalPicked(time); setError(null); }}
                open={openPicker === 'arrival'}
                onOpenChange={(open) => setOpenPicker(open ? 'arrival' : null)}
                locked={arrival.locked}
                bound={arrival.bound}
              />
            ) : null}
            {departure ? (
              <HourPicker
                label={t('hours.departure')}
                times={departure.times}
                value={departurePick}
                onChange={(time) => { setDeparturePicked(time); setError(null); }}
                open={openPicker === 'departure'}
                onOpenChange={(open) => setOpenPicker(open ? 'departure' : null)}
                locked={departure.locked}
                bound={departure.bound}
                closedNotice={departure.closedNotice}
              />
            ) : null}
            {live && live.lines.length ? (
              <div className="sum" aria-live="polite">
                {live.lines.map((line) => <div key={line.key}><span>{line.label}</span><b>{line.amountLabel}</b></div>)}
                <div><span>{t('hours.total')}</span><b>{live.totalLabel}</b></div>
              </div>
            ) : null}
            {live && live.refundLabel ? <p className="hint" role="status">{t('hours.refunded', { amount: live.refundLabel })}</p> : null}
            {live && live.takenOffLabel ? <p className="hint" role="status">{t('hours.takenOff', { amount: live.takenOffLabel })}</p> : null}
            <p className="hfoot">{data.footnote}</p>
          </>
        ) : null}
        {errorBanner}
        {contactBlock}
        {why ? <p className="hint bad">{why}</p> : null}
        <button type="button" className="btn block" disabled={!ready || (!changed && data && data.answered) || busy || Boolean(why)} aria-busy={busy} onClick={onContinue}>
          {total ? t('hours.book', { total }) : t('hours.save')}
        </button>
      </>
    );
  }

  if (step === 'bath' && quote) {
    return (
      <>
        {header}
        <BathShiftPicker sessions={sessions} picks={picks} onPick={(key, slot) => { setPicks((p) => ({ ...p, [key]: slot })); setError(null); }} />
        {errorBanner}
        {movable.length < sessions.length ? <CallUsButton onClick={() => setContacts(true)} /> : null}
        {contactBlock}
        {why ? <p className="hint bad">{why}</p> : null}
        <button type="button" className="btn block" disabled={busy || Boolean(why) || movable.some((s) => !picks[keyOf(s)])} aria-busy={busy} onClick={onBathConfirm}>
          {movable.length ? t('arrival.bathBoth') : t('arrival.bathKeep', { time: quote.timeLabel })}
        </button>
        <button type="button" className="btn ghost block" onClick={back}>{t('arrival.back')}</button>
      </>
    );
  }

  if (step === 'pay' && quote) {
    const owes = quote.total > 0;
    const moved = sessions.filter((s) => picks[s.key]).map((s) => ({ key: s.key, label: s.label, to: [picks[s.key].date !== s.date ? ((s.days || []).find((d) => d.date === picks[s.key].date) || {}).label : null, (targetOf(s, picks[s.key]) || {}).label].filter(Boolean).join(', ') }));
    return (
      <>
        {header}
        {quote.refundNotice && owes ? <Banner tone="warn">{quote.refundNotice}</Banner> : null}
        {quote.bathNotice ? <p className="hint" role="status">{quote.bathNotice}</p> : null}
        <div className="sum">
          {(quote.lines || []).map((line) => <div key={line.key}><span>{line.label}</span><b>{line.amountLabel}</b></div>)}
          {moved.map((m) => <div key={m.key}><span>{m.label}</span><b>{m.to}</b></div>)}
          {owes ? <div><span>{t('hours.total')}</span><b>{quote.totalLabel}</b></div> : null}
        </div>
        {owes ? <PaymentChoice canNote={Boolean(quote.canNote)} canCard={Boolean(quote.canCard)} noteLabel={quote.noteLabel} value={payment} onChange={setPayment} /> : null}
        <TermsAcceptance required={termsRequired} checked={ticked} onToggle={toggleTerms} />
        {errorBanner}
        {contactBlock}
        {why ? <p className="hint bad">{why}</p> : null}
        <button type="button" className="btn block" disabled={busy || Boolean(why) || termsOpen || (owes && !quote.canCard && !quote.canNote)} aria-busy={busy} onClick={onAccept}>
          {owes ? (payment === 'card' ? t('arrival.acceptPay', { total: quote.totalLabel }) : t('arrival.acceptNote', { total: quote.totalLabel })) : t('hours.save')}
        </button>
        <button type="button" className="btn ghost block" onClick={back}>{t('arrival.back')}</button>
      </>
    );
  }
  return header;
}

export default function ArrivalTimeSheet({ open, onClose, onDone }) {
  const t = useT();
  return (
    <BottomSheet open={open} onClose={onClose} label={t('hours.title')}>
      {open ? <ArrivalFlow onClose={onClose} onDone={onDone} /> : null}
    </BottomSheet>
  );
}
