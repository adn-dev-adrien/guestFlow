// specs/guest-app/guest-app-come-to-estate.md rule 8 — « Pratique » › « Venir au domaine »: the three destination fields, one save, the server's refusal under its own field.
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlacesPage from '../pages/PlacesPage';
import { api } from '../services/api';
import { renderStudio } from './studioFixtures';

vi.mock('../services/api', () => ({
  api: {
    places: vi.fn(), settings: vi.fn(), saveSettings: vi.fn(),
  },
}));

const LIST = {
  estate: { lat: 45.16369, lng: 4.63184, position: '45.16369, 4.63184', communes: [], maxKm: 15 },
  categories: [], wasteKinds: [], accepts: [], energies: [], groups: [], reviewCount: 0,
};
const EMPTY = { arrivalName: '', arrivalPosition: '', arrivalGooglePlaceId: '' };
const FILLED = { arrivalName: 'Domaine Solio, Satillieu', arrivalPosition: '45.1615892, 4.6299588', arrivalGooglePlaceId: 'ChIJQ54WMBRt9UcR9apn9d21DnM' };

describe('PlacesPage — « Venir au domaine »', () => {
  it('shows the three fields, saves them with one button and tells so', async () => {
    api.places.mockResolvedValue(LIST);
    api.settings.mockResolvedValueOnce(EMPTY).mockResolvedValue(FILLED);
    api.saveSettings.mockResolvedValue(FILLED);
    renderStudio(<PlacesPage />);
    const user = userEvent.setup();
    const save = await screen.findByRole('button', { name: 'Enregistrer' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Nom'), FILLED.arrivalName);
    await user.type(screen.getByLabelText('Position'), FILLED.arrivalPosition);
    await user.type(screen.getByLabelText('Identifiant Google (facultatif)'), FILLED.arrivalGooglePlaceId);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith(FILLED));
    expect(await screen.findByText('Destination enregistrée.')).toBeInTheDocument();
  });

  it('a refusal sits under the field the server names, and the values stay', async () => {
    api.places.mockResolvedValue(LIST);
    api.settings.mockResolvedValue(EMPTY);
    api.saveSettings.mockRejectedValue(Object.assign(new Error('Position invalide : saisir « latitude, longitude » ou un lien Google Maps.'), { status: 400, field: 'arrivalPosition' }));
    renderStudio(<PlacesPage />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Position'), 'quelque part');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    const message = await screen.findByText(/Position invalide/);
    expect(message.closest('.MuiFormControl-root')).toContainElement(screen.getByLabelText('Position'));
    expect(screen.getByLabelText('Position')).toHaveValue('quelque part');
  });

  it('a failure that names no field is said above the fields, none marked', async () => {
    api.places.mockResolvedValue(LIST);
    api.settings.mockResolvedValue(EMPTY);
    api.saveSettings.mockRejectedValue(new Error('Connexion au serveur impossible.'));
    renderStudio(<PlacesPage />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Nom'), 'Lieu');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Connexion au serveur impossible.')).toBeInTheDocument();
    expect(screen.getByLabelText('Nom')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('settings that cannot be read are said, never a section silently missing', async () => {
    api.places.mockResolvedValue(LIST);
    api.settings.mockRejectedValue(new Error('Réglages illisibles.'));
    renderStudio(<PlacesPage />);
    expect(await screen.findByText('Réglages illisibles.')).toBeInTheDocument();
  });

  it('a value the server trimmed leaves nothing to save', async () => {
    api.places.mockResolvedValue(LIST);
    api.settings.mockResolvedValue(FILLED);
    api.saveSettings.mockResolvedValue(FILLED);
    renderStudio(<PlacesPage />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Nom'), ' ');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.getByLabelText('Nom')).toHaveValue(FILLED.arrivalName));
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  });
});
