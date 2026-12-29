/**
 * « Couchages » — who sleeps where (specs/guest-app/guest-app-party-and-beds.md rules 16-24, 27, §6): the plan of the lodging drawn floor by floor, a tap on a bed assigns it
 * (a double always holds 2, a bunk 1 up to its places — rules 17, 40), the extra beds appear only when the others no longer suffice, the cots go room by room, an optional message closes the page.
 * The tap cycle is a local draft that starts from the validated assignment (rule 28), with a counter of what is left to place; the server judges the validation, completes the draft
 * for the travellers missing and derives every count. « Plus de voyageurs que prévu ? » leads to « Voyageurs » and the draft is kept for the way back. After the freeze the page is read-only.
 * `BedPlanEditor` is also what the Studio's preview draws (rule 39), with inert saves and no `draftKey`.
 */
import { cloneElement, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import AppBar from '../components/AppBar';
import Banner from '../components/Banner';
import BedPlanFloor from '../components/BedPlanFloor';
import ErrorAlert from '../components/ErrorAlert';
import QuantityStepper from '../components/QuantityStepper';
import Segmented from '../components/Segmented';
import Skeleton from '../components/Skeleton';
import { useSession } from '../hooks/useSession';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { useT } from '../i18n';

const sum = (record) => Object.values(record).reduce((a, n) => a + n, 0);

// The draft survives the detour through « Voyageurs » (rule 18bis): read once on the way back, never kept past it.
const DRAFT = 'guestflow-beds-draft';
function takeDraft(key) {
  if (!key) return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Rule 19 — whether the travellers still to place outnumber the places of the regular beds entirely free. */
function appointNeeded(beds, occ, travellers) {
  const free = beds.filter((b) => !b.extra && !occ[b.id]).reduce((a, b) => a + b.places, 0);
  return travellers - sum(occ) > free;
}

function Done({ done, message, onEdit }) {
  const t = useT();
  return (
    <section className="bedpanel bedsdone" aria-label={t('beds.done.eyebrow')}>
      <em className="eb">{t('beds.done.eyebrow')}</em>
      <p className="txt">{done.notice}</p>
      <ul className="lines">
        {done.lines.map((line) => <li key={line.roomId}><span>{line.room}</span><b>{line.text}</b></li>)}
      </ul>
      {message ? <p className="hint">{t('beds.done.message', { message })}</p> : null}
      <p className="hint">{done.hint}</p>
      <button type="button" className="btn ghost" onClick={onEdit}>{t('beds.done.edit')}</button>
    </section>
  );
}

/** The page itself, mounted once the plan is read: its draft starts from what the guest already validated, and a reload (the language) never throws the taps away. */
export function BedPlanEditor({
  data, reload, restart, save = api.saveBeds, suggestFn = api.suggestBeds, draftKey = DRAFT, tabs = null, startFloor = 0, onMoreTravellers,
}) {
  const t = useT();
  const navigate = useNavigate();
  const [kept] = useState(() => takeDraft(draftKey));
  const [occ, setOcc] = useState(kept ? kept.occ : (data.assignment ? data.assignment.beds : {}));
  const [cots, setCots] = useState(kept ? kept.cots : (data.assignment ? data.assignment.cots : {}));
  const [message, setMessage] = useState(kept ? kept.message : (data.assignment ? data.assignment.message : ''));
  const [floor, setFloor] = useState(startFloor);
  const [refusal, setRefusal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const beds = data.floors.flatMap((f) => f.rooms.flatMap((r) => r.beds.map((b) => ({ ...b, roomId: r.id }))));
  const rooms = data.floors.flatMap((f) => f.rooms);
  const placed = sum(occ);
  const missing = data.travellers - placed;
  const cotsPlaced = sum(cots);
  const cotsMissing = data.cotsToPlace - cotsPlaced;
  const showExtra = appointNeeded(beds, occ, data.travellers);
  const locked = data.frozen;
  const countOn = (f) => f.rooms.reduce((a, r) => a + r.beds.reduce((x, b) => x + (occ[b.id] || 0), 0), 0);
  const extraRooms = [...new Set(rooms.filter((r) => r.beds.some((b) => b.extra)).map((r) => r.name))].join(', ');

  const tap = (id) => {
    const bed = beds.find((b) => b.id === id);
    const current = occ[id] || 0;
    setRefusal(null);
    if (current) {
      // A bunk loses one person per tap, anything else is freed.
      if (bed.type.startsWith('bunk') && current > 1) setOcc({ ...occ, [id]: current - 1 });
      else setOcc(Object.fromEntries(Object.entries(occ).filter(([key]) => key !== id)));
    } else if (missing <= 0) setRefusal(t('beds.allPlaced'));
    else if (bed.type === 'double' && missing < 2 && !data.doubleHoldsOne) setRefusal(t('beds.doubleNeedsTwo'));
    else setOcc({ ...occ, [id]: Math.min(bed.places, missing) });
  };
  const moreTravellers = () => {
    try { window.sessionStorage.setItem(draftKey, JSON.stringify({ occ, cots, message })); } catch { /* the draft is a courtesy */ }
    navigate('/voyageurs');
  };
  const setCot = (roomId, n) => setCots(Object.fromEntries(Object.entries({ ...cots, [roomId]: n }).filter(([, v]) => v > 0)));
  // The server completes the draft for the travellers still missing: what is placed stays, only the free beds are filled (rules 22, 28).
  const suggest = async () => {
    setRefusal(null);
    setError(null);
    try {
      const out = await suggestFn({ beds: occ, cots });
      setOcc(out.beds);
      setCots(out.cots);
    } catch (err) {
      setError(err);
    }
  };
  const moreButton = <button type="button" className="btn ghost bedmore" onClick={onMoreTravellers || moreTravellers}>{t('beds.more')}</button>;

  const validate = async () => {
    setSaving(true);
    setError(null);
    try {
      setDone(await save({ beds: occ, cots, message: message.trim() }));
      reload();
    } catch (err) {
      setError(err);
      if (['BEDS_PLAN_CHANGED', 'BEDS_FROZEN'].includes(err.code)) restart();
    }
    setSaving(false);
  };

  const floorTabs = data.floors.length > 1 ? (
    <Segmented
      label={t('beds.floors')}
      value={floor}
      onChange={setFloor}
      options={data.floors.map((f, i) => ({ value: i, label: `${f.name}${countOn(f) ? ` · ${countOn(f)}` : ''}` }))}
    />
  ) : null;
  const hasBunk = beds.some((b) => b.type.startsWith('bunk'));
  const cotRooms = rooms.filter((r) => r.cots > 0);

  if (done) {
    return (
      <div className="scroll enter">
        <AppBar title={t('beds.title')} back={() => setDone(null)} />
        <div className="pad"><Done done={done} message={message.trim()} onEdit={() => setDone(null)} /></div>
      </div>
    );
  }

  return (
    <div className="scroll enter withfoot">
      <AppBar title={t('beds.title')} back="/" />
      <div className="pad">
        {tabs}
        {locked ? <Banner tone="warn" icon="lock">{data.frozenSentence}</Banner> : null}
        {data.planChanged && !locked ? <Banner tone="warn">{t('beds.planChanged')}</Banner> : null}
        {!locked ? (
          <>
            <span className={`bedcount${missing > 0 || cotsMissing > 0 ? '' : ' done'}`} role="status">
              {missing > 0 || cotsMissing > 0
                ? t('beds.todo', { parts: [missing > 0 ? t('beds.todo.travellers', { n: missing }) : '', cotsMissing > 0 ? t('beds.todo.cots', { n: cotsMissing }) : ''].filter(Boolean).join(' · ') })
                : t('beds.allDone')}
            </span>
            <p className="hint" style={{ margin: 0 }}>{t('beds.help')}</p>
          </>
        ) : null}
        {refusal ? <Banner tone="warn" role="status">{refusal}<br />{moreButton}</Banner> : null}
        {error ? <ErrorAlert error={error} /> : null}
        {floorTabs}
        <BedPlanFloor floor={data.floors[Math.min(floor, data.floors.length - 1)]} occ={occ} cots={cots} showExtra={showExtra} locked={locked} onTap={tap} />
        <div className="bedlegend" aria-hidden="true">
          <span><i />{t('beds.legend.bed')}</span><span><i className="x" />{t('beds.legend.extra')}</span><span><i className="dot" />{t('beds.legend.person')}</span>
        </div>
        {hasBunk ? <p className="hint" style={{ margin: 0 }}>{t('beds.bunkNote')}</p> : null}
        {showExtra && !locked ? <Banner tone="warn" icon="info">{t('beds.appoint', { rooms: extraRooms })}</Banner> : null}
        {data.cotsToPlace > 0 && cotRooms.length ? (
          <section className="bedpanel bedcots" aria-label={t('beds.cots.title')}>
            <em className="eb">{t('beds.cots.title')}</em>
            <p className="txt">{t('beds.cots.text', { n: data.cotsToPlace })}</p>
            {cotRooms.map((room) => {
              const n = cots[room.id] || 0;
              return (
                <div key={room.id} className="cotrow">
                  <span>{room.name} <small>{t('beds.cots.max', { n: room.cots })}</small></span>
                  <QuantityStepper small min={0} max={locked ? n : Math.min(room.cots, n + cotsMissing)} value={n} label={room.name} onChange={(v) => setCot(room.id, v)} />
                </div>
              );
            })}
          </section>
        ) : null}
        {data.cotsSurplusSentence ? <p className="hint" style={{ margin: 0 }}>{data.cotsSurplusSentence}</p> : null}
        {data.babies > data.babyBeds ? <p className="hint" style={{ margin: 0 }}>{t('beds.cots.offer')}</p> : null}
        {locked ? (
          data.assignment && data.assignment.message ? <section className="bedpanel"><em className="eb">{t('beds.yourMessage')}</em><p className="txt">{data.assignment.message}</p></section> : null
        ) : (
          <>
            <button type="button" className="btn ghost" onClick={suggest}>{t('beds.suggest')}</button>
            {moreButton}
            <section className="bedpanel">
              <label htmlFor="beds-message" className="eb">{t('beds.message.label')}</label>
              <textarea id="beds-message" className="bedmsg" rows={3} maxLength={500} value={message} placeholder={t('beds.message.placeholder')} onChange={(e) => setMessage(e.target.value)} />
            </section>
          </>
        )}
      </div>
      {locked ? null : (
        <div className="bedfoot">
          {missing === 0 && cotsMissing > 0 ? <Banner tone="warn">{t('beds.cots.pick', { n: cotsMissing })}</Banner> : null}
          <div className="prog"><span>{t('beds.progress', { n: placed, total: data.travellers })}</span><span>{missing > 0 ? t('beds.progressLeft', { n: missing }) : '✓'}</span></div>
          <div className="meter" role="presentation"><i style={{ width: `${data.travellers ? Math.min(100, (placed / data.travellers) * 100) : 0}%` }} /></div>
          <button type="button" className="btn block" disabled={missing !== 0 || cotsMissing !== 0 || saving} onClick={validate}>{saving ? t('beds.validating') : t('beds.validate')}</button>
        </div>
      )}
    </div>
  );
}

/** Rule 37 — the overflow lodging's own plan is an extra tab; both editors stay mounted so a draft survives a change of tab. No linked stay: the main page alone. */
function OverflowTabs({ main }) {
  const t = useT();
  const { lang } = useSession();
  const annex = useLoad(() => api.bedsOverflow(), [lang]);
  const [tab, setTab] = useState('main');
  // The tree keeps one shape whether the overflow lodging is read yet or not: the main editor is never remounted, its taps and draft stay.
  const tabs = annex.data && (
    <Segmented
      label={t('beds.tabsLabel')}
      value={tab}
      onChange={setTab}
      options={[{ value: 'main', label: t('beds.tabMain') }, { value: 'annex', label: annex.data.name }]}
    />
  );
  return (
    <>
      <div hidden={tab !== 'main'}>{cloneElement(main, { tabs })}</div>
      {annex.data ? (
        <div hidden={tab !== 'annex'}>
          <BedPlanEditor key="annex" data={annex.data} reload={annex.reload} restart={annex.reload} save={api.saveBedsOverflow} suggestFn={api.suggestBedsOverflow} draftKey={`${DRAFT}-annex`} tabs={tabs} />
        </div>
      ) : null}
    </>
  );
}

export default function BedPlanPage() {
  const t = useT();
  const { lang } = useSession();
  const load = useLoad(() => api.beds(), [lang]);
  // A plan that moved or closed under the guest is read again and the draft restarts from it.
  const [round, setRound] = useState(0);
  if (load.error && load.error.code === 'BEDS_NOT_OFFERED') return <Navigate to="/" replace />;
  if (!load.data) {
    return (
      <div className="scroll enter">
        <AppBar title={t('beds.title')} back="/" />
        <div className="pad">{load.error ? <ErrorAlert error={load.error} onRetry={load.reload} /> : <Skeleton lines={5} label={t('common.loading')} />}</div>
      </div>
    );
  }
  return (
    <OverflowTabs main={<BedPlanEditor key={round} data={load.data} reload={load.reload} restart={async () => { await load.reload(); setRound((n) => n + 1); }} />} />
  );
}
