/**
 * HourPicker — an unfolding hour field (specs/guest-app/guest-app-early-late-booking.md rule 6). A field shows the chosen hour and its price; a tap unfolds a list under it,
 * one row per hour (the hour on the left, « Incluse » or « + 145,00 € » on the right, a check on the chosen one); choosing folds it back. Listbox semantics, keyboard:
 * Up/Down move, Home/End jump, Enter or Space choose, Escape folds. Controlled: the page keeps one list open at a time (`open`, `onOpenChange`).
 * Every hour and every price word is the server's.
 *
 * Props: `label`, `times` (`[{ time, label, priceLabel, included }]`), `value` (the chosen `HH:MM`), `onChange(time)`, `open`, `onOpenChange(bool)`,
 *        `locked` (a sentence replacing the field), `bound` (the sentence under it), `closedNotice`, `disabled`.
 */
import { useEffect, useRef } from 'react';

export default function HourPicker({
  label, times, value, onChange, open, onOpenChange, locked = null, bound = null, closedNotice = null, disabled = false,
}) {
  const list = useRef(null);
  const chosen = times.find((e) => e.time === value) || null;
  const single = times.length < 2;
  useEffect(() => {
    if (!open || !list.current) return;
    const target = list.current.querySelector('[aria-selected="true"]') || list.current.querySelector('[role="option"]');
    if (target) target.focus();
  }, [open]);

  const move = (event, step) => {
    const options = [...list.current.querySelectorAll('[role="option"]')];
    const at = options.indexOf(document.activeElement);
    const next = step === 'first' ? 0 : step === 'last' ? options.length - 1 : Math.min(options.length - 1, Math.max(0, at + step));
    event.preventDefault();
    if (options[next]) options[next].focus();
  };
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') move(event, 1);
    else if (event.key === 'ArrowUp') move(event, -1);
    else if (event.key === 'Home') move(event, 'first');
    else if (event.key === 'End') move(event, 'last');
    else if (event.key === 'Escape') { event.preventDefault(); onOpenChange(false); }
  };
  const priceClass = (e) => (e.included ? 'inc' : 'pay');

  return (
    <div className="hp">
      <em>{label}</em>
      {locked ? <p className="lk">{locked}</p> : (
        <>
          <button type="button" className="hf" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label} : ${chosen ? chosen.label : ''}`} disabled={disabled || single} onClick={() => onOpenChange(!open)}>
            <b>{chosen ? chosen.label : '–'}</b>
            {chosen && chosen.priceLabel ? <span className={`pr ${priceClass(chosen)}`}>{chosen.priceLabel}</span> : null}
            {single ? null : <span className="cv" aria-hidden="true" />}
          </button>
          {open ? (
            <ul className="hl" role="listbox" aria-label={label} ref={list} onKeyDown={onKeyDown}>
              {times.map((e) => (
                <li key={e.time}>
                  <button type="button" role="option" aria-selected={e.time === value} onClick={() => { onChange(e.time); onOpenChange(false); }}>
                    <span className="ck" aria-hidden="true">{e.time === value ? '✓' : ''}</span>
                    <span className="t">{e.label}</span>
                    {e.priceLabel ? <span className={`pr ${priceClass(e)}`}>{e.priceLabel}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      {bound ? <p className="hint">{bound}</p> : null}
      {closedNotice ? <p className="hint">{closedNotice}</p> : null}
    </div>
  );
}
