// specs/guest-app/guest-app.md rule 121 (loop December 3, guest-stay-8) — « Nous contacter » at the foot of the home while the lodging lists contacts and no contacts tile says it already;
// a booklet page without a cover is a compact row, not a photo card; a place category with no hours carries no « non renseignés » line.
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LODGING, ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

const CONTACTS = [{ name: 'Sophie', role: 'Accueil', phone: '04 75 00 00 00', telUrl: 'tel:0475000000' }];
const COVER = { url: '/uploads/guest-app/c.webp', sizes: null };
const INDEX = { version: 1, pages: [{ slug: 'wifi', title: 'Le wifi', cover: COVER }, { slug: 'depart', title: 'Votre départ', cover: null }, { slug: 'pepin', title: 'En cas de pépin', cover: null }] };

describe('home — « Nous contacter » (rule 121)', () => {
  it('is a line at the foot of the home that opens the contacts', async () => {
    stubApi(baseRoutes({ 'GET /lodging': { ...LODGING, contacts: CONTACTS } }));
    renderApp('/');
    fireEvent.click(await screen.findByRole('button', { name: 'Nous contacter' }));
    expect(await screen.findByRole('heading', { name: 'Urgences & contacts' })).toBeInTheDocument();
  });

  it('is not drawn without contacts, nor when the contacts tile is already there', async () => {
    stubApi(baseRoutes());
    const first = renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    expect(screen.queryByRole('button', { name: 'Nous contacter' })).toBeNull();
    first.unmount();
    stubApi(baseRoutes({ 'GET /lodging': { ...LODGING, contacts: CONTACTS }, 'GET /me': { ...ME_STAY, tiles: [...ME_STAY.tiles, { key: 'contacts', label: 'Contacts', order: 4 }] } }));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    expect(screen.queryByRole('button', { name: 'Nous contacter' })).toBeNull();
  });
});

describe('booklet index — compact rows (rule 121)', () => {
  it('a page without a cover is a row, a page with one stays a photo card', async () => {
    stubApi(baseRoutes({ 'GET /booklet': INDEX }));
    renderApp('/livret');
    await screen.findByText('Le wifi');
    expect(document.querySelectorAll('.bkcard').length).toBe(1);
    const rows = [...document.querySelectorAll('.bkrow')];
    expect(rows.map((r) => r.textContent)).toEqual(['Votre départ', 'En cas de pépin']);
    fireEvent.click(within(rows[0].parentElement).getByRole('button', { name: 'Votre départ' }));
  });
});
