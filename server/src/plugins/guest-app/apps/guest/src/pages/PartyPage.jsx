/**
 * « Voyageurs » — the party of the stay and the travellers added to it (specs/guest-app/guest-app-party-and-beds.md rules 1-10, §6): the counts of the reservation, steppers that start at
 * 0 and stop at the lodging's capacity, the server's quote of the whole stay (lines, total, the button's words). Above 0 € the addition is paid online, non-refundable: the server's
 * notice sits under the total and its box is ticked before the button works (rule 6). Every figure and sentence is the server's; the client holds the draft, the quote it was shown,
 * the tick and an Idempotency-Key. A card payment leaves for the payment page; a free addition lands on the home with its notice.
 */
import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import AppBar from '../components/AppBar';
import Banner from '../components/Banner';
import ErrorAlert from '../components/ErrorAlert';
import OverflowCard from '../components/OverflowCard';
import QuantityStepper from '../components/QuantityStepper';
import Skeleton from '../components/Skeleton';
import { newKey } from '../components/CartBody';
import { useSession } from '../hooks/useSession';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { useT } from '../i18n';

const ZERO = { adults: 0, teens: 0, children: 0, babies: 0 };
const total = (add) => Object.values(add).reduce((a, n) => a + n, 0);
const guests = (add) => add.adults + add.teens + add.children;

function PartyEditor({ data, reload }) {
  const t = useT();
  const navigate = useNavigate();
  const [add, setAdd] = useState(ZERO);
  const [quote, setQuote] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const attempt = useRef(null);
  const count = total(add);
  // Section D — the overflow lodging: its ceiling adds to the main lodging's room, and the switch is forced when the main lodging is exceeded.
  const annex = data.overflow && data.overflow.offered && data.overflow.free ? data.overflow : null;
  const [annexOn, setAnnexOn] = useState(false);
  const [annexPersons, setAnnexPersons] = useState(1);
  const annexRoom = annex ? Math.min(annex.maxGuests, 99) : 0;
  const forcedMin = annex && data.left.guests !== null ? Math.max(0, guests(add) - data.left.guests) : 0;
  const annexLocked = forcedMin > 0;
  const annexMax = annex ? Math.min(annexRoom, guests(add)) : 0;
  const overflowPersons = annex && guests(add) > 0 && (annexOn || annexLocked) ? Math.min(annexMax, Math.max(forcedMin, annexPersons, 1)) : 0;

  // The server quotes every draft: the answer shown is the one of the latest counts.
  useEffect(() => {
    setQuote(null);
    if (!count) return undefined;
    let alive = true;
    api.partyQuote(add, overflowPersons ? { overflowPersons } : {})
      .then((q) => { if (alive) { setQuote(q); setError(null); } })
      .catch((err) => { if (alive) { setError(err); if (err.code === 'PARTY_OVER_CAPACITY') reload(); } });
    return () => { alive = false; };
  }, [add, count, overflowPersons]); // eslint-disable-line react-hooks/exhaustive-deps

  const owed = Boolean(quote && !quote.free);
  const payable = !owed || (quote.canCard && accepted);

  const room = (group) => {
    const left = data.left[group];
    if (left === null) return 99;
    return Math.max(0, left + (group === 'babies' ? 0 : annexRoom) - (group === 'babies' ? add.babies : guests(add)));
  };
  const setKind = (kind, value) => { attempt.current = null; setAccepted(false); setAdd({ ...add, [kind]: value }); };
  const complete = data.capacity.state === 'complete';
  const kinds = data.kinds.filter((k) => (k.group === 'babies' ? data.left.babies > 0 || add.babies > 0 : !complete));
  const atCeiling = data.left.guests !== null && guests(add) >= data.left.guests && guests(add) > 0;

  const confirm = async () => {
    setBusy(true);
    setError(null);
    // The same ask sent again (a lost answer, a second tap) keeps its key; another draft or way is a new one.
    const signature = `${JSON.stringify(add)}|${overflowPersons}|${quote.totalCents}`;
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { signature, key: newKey() };
    try {
      const out = await api.addParty({ add, ...(overflowPersons ? { overflowPersons } : {}), quotedTotalCents: quote.totalCents, ...(owed ? { nonRefundableAccepted: true } : {}) }, { key: attempt.current.key });
      attempt.current = null;
      if (out.paymentUrl) { window.location.assign(out.paymentUrl); return; }
      navigate('/', { state: { partyNotice: out.notice } });
    } catch (err) {
      if (err.code !== 'NETWORK' && err.code !== 'ORDER_IN_PROGRESS') attempt.current = null;
      if (err.code === 'PARTY_QUOTE_STALE' && err.details && err.details.quote) { setQuote(err.details.quote); setAccepted(false); }
      if (err.code === 'PARTY_OVER_CAPACITY') reload();
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scroll enter withfoot">
      <AppBar title={t('party.title')} back="/" />
      <div className="pad">
        <section className="bedpanel" aria-label={t('party.yours')}>
          <em className="eb">{t('party.yours')}</em>
          <ul className="lines">
            {data.kinds.filter((k) => k.count > 0).map((k) => <li key={k.key}><span>{k.label}</span><b>{k.count}</b></li>)}
          </ul>
          {data.capacity.sentence ? <p className="hint">{data.capacity.sentence}</p> : null}
        </section>
        {data.offered ? (
          <section className="bedpanel" aria-label={t('party.add')}>
            <em className="eb">{t('party.add')}</em>
            {complete || data.capacity.state === 'babiesOnly' ? <p className="txt">{data.capacity.stateSentence}</p> : <p className="hint">{t('party.whole')}</p>}
            {kinds.map((k) => (
              <div key={k.key} className="cotrow">
                <span>{k.label}</span>
                <QuantityStepper small min={0} max={add[k.key] + room(k.group)} value={add[k.key]} label={k.label} onChange={(v) => setKind(k.key, v)} />
              </div>
            ))}
            {atCeiling && data.capacity.reachedSentence ? <p className="hint">{data.capacity.reachedSentence}</p> : null}
          </section>
        ) : <Banner tone="mut" icon="info">{t('party.notOffered')}</Banner>}
        {data.offered && data.overflow && data.overflow.offered && count > 0 ? (
          <OverflowCard
            overflow={data.overflow}
            on={annexOn}
            locked={annexLocked}
            lockedMax={data.left.guests === null ? null : data.kinds.filter((k) => k.group === 'guests').reduce((a, k) => a + k.count, 0) + data.left.guests}
            persons={overflowPersons || 1}
            minPersons={Math.max(1, forcedMin)}
            maxPersons={annexMax}
            onToggle={(next) => { attempt.current = null; setAccepted(false); setAnnexOn(next); }}
            onPersons={(n) => { attempt.current = null; setAccepted(false); setAnnexPersons(n); }}
          />
        ) : null}
        {error ? <ErrorAlert error={error} /> : null}
        {count && !quote && !error ? <Skeleton lines={3} label={t('common.loading')} /> : null}
        {quote ? (
          <section className="bedpanel" aria-label={t('party.price')}>
            <em className="eb">{t('party.price')}</em>
            <ul className="lines">
              {quote.lines.map((l) => <li key={l.label}><span>{l.label}</span><span>{l.amountLabel}</span></li>)}
              <li className="tot"><span>{t('cart.total')}</span><b>{quote.totalLabel}</b></li>
            </ul>
            <p className="hint">{t('party.priceHint')}</p>
            {owed ? (
              <>
                <p className="hint">{quote.nonRefundable.notice}</p>
                {quote.canCard ? (
                  <label className="termscheck">
                    <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
                    <span>{quote.nonRefundable.accept}</span>
                  </label>
                ) : <p className="hint bad">{t('party.cardOff')}</p>}
              </>
            ) : null}
          </section>
        ) : null}
      </div>
      {quote ? (
        <div className="bedfoot">
          <button type="button" className="btn block" disabled={busy || !payable} onClick={confirm}>{quote.free ? quote.buttons.none : quote.buttons.card}</button>
        </div>
      ) : null}
    </div>
  );
}

export default function PartyPage() {
  const t = useT();
  const { lang } = useSession();
  const load = useLoad(() => api.party(), [lang]);
  if (load.error && load.error.code === 'PARTY_STAY_ENDED') return <Navigate to="/" replace />;
  if (!load.data) {
    return (
      <div className="scroll enter">
        <AppBar title={t('party.title')} back="/" />
        <div className="pad">{load.error ? <ErrorAlert error={load.error} onRetry={load.reload} /> : <Skeleton lines={5} label={t('common.loading')} />}</div>
      </div>
    );
  }
  return <PartyEditor data={load.data} reload={load.reload} />;
}
