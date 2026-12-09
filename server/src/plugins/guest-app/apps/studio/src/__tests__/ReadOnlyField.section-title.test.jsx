// specs/guest-app/guest-app-studio-subject-interface.md rule 32 (audit studio-r2-3) — a read-only field whose label repeats its section's title does not print it
// a second time; it stays the accessible name of the list. A label that differs from the title is still drawn.
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import ReadOnlyField from '../components/fields/ReadOnlyField';
import { field, renderStudio } from './studioFixtures';

const draw = (label, sectionTitle, value = ['Sophie · Accueil']) => renderStudio(<ReadOnlyField field={field({ key: 'contacts', type: 'readOnly', label, value })} value={value} sectionTitle={sectionTitle} />);

describe('ReadOnlyField — section title', () => {
  it('prints no label when it equals the section title, and names the list by it', () => {
    draw('Contacts', 'Contacts');
    expect(screen.queryByText('Contacts')).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Contacts' })).toBeInTheDocument();
  });

  it('still prints the label under a section of another title or none', () => {
    draw('Adresse', 'Application');
    expect(screen.getByText('Adresse')).toBeInTheDocument();
  });
});
