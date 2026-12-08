// specs/guest-app/guest-app-demo-mode.md rules 24, 27 — the demo sheet under a second heading « Bain hors séjour », the moment labels read « … la séance » when a space is shown, the bar
// reads « Démo · Bain nordique · Pendant la séance », and a space choice calls the switch with `resourceId` (never both targets).
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  ME_STAY, baseRoutes, renderApp, stubApi,
} from './guestFixtures';
import {
  BATH_LODGING, LODGINGS, SPACES, demoBathMe,
} from './demoBathFixtures';

const stayMe = (over = {}) => ({
  ...ME_STAY,
  demo: { moment: 'stay', lodgings: LODGINGS, bathSpaces: SPACES, target: { kind: 'lodging', id: 1 } },
  ...over,
});

const barOf = () => screen.getByRole('button', { name: /Démo ·/ });

describe('DemoBar — « Bain hors séjour » (rules 24, 27)', () => {
  it('lists the spaces under a second heading, after the lodgings, and the lodging is the checked one', async () => {
    stubApi(baseRoutes({ 'GET /me': stayMe() }));
    renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: /Démo ·/ }));
    const lodgings = within(screen.getByRole('group', { name: 'Logement' }));
    expect(lodgings.getAllByRole('button').map((b) => b.textContent)).toEqual(['La Granja', 'L’Estiva']);
    expect(lodgings.getByRole('button', { name: 'La Granja' })).toHaveAttribute('aria-pressed', 'true');
    const bath = within(screen.getByRole('group', { name: 'Bain hors séjour' }));
    expect(bath.getAllByRole('button').map((b) => b.textContent)).toEqual(['Bain nordique']);
    expect(bath.getByRole('button', { name: 'Bain nordique' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(screen.getByRole('group', { name: 'Moment' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Avant l’arrivée', 'Pendant le séjour', 'Après le départ']);
  });

  it('shows no second heading when no space is enabled', async () => {
    stubApi(baseRoutes({ 'GET /me': stayMe({ demo: { moment: 'stay', lodgings: LODGINGS, bathSpaces: [], target: { kind: 'lodging', id: 1 } } }) }));
    renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: /Démo ·/ }));
    expect(screen.queryByRole('group', { name: 'Bain hors séjour' })).toBeNull();
  });

  it('on a space, the bar and the moments read « la séance » and the space is the checked choice', async () => {
    stubApi(baseRoutes({ 'GET /me': demoBathMe(), 'GET /lodging': BATH_LODGING, 'GET /me/session': demoBathMe().session }));
    renderApp('/');
    const bar = await screen.findByRole('button', { name: /Démo ·/ });
    expect(bar).toHaveTextContent('Démo · Bain nordique · Pendant la séance');
    await userEvent.click(bar);
    expect(within(screen.getByRole('group', { name: 'Bain hors séjour' })).getByRole('button', { name: 'Bain nordique' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('group', { name: 'Logement' })).getByRole('button', { name: 'La Granja' })).toHaveAttribute('aria-pressed', 'false');
    const moments = within(screen.getByRole('group', { name: 'Moment' }));
    expect(moments.getAllByRole('button').map((b) => b.textContent)).toEqual(['Avant la séance', 'Pendant la séance', 'Après la séance']);
    expect(moments.getByRole('button', { name: 'Pendant la séance' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('follows the app’s language', async () => {
    stubApi(baseRoutes({ 'GET /me': demoBathMe({ language: 'en' }), 'GET /lodging': BATH_LODGING, 'GET /me/session': demoBathMe().session }));
    renderApp('/');
    expect(await screen.findByRole('button', { name: /Demo ·/ })).toHaveTextContent('Demo · Bain nordique · During the session');
  });

  it('a space choice calls the switch with `resourceId` and the current moment, and only that target', async () => {
    let current = stayMe();
    const { calls } = stubApi(baseRoutes({
      'GET /me': () => current,
      'GET /lodging': BATH_LODGING,
      'GET /me/session': demoBathMe().session,
      'POST /sessions/demo/switch': () => { current = demoBathMe(); return current; },
    }));
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Démo ·/ }));
    await user.click(screen.getByRole('button', { name: 'Bain nordique' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/sessions/demo/switch').body).toEqual({ resourceId: 5, moment: 'stay' }));
    await waitFor(() => expect(barOf()).toHaveTextContent('Démo · Bain nordique · Pendant la séance'));
  });

  it('a moment choice on a space keeps the space and calls the switch with `resourceId`', async () => {
    let current = demoBathMe();
    const { calls } = stubApi(baseRoutes({
      'GET /me': () => current,
      'GET /lodging': BATH_LODGING,
      'GET /me/session': demoBathMe().session,
      'POST /sessions/demo/switch': (body) => { current = demoBathMe({ mode: 'before', demo: { ...demoBathMe().demo, moment: body.moment } }); return current; },
    }));
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Démo ·/ }));
    await user.click(screen.getByRole('button', { name: 'Avant la séance' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/sessions/demo/switch').body).toEqual({ resourceId: 5, moment: 'preArrival' }));
    await waitFor(() => expect(barOf()).toHaveTextContent('Démo · Bain nordique · Avant la séance'));
  });

  it('a lodging choice from a space switches back to the lodging with `propertyId`', async () => {
    let current = demoBathMe();
    const { calls } = stubApi(baseRoutes({
      'GET /me': () => current,
      'GET /lodging': BATH_LODGING,
      'GET /me/session': demoBathMe().session,
      'POST /sessions/demo/switch': () => { current = stayMe(); return current; },
    }));
    renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Démo ·/ }));
    await user.click(screen.getByRole('button', { name: 'La Granja' }));
    await waitFor(() => expect(calls.find((c) => c.path === '/sessions/demo/switch').body).toEqual({ propertyId: 1, moment: 'stay' }));
    await waitFor(() => expect(barOf()).toHaveTextContent('Démo · La Granja · Pendant le séjour'));
  });
});
