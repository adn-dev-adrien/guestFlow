// specs/guest-app/guest-app-arrival-time.md rule 6 — « Arrivée au plus tard » sits beside the default times.
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PropertyGeneralTab from '../PropertyGeneralTab';

const times = ['15:00', '19:00', '20:00', '21:00'];
const mount = (props = {}) => {
  const updateField = vi.fn();
  render(
    <PropertyGeneralTab
      property={{}} form={{ name: 'Gîte', defaultCheckIn: '15:00', defaultCheckOut: '10:00', latestCheckIn: '20:00', cleaningHours: 3 }}
      updateField={updateField} onZeroFocus={() => {}} timeOptions={times} photoFormatsText="" {...props}
    />,
  );
  return updateField;
};

describe('PropertyGeneralTab latest check-in', () => {
  it('shows the stored value and writes a change', () => {
    const updateField = mount();
    expect(screen.getByText('Arrivée au plus tard', { selector: 'label' })).toBeInTheDocument();
    const field = screen.getAllByRole('combobox').find((el) => el.textContent === '20:00');
    fireEvent.mouseDown(field);
    fireEvent.click(within(screen.getByRole('listbox')).getByText('21:00'));
    expect(updateField).toHaveBeenCalledWith('latestCheckIn', '21:00');
  });

  it('shows the server refusal', () => {
    mount({ errors: { latestCheckIn: 'Pas avant l\'heure d\'arrivée.' } });
    expect(screen.getByText('Pas avant l\'heure d\'arrivée.')).toBeInTheDocument();
  });
});
