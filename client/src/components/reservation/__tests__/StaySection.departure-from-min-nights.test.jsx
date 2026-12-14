// specs/reservations/multi-property-stays.md rules 1, 24-26 — « Logement » lists the properties then the compositions plugins contribute; setting the
// arrival proposes the departure at the server's minimum stay when the departure is empty or too short (a longer stay is kept), for the right
// properties (the fiche's; the chosen ones in multi; every property in a privatization); the helper line under the dates says why.
import React, { useState } from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

vi.mock('../../MiniPlanningStrip', () => ({ default: () => <div data-testid="mini-planning-strip" /> }));
vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getMinNights: vi.fn() } }));

import { catalogueApi } from '../../../services/catalogueApi';
import useDepartureFromMinNights from '../../../hooks/useDepartureFromMinNights';
import { ReservationFormProvider } from '../ReservationFormContext';
import StaySection from '../StaySection';
import { makeMockContext } from './mockReservationForm';

// date-literal-ok: dates only travel to the mocked API, nothing compares them with today
const ARRIVAL = '2027-07-10';
const ANSWER = { minNights: 3, propertyId: 1, propertyName: 'La Granja', seasonLabel: 'haute saison' };

// The fiche's own wiring: the hook beside a StaySection whose date handler asks for the departure.
function Fiche({ initial, propertyIds = [1] }) {
  const [form, setForm] = useState({ startDate: '', endDate: '', ...initial });
  const { note, proposeDeparture, clearNote } = useDepartureFromMinNights({
    form,
    setDeparture: (endDate) => setForm((prev) => ({ ...prev, endDate })),
    propertyIds,
  });
  const ctx = makeMockContext({
    form,
    departureNote: note,
    handleManualDateInputChange: (changes) => {
      setForm((prev) => ({ ...prev, ...changes }));
      clearNote();
      if (changes.startDate) proposeDeparture(changes.startDate);
    },
  });
  return <ReservationFormProvider value={ctx}><StaySection /></ReservationFormProvider>;
}

const arrive = (value = ARRIVAL) => fireEvent.change(screen.getByLabelText("Date d'arrivée"), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.getMinNights.mockResolvedValue(ANSWER);
});

test('rule 24 — an empty departure is set to arrival + the minimum, and the helper says why', async () => {
  render(<Fiche />);
  arrive();
  await waitFor(() => expect(screen.getByLabelText('Date de départ')).toHaveValue('2027-07-13')); // date-literal-ok: a date shown or shifted, nothing compares it with today
  expect(catalogueApi.getMinNights).toHaveBeenCalledWith(ARRIVAL, [1]);
  expect(screen.getByTestId('departure-note')).toHaveTextContent('Départ posé à 3 nuits : minimum La Granja en haute saison.');
});

test('rule 24 — a departure shorter than the minimum is pushed to it', async () => {
  render(<Fiche initial={{ endDate: '2027-07-11' }} />); // date-literal-ok: a date shown or shifted, nothing compares it with today
  arrive();
  await waitFor(() => expect(screen.getByLabelText('Date de départ')).toHaveValue('2027-07-13')); // date-literal-ok: a date shown or shifted, nothing compares it with today
});

test('rule 24 — a longer stay already entered is kept, with no helper line', async () => {
  render(<Fiche initial={{ endDate: '2027-07-20' }} />); // date-literal-ok: a date shown or shifted, nothing compares it with today
  arrive();
  await waitFor(() => expect(catalogueApi.getMinNights).toHaveBeenCalled());
  expect(screen.getByLabelText('Date de départ')).toHaveValue('2027-07-20'); // date-literal-ok: a date shown or shifted, nothing compares it with today
  expect(screen.queryByTestId('departure-note')).toBeNull();
});

test('rule 24 — the season is left out of the sentence when the server names none; one night reads « nuit »', async () => {
  catalogueApi.getMinNights.mockResolvedValue({ minNights: 1, propertyName: 'Estiva', seasonLabel: null });
  render(<Fiche initial={{ endDate: '2027-07-10' }} />); // date-literal-ok: a date shown or shifted, nothing compares it with today
  arrive();
  await waitFor(() => expect(screen.getByTestId('departure-note')).toHaveTextContent('Départ posé à 1 nuit : minimum Estiva.'));
});

test('rule 25 — a multi fiche asks for its chosen properties, a privatization for every property', async () => {
  const first = render(<Fiche propertyIds={[2, 3]} />);
  arrive();
  await waitFor(() => expect(catalogueApi.getMinNights).toHaveBeenCalledWith(ARRIVAL, [2, 3]));
  first.unmount();

  render(<Fiche propertyIds={[1, 2, 3]} />);
  arrive('2027-08-01'); // date-literal-ok: a date shown or shifted, nothing compares it with today
  await waitFor(() => expect(catalogueApi.getMinNights).toHaveBeenLastCalledWith('2027-08-01', [1, 2, 3])); // date-literal-ok: a date shown or shifted, nothing compares it with today
});

test('rule 24 — editing the departure by hand clears the helper line; a failed read leaves the dates alone', async () => {
  render(<Fiche />);
  arrive();
  await screen.findByTestId('departure-note');
  fireEvent.change(screen.getByLabelText('Date de départ'), { target: { value: '2027-07-15' } }); // date-literal-ok: a date shown or shifted, nothing compares it with today
  expect(screen.getByLabelText('Date de départ')).toHaveValue('2027-07-15'); // date-literal-ok: a date shown or shifted, nothing compares it with today

  catalogueApi.getMinNights.mockRejectedValue(new Error('down'));
  arrive('2027-09-01'); // date-literal-ok: a date shown or shifted, nothing compares it with today
  await waitFor(() => expect(catalogueApi.getMinNights).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText('Date de départ')).toHaveValue('2027-07-15'); // date-literal-ok: a date shown or shifted, nothing compares it with today
});

test('rule 1 — « Logement » lists the properties, then « Plusieurs logements » and « Privatisation du domaine »; picking one names its plugin and mode', async () => {
  const user = userEvent.setup();
  const chooseStayComposition = vi.fn();
  const ctx = makeMockContext({
    chooseStayComposition,
    propertyChoices: [
      { key: 'multi', pluginId: 'domain-privatization', mode: 'multi', label: 'Plusieurs logements' },
      { key: 'privatization', pluginId: 'domain-privatization', mode: 'privatization', label: 'Privatisation du domaine' },
    ],
  });
  render(<ReservationFormProvider value={ctx}><StaySection /></ReservationFormProvider>);

  await user.click(screen.getAllByRole('combobox')[0]);
  const listbox = await screen.findByRole('listbox');
  const labels = within(listbox).getAllByRole('option').map((option) => option.textContent);
  expect(labels).toEqual(['Villa Test', 'Plusieurs logements', 'Privatisation du domaine']);
  await user.click(within(listbox).getByText('Plusieurs logements'));
  expect(chooseStayComposition).toHaveBeenCalledWith('domain-privatization', 'multi');
  expect(ctx.handleReservationPropertyChange).not.toHaveBeenCalled();
});

test('rule 1 — a composed fiche shows its composition in « Logement »; picking a property goes through the property change', async () => {
  const user = userEvent.setup();
  const ctx = makeMockContext({
    stayComposed: true,
    stayCompositionValue: 'domain-privatization:multi',
    chooseStayComposition: vi.fn(),
    propertyChoices: [{ key: 'multi', pluginId: 'domain-privatization', mode: 'multi', label: 'Plusieurs logements' }],
  });
  render(<ReservationFormProvider value={ctx}><StaySection /></ReservationFormProvider>);

  expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('Plusieurs logements');
  await user.click(screen.getAllByRole('combobox')[0]);
  await user.click(within(await screen.findByRole('listbox')).getByText('Villa Test'));
  expect(ctx.handleReservationPropertyChange).toHaveBeenCalledWith(1);
});
