// specs/resources/hourly-weekend-window.md rules 11, 12, 13 — the weekend window of an hourly resource in the resource editor: « Du [jour] [heure] au [jour] [heure] », the
// « Jours fériés et leur veille » checkbox, the sentence the server writes, the refusal under the field, the note about what is already sold.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import WeekendWindowField from '../WeekendWindowField';
import { catalogueApi } from '../../../services/catalogueApi';

vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { describeResourceWeekendWindow: vi.fn() } }));

const BATH = {
  startDay: 5, startTime: '17:00', endDay: 0, endTime: '24:00', holidays: true,
};
const SENTENCE = 'Week-end : du vendredi 17:00 au dimanche soir, et les jours fériés (dès 17:00 la veille).';

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.describeResourceWeekendWindow.mockResolvedValue({ window: BATH, text: SENTENCE, error: null });
});

test('rule 11 — the stored window fills the two lines, and the server\'s sentence and the note stand under them', async () => {
  render(<WeekendWindowField value={BATH} onChange={vi.fn()} eveningStart="20:00" />);
  expect(screen.getByLabelText('Heure de début')).toHaveValue('17:00');
  expect(screen.getByLabelText('Heure de fin')).toHaveValue('24:00');
  expect(screen.getByRole('checkbox', { name: 'Jours fériés et leur veille' })).toBeChecked();
  expect(await screen.findByText(SENTENCE)).toBeInTheDocument();
  expect(screen.getByText(/Les séances déjà réservées et les bons déjà vendus gardent la règle/)).toBeInTheDocument();
  expect(catalogueApi.describeResourceWeekendWindow).toHaveBeenCalledWith({ hourlyWeekendWindow: BATH, hourlyEveningStart: '20:00' });
});

test('rule 11 — a resource with no window yet shows the one the server reads for it, and asks for it without sending any', async () => {
  render(<WeekendWindowField value={null} onChange={vi.fn()} eveningStart="20:00" />);
  expect(await screen.findByLabelText('Heure de début')).toHaveValue('17:00');
  expect(catalogueApi.describeResourceWeekendWindow).toHaveBeenCalledWith({ hourlyWeekendWindow: null, hourlyEveningStart: '20:00' });
});

test('rule 11 — typing a time or ticking the holidays hands the whole window back, nothing is computed here', async () => {
  const onChange = vi.fn();
  render(<WeekendWindowField value={BATH} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText('Heure de début'), { target: { value: '16:30' } });
  expect(onChange).toHaveBeenLastCalledWith({ ...BATH, startTime: '16:30' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Jours fériés et leur veille' }));
  expect(onChange).toHaveBeenLastCalledWith({ ...BATH, holidays: false });
  await screen.findByText(SENTENCE);
});

test('rule 2 — the server\'s refusal replaces the sentence and marks the time fields; a refusal of the save shows the same way', async () => {
  catalogueApi.describeResourceWeekendWindow.mockResolvedValue({ window: BATH, text: '', error: 'Heure invalide : une demi-heure pleine est attendue (ex. 17:00).' });
  const { rerender } = render(<WeekendWindowField value={{ ...BATH, startTime: '17:10' }} onChange={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Heure invalide : une demi-heure pleine est attendue (ex. 17:00).');
  expect(screen.getByLabelText('Heure de début')).toHaveAttribute('aria-invalid', 'true');
  expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  catalogueApi.describeResourceWeekendWindow.mockResolvedValue({ window: BATH, text: SENTENCE, error: null });
  rerender(<WeekendWindowField value={BATH} onChange={vi.fn()} error="Le week-end doit durer moins d’une semaine : le début et la fin sont identiques." />);
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Le week-end doit durer moins d’une semaine'));
});
