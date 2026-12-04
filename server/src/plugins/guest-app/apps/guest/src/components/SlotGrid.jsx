/**
 * SlotGrid — the bath's days and slots (§6.4, rules 28-31, 78, 84): a chip for every day of the stay (a day with nothing
 * bookable is greyed, its reason said, and cannot be picked), the bath's opening as a thin bar of the chosen day, then the slots of the chosen day, two columns, time range and price. Only bookable slots exist here
 * (`free`, `evening` with its gold dot; the rate's wording is the server's `priceLabel`); taken, past, heating and staff slots are never
 * drawn — the server does not even send them.
 *
 * Props: `days` ([{ date, label, available, reasonLabel, openingBands, own?, slots:[{ start, end, state, band, priceLabel }] }]), `day` (selected date),
 * `onDay(date)`, `selected` (Set of `date|start|end`), `onToggle(slot, date)`, `refusedKey` (optional `date|start|end` of a tap just
 * refused: that slot shakes, specs/guest-app/guest-app-bath-home-scheduling.md rule 11), `onOwn(own, day)` (optional: the guest's own session, below).
 * A day chip holding a selected slot carries a dot.
 *
 * specs/guest-app/guest-app-feedback-4-14.md rules 2-4 — `own` ([{ id, start, end, label, movable }]) is the guest's own sessions of the day, drawn first as a
 * full-width « Votre séance » card; a movable one with `onOwn` is a button « Déplacer », any other is drawn and inert. A day holding one says « Réservé »
 * under its date and stays pickable even with nothing left to book. The chosen `day` is shown as given, even when nothing is bookable (its reason is said).
 */
import { useLang, useT } from '../i18n';
import { clockLabel } from '../utils/format';

const toMinutes = (time) => { const [h, m] = String(time).split(':').map(Number); return h * 60 + m; };

export const slotKey = (date, slot) => `${date}|${slot.start}|${slot.end}`;

/** « sam. 7 nov. » → [« sam. », « 7 »]: the chip prints the weekday over the day's number. */
function dayParts(label) {
  const [weekday, number] = String(label).split(' ');
  return [weekday, number];
}

export default function SlotGrid({
  days, day, onDay, selected, onToggle, refusedKey = null, onOwn = null,
}) {
  const t = useT();
  const lang = useLang();
  const current = days.find((d) => d.date === day) || days.find((d) => d.available) || days[0];
  return (
    <>
      <div className="daysrow" role="group" aria-label={t('bath.day')}>
        {days.map((d) => {
          const [weekday, number] = dayParts(d.label);
          const holds = [...selected].some((key) => key.startsWith(`${d.date}|`));
          const booked = (d.own || []).length > 0;
          const pickable = d.available || booked;
          return (
            <button key={d.date} type="button" className={`day${holds ? ' has' : ''}`} disabled={!pickable} aria-pressed={current && current.date === d.date} aria-label={[pickable ? d.label : `${d.label} · ${d.reasonLabel}`, booked ? t('bath.booked') : null].filter(Boolean).join(' · ')} onClick={() => onDay(d.date)}>
              {weekday}<b>{number}</b>
              {booked ? <span className="bk">{t('bath.booked')}</span> : null}
            </button>
          );
        })}
      </div>
      {current && !current.available && current.reasonLabel ? <p className="hint">{current.reasonLabel}</p> : null}
      {current && current.openingBands ? (
        <div className="openbar" role="img" aria-label={current.openingBands.filter((b) => b.open).map((b) => `${b.from} – ${b.to}`).join(', ')}>
          {current.openingBands.map((b) => <span key={b.from} className={b.open ? 'on' : 'off'} style={{ flexGrow: Math.max(1, toMinutes(b.to) - toMinutes(b.from)) }} />)}
        </div>
      ) : null}
      {current ? (
        <div className="slots">
          {(current.own || []).map((own) => {
            const inner = <div><b>{clockLabel(own.start, lang)} – {clockLabel(own.end, lang)}</b><span>{own.label}</span></div>;
            return own.movable && onOwn
              ? <button key={own.id} type="button" className="slot own" onClick={() => onOwn(own, current)}>{inner}<span className="mv">{t('bath.move')}</span></button>
              : <div key={own.id} className="slot own">{inner}</div>;
          })}
          {current.slots.map((slot) => {
            const key = slotKey(current.date, slot);
            return (
              <button key={key} type="button" className={`slot ${slot.state}${refusedKey === key ? ' refused' : ''}`} aria-pressed={selected.has(key)} onClick={() => onToggle(slot, current.date)}>
                <b>{clockLabel(slot.start, lang)} – {clockLabel(slot.end, lang)}</b>
                <span>{slot.priceLabel}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
