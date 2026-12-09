// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 7 — the « Venir au domaine » card of Réglages › Établissement: the three destination fields with their
// words, each reporting under its own key, and the server's refusal shown under the field it names (the GPS position moved here from « Informations sur l'activité »).
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import SettingsArrivalSection from '../SettingsArrivalSection';

const VALUES = { arrivalName: 'Domaine Solio, Satillieu', position: '45.1615892, 4.6299588', googlePlaceId: 'ChIJQ54WMBRt9UcR9apn9d21DnM' };

test('the card names the three fields and shows the stored destination with its helper texts', () => {
  render(<SettingsArrivalSection values={VALUES} onChange={() => {}} />);
  expect(screen.getByText('Venir au domaine')).toBeInTheDocument();
  expect(screen.getByText('L’itinéraire proposé aux clients dans l’application.')).toBeInTheDocument();
  expect(screen.getByLabelText('Nom dans la navigation')).toHaveValue('Domaine Solio, Satillieu');
  expect(screen.getByLabelText('Position GPS')).toHaveValue('45.1615892, 4.6299588');
  expect(screen.getByLabelText('Identifiant Google (facultatif)')).toHaveValue('ChIJQ54WMBRt9UcR9apn9d21DnM');
  expect(screen.getByText('Tel qu’il apparaît dans Google Maps.')).toBeInTheDocument();
  expect(screen.getByText('Latitude et longitude, ou un lien Google Maps.')).toBeInTheDocument();
  expect(screen.getByText('Commence par ChIJ.')).toBeInTheDocument();
});

test('typing reports the new value under the key of each field — a Google Maps link goes as typed, the server normalises it', () => {
  const onChange = vi.fn();
  render(<SettingsArrivalSection values={{}} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText('Nom dans la navigation'), { target: { value: 'Domaine' } });
  fireEvent.change(screen.getByLabelText('Position GPS'), { target: { value: 'https://www.google.com/maps/@45.1,4.6,15z' } });
  fireEvent.change(screen.getByLabelText('Identifiant Google (facultatif)'), { target: { value: 'ChIJ1234567890' } });
  expect(onChange.mock.calls).toEqual([
    ['arrivalName', 'Domaine'], ['position', 'https://www.google.com/maps/@45.1,4.6,15z'], ['googlePlaceId', 'ChIJ1234567890'],
  ]);
});

test('the server’s refusals are shown under their own field, in place of the helper text', () => {
  render(<SettingsArrivalSection
    values={{ arrivalName: 'x', position: 'nulle part', googlePlaceId: 'court' }}
    errors={{
      arrivalName: 'Au plus 120 caractères.', companyPosition: 'Position invalide : saisir « latitude, longitude » ou un lien Google Maps.', arrivalGooglePlaceId: 'Identifiant Google invalide (lettres, chiffres, - et _, 10 caractères au moins).',
    }}
    onChange={() => {}}
  />);
  expect(screen.getByText('Au plus 120 caractères.')).toBeInTheDocument();
  expect(screen.getByText('Position invalide : saisir « latitude, longitude » ou un lien Google Maps.')).toBeInTheDocument();
  expect(screen.getByText(/Identifiant Google invalide/)).toBeInTheDocument();
  expect(screen.queryByText('Commence par ChIJ.')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Position GPS')).toBeInvalid();
});

test('the fields are disabled while the page saves', () => {
  render(<SettingsArrivalSection values={VALUES} onChange={() => {}} disabled />);
  expect(screen.getByLabelText('Position GPS')).toBeDisabled();
});
