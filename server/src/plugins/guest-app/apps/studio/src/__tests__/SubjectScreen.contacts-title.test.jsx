// specs/guest-app/guest-app-studio-subject-interface.md rule 32 (audit studio-r2-3) — the Infos screen prints « Contacts » once: the section title, not the read-only field's label again.
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import SubjectScreen from '../components/SubjectScreen';
import { api } from '../services/api';
import { field, renderStudio, screen as screenOf, section } from './studioFixtures';

vi.mock('../services/api', () => ({
  api: {
    screen: vi.fn(), saveScreen: vi.fn(), previewScreen: vi.fn(), runAction: vi.fn(), op: vi.fn(),
  },
}));

describe('SubjectScreen — the contacts section', () => {
  it('prints « Contacts » once', async () => {
    api.screen.mockResolvedValue(screenOf({
      title: 'Infos', chip: 'La Granja', sections: [section([field({ key: 'contacts', type: 'readOnly', label: 'Contacts', value: ['Sophie · Accueil'], link: { label: 'Modifier dans Réglages', to: '/settings/etablissement' } })], { key: 'contacts', title: 'Contacts' })],
    }));
    renderStudio(<SubjectScreen subject={{ type: 'lodging', slug: 'logement', label: { one: 'logement', many: 'Logements' }, icon: 'home', singleton: false, screens: [{ key: 'infos', title: 'Infos', icon: 'info' }] }} instance={{ id: '1', name: 'La Granja' }} screenKey="infos" sub={null} onInstanceChange={vi.fn()} />);
    expect(await screen.findByText('Sophie · Accueil')).toBeInTheDocument();
    expect(screen.getAllByText('Contacts')).toHaveLength(1);
  });
});
