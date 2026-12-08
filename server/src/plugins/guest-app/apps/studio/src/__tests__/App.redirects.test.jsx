// specs/guest-app/guest-app-studio-subject-interface.md rules 16-17 — the addresses are `/:slug/:id/:screen[/:sub]` and `/:slug/:screen` (a singleton); the former
// addresses redirect; an address that leads nowhere is the empty state with a way back, never a blank page.
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router';
import App from '../App';
import { api } from '../services/api';
import { GROUPS, renderStudio, screen as screenOf } from './studioFixtures';

vi.mock('../services/api', () => ({
  api: {
    subjects: vi.fn(), screen: vi.fn(), saveScreen: vi.fn(), previewScreen: vi.fn(), runAction: vi.fn(), op: vi.fn(),
  },
}));

const Where = () => <output data-testid="where">{useLocation().pathname}</output>;

function draw(route, groups = GROUPS) {
  api.subjects.mockResolvedValue({ groups });
  api.screen.mockImplementation(async (subject, key) => screenOf({ key, title: `Écran ${key}`, chip: subject.id === 'main' ? null : 'Nom', save: 'none', subject: { type: subject.type, id: subject.id, slug: 'x' } }));
  renderStudio(<><App /><Where /></>, { route });
}
const at = (path) => waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(path));

describe('App — the addresses (rule 16)', () => {
  it('« / » opens on the first place that is in the app, on its first screen', async () => {
    draw('/');
    await at('/logement/1/modules');
    await waitFor(() => expect(api.screen).toHaveBeenCalledWith({ type: 'lodging', id: '1' }, 'modules'));
  });

  it('a subject\'s screen is read at its type, its id and its screen', async () => {
    draw('/bain/5/infos');
    await waitFor(() => expect(api.screen).toHaveBeenCalledWith({ type: 'bath', id: '5' }, 'infos'));
    await screen.findByText('Écran infos');
  });

  it('a singleton\'s screen has no id in its address, and is read at « main »', async () => {
    draw('/etablissement/service');
    await waitFor(() => expect(api.screen).toHaveBeenCalledWith({ type: 'establishment', id: 'main' }, 'service'));
  });

  it('the page of a booklet is the rest of the address', async () => {
    draw('/logement/1/livret/14');
    await waitFor(() => expect(api.screen).toHaveBeenCalledWith({ type: 'lodging', id: '1' }, 'livret'));
    expect(screen.getByTestId('where')).toHaveTextContent('/logement/1/livret/14');
  });

  it('a lodging\'s former address /:propertyId/:screen leads to its screen', async () => {
    draw('/1/modules');
    await at('/logement/1/modules');
  });

  it('and so does /:propertyId/livret/:pageId, page included', async () => {
    draw('/1/livret/3');
    await at('/logement/1/livret/3');
  });

  it('/reglages/service|pratique|application|photos lead to the establishment', async () => {
    draw('/reglages/pratique');
    await at('/etablissement/pratique');
  });

  it('/reglages/mon-bain leads to the first bath\'s Modules; without a bath, to the Studio\'s start', async () => {
    draw('/reglages/mon-bain');
    await at('/bain/5/modules');
  });

  it('without a bath, « Réglages › Mon bain » leads to the start', async () => {
    draw('/reglages/mon-bain', [{ ...GROUPS[0], subjects: [GROUPS[0].subjects[0]] }, GROUPS[1]]);
    await at('/logement/1/modules');
  });

  it('an instance with no screen opens on its first', async () => {
    draw('/bain/5');
    await at('/bain/5/modules');
  });
});

describe('App — an address that leads nowhere (rule 17)', () => {
  it('an instance that is not there: the empty state of its kind, with a way back', async () => {
    draw('/logement/999999/modules');
    expect(await screen.findByText('Logement introuvable')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retour' }));
    await at('/logement/1/modules');
  });

  it('a bath that is not there says « Bain introuvable » — the word is the subject\'s', async () => {
    draw('/bain/999999/modules');
    expect(await screen.findByText('Bain introuvable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retour' })).toBeInTheDocument();
  });

  it('a subject or a screen that does not exist is the same, never a blank page', async () => {
    draw('/inconnu/1/modules');
    expect(await screen.findByText('Écran introuvable')).toBeInTheDocument();
  });

  it('an unknown screen of a known place', async () => {
    draw('/logement/1/nulle-part');
    expect(await screen.findByText('Écran introuvable')).toBeInTheDocument();
  });
});
