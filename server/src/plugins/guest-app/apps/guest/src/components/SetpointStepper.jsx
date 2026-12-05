/**
 * SetpointStepper — a bounded quantity with a step: − / value / +, or a tap on the value to type it
 * (specs/guest-app/guest-app-heating-control.md rule 8). The three refusals are shown on the field and nothing is sent;
 * the server applies the same ones. `onChange(value)` fires once, `delay` ms after the last press (rule 9).
 *
 * Props: `value`, `min`, `max`, `step`, `unit`, `disabled`, `delay` (default 1000), `onChange`, `texts`
 * (`{ minus, plus, edit, field, notNumber, outOfRange, offStep }`, already in the guest's language).
 */
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { useLang } from '../i18n';

export default function SetpointStepper({
  value, min, max, step, unit = '°C', disabled = false, delay = 1000, onChange, texts,
}) {
  const lang = useLang();
  const [draft, setDraft] = useState(value);
  const [typing, setTyping] = useState(null);
  const [refusal, setRefusal] = useState('');
  const timer = useRef(null);
  const pending = useRef(false);
  const show = (v) => new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v);

  // The house's own value comes back: it replaces a draft nobody is still sending.
  useEffect(() => { if (!pending.current) setDraft(value); }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const send = (v) => {
    setDraft(v);
    pending.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      pending.current = false;
      if (v !== value) onChange(v);
    }, delay);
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
