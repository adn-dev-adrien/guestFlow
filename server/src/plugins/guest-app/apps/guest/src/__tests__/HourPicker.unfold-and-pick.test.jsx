// specs/guest-app/guest-app-early-late-booking.md rule 6 — the unfolding hour field: a tap unfolds, the keyboard moves and chooses, Escape folds, a choice folds it back.
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import HourPicker from '../components/HourPicker';

const TIMES = [
  { time: '14:00', label: '14 h', priceLabel: '+ 48,33 €', included: false },
  { time: '16:00', label: '16 h', priceLabel: 'Incluse', included: true },
  { time: '17:00', label: '17 h', priceLabel: 'Incluse', included: true },
];

function Harness({ onChange = () => {}, ...props }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('16:00');
  return <HourPicker label="Arrivée" times={TIMES} value={value} onChange={(v) => { setValue(v); onChange(v); }} open={open} onOpenChange={setOpen} {...props} />;
}

describe('HourPicker', () => {
  it('shows the chosen hour with its price; a tap unfolds, a choice folds it back and reports it', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const field = screen.getByRole('button', { name: 'Arrivée : 16 h' });
    expect(field).toHaveTextContent('Incluse');
    fireEvent.click(field);
    fireEvent.click(screen.getByRole('option', { name: /^14 h/ }));
    expect(onChange).toHaveBeenCalledWith('14:00');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Arrivée : 14 h' })).toHaveTextContent('+ 48,33 €');
  });

  it('the keyboard: the chosen row has the focus, arrows move, Escape folds', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Arrivée : 16 h' }));
    expect(screen.getByRole('option', { name: /^16 h/ })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' });
    expect(screen.getByRole('option', { name: /^17 h/ })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Home' });
    expect(screen.getByRole('option', { name: /^14 h/ })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('locked: the sentence replaces the field; the bound and the closed notice show under', () => {
    render(<Harness locked="Nuit entière, non modifiable." bound="À partir de 13 h." closedNotice="Fermé." />);
    expect(screen.getByText('Nuit entière, non modifiable.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('À partir de 13 h.')).toBeInTheDocument();
    expect(screen.getByText('Fermé.')).toBeInTheDocument();
  });

  it('a single hour cannot be unfolded', () => {
    render(<HourPicker label="Départ" times={[TIMES[1]]} value="16:00" onChange={() => {}} open={false} onOpenChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Départ : 16 h' })).toBeDisabled();
  });
});
