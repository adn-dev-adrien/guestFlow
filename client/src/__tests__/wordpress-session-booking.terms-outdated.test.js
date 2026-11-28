// specs/site/site-outside-resource-booking.md rule 39 — « Les conditions ont changé » is not a dead end: the refusal carries the current version, the block adopts it, unticks the box and
// keeps the server's sentence, so the second confirmation (paid online, or with a voucher) sends the NEW id.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  BATH, setup, pickSlot, fillWho, barButton, validCode, resetPage,
} from './wordpressSessionFixtures';

afterEach(resetPage);

const OUTDATED = {
  status: 422,
  body: {
    error: {
      code: 'TERMS_OUTDATED', message: 'Les conditions ont changé : relire et accepter la dernière version.', details: [{ field: 'terms', currentVersionId: 11, currentVersion: 2 }],
    },
  },
};
const checkbox = () => document.querySelector('.gf-cgv-accept input');

test('rule 39 — paid online: after the refusal the box is unticked, the sentence stays, and the second confirm carries the current version', async () => {
  const sent = [];
  setup({
    routes: (m, p, body) => {
      if (p !== '/sessions/confirm') return null;
      sent.push(body.termsVersionId);
      return body.termsVersionId === 11 ? null : OUTDATED;
    },
  });
  await screen.findByText('Réserver une séance');
  await pickSlot('10:00');
  fillWho();
  fireEvent.click(barButton());
  await waitFor(() => expect(sent).toEqual([9]));
  await waitFor(() => expect(checkbox().checked).toBe(false));
  expect(document.body.textContent).toContain('Les conditions ont changé : relire et accepter la dernière version.');
  fireEvent.click(checkbox());
  fireEvent.click(barButton());
  await waitFor(() => expect(sent).toEqual([9, 11]));
});

test('rule 39 — with a voucher: the same adoption on « Mon bain »', async () => {
  const sent = [];
  const VOUCHER = {
    kind: 'resource',
    title: 'Un bain',
    number: 'BC-1',
    resource: {
      id: 3, name: 'Bain nordique', band: 'day', minutes: 60, stepMinutes: 60, maxMinutes: 720, maxPeople: 8,
    },
    contents: [{ kind: 'session', label: 'Bain nordique', detail: '1 h en journée', qty: 1 }],
    recipientName: 'Julien',
    senderName: 'Claire',
    message: '',
    expiresOn: '2099-01-01', // date-literal-ok: a payload the mocked server answers; the screen only shows it
    usedOn: null,
    addOns: [],
    extraTime: null,
    horizonUntil: BATH.horizonUntil,
    termsVersionId: 9,
  };
  const day = (from) => `${from.slice(0, 8)}20`;
  setup({
    routes: (m, p, body) => {
      if (p === '/gift-vouchers/use') return { status: 200, body: { data: VOUCHER } };
      if (p === '/gift-vouchers/use/slots') {
        return { status: 200, body: { data: { horizonUntil: BATH.horizonUntil, days: [{ date: day(body.from), slots: [{ start: '10:00', end: '11:00', tag: 'in', supplementCents: 0, dueCents: 0, evening: false }] }] } } };
      }
      if (p === '/gift-vouchers/use/quote') {
        return {
          status: 200,
          body: {
            data: {
              date: body.start.slice(0, 10), start: '10:00', end: '11:00', included: [{ label: 'Bain nordique · 1 h', detail: null, qty: 1, valueCents: 5000, vatRate: 10 }], supplement: null, extras: [], extrasCents: 0, dueCents: 0, totalCents: 5000, vat: [],
            },
          },
        };
      }
      if (p === '/gift-vouchers/use/confirm') {
        sent.push(body.termsVersionId);
        return body.termsVersionId === 11 ? { status: 200, body: { data: { booked: true, date: body.start.slice(0, 10), start: '10:00', end: '11:00' } } } : OUTDATED;
      }
      return null;
    },
  });
  await screen.findByLabelText('Code bon cadeau');
  fireEvent.change(screen.getByLabelText('Code bon cadeau'), { target: { value: validCode() } });
  fireEvent.click(screen.getByText('Appliquer'));
  await screen.findByText('Retirer');
  await pickSlot('10:00');
  fillWho();
  fireEvent.click(barButton());
  await waitFor(() => expect(sent).toEqual([9]));
  await waitFor(() => expect(checkbox().checked).toBe(false));
  fireEvent.click(checkbox());
  fireEvent.click(barButton());
  await waitFor(() => expect(sent).toEqual([9, 11]));
});
