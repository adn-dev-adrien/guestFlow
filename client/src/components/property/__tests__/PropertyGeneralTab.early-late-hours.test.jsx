// specs/guest-app/guest-app-early-late-booking.md rules 7-8 — « Arrivée anticipée au plus tôt » and « Départ tardif au plus tard » sit beside the default times.
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PropertyGeneralTab from '../PropertyGeneralTab';

const times = ['10:00', '13:00', '15:00', '17:00'];
const mount = (props = {}) => {
  const updateField = vi.fn();
  render(
    <PropertyGeneralTab
      property={{}} form={{ name: 'Gîte', defaultCheckIn: '15:00', defaultCheckOut: '10:00', latestCheckIn: '17:00', earliestCheckIn: '13:00', latestCheckOut: '13:00', cleaningHours: 3 }}
      updateField={updateField} onZeroFocus={() => {}} timeOptions={times} photoFormatsText="" {...props}
    />,
  );
  return updateField;
};

describe('PropertyGeneralTab early arrival and late departure hours', () => {
  it('writes the earliest arrival', () => {
    const updateField = mount();
    expect(screen.getByText('Arrivée anticipée au plus tôt', { selector: 'label' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getAllByRole('combobox').find((el) => el.textContent === '13:00'));
    const listbox = within(screen.getByRole('listbox'));
    expect(listbox.queryByText('10:00')).toBeNull();
    expect(listbox.queryByText('17:00')).toBeNull();
    fireEvent.click(listbox.getByText('15:00'));
    expect(updateField).toHaveBeenCalledWith('earliestCheckIn', '15:00');
  });

  it('writes the latest departure and shows the server refusal', () => {
    const updateField = mount({ errors: { latestCheckOut: 'Pas avant l’heure de départ.' } });
    expect(screen.getByText('Départ tardif au plus tard', { selector: 'label' })).toBeInTheDocument();
    expect(screen.getByText('Pas avant l’heure de départ.')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getAllByRole('combobox').filter((el) => el.textContent === '13:00')[1]);
    const listbox = within(screen.getByRole('listbox'));
    expect(listbox.queryByText('17:00')).toBeNull();
    fireEvent.click(listbox.getByText('15:00'));
    expect(updateField).toHaveBeenCalledWith('latestCheckOut', '15:00');
  });
});
