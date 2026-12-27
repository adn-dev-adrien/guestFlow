// A stored reservation opens folded (specs/reservations/reservation-fiche-declutter.md): the cards a page test reaches into are opened first, the way an operator does.
import { screen, fireEvent, waitFor } from '@testing-library/react';

const FOLDS = /^(Modifier|Ajuster le prix)$/;

// Opens « Séjour », « Voyageurs » and the price block; a fiche that shows its fields already is left as it is.
export async function openFolds() {
  // The folds, or the fields themselves when the fiche shows them as they are (a quote, a fiche being created).
  await waitFor(() => expect(screen.queryAllByRole('button', { name: FOLDS }).length > 0 || screen.queryByLabelText("Date d'arrivée") !== null).toBe(true));
  screen.queryAllByRole('button', { name: FOLDS }).forEach((button) => fireEvent.click(button));
}

// The same for a field a test awaits: the folds open once the fiche is there, then the field is found.
export async function findFolded(label) {
  await openFolds();
  return screen.findByLabelText(label);
}

// « Ventes du séjour » folds its lines: unfolds them (once), then the test reads them.
export async function openSales() {
  await waitFor(() => expect(screen.queryAllByRole('button', { name: /^(Détail|Masquer le détail)$/ }).length).toBeGreaterThan(0));
  const closed = screen.queryAllByRole('button', { name: 'Détail' })[0];
  if (closed) fireEvent.click(closed);
}

// « Options et ressources » folds what is not taken: unfolds it (once).
export async function openOptions() {
  const more = await screen.findByRole('button', { name: /^Voir (les \d+ (autres|options)|l’autre|l’option)$/ });
  fireEvent.click(more);
}
