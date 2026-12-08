// specs/guest-app/guest-app-heating-control.md rules 15-18, 19 — the room page renders what the server wrote: the header
// (live time, temperature, facts, curve, axis), the switch row and its state line, the setpoint card; locked states,
// offline, and the way back once the room is no longer pilotable.
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { heatedHome, heatingOf, homeRoutes } from './heatingFixtures';

const open = (heating) => { stubApi(homeRoutes({ 'GET /home': heatedHome(heating) })); renderApp('/domotique/r9'); };

describe('Chauffage — the room page (rules 16-19)', () => {
  it('shows the live time, the temperature, the facts, the axis, the switch row and the setpoint', async () => {
    open();
    expect(await screen.findByText('En direct · 18:42')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Chambre Marron' })).toBeInTheDocument();
    expect(screen.getByText('18,4')).toBeInTheDocument();
    expect(screen.getByText('min 12,7° · max 19,4° · Humidité 54 %')).toBeInTheDocument();
    // The curve names its host in an effect after the render that shows the live time: wait for it, never read it at once.
    expect(await screen.findByRole('group', { name: 'Température de la pièce sur les 10 dernières heures' })).toBeInTheDocument();
    expect(screen.getByText('il y a 10 h')).toBeInTheDocument();
    expect(screen.queryByText('consigne 20,0°')).toBeNull();
    expect(screen.getByText('maintenant')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Chauffe')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Consigne' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Consigne, toucher pour saisir : 20,0/ })).toBeInTheDocument();
  });

  it('frost: the switch is off, « Hors gel », and no setpoint card', async () => {
    open(heatingOf({ on: false, state: 'frost', stateLabel: 'Hors gel', statusLine: 'Hors gel', curve: { ...heatingOf().curve, setpointY: null, setpointLabel: null } }));
    expect(await screen.findByRole('switch', { name: 'Chauffage' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Hors gel')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2, name: 'Consigne' })).toBeNull();
  });

  it('rule 19 — fewer than 2 points: no curve, the header stays', async () => {
    open(heatingOf({ curve: null }));
    expect(await screen.findByText('18,4')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /dernières heures/ })).toBeNull();
    expect(screen.queryByText('il y a 10 h')).toBeNull();
  });

  it('rule 17 — the owner’s pill: switch and setpoint disabled, the reason as the state line', async () => {
    open(heatingOf({ state: 'host', stateLabel: 'Réglé par l’hôte', statusLine: 'Réglé par l’hôte', editable: false }));
    expect(await screen.findByText('Réglé par l’hôte')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Baisser la consigne' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Monter la consigne' })).toBeDisabled();
  });

  it('rule 17 — a window open says so and locks the controls', async () => {
    open(heatingOf({ state: 'window', stateLabel: 'Fenêtre ouverte', statusLine: 'Fenêtre ouverte', editable: false }));
    expect(await screen.findByText('Fenêtre ouverte')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toBeDisabled();
  });

  it('rule 18 — a room that is no longer pilotable sends the guest back to Domotique', async () => {
    stubApi(homeRoutes({ 'GET /home': heatedHome(null) }));
    renderApp('/domotique/r9');
    expect(await screen.findByRole('heading', { level: 1, name: 'Domotique' })).toBeInTheDocument();
  });

  it('rule 17 — offline: the last values, controls disabled, the banner', async () => {
    stubApi(homeRoutes({ 'GET /home': heatedHome() }));
    renderApp('/domotique/r9');
    expect(await screen.findByRole('switch', { name: 'Chauffage' })).toBeEnabled();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    window.dispatchEvent(new Event('offline'));
    expect(await screen.findByText('Hors connexion : le chauffage se commande de nouveau dès le retour du réseau.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Chauffage' })).toBeDisabled();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));
  });
});
