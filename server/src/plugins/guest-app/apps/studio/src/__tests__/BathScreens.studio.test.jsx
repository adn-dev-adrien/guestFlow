// specs/guest-app/guest-app-studio-bath-as-lodging.md rules 1-3, 5, 7 — the bath is a place of the Studio's first list, « Lieux »: after the lodgings, greyed
// when off, opening its own three screens; « Ma séance » stays on; an address the server refuses is shown under its field; the old « Mon bain » address
// leads to the first bath.
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import LodgingSwitcher from '../components/LodgingSwitcher';
import { api } from '../services/api';
import {
  LA_GRANJA, L_ESTIVA, SETTINGS, renderStudio,
} from './studioFixtures';

vi.mock('../services/api', () => ({
  api: {
    lodgings: vi.fn(), bathSpace: vi.fn(), saveBathSpace: vi.fn(), settings: vi.fn(), media: vi.fn(), bathBooklet: vi.fn(), bathPreview: vi.fn(), booklet: vi.fn(),
  },
}));
// The navigation column shows from 900 px.
window.matchMedia = vi.fn((query) => ({
  matches: query.includes('min-width:900px'), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
}));
vi.mock('../components/PhonePreview', () => ({ default: ({ view }) => <div data-testid="phone" data-view={view.view} /> }));

const BATHS = [
  { resourceId: 5, name: 'Bain nordique', enabled: true, stateLabel: null },
  { resourceId: 6, name: 'Sauna', enabled: false, stateLabel: 'Hors application' },
];
const MODULES = [
  { key: 'session', on: true, label: 'Ma séance' }, { key: 'gate', on: true, label: 'Portail' }, { key: 'shop', on: true, label: 'Boutique' },
  { key: 'booklet', on: true, label: 'Infos pratiques' }, { key: 'orders', on: true, label: 'Mes commandes' }, { key: 'contacts', on: false, label: 'Urgences & contacts' },
];
const space = (over = {}) => ({
  resourceId: 5, name: 'Bain nordique', enabled: true, modules: MODULES, heroMediaId: null, giftUrl: '', bookUrl: '', ...over,
});

function setup(route) {
  api.lodgings.mockResolvedValue({ lodgings: [LA_GRANJA, L_ESTIVA], baths: BATHS });
  api.bathSpace.mockImplementation(async (id) => ({ space: space({ resourceId: id }) }));
  api.settings.mockResolvedValue(SETTINGS);
  api.media.mockResolvedValue([]);
  api.saveBathSpace.mockImplementation(async (id, patch) => ({ space: space({ resourceId: id, ...patch }) }));
  api.bathBooklet.mockResolvedValue({ pages: [], version: null, upToDate: false });
  api.bathPreview.mockResolvedValue({ pages: [] });
  api.booklet.mockResolvedValue({ pages: [] });
  return renderStudio(<App />, { route });
}

describe('LodgingSwitcher — « Lieux » (rules 1-2)', () => {
  const noop = () => {};
  it('titles the list « Lieux » and lists the baths after the lodgings, with their state', () => {
    renderStudio(<LodgingSwitcher lodgings={[LA_GRANJA, L_ESTIVA]} baths={BATHS} currentId={null} currentBathId={5} onSelect={noop} onSelectBath={noop} />);
    const list = screen.getByRole('list', { name: 'Lieux' });
    const buttons = within(list).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['La Granja', 'L’Estiva', 'Bain nordique', 'SaunaHors application']);
    expect(buttons[2]).toHaveAttribute('aria-current', 'page');
    expect(buttons[3]).toHaveStyle({ opacity: '0.62' });
  });

  it('a click on a bath hands its resource id', async () => {
    const onSelectBath = vi.fn();
    renderStudio(<LodgingSwitcher lodgings={[LA_GRANJA]} baths={BATHS} onSelect={noop} onSelectBath={onSelectBath} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /Sauna/ }));
    expect(onSelectBath).toHaveBeenCalledWith(6);
  });
});

describe('the bath’s three screens (rule 3)', () => {
  it('« Mon bain » of the settings is gone and the old address opens the first bath’s Modules', async () => {
    setup('/reglages/mon-bain');
    expect(await screen.findByText('Ce que voient les clients de Bain nordique')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mon bain' })).toBeNull();
    expect(screen.getByRole('list', { name: 'Écrans de Bain nordique' })).toHaveTextContent('Infos du bain');
    expect(screen.getByTestId('phone')).toHaveAttribute('data-view', 'sessionHome');
  });

  it('navigates Modules → Infos du bain → Livret from the list of screens', async () => {
    const user = userEvent.setup();
    setup('/bain/5/modules');
    await screen.findByText('Ce que voient les clients de Bain nordique');
    await user.click(screen.getByRole('button', { name: 'Infos du bain' }));
    expect(await screen.findByRole('switch', { name: 'Bain nordique dans l’application' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Livret' }));
    expect(await screen.findByText('Aucune page pour l’instant : le module « Infos pratiques » n’apparaît pas.')).toBeInTheDocument();
    expect(screen.getByTestId('phone')).toHaveAttribute('data-view', 'page');
  });

  it('the list of places carries the bath after the lodgings and opens it', async () => {
    const user = userEvent.setup();
    setup('/1/modules');
    const places = await screen.findByRole('list', { name: 'Lieux' });
    await user.click(within(places).getByRole('button', { name: /Sauna/ }));
    expect(await screen.findByRole('list', { name: 'Écrans de Sauna' })).toBeInTheDocument();
    expect(api.bathSpace).toHaveBeenCalledWith(6);
  });

  it('« Ma séance » is always on: its switch is disabled and says so; the others save as one ordered list', async () => {
    const user = userEvent.setup();
    setup('/bain/5/modules');
    const locked = await screen.findByRole('switch', { name: 'Ma séance, toujours affichée' });
    expect(locked).toBeDisabled();
    expect(locked).toBeChecked();
    await user.click(screen.getByRole('switch', { name: 'Portail pour Bain nordique' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(api.saveBathSpace).toHaveBeenCalledTimes(1));
    const [id, body] = api.saveBathSpace.mock.calls[0];
    expect(id).toBe(5);
    expect(body.modules.map((m) => [m.key, m.on, m.order])).toEqual([
      ['session', true, 0], ['gate', false, 1], ['shop', true, 2], ['booklet', true, 3], ['orders', true, 4], ['contacts', false, 5],
    ]);
  });
});

describe('the page bar (rule 6)', () => {
  it('titles the bar with the screen and names the bath in a chip, like a lodging', async () => {
    setup('/bain/5/infos');
    const chip = (await screen.findAllByText('Bain nordique')).find((el) => el.classList.contains('MuiChip-label'));
    expect(chip).toBeTruthy();
    const bar = chip.closest('[data-testid]') || chip.parentElement.parentElement;
    expect(within(bar).getByText('Infos du bain')).toBeInTheDocument();
  });
});

describe('Infos du bain (rule 3)', () => {
  it('shows the server’s refusal of an address under that field, and keeps the unsaved change', async () => {
    const user = userEvent.setup();
    setup('/bain/5/infos');
    api.saveBathSpace.mockRejectedValueOnce(new Error('L’adresse doit commencer par https://.'));
    const field = await screen.findByLabelText('Adresse des bons cadeaux');
    await user.type(field, 'http://bons.example');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('L’adresse doit commencer par https://.')).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Adresse de la réservation du bain')).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
  });

  it('switching the bath off updates its row to « Hors application » once saved', async () => {
    const user = userEvent.setup();
    setup('/bain/5/infos');
    await user.click(await screen.findByRole('switch', { name: 'Bain nordique dans l’application' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    const places = screen.getByRole('list', { name: 'Lieux' });
    await waitFor(() => expect(within(places).getByRole('button', { name: /Bain nordique/ })).toHaveTextContent('Hors application'));
  });

  it('leaving with an unsaved change asks first (rule 7)', async () => {
    const user = userEvent.setup();
    setup('/bain/5/infos');
    await user.type(await screen.findByLabelText('Adresse de la réservation du bain'), 'https://x.example');
    await user.click(screen.getByRole('button', { name: 'Modules' }));
    expect(await screen.findByText('Quitter sans enregistrer ?')).toBeInTheDocument();
  });
});
