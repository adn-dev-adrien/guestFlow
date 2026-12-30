// specs/guest-app/guest-app-estate-map.md rule 12 and §6 — without WebGL the cards are a list and open in the same sheet; the portraits
// open full screen and the before / after slider answers the keyboard.
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, stubApi } from './guestFixtures';
import { estateRoutes } from './estateFixtures';

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null); });

describe('Le domaine — the list', () => {
  it('rule 12: lists every card, the locked one saying so, and opens one in the sheet', async () => {
    const user = userEvent.setup();
    stubApi(estateRoutes());
    renderApp('/domaine');
    expect(await screen.findByRole('button', { name: /Les chèvres.*Pour le jour de l'arrivée/ })).toBeInTheDocument();
    const row = screen.getByRole('button', { name: /Les brebis/ });
    await user.click(row);
    expect(screen.getByRole('dialog', { name: 'Les brebis' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByRole('dialog', { name: 'Les brebis' })).toBeNull();
    expect(row).toHaveFocus();
  });

  it('a portrait opens full screen with its text; Escape closes the photo only; the slider moves', async () => {
    const user = userEvent.setup();
    stubApi(estateRoutes());
    renderApp('/domaine');
    await user.click(await screen.findByRole('button', { name: /Les brebis/ }));
    await user.click(screen.getByRole('button', { name: /Pâquerette/ }));
    expect(screen.getByRole('dialog', { name: 'Photos' })).toHaveTextContent('Toujours la première.');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Photos' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Les brebis' })).toBeInTheDocument();
    const slider = screen.getByRole('slider', { name: 'Comparer avant et après' });
    fireEvent.change(slider, { target: { value: '80' } });
    expect(slider.parentElement.style.getPropertyValue('--x')).toBe('80%');
    const results = await axe.run(document.body, { rules: { region: { enabled: false }, 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
