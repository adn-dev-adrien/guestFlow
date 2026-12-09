// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 22 — « Nous contacter » opens the lodging's contacts; with none listed it is not drawn (a dead tap).
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LODGING, stubApi } from './guestFixtures';
import { arrivalRoutes, openSheet } from './arrivalTimeFixtures';

describe('arrival sheet — « Nous contacter » (rule 22)', () => {
  it('is offered when the lodging lists a contact', async () => {
    stubApi(arrivalRoutes());
    await openSheet();
    expect(screen.getByRole('button', { name: 'Nous contacter' })).toBeInTheDocument();
  });

  it('is not drawn when the lodging lists no contact', async () => {
    stubApi(arrivalRoutes({ 'GET /lodging': { ...LODGING, contacts: [] } }));
    await openSheet();
    expect(screen.getByText(/Après 20 h, appelez-nous\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nous contacter' })).toBeNull();
  });
});
