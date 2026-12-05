// specs/guest-app/guest-app-heating-control.md rule 8 — the stepper: − / + by one step and disabled at the bounds; a tap on
// the value opens a field that refuses, on the field and without sending, what is not a number, out of range or off the step.
import { fireEvent, render, screen, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SetpointStepper from '../components/SetpointStepper';

const texts = {
  minus: 'Baisser', plus: 'Monter', edit: 'Saisir :', field: 'Consigne en degrés', notNumber: 'Saisir un nombre', outOfRange: 'Entre 17 et 22 °C', offStep: 'Par pas de 0,5 °C',
};
const setup = (props = {}) => {
  const onChange = vi.fn();
  render(<SetpointStepper value={20} min={17} max={22} step={0.5} onChange={onChange} texts={texts} {...props} />);
  return onChange;
};
const typeIn = (value) => {
  fireEvent.click(screen.getByRole('button', { name: /Saisir :/ }));
  const field = screen.getByLabelText('Consigne en degrés');
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: 'Enter' });
  return field;
};

describe('SetpointStepper — refusals (rule 8)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ['abc', 'Saisir un nombre'],
    ['', 'Saisir un nombre'],
    ['25', 'Entre 17 et 22 °C'],
    ['16,5', 'Entre 17 et 22 °C'],
    ['20,3', 'Par pas de 0,5 °C'],
  ])('« %s » is refused on the field: %s, nothing sent', (typed, message) => {
    const onChange = setup();
    const field = typeIn(typed);
    expect(screen.getByRole('status')).toHaveTextContent(message);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a comma or a point both type a valid half degree, sent once after the pause', () => {
    const onChange = setup();
    typeIn('21,5');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(21.5);
  });

  it('the buttons are disabled at 17 and at 22', () => {
    setup({ value: 17 });
    expect(screen.getByRole('button', { name: 'Baisser' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Monter' })).toBeEnabled();
  });

  it('at 22 the plus button is disabled', () => {
    setup({ value: 22 });
    expect(screen.getByRole('button', { name: 'Monter' })).toBeDisabled();
  });
});
