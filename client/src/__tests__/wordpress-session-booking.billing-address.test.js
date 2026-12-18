// specs/resources/session-booking-billing-address.md rules 1-4a — « Réserver une séance »: the « Facturation » group is asked while the session costs something (the contact's name is not asked again),
// sent with the confirmation, refused at its field; a voucher that covers everything hides it; the city is suggested from a French postcode, on this form and on the gift voucher form.
import fs from 'node:fs';
import path from 'node:path';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  setup, pickSlot, fillWho, barButton, resetPage, validCode, flat,
} from './wordpressSessionFixtures';
import { loadBlock } from './wordpressBookingFixtures';

afterEach(() => { resetPage(); vi.unstubAllGlobals(); });

const group = () => document.querySelector('.gf-gv-billing');
const groupInputs = () => [...group().querySelectorAll('input')];

test('rules 1, 2 — the group (address, postcode, city, country) shows once a session that costs is chosen, with no name field', async () => {
  setup();
  await screen.findByText('Réserver une séance');
  expect(group().hidden).toBe(true);
  await pickSlot('10:00');
  expect(group().hidden).toBe(false);
  expect([...group().querySelectorAll('label')].map((l) => l.textContent)).toEqual(['Adresse', 'Code postal', 'Ville', 'Pays']);
  expect(group().querySelector('select').value).toBe('FR');
});

test('rule 3 — nothing is sent while the address is missing or wrong in France; the confirmation then carries it with its country', async () => {
  const { confirmations } = setup();
  await screen.findByText('Réserver une séance');
  await pickSlot('10:00');
  fillWho({ billing: null });
  fireEvent.click(barButton());
  expect(screen.getAllByText('Champ requis pour la facture.')).toHaveLength(3);
  expect(confirmations).toHaveLength(0);
  fillWho({ terms: false, billing: { street: '3 rue des Lilas', postcode: '0700', city: 'Privas' } });
  fireEvent.click(barButton());
  expect(screen.getByText('Code postal : 5 chiffres.')).toBeTruthy();
  expect(confirmations).toHaveLength(0);
  fireEvent.change(group().querySelector('select'), { target: { value: 'BE' } });
  fireEvent.click(barButton());
  await waitFor(() => expect(confirmations).toHaveLength(1));
  expect(confirmations[0].billing).toEqual({
    street: '3 rue des Lilas', postcode: '0700', city: 'Privas', country: 'BE',
  });
});

test('rule 3 — a BILLING_INVALID answer is said under its field, which is focused', async () => {
  const refusal = { status: 400, body: { error: { code: 'BILLING_INVALID', message: 'Code postal : 5 chiffres.', details: [{ field: 'billing.postcode' }] } } };
  setup({ routes: (method, p) => (p === '/sessions/confirm' ? refusal : null) });
  await screen.findByText('Réserver une séance');
  await pickSlot('10:00');
  fillWho();
  fireEvent.click(barButton());
  expect(await screen.findByText('Code postal : 5 chiffres.')).toBeTruthy();
  expect(document.activeElement).toBe(groupInputs()[1]);
});

test('rule 2 — a voucher that covers the whole session hides the group and sends no address; a paid add-on brings it back', async () => {
  const voucher = {
    kind: 'resource', title: 'Une heure de bain', number: 'BC-1', resource: { id: 3, name: 'Bain nordique', band: 'day', minutes: 60, stepMinutes: 60, maxMinutes: 720, maxPeople: 8 },
    contents: [], recipientName: 'Julien', senderName: 'Claire', message: '', expiresOn: '2099-01-01', usedOn: null, addOns: [], extraTime: { stepMinutes: 60, prices: [] }, horizonUntil: '2099-01-01', termsVersionId: 9, // date-literal-ok: a payload the mocked server answers
  };
  const sent = [];
  window.location.hash = `#bon=${validCode()}`;
  setup({
    routes: (method, p, body) => {
      if (p === '/gift-vouchers/use') return { status: 200, body: { data: voucher } };
      if (p === '/gift-vouchers/use/slots') {
        return { status: 200, body: { data: { horizonUntil: voucher.horizonUntil, days: [{ date: `${body.from.slice(0, 8)}20`, slots: [{ start: '10:00', end: '11:00', tag: 'in', supplementCents: 0, dueCents: 0, evening: false }] }] } } };
      }
      if (p === '/gift-vouchers/use/quote') {
        return { status: 200, body: { data: { date: body.start.slice(0, 10), start: '10:00', end: '11:00', included: [], supplement: null, extras: [], extrasCents: 0, dueCents: 0, totalCents: 5000, vat: [] } } };
      }
      if (p === '/gift-vouchers/use/confirm') { sent.push(body); return { status: 200, body: { data: { booked: true, date: body.start.slice(0, 10), start: '10:00', end: '11:00' } } }; }
      return null;
    },
  });
  await waitFor(() => expect(flat(document.querySelector('.gf-sb-msg').textContent)).toContain('Bon n° BC-1'));
  await pickSlot('10:00');
  expect(group().hidden).toBe(true);
  fillWho();
  fireEvent.click(barButton());
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0].billing).toBeUndefined();
});

const lookup = (answers) => vi.fn((url) => {
  const hit = answers[String(url).split('codePostal=')[1]];
  return hit === 'fail' ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, json: () => Promise.resolve(hit || []) });
});

test('rule 4a — a French postcode fills an empty city with its only commune, offers several as suggestions, never overwrites a typed city, and stays silent when the API fails', async () => {
  const fetchMock = lookup({ 75001: [{ nom: 'Paris' }], 74300: [{ nom: 'Cluses' }, { nom: 'Thyez' }], 12345: 'fail' });
  vi.stubGlobal('fetch', fetchMock);
  setup();
  await screen.findByText('Réserver une séance');
  await pickSlot('10:00');
  const [, postcode, city] = groupInputs();
  const type = (input, value) => fireEvent.input(input, { target: { value } });
  type(postcode, '75001');
  await waitFor(() => expect(city.value).toBe('Paris'));
  expect(fetchMock.mock.calls[0][0]).toBe('https://geo.api.gouv.fr/communes?fields=nom&codePostal=75001');
  type(postcode, '74300');
  await waitFor(() => expect(document.querySelectorAll(`#${city.getAttribute('list')} option`)).toHaveLength(2));
  expect(city.value).toBe('', 'a suggestion that no longer fits is withdrawn');
  type(city, 'Thyez');
  type(postcode, '75001');
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  expect(city.value).toBe('Thyez', 'a city typed by hand is kept');
  type(postcode, '12345');
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  expect(city.value).toBe('Thyez');
  fireEvent.change(group().querySelector('select'), { target: { value: 'BE' } });
  type(postcode, '75001');
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

test('rule 4a — a city the page suggested goes when the country or the postcode no longer gives it; another country asks nothing', async () => {
  const fetchMock = lookup({ 75001: [{ nom: 'Paris' }] });
  vi.stubGlobal('fetch', fetchMock);
  setup();
  await screen.findByText('Réserver une séance');
  await pickSlot('10:00');
  const [, postcode, city] = groupInputs();
  fireEvent.input(postcode, { target: { value: '75001' } });
  await waitFor(() => expect(city.value).toBe('Paris'));
  fireEvent.change(group().querySelector('select'), { target: { value: 'BE' } });
  expect(city.value).toBe('');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fireEvent.change(group().querySelector('select'), { target: { value: 'FR' } });
  await waitFor(() => expect(city.value).toBe('Paris'));
  fireEvent.input(postcode, { target: { value: '7500' } });
  expect(city.value).toBe('');
});

test('rule 4a — the gift voucher form shares the group and its city lookup', async () => {
  vi.stubGlobal('fetch', lookup({ 75001: [{ nom: 'Paris' }] }));
  document.body.innerHTML = '<div data-gf-gift-voucher></div>';
  const offer = {
    available: true, brand: 'Domaine Solio', termsVersionId: 4, termsVersion: 1, validityMonths: 18, ideas: [],
    campaigns: [{ slug: 'sejour', kind: 'lodging', title: 'Bon cadeau', validityMonths: 18, minAmountCents: 2000, maxAmountCents: 200000, ideas: [], termsVersionId: 4, back: { lineTemplate: '{amount}', validUntil: '' } }],
  };
  loadBlock('blocks/gift-voucher/view.js', {
    routes: (method, p) => (p === '/gift-vouchers/offer' ? { status: 200, body: { data: offer } } : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } }),
    assets: ['assets/voucher-code.js', 'assets/voucher-parts.js', 'assets/voucher-card.js'],
  });
  await screen.findByLabelText('Prénom');
  expect([...group().querySelectorAll('label')].map((l) => l.textContent)).toEqual(['Nom et prénom', 'Adresse', 'Code postal', 'Ville', 'Pays']);
  const [, , postcode, city] = groupInputs();
  fireEvent.input(postcode, { target: { value: '75001' } });
  await waitFor(() => expect(city.value).toBe('Paris'));
});

test('rule 4 — the connector registers the shared script as a dependency of both blocks', () => {
  const php = fs.readFileSync(path.resolve(__dirname, '../../../integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php'), 'utf8');
  expect(php).toContain("wp_register_script('gf-billing-parts'");
  expect(php).toContain("if ($name === 'gift-voucher' || $view === 'session-booking') {\n                $deps[] = 'gf-billing-parts';");
});
