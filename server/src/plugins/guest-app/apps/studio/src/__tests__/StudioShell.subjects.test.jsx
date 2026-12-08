// specs/guest-app/guest-app-studio-subject-interface.md rule 15 — the sidebar is read from `GET /studio/subjects`: « Lieux » lists every instance of every `places`
// subject by the subject's order then name, greyed with the server's state when out of the app; under the place chosen, its screens; then each other group
// (« Réglages »). Nothing in it names a lodging, a bath or a screen.
import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router';
import StudioShell from '../components/StudioShell';
import { GROUPS, renderStudio } from './studioFixtures';

// The navigation column shows from 900 px.
window.matchMedia = vi.fn((query) => ({
  matches: query.includes('min-width:900px'), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
}));

const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
const draw = (route, groups = GROUPS) => renderStudio(<StudioShell groups={groups}><Where /></StudioShell>, { route });
const names = (list) => within(list).getAllByRole('button').map((b) => b.textContent);

describe('StudioShell — the sidebar from the subjects (rule 15)', () => {
  it('lists every place in the subjects\' order, a place out of the app greyed with its state, the place chosen marked', () => {
    draw('/logement/1/modules');
    const places = screen.getByRole('list', { name: 'Lieux' });
    expect(names(places)).toEqual(['La Granja', 'L’EstivaHors application', 'Bain nordique']);
    expect(within(places).getByRole('button', { name: 'La Granja' })).toHaveAttribute('aria-current', 'page');
    expect(within(places).getByRole('button', { name: /L’Estiva/ })).toHaveStyle({ opacity: '0.62' });
  });

  it('shows the screens of the place chosen, then the settings group with its own title', () => {
    draw('/logement/1/infos');
    const screens = screen.getByRole('list', { name: 'Écrans de La Granja' });
    expect(names(screens)).toEqual(['Modules', 'Infos du logement', 'Livret']);
    expect(within(screens).getByRole('button', { name: 'Infos du logement' })).toHaveAttribute('aria-current', 'page');
    expect(names(screen.getByRole('list', { name: 'Réglages' }))).toEqual(['Service', 'Photos']);
  });

  it('a click on a place opens its screen of the same name when it has one, else its first', async () => {
    draw('/logement/1/infos');
    await userEvent.click(within(screen.getByRole('list', { name: 'Lieux' })).getByRole('button', { name: 'Bain nordique' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/bain/5/infos');
    expect(names(screen.getByRole('list', { name: 'Écrans de Bain nordique' }))).toEqual(['Modules', 'Infos du bain']);
  });

  it('a singleton\'s screen is under its slug, without an id; the place list keeps the last place chosen', async () => {
    draw('/logement/1/modules');
    await userEvent.click(within(screen.getByRole('list', { name: 'Réglages' })).getByRole('button', { name: 'Service' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/etablissement/service');
    expect(within(screen.getByRole('list', { name: 'Réglages' })).getByRole('button', { name: 'Service' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('list', { name: 'Écrans de La Granja' })).toBeInTheDocument();
  });

  it('a subject added by GuestFlow appears without a change here', () => {
    const sauna = {
      type: 'sauna', slug: 'sauna', label: { one: 'sauna', many: 'Saunas' }, icon: 'bath', singleton: false, screens: [{ key: 'modules', title: 'Modules', icon: 'modules' }], instances: [{ id: '9', name: 'Sauna du bas', enabled: true, stateLabel: null }],
    };
    draw('/sauna/9/modules', [{ ...GROUPS[0], subjects: [...GROUPS[0].subjects, sauna] }, GROUPS[1]]);
    expect(names(screen.getByRole('list', { name: 'Lieux' }))).toContain('Sauna du bas');
    expect(screen.getByRole('list', { name: 'Écrans de Sauna du bas' })).toBeInTheDocument();
  });
});
