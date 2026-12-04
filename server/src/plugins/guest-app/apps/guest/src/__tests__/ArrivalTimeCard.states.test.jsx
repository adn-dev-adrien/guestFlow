// specs/guest-app/guest-app-arrival-time.md rules 1-4 and §6 — the home's arrival card: « to say », « said » and « payment awaited » in the server's words, right under the
// stay card and above the bath card; its buttons open the hour sheet or the card payment's own link.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { card as bathCard, meWith } from './bathPlanFixtures';
import {
  CARD_PENDING, CARD_SAID, CARD_SAY, arrivalRoutes, meWithArrival,
} from './arrivalTimeFixtures';

afterEach(() => vi.unstubAllGlobals());

describe('home — the arrival card', () => {
  it('to say: the question, the day, « Indiquer l’heure »', async () => {
    stubApi(arrivalRoutes());
    renderApp('/');
    expect(await screen.findByText('À quelle heure pensez-vous arriver ?')).toBeInTheDocument();
    expect(screen.getByText('samedi 5 décembre')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Indiquer l’heure' })).toBeInTheDocument();
  });

  it('said: the fiche’s hour as the server worded it, « Changer l’heure »', async () => {
    stubApi(arrivalRoutes({}, CARD_SAID));
    renderApp('/');
    expect(await screen.findByText('Arrivée prévue à 18 h')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Changer l’heure' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reprendre le paiement' })).toBeNull();
  });

  it('pending: « Reprendre le paiement » goes to the payment link, « Changer l’heure » opens the sheet', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const { calls } = stubApi(arrivalRoutes({}, CARD_PENDING));
    renderApp('/');
    await screen.findByText('Arrivée à 14 h en attente de paiement');
    fireEvent.click(screen.getByRole('button', { name: 'Reprendre le paiement' }));
    expect(assign).toHaveBeenCalledWith('https://pay.example.test/l/arrival');
    expect(calls.some((c) => c.path === '/arrival-time')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Changer l’heure' }));
    expect(await screen.findByRole('group', { name: 'Heure d’arrivée' })).toBeInTheDocument();
  });

  it('no card in /me, no card on the home', async () => {
    stubApi(arrivalRoutes({ 'GET /me': meWithArrival(undefined) }));
    renderApp('/');
    await screen.findByText('Bonjour Marie');
    expect(screen.queryByText('Votre arrivée')).toBeNull();
  });

  it('sits right under the stay card and above the bath card', async () => {
    stubApi(arrivalRoutes({ 'GET /me': meWithArrival(CARD_SAY, { bath: meWith([bathCard()]).bath }) }));
    renderApp('/');
    const arrival = (await screen.findByText('À quelle heure pensez-vous arriver ?')).closest('section');
    const bath = screen.getByText('1 h offerte à programmer').closest('section');
    const stay = screen.getByText('Jour 2 sur 4').closest('section, div');
    const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(stay, arrival)).toBe(true);
    expect(follows(arrival, bath)).toBe(true);
  });

  it('the action opens the sheet, which reads the hours', async () => {
    const { calls } = stubApi(arrivalRoutes());
    renderApp('/');
    fireEvent.click(await screen.findByRole('button', { name: 'Indiquer l’heure' }));
    await waitFor(() => expect(calls.filter((c) => c.path === '/arrival-time' && c.method === 'GET')).toHaveLength(1));
    expect(await screen.findByRole('button', { name: /^14 h/ })).toBeInTheDocument();
  });
});
