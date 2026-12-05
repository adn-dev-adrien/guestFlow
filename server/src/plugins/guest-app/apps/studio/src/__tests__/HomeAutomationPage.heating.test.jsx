// specs/guest-app/guest-app-heating-control.md rules 12-14 — the studio's « Chauffage » picker on each room: the entrusted
// heatings, a disabled entry for one Sowel no longer entrusts, the server's refusals inline, and the save carrying heatingId.
import {
  beforeEach, describe, expect, it, vi,
} from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HomeAutomationPage from '../pages/HomeAutomationPage';
import { api } from '../services/api';
import { LA_GRANJA, lodgingConfig, renderStudio } from './studioFixtures';

vi.mock('../services/api', () => ({
  api: {
    home: vi.fn(), saveHome: vi.fn(), homePreview: vi.fn(), lodging: vi.fn(), media: vi.fn(),
  },
}));

const blocks = (rooms) => [
  { kind: 'outdoor', on: false, equipmentId: null, items: [] },
  { kind: 'rooms', on: true, equipmentId: null, items: rooms },
  { kind: 'lights', on: false, equipmentId: null, items: [] },
  { kind: 'rain', on: false, equipmentId: null, items: [] },
  { kind: 'energy', on: false, equipmentId: null, items: [] },
  { kind: 'grid', on: false, equipmentId: null, items: [] },
];
const PICKERS = {
  outdoor: [], lights: [], rain: [], energy: [], grid: [],
  rooms: [{ id: 't-nord', label: 'Étage — Sonde Nord' }, { id: 't-sud', label: 'Étage — Sonde Sud' }],
  heating: [{ id: 'th-nord', label: 'Étage — Thermostat voyageur Chambre Nord' }, { id: 'th-sud', label: 'Étage — Thermostat voyageur Chambre Sud' }],
};
const home = (rooms, pickers = PICKERS) => ({ channel: { state: 'ok', message: 'Reçu de Sowel il y a 1 min.', equipments: 4 }, blocks: blocks(rooms), pickers });
const ROOMS = [{ id: 'room01', label: 'Chambre Marron', equipmentId: 't-nord' }];

beforeEach(() => {
  vi.clearAllMocks();
  api.lodging.mockResolvedValue(lodgingConfig());
  api.media.mockResolvedValue([]);
  api.homePreview.mockResolvedValue({ live: true, updated: 'il y a 1 min', blocks: [] });
  api.saveHome.mockImplementation(async (id, saved) => ({ ...home(ROOMS), blocks: saved }));
});

describe('Studio — a room’s « Chauffage » (rules 12-14)', () => {
  it('lists the entrusted heatings, and saves the chosen one with the room', async () => {
    api.home.mockResolvedValue(home(ROOMS));
    const user = userEvent.setup();
    renderStudio(<HomeAutomationPage lodging={LA_GRANJA} />);
    await screen.findByText('Reçu de Sowel il y a 1 min.');
    await user.click(screen.getByLabelText('Chauffage'));
    expect(await screen.findAllByRole('option')).toHaveLength(3);
    await user.click(screen.getByRole('option', { name: 'Étage — Thermostat voyageur Chambre Nord' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(api.saveHome).toHaveBeenCalledTimes(1));
    expect(api.saveHome.mock.calls[0][1][1].items[0].heatingId).toBe('th-nord');
  });

  it('a heating Sowel no longer entrusts stays selected, flagged « Non confié aux voyageurs dans Sowel »', async () => {
    const pickers = { ...PICKERS, heating: [{ ...PICKERS.heating[0], disabled: 'Non confié aux voyageurs dans Sowel' }] };
    api.home.mockResolvedValue(home([{ ...ROOMS[0], heatingId: 'th-nord' }], pickers));
    renderStudio(<HomeAutomationPage lodging={LA_GRANJA} />);
    expect(await screen.findByText('Non confié aux voyageurs dans Sowel')).toBeInTheDocument();
  });

  it('the server’s refusal of a duplicate heating shows on the field', async () => {
    api.home.mockResolvedValue(home([{ ...ROOMS[0], heatingId: 'th-nord' }, { id: 'room02', label: 'Chambre Rose', equipmentId: 't-sud', heatingId: 'th-nord' }]));
    api.homePreview.mockRejectedValue(Object.assign(new Error('Aperçu impossible.'), { errors: { 'blocks.1.items.1.heatingId': 'Déjà utilisé sur une autre pièce.' } }));
    const user = userEvent.setup();
    renderStudio(<HomeAutomationPage lodging={LA_GRANJA} />);
    await screen.findByText('Reçu de Sowel il y a 1 min.');
    await user.type(screen.getAllByLabelText('Nom affiché')[1], 'x');
    expect(await screen.findByText('Déjà utilisé sur une autre pièce.')).toBeInTheDocument();
  });

  it('without an entrusted heating in the catalogue the picker is not offered', async () => {
    api.home.mockResolvedValue(home(ROOMS, { ...PICKERS, heating: [] }));
    renderStudio(<HomeAutomationPage lodging={LA_GRANJA} />);
    await screen.findByText('Reçu de Sowel il y a 1 min.');
    expect(screen.queryByLabelText('Chauffage')).toBeNull();
  });
});
