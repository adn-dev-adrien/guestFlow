// specs/guest-app/guest-app-arrival-signal.md rules 5-9 — the confirmation: nothing is sent before « Confirmer », « Annuler » sends nothing, no network keeps « Confirmer » and queues nothing, a refusal is the server’s sentence and the home is read again.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE, renderApp, stubApi } from './guestFixtures';
import { signalRoutes } from './arrivalSignalFixtures';

afterEach(() => vi.unstubAllGlobals());

const openSheet = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Signaler mon arrivée' }));
  return screen.findByRole('dialog', { name: 'Prévenir l’équipe de votre arrivée ?' });
};
const posts = (calls) => calls.filter((c) => c.method === 'POST' && c.path === '/arrival-signal');
const meReads = (calls) => calls.filter((c) => c.method === 'GET' && c.path === '/me');

describe('« Signaler mon arrivée » — the confirmation sheet', () => {
  it('rule 5: the tap asks first, with the notification line; nothing is sent', async () => {
    const { calls } = stubApi(signalRoutes().routes);
    renderApp('/');
    const dialog = await openSheet();
    expect(dialog).toHaveTextContent('L’équipe reçoit une notification sur son téléphone.');
    expect(screen.getByRole('button', { name: 'Confirmer' })).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
  });

  it('rule 5: « Annuler » closes the sheet without sending anything', async () => {
    const { calls } = stubApi(signalRoutes().routes);
    renderApp('/');
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Prévenir l’équipe de votre arrivée ?' })).toBeNull());
    expect(posts(calls)).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Signaler mon arrivée' })).toBeInTheDocument();
  });

  it('rules 6-7: « Confirmer » posts once, the home is read again and shows the stored hour', async () => {
    const { calls } = stubApi(signalRoutes().routes);
    renderApp('/');
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('L’équipe est prévenue · 16 h 42')).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(1);
    expect(meReads(calls).length).toBeGreaterThan(1);
    expect(screen.queryByRole('button', { name: 'Signaler mon arrivée' })).toBeNull();
  });

  it('rule 8: no network — the sheet stays with « Confirmer » and the server-free message; nothing is queued', async () => {
    const { calls } = stubApi(signalRoutes({ post: OFFLINE }).routes);
    renderApp('/');
    await openSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('Pas de réseau. Réessayez dans un instant.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmer' })).toBeEnabled();
    expect(posts(calls)).toHaveLength(1);
  });

  it('rule 9: a refusal shows the server’s sentence, drops « Confirmer » and reads the home again', async () => {
    const refusal = { status: 409, error: { code: 'ARRIVAL_DONE', message: 'Votre arrivée est déjà enregistrée.' } };
    const { calls } = stubApi(signalRoutes({ post: refusal }).routes);
    renderApp('/');
    await openSheet();
    const before = meReads(calls).length;
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('Votre arrivée est déjà enregistrée.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull();
    await waitFor(() => expect(meReads(calls).length).toBeGreaterThan(before));
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeInTheDocument();
  });
});
