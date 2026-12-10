import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HistoryPanel from '../HistoryPanel';

// specs/resources/outside-booking-client-record.md rule 19 — one history component for every record: a title, an empty text, a title and an origin line per entry, and a variant
// without the outer card for use inside a dialog. Still a pure renderer of the rows the server built.

const CLIENT_ENTRY = {
  id: 4,
  eventType: 'online',
  title: 'Réservation en ligne',
  source: 'Réservation en ligne · Bain nordique · site',
  // date-literal-ok: history timestamps rendered as given, never compared with today
  createdAt: '2026-12-09 08:00:00',
  changes: [{ field: 'name', label: 'Prénom / Nom', kind: 'changed', fromText: 'Paul Bernard', toText: 'Pauline Bernard' }],
};

test('the heading and the empty text are the caller\'s', () => {
  render(<HistoryPanel title="Historique du client" emptyText="Aucune modification enregistrée." entries={[]} open />);
  expect(screen.getByText('Historique du client')).toBeInTheDocument();
  expect(screen.getByText('Aucune modification enregistrée.')).toBeInTheDocument();
});

test('the defaults are the reservation fiche\'s', () => {
  render(<HistoryPanel entries={[]} open />);
  expect(screen.getByText('Historique des modifications')).toBeInTheDocument();
  expect(screen.getByText('Aucun historique disponible.')).toBeInTheDocument();
});

test('an entry prints the server\'s title and its origin line, and its rows', () => {
  render(<HistoryPanel entries={[CLIENT_ENTRY]} open />);
  expect(screen.getByText('Réservation en ligne')).toBeInTheDocument();
  expect(screen.getByText('Réservation en ligne · Bain nordique · site')).toBeInTheDocument();
  expect(screen.getByText('Prénom / Nom')).toBeInTheDocument();
  expect(screen.getByText(/Paul Bernard/)).toBeInTheDocument();
  expect(screen.getByText(/Pauline Bernard/)).toBeInTheDocument();
});

test('an entry without a title falls back to the event-type table', () => {
  render(<HistoryPanel entries={[{ ...CLIENT_ENTRY, title: undefined, source: undefined, eventType: 'create' }]} open />);
  expect(screen.getByText('Création')).toBeInTheDocument();
  expect(screen.queryByText('Réservation en ligne · Bain nordique · site')).toBeNull();
});

test('the inline variant draws no outer card; the toggle still folds and unfolds', async () => {
  const onToggle = vi.fn();
  const { container, rerender } = render(<HistoryPanel variant="inline" entries={[CLIENT_ENTRY]} onToggle={onToggle} />);
  expect(container.querySelector('.MuiCard-root')).toBeNull();
  expect(screen.queryByText('Prénom / Nom')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Voir historique' }));
  expect(onToggle).toHaveBeenCalledTimes(1);
  rerender(<HistoryPanel variant="inline" entries={[CLIENT_ENTRY]} onToggle={onToggle} open />);
  expect(screen.getByRole('button', { name: 'Masquer historique' })).toBeInTheDocument();
});

test('the card variant keeps the frame of the fiches', () => {
  const { container } = render(<HistoryPanel entries={[]} />);
  expect(container.querySelector('.MuiCard-root')).not.toBeNull();
});
