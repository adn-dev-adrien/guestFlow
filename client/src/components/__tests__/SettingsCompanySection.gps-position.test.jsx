// specs/emails/session-confirmation-warm-and-calendar.md rule 13 — « Position GPS » sits under « Adresse »; the server's refusal shows under it.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false }));

import SettingsCompanySection from '../SettingsCompanySection';

test('rule 13: the field shows the stored position with its helper text', () => {
  render(<SettingsCompanySection values={{ position: '45.1615892, 4.6299588' }} onChange={() => {}} />);
  expect(screen.getByLabelText('Position GPS')).toHaveValue('45.1615892, 4.6299588');
  expect(screen.getByText('Sert à l’épingle et au temps de trajet des invitations d’agenda.')).toBeInTheDocument();
});

test('rule 13: typing reports the new value under the `position` key', () => {
  const onChange = vi.fn();
  render(<SettingsCompanySection values={{}} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText('Position GPS'), { target: { value: 'https://www.google.com/maps/@45.1,4.6,15z' } });
  expect(onChange).toHaveBeenCalledWith('position', 'https://www.google.com/maps/@45.1,4.6,15z');
});

test('rule 13: the server refusal is shown under the field', () => {
  render(<SettingsCompanySection values={{ position: 'nulle part' }} errors={{ companyPosition: 'Position invalide : saisir « latitude, longitude » ou un lien Google Maps.' }} onChange={() => {}} />);
  expect(screen.getByText('Position invalide : saisir « latitude, longitude » ou un lien Google Maps.')).toBeInTheDocument();
});
