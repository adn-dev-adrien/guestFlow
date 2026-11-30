import React, { useEffect, useRef, useState } from 'react';
import { TextField } from '@mui/material';

// A change this soon after a key press on the field was typed, not picked in the calendar.
const KEYBOARD_CHANGE_MS = 500;
// Safari applies a calendar pick one segment at a time, the focused one first: a blur before it is done keeps that
// segment alone (only the month changed). The blur waits for the pick to settle.
export const PICK_SETTLE_MS = 100;

/**
 * DateField — a native date input (`<input type="date">`) that auto-closes the browser calendar as soon
 * as a date is picked, and lets a date be typed on the keyboard.
 *
 * - A calendar pick blurs the field, so a single click selects the date AND dismisses the calendar (some
 *   browsers / OSes otherwise leave the picker open). The blur runs PICK_SETTLE_MS after the last change of the
 *   pick, never inside it: Safari on macOS sets a picked date segment by segment, and a blur in between keeps
 *   only the focused segment.
 * - A change typed on the keyboard keeps the focus: Chromium fires a change on every digit once the date
 *   is complete (2 → 0002, 20 → 0020…), and a blur there would end the typing after the first digit.
 * - While typing, the `min` / `max` given in `slotProps.htmlInput` stay those of the first key press until
 *   the field loses the focus or is pressed with the pointer (which opens the calendar on the live bounds):
 *   Chromium drops a half-typed date when a bound moves, and callers often derive a bound from the value
 *   being typed.
 *
 * - The title always stays raised: the browser shows its own placeholder (`jj/mm/aaaa`), which a title resting
 *   inside the box would overprint.
 *
 * Props: identical to MUI `TextField` (the caller's `onChange`, `onKeyDown`, `onPointerDown` and `onBlur`
 * still fire, with the same event). `type="date"` and `slotProps.inputLabel.shrink` are forced.
 */
export default function DateField({ onChange, onKeyDown, onPointerDown, onBlur, slotProps, ...props }) {
  const lastKeyAt = useRef(null);
  const blurTimer = useRef(null);
  const [typingBounds, setTypingBounds] = useState(null);
  const htmlInput = slotProps?.htmlInput;

  const cancelBlur = () => {
    if (blurTimer.current !== null) clearTimeout(blurTimer.current);
    blurTimer.current = null;
  };
  useEffect(() => cancelBlur, []);

  const handleKeyDown = (event) => {
    cancelBlur();
    lastKeyAt.current = Date.now();
    if (!typingBounds) setTypingBounds({ min: htmlInput?.min, max: htmlInput?.max });
    if (onKeyDown) onKeyDown(event);
  };
  const handlePointerDown = (event) => {
    lastKeyAt.current = null;
    setTypingBounds(null);
    if (onPointerDown) onPointerDown(event);
  };
  const handleBlur = (event) => {
    cancelBlur();
    lastKeyAt.current = null;
    setTypingBounds(null);
    if (onBlur) onBlur(event);
  };
  const handleChange = (event) => {
    if (onChange) onChange(event);
    const typed = lastKeyAt.current !== null && Date.now() - lastKeyAt.current < KEYBOARD_CHANGE_MS;
    const { target } = event;
    if (typed || !target || typeof target.blur !== 'function') return;
    cancelBlur();
    blurTimer.current = setTimeout(() => {
      blurTimer.current = null;
      target.blur();
    }, PICK_SETTLE_MS);
  };

  const effectiveSlotProps = {
    ...slotProps,
    inputLabel: { ...slotProps?.inputLabel, shrink: true },
    ...(typingBounds && htmlInput && typeof htmlInput === 'object'
      ? { htmlInput: { ...htmlInput, min: typingBounds.min, max: typingBounds.max } }
      : {}),
  };

  return (
    <TextField
      {...props}
      slotProps={effectiveSlotProps}
      type="date"
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onBlur={handleBlur}
    />
  );
}
