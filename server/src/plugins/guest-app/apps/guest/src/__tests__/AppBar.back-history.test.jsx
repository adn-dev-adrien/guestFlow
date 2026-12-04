// specs/guest-app/guest-app-feedback-4-14.md rules 10-11 — every screen but the home has a back arrow; it returns to the previous screen of the app when there is one,
// and goes to the screen's parent (the home for a tab root) when it was opened directly.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { resetInAppHistory } from '../hooks/useInAppHistory';

beforeEach(() => resetInAppHistory());
afterEach(() => vi.unstubAllGlobals());

const back = () => screen.findByRole('button', { name: 'Retour' });
const tab = (name) => screen.findByRole('link', { name });

describe('the back arrow', () => {
  it.each(['/livret', '/boutique', '/commandes'])('rule 10: %s has it', async (path) => {
    stubApi(baseRoutes());
    renderApp(path);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Retour' })).toBeInTheDocument());
  });

  it('rule 11: opened directly, it goes to the parent — the home for a tab root', async () => {
    stubApi(baseRoutes());
    renderApp('/boutique');
    // The bar is drawn again when the shop has loaded: tap the settled one.
    await screen.findByText('Cidre');
    await userEvent.setup().click(await back());
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
  });

  it('rule 11: after a walk through the app it goes back to the screen the guest came from, not to a fixed path', async () => {
    stubApi(baseRoutes());
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await tab('Livret'));
    await user.click(await tab('Boutique'));
    await screen.findByText('Cidre');
    await user.click(await back());
    expect(await screen.findByRole('heading', { name: /livret/i })).toBeInTheDocument();
    await user.click(await back());
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
  });

  it('rule 11: a booklet page opened from the home goes back to the home, not to the booklet index', async () => {
    stubApi(baseRoutes({
      'GET /booklet': { version: 1, pages: [{ slug: 'wifi', title: 'Le wifi', cover: null }] },
      'GET /booklet/pages/wifi': { slug: 'wifi', title: 'Le wifi', cover: null, blocks: [] },
    }));
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Le wifi/ }));
    await screen.findByRole('heading', { name: 'Le wifi' });
    await user.click(await back());
    expect(await screen.findByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
  });

  it('rule 11: a deep screen opened directly steps up to its parent first', async () => {
    stubApi(baseRoutes({ 'GET /orders/7': { id: 7, status: 'confirmed', lines: [], promise: null } }));
    renderApp('/commandes/7');
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /commande/i });
    await user.click(await back());
    expect(await screen.findByRole('heading', { name: /commandes/i })).toBeInTheDocument();
  });
});
