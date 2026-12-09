// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 19 — the « Urgences & contacts » sheet renders the call, WhatsApp and e-mail links exactly as the
// server sends them, and draws no button for a link the server did not send.
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ME_STAY, LODGING, baseRoutes, renderApp, stubApi,
} from './guestFixtures';

afterEach(() => vi.unstubAllGlobals());

const FULL = {
  name: 'Sophie', role: 'Accueil', phone: '06 12 34 56 78', telUrl: 'tel:0612345678', whatsapp: '+33 6 12 34 56 78', whatsappUrl: 'https://wa.me/33612345678', email: 's@x.test', mailto: 'mailto:s@x.test',
};
const PHONE_ONLY = { name: 'Adrien', telUrl: 'tel:0600000000', phone: '06 00 00 00 00' };
const NAME_ONLY = { name: 'Claire' };

describe('« Urgences & contacts » sheet (rule 19)', () => {
  it('shows Appeler, WhatsApp and E-mail from the server links, and only the ones sent', async () => {
    stubApi(baseRoutes({ 'GET /me': { ...ME_STAY, tiles: [...ME_STAY.tiles, { key: 'contacts', label: 'Urgences & contacts', order: 9 }] }, 'GET /lodging': { ...LODGING, contacts: [FULL, PHONE_ONLY, NAME_ONLY] } }));
    renderApp('/');
    fireEvent.click(await screen.findByRole('button', { name: /Urgences/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByRole('link', { name: /Appeler/ }).map((a) => a.getAttribute('href'))).toEqual(['tel:0612345678', 'tel:0600000000']);
    expect(within(dialog).getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', 'https://wa.me/33612345678');
    expect(within(dialog).getByRole('link', { name: /E-mail/ })).toHaveAttribute('href', 'mailto:s@x.test');
    expect(within(dialog).getAllByRole('link')).toHaveLength(4);
  });
});
