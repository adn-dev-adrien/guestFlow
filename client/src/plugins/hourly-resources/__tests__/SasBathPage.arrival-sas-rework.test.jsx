// specs/sas/arrival-sas-rework.md rules 22-25 — the « Bain nordique » page of the property arrival SAS: booked and not-booked views, the planning inside the page
// (the guest app's slots and prices, greyed slots with their reason), the supplement said before the confirmation, the server's re-check on write.
import React from 'react';
import {
  render, screen, fireEvent, waitFor, within,
} from '@testing-library/react';
import { vi, beforeEach, test, expect } from 'vitest';

import SasBathPage from '../SasBathPage';
import plugin from '../index';
import { isShown, recapNotes } from '../sasBath';
import { pluginsApi } from '../../../services/pluginsApi';

vi.mock('../../../services/pluginsApi', () => ({ pluginsApi: { pluginRequest: vi.fn() } }));
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const DAY_1 = inDays(3);
const DAY_2 = inDays(4);

const slot = (start, over = {}) => ({
  start, startLabel: `${Number(start.slice(0, 2))} h`, end: `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:00`, label: `${Number(start.slice(0, 2))} h – ${Number(start.slice(0, 2)) + 1} h`, state: 'free', band: 'day', priceLabel: 'Sans supplément', supplement: 0, pickLabel: 'Inclus', ...over,
});
const SHIFTS = {
  mode: 'move',
  movable: true,
  days: [
    {
      date: DAY_1,
      label: 'lun. 7 déc.',
      available: true,
      slots: [
        slot('16:00', { state: 'unavailable', unavailable: true, reasonLabel: 'Réservé', pickLabel: 'Réservé', label: '16 h' }),
        slot('17:00'),
        slot('20:00', { state: 'evening', band: 'evening', supplement: 10, pickLabel: 'Soirée · +10 €' }),
      ],
    },
    { date: DAY_2, label: 'mar. 8 déc.', available: true, slots: [slot('18:00')] },
  ],
};
const BOOKED = {
  persons: 4,
  personsLabel: '4 personnes',
  resources: [{
    resourceId: 3, name: 'Bain nordique', hoursRemaining: 0, sessions: [{
      date: DAY_1, dayLabel: 'lun. 7 déc.', start: '18:00', startLabel: '18 h', durationLabel: '1 h', end: '19:00',
    }],
  }],
};
const NOT_BOOKED = { persons: 2, resources: [{ resourceId: 3, name: 'Bain nordique', hoursRemaining: 1, sessions: [] }] };

const answers = (map) => pluginsApi.pluginRequest.mockImplementation((path, options) => {
  const key = Object.keys(map).find((k) => path.includes(k));
  const value = map[key];
  return typeof value === 'function' ? value(path, options) : Promise.resolve(value);
});
const quote = (extra = {}) => ({
  total: 10, totalLabel: '10 €', supplementNotice: 'Supplément soirée : 10 €, ajouté au complément d’arrivée.', bathNotice: null, ...extra,
});

beforeEach(() => { pluginsApi.pluginRequest.mockReset(); });

test('rule 22 — booked: the day and time in large type, the party and the length, and « Changer »', () => {
  render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={vi.fn()} />);
  expect(screen.getByText('lun. 7 déc. · 18 h')).toBeInTheDocument();
  expect(screen.getByText('4 personnes · 1 h')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Changer' })).toBeInTheDocument();
  expect(screen.queryByText(/aucune séance planifiée/)).not.toBeInTheDocument();
});

test('rule 22 — not booked: the reminder with « Planifier » and « Plus tard »; « Plus tard » keeps the page passable', () => {
  render(<SasBathPage reservationId={9} data={NOT_BOOKED} onRefresh={vi.fn()} />);
  expect(screen.getByText('Bain nordique : aucune séance planifiée.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Planifier' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Plus tard' }));
  expect(screen.getByText('À planifier plus tard.')).toBeInTheDocument();
  expect(pluginsApi.pluginRequest).not.toHaveBeenCalled();
});

test('rule 22 — the page is hidden when the stay has no bath, shown when it has one; the recap names an unplanned bath', () => {
  const step = plugin.contributes['sas.arrival.steps'].find((s) => s.key === 'bath');
  expect(step.isShown({ resources: [], persons: 2 })).toBe(false);
  expect(step.isShown(undefined)).toBe(false);
  expect(isShown(BOOKED)).toBe(true);
  expect(step.isShown(NOT_BOOKED)).toBe(true);
  expect(recapNotes({}, NOT_BOOKED)).toEqual(['Bain nordique : aucune séance planifiée.']);
  expect(recapNotes({}, BOOKED)).toEqual([]);
  expect(step.payloadOf).toBeUndefined();
});

test('rule 25 — the old « Planifier » step is gone from the arrival SAS: one step, the bath page', () => {
  const steps = plugin.contributes['sas.arrival.steps'];
  expect(steps.map((s) => s.key)).toEqual(['bath']);
});

test('rule 23 — « Changer » opens the planning inside the page: days, slots with their price, unavailable slots greyed with the reason', async () => {
  answers({ 'bath/shifts': SHIFTS });
  render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Changer' }));
  await screen.findByRole('button', { name: /lun\. 7 déc\./ });
  expect(pluginsApi.pluginRequest).toHaveBeenCalledWith(`/guest-app/reservations/9/bath/shifts?resourceId=3&date=${DAY_1}&start=18:00`);
  expect(screen.getByRole('button', { name: /^20 h\s*Soirée · \+10 €$/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^17 h\s*Inclus$/ })).toBeInTheDocument();
  const off = screen.getByRole('button', { name: /^16 h\s*Réservé$/ });
  expect(off).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(off);
  expect(screen.getByText('16 h indisponible : réservé.')).toBeInTheDocument();
  expect(pluginsApi.pluginRequest.mock.calls.some(([path]) => path.includes('move/quote'))).toBe(false);
  expect(screen.getByRole('button', { name: /^Confirmer/ })).toBeDisabled();
});

test('rule 23 — a dearer slot says its supplement before the confirmation; confirming writes, reads the SAS again and returns to the booked view', async () => {
  const onRefresh = vi.fn().mockResolvedValue();
  answers({ 'bath/shifts': SHIFTS, 'move/quote': quote(), 'bath/move': { ok: true } });
  const { rerender } = render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={onRefresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Changer' }));
  fireEvent.click(await screen.findByRole('button', { name: /^20 h/ }));
  await screen.findByText(/ajouté au complément d’arrivée/);
  expect(pluginsApi.pluginRequest).toHaveBeenCalledWith('/guest-app/reservations/9/bath/move/quote', {
    method: 'POST', body: { resourceId: 3, date: DAY_1, start: '18:00', to: '20:00', toDate: DAY_1 },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer lun. 7 déc. · 20 h' }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  expect(pluginsApi.pluginRequest).toHaveBeenCalledWith('/guest-app/reservations/9/bath/move', {
    method: 'POST', body: { resourceId: 3, date: DAY_1, start: '18:00', to: '20:00', toDate: DAY_1, acceptedTotal: 10 },
  });
  rerender(<SasBathPage reservationId={9} data={{ ...BOOKED, resources: [{ ...BOOKED.resources[0], sessions: [{
    date: DAY_1, dayLabel: 'lun. 7 déc.', start: '20:00', startLabel: '20 h', durationLabel: '1 h', end: '21:00',
  }] }] }} onRefresh={onRefresh} />);
  expect(await screen.findByText('Séance enregistrée.')).toBeInTheDocument();
  expect(screen.getByText('lun. 7 déc. · 20 h')).toBeInTheDocument();
});

test('rule 23 — a cheaper band says what happens to the money (never a refund of what is collected)', async () => {
  answers({
    'bath/shifts': SHIFTS, 'move/quote': quote({ total: 0, totalLabel: '0 €', supplementNotice: null, bathNotice: 'Le supplément déjà réglé n’est pas remboursable.' }),
  });
  render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Changer' }));
  fireEvent.click(await screen.findByRole('button', { name: /^17 h/ }));
  expect(await screen.findByText('Le supplément déjà réglé n’est pas remboursable.')).toBeInTheDocument();
  expect(screen.queryByText(/ajouté au complément/)).not.toBeInTheDocument();
});

test('rule 24 — PRICE_CHANGED: the new price is shown and nothing is written; the second confirm carries it', async () => {
  const onRefresh = vi.fn().mockResolvedValue();
  let moves = 0;
  answers({
    'bath/shifts': SHIFTS,
    'move/quote': quote(),
    'bath/move': (path, options) => {
      moves += 1;
      if (moves === 1) return Promise.reject(Object.assign(new Error('Prix modifié.'), { status: 409, code: 'PRICE_CHANGED', total: 15, totalLabel: '15 €', supplementNotice: 'Supplément soirée : 15 €, ajouté au complément d’arrivée.' }));
      expect(options.body.acceptedTotal).toBe(15);
      return Promise.resolve({ ok: true });
    },
  });
  render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={onRefresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Changer' }));
  fireEvent.click(await screen.findByRole('button', { name: /^20 h/ }));
  await screen.findByText(/Supplément soirée : 10 €/);
  fireEvent.click(screen.getByRole('button', { name: /^Confirmer/ }));
  expect(await screen.findByText(/Le prix a changé/)).toBeInTheDocument();
  expect(screen.getByText(/Supplément soirée : 15 €/)).toBeInTheDocument();
  expect(onRefresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /^Confirmer/ }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
});

test('rule 24 — a slot taken meanwhile (409): the choice is dropped, the grid is read again and the page says so', async () => {
  let shifts = 0;
  answers({
    'bath/shifts': () => { shifts += 1; return Promise.resolve(SHIFTS); },
    'move/quote': quote(),
    'bath/move': () => Promise.reject(Object.assign(new Error('x'), { status: 409, code: 'SLOT_UNAVAILABLE' })),
  });
  const onRefresh = vi.fn();
  render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={onRefresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Changer' }));
  fireEvent.click(await screen.findByRole('button', { name: /^20 h/ }));
  await screen.findByText(/ajouté au complément/);
  fireEvent.click(screen.getByRole('button', { name: /^Confirmer/ }));
  expect(await screen.findByText('Ce créneau n’est plus disponible.')).toBeInTheDocument();
  await waitFor(() => expect(shifts).toBe(2));
  expect(onRefresh).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /^Confirmer/ })).toBeDisabled();
});

test('rule 23 — not booked: « Planifier » plans a first session through the same engine (no session in the request)', async () => {
  const onRefresh = vi.fn().mockResolvedValue();
  answers({ 'bath/shifts': { ...SHIFTS, mode: 'plan' }, 'move/quote': quote({ total: 0, totalLabel: '0 €', supplementNotice: null }), 'bath/move': { ok: true } });
  render(<SasBathPage reservationId={9} data={NOT_BOOKED} onRefresh={onRefresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Planifier' }));
  fireEvent.click(await screen.findByRole('button', { name: /^17 h/ }));
  await waitFor(() => expect(pluginsApi.pluginRequest).toHaveBeenCalledWith('/guest-app/reservations/9/bath/move/quote', { method: 'POST', body: { resourceId: 3, to: '17:00', toDate: DAY_1 } }));
  expect(pluginsApi.pluginRequest).toHaveBeenCalledWith('/guest-app/reservations/9/bath/shifts?resourceId=3');
  const confirm = await screen.findByRole('button', { name: 'Confirmer lun. 7 déc. · 17 h' });
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  expect(within(document.body).queryByText(/ajouté au complément/)).not.toBeInTheDocument();
});

test('rule 23 — the planning of another day: its slots replace the grid, the choice is dropped', async () => {
  answers({ 'bath/shifts': SHIFTS, 'move/quote': quote() });
  render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Changer' }));
  fireEvent.click(await screen.findByRole('button', { name: /^17 h/ }));
  fireEvent.click(screen.getByRole('button', { name: /mar\. 8 déc\./ }));
  expect(screen.getByRole('button', { name: /^18 h/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^17 h/ })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Confirmer/ })).toBeDisabled();
});

test('rule 23 — a session that heats: the server’s warning first, « Déplacer quand même » asks again with force, and the write carries it', async () => {
  const onRefresh = vi.fn().mockResolvedValue();
  const heating = (body) => Promise.reject(Object.assign(new Error('Le bain est déjà en chauffe.'), {
    status: 409, code: 'SESSION_HEATING', warning: 'Le bain est déjà en chauffe.', body,
  }));
  answers({
    'bath/shifts': SHIFTS,
    'move/quote': (path, options) => (options.body.force ? Promise.resolve(quote()) : heating()),
    'bath/move': (path, options) => (options.body.force ? Promise.resolve({ ok: true }) : heating()),
  });
  render(<SasBathPage reservationId={9} data={BOOKED} onRefresh={onRefresh} />);
  fireEvent.click(screen.getByRole('button', { name: 'Changer' }));
  fireEvent.click(await screen.findByRole('button', { name: /^20 h/ }));
  expect(await screen.findByText('Le bain est déjà en chauffe.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Confirmer/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Déplacer quand même' }));
  await screen.findByText(/ajouté au complément d’arrivée/);
  expect(screen.queryByRole('button', { name: 'Déplacer quand même' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Confirmer/ }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  expect(pluginsApi.pluginRequest).toHaveBeenCalledWith('/guest-app/reservations/9/bath/move', {
    method: 'POST', body: { resourceId: 3, date: DAY_1, start: '18:00', to: '20:00', toDate: DAY_1, acceptedTotal: 10, force: true },
  });
});

test('rule 22 — the page says nothing it did not receive: hour, length and party come from the server’s labels', () => {
  const data = {
    persons: 3, personsLabel: 'trois convives',
    resources: [{
      resourceId: 3, name: 'Bain nordique', hoursRemaining: 0, sessions: [{
        date: DAY_1, dayLabel: 'lun. 7 déc.', start: '18:00', end: '20:00', startLabel: 'dix-huit heures', durationLabel: 'deux heures',
      }],
    }],
  };
  render(<SasBathPage reservationId={9} data={data} onRefresh={vi.fn()} />);
  expect(screen.getByText('lun. 7 déc. · dix-huit heures')).toBeInTheDocument();
  expect(screen.getByText('trois convives · deux heures')).toBeInTheDocument();
});
