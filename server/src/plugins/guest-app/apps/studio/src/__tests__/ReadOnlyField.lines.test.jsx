// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 5 — a read-only value given as an array of lines (the estate's contacts) is drawn one line each,
// « — » when there is none, with the link to where it changes.
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import ReadOnlyField from '../components/fields/ReadOnlyField';
import { field, renderStudio } from './studioFixtures';

const LINK = { label: 'Modifier dans Réglages', to: '/settings/etablissement' };
const draw = (value) => renderStudio(<ReadOnlyField field={field({ key: 'contacts', type: 'readOnly', label: 'Contacts', help: 'Les mêmes pour tous les logements et le bain.', link: LINK, value })} value={value} />);

describe('ReadOnlyField — lines', () => {
  it('draws one line per contact, in order, with its link to Réglages', () => {
    draw(['Sophie · Accueil · 06 00 00 00 01', 'Adrien']);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Sophie · Accueil · 06 00 00 00 01', 'Adrien']);
    const link = screen.getByRole('link', { name: 'Modifier dans Réglages' });
    expect(link).toHaveAttribute('href', '/settings/etablissement');
  });

  it('draws « — » when the value is the dash the server sends for no contact', () => {
    draw('—');
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Modifier dans Réglages' })).toBeInTheDocument();
  });

  it('keeps the status line of the Soliomap synchronisation as it was', () => {
    renderStudio(<ReadOnlyField field={field({ key: 'soliomapStatus', type: 'readOnly', label: 'Soliomap' })} value={{ text: 'Synchronisé à l’instant', ok: true }} />);
    expect(screen.getByText('Synchronisé à l’instant')).toBeInTheDocument();
  });
});
