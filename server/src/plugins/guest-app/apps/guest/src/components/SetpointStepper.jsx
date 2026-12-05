/**
 * SetpointStepper — a bounded quantity with a step: − / value / +, or a tap on the value to type it
 * (specs/guest-app/guest-app-heating-control.md rule 8). The three refusals are shown on the field and nothing is sent;
 * the server applies the same ones. `onChange(value)` fires once, `delay` ms after the last press (rule 9) — or at once
 * when the stepper goes away with a value still waiting (rule 20). `onWaiting(bool)` says whether a value is waiting.
 *
 * Props: `value`, `min`, `max`, `step`, `unit`, `disabled`, `delay` (default 1000), `onChange`, `onWaiting`, `texts`
 * (`{ minus, plus, edit, field, notNumber, outOfRange, offStep }`, already in the guest's language).
 */
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { useLang } from '../i18n';

export default function SetpointStepper({
  value, min, max, step, unit = '°C', disabled = false, delay = 1000, onChange, onWaiting, texts,
}) {
  const lang = useLang();
  const [draft, setDraft] = useState(value);
  const [typing, setTyping] = useState(null);
  const [refusal, setRefusal] = useState('');
  const timer = useRef(null);
  const waiting = useRef(null);
  const latest = useRef({});
  latest.current = { value, onChange, onWaiting };
  const show = (v) => new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v);

  const flush = () => {
    clearTimeout(timer.current);
    const v = waiting.current;
    waiting.current = null;
    if (v === null) return;
    latest.current.onWaiting?.(false);
    if (v !== latest.current.value) latest.current.onChange(v);
  };

  // The house's own value comes back: it replaces a draft nobody is still sending.
  useEffect(() => { if (waiting.current === null) setDraft(value); }, [value]);
  // Rule 20 — leaving the page (or hiding the card) sends what is still waiting.
  useEffect(() => flush, []); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (v) => {
    setDraft(v);
    waiting.current = v;
    onWaiting?.(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, delay);
  };
  const press = (direction) => send(Math.min(max, Math.max(min, draft + direction * step)));

  const commit = (raw) => {
    const text = raw.trim().replace(',', '.');
    const v = Number(text);
    let error = '';
    if (text === '' || !Number.isFinite(v)) error = texts.notNumber;
    else if (v < min || v > max) error = texts.outOfRange;
    else if (Math.round(v / step) * step !== v) error = texts.offStep;
    setRefusal(error);
    if (error) return false;
    setTyping(null);
    send(v);
    return true;
  };

  return (
    <div className="setpoint-stepper">
      <div className="stp">
        <button type="button" aria-label={texts.minus} disabled={disabled || draft <= min} onClick={() => press(-1)}><Icon name="minus" /></button>
        {typing === null ? (
          <button type="button" className="val" aria-label={`${texts.edit} ${show(draft)}`} disabled={disabled} onClick={() => { setRefusal(''); setTyping(show(draft)); }}>
            {show(draft)}<i>{unit}</i>
          </button>
        ) : (
          <input
            className="vin"
            inputMode="decimal"
            aria-label={texts.field}
            aria-invalid={refusal ? 'true' : undefined}
            value={typing}
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            onFocus={(e) => e.target.select()}
            onChange={(e) => setTyping(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit(typing);
              if (e.key === 'Escape') { setTyping(null); setRefusal(''); }
            }}
            onBlur={() => { if (typing !== null) commit(typing); }}
          />
        )}
        <button type="button" aria-label={texts.plus} disabled={disabled || draft >= max} onClick={() => press(1)}><Icon name="plus" /></button>
      </div>
      <p className={`stp-msg${refusal ? ' err' : ''}`} role="status">{refusal}</p>
    </div>
  );
}
