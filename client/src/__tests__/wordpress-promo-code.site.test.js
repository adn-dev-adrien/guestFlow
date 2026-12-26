// specs/site/promo-codes.md rules 5-7, 10, 13-14 — the connector's « Code promo »: the field exists only while GuestFlow says a code is active for the product, the typed code travels with the
// quote and the confirmation, GuestFlow's line and refusals are drawn as they come, a session made free is booked without the bank, and the proxy forwards the field to the four routes that read it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  pickSlot, fillWho, setup, resetPage, barButton,
} from './wordpressSessionFixtures';
import { sessionQuote } from './wordpressSessionFixtures';
import { phpFunction, proxySource, tableRoutes } from './wordpressProxyRoutes';

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../integrations/wordpress/guestflow-booking');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

afterEach(resetPage);

const withPromo = (body, extra = {}) => {
  const answer = sessionQuote(body);
  answer.body.data.promoCodeTargets = ['session'];
  return { status: 200, body: { data: { ...answer.body.data, ...extra } } };
};

const field = () => document.querySelector('.gf-promo');
const input = () => document.querySelector('.gf-promo input');

test('rule 10 — the « Code promo » field is not offered while no code is active for a session', async () => {
  setup();
  await pickSlot();
  expect(field().hidden).toBe(true);
});

test('rules 6-8, 14 — the link opens the field; the typed code is sent with the quote; GuestFlow\'s line and net amount are drawn, « Retirer » takes it off', async () => {
  const quotes = [];
  const { calls } = setup({
    routes: (method, p, body) => {
      if (p !== '/sessions/quote') return null;
      quotes.push(body);
      if (body.promoCode) return withPromo(body, { promo: { code: 'NOEL25', label: 'Code NOEL25 (−10 %)', discountCents: 500 }, dueCents: 4500 });
      return withPromo(body);
    },
  });
  await pickSlot();
  expect(field().hidden).toBe(false);
  expect(document.querySelector('.gf-promo-row').hidden).toBe(true);
  fireEvent.click(screen.getByText('Code promo'));
  fireEvent.change(input(), { target: { value: 'noel25' } });
  fireEvent.click(document.querySelector('.gf-promo-apply'));
  await waitFor(() => expect(quotes.at(-1).promoCode).toBe('noel25'));
  await waitFor(() => expect(document.querySelector('.gf-summary').textContent).toContain('Code NOEL25 (−10 %)'));
  expect(document.querySelector('.gf-summary').textContent).toMatch(/− 5\s€/);
  expect(document.querySelector('.gf-promo-remove').hidden).toBe(false);
  expect(calls.length).toBeGreaterThan(0);
  fireEvent.click(document.querySelector('.gf-promo-remove'));
  await waitFor(() => expect(quotes.at(-1).promoCode).toBeUndefined());
  expect(input().value).toBe('');
});

test('rule 7 — a refused code is said under the field in GuestFlow\'s words, is not sent again, and the session stays priced', async () => {
  const quotes = [];
  setup({
    routes: (method, p, body) => {
      if (p !== '/sessions/quote') return null;
      quotes.push(body);
      return body.promoCode ? withPromo(body, { promoRefusal: { code: 'PROMO_ENDED', message: 'Ce code est terminé.' } }) : withPromo(body);
    },
  });
  await pickSlot();
  fireEvent.click(screen.getByText('Code promo'));
  fireEvent.change(input(), { target: { value: 'VIEUX' } });
  fireEvent.click(document.querySelector('.gf-promo-apply'));
  expect(await screen.findByText('Ce code est terminé.')).toBeTruthy();
  const sent = quotes.filter((q) => q.promoCode).length;
  expect(sent).toBe(1);
  fireEvent.click(document.querySelector('.gf-sb-slot[data-start="19:00"]'));
  await waitFor(() => expect(quotes.length).toBeGreaterThan(sent + 1));
  expect(quotes.filter((q) => q.promoCode).length).toBe(1);
  expect(document.querySelector('.gf-summary').textContent).toMatch(/À payer/);
});

test('rule 14 — the code travels with the confirmation; a code refused there is said on the field and the price shown again; a free session is booked with no bank', async () => {
  let confirmations = 0;
  const { confirmations: bodies } = setup({
    routes: (method, p, body) => {
      if (p === '/sessions/quote') return withPromo(body, body.promoCode ? { promo: { code: 'NOEL25', label: 'Code NOEL25', discountCents: 500 }, dueCents: 4500 } : {});
      if (p === '/sessions/confirm') {
        confirmations += 1;
        if (confirmations === 1) return { status: 422, body: { error: { code: 'PROMO_UNAVAILABLE', message: 'Ce code n’est plus disponible.', details: [{ field: 'promoCode' }] } } };
        return { status: 200, body: { data: { booked: true, free: true, dueCents: 0, date: body.start.slice(0, 10), start: '10:00', end: '11:00' } } };
      }
      return null;
    },
  });
  await pickSlot();
  fireEvent.click(screen.getByText('Code promo'));
  fireEvent.change(input(), { target: { value: 'NOEL25' } });
  fireEvent.click(document.querySelector('.gf-promo-apply'));
  await waitFor(() => expect(document.querySelector('.gf-summary').textContent).toContain('Code NOEL25'));
  fillWho();
  fireEvent.click(barButton());
  expect(await screen.findByText('Ce code n’est plus disponible.')).toBeTruthy();
  expect(bodies).toHaveLength(0);
  fireEvent.click(barButton());
  await waitFor(() => expect(document.querySelector('.gf-sb-done')).toBeTruthy());
  expect(document.querySelector('.gf-sb-done').textContent).toMatch(/Séance réservée/);
});

test('the proxy forwards promoCode to the voucher price and order and to the session quote and confirm; the stay\'s quote and request relay the whole body', () => {
  const proxy = proxySource();
  const routes = tableRoutes(proxy);
  ['/gift-vouchers/offer/price', '/gift-vouchers/orders', '/sessions/quote', '/sessions/confirm'].forEach((upstream) => {
    expect(routes.find((e) => e.upstream === upstream && e.method === 'POST').fields.promoCode, upstream).toBe('string');
  });
  expect(routes.find((e) => e.upstream === '/quote').fields).toBe('*');
  expect(phpFunction(proxy, 'post_booking_request')).not.toContain('voucher_fields');
});

test('the strings of the field are in the plugin, and in English', () => {
  const blocks = read('includes/class-gf-blocks.php');
  ['promoLink', 'promoApply', 'promoRemove', 'gvGetFree'].forEach((key) => expect(blocks).toContain(`'${key}'`));
  const po = read('languages/guestflow-booking-en_GB.po');
  expect(po).toContain('msgid "Code promo"\nmsgstr "Promo code"');
  expect(po).toContain('msgid "Recevoir le bon"\nmsgstr "Get the voucher"');
  expect(po).toContain('msgid "Appliquer le code"\nmsgstr "Apply code"');
  expect(po).toContain('msgid "Retirer le code"\nmsgstr "Remove code"');
});
