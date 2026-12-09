// specs/guest-app/guest-app-studio-subject-interface.md rule 28 (December loop, studio-1) — the Livret list never widens past a 390 px phone:
// the badges wrap, Monter / Descendre drop under the title on `xs`, and the bare-section wrapper clamps its grid track.
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import PagesList from '../components/PagesList';
import SubjectScreen from '../components/SubjectScreen';
import { api } from '../services/api';
import { field, renderStudio, screen as screenOf, section } from './studioFixtures';
import serverProps from './serverProps.json';

vi.mock('../services/api', () => ({
  api: {
    screen: vi.fn(), saveScreen: vi.fn(), previewScreen: vi.fn(), runAction: vi.fn(), op: vi.fn(),
  },
}));

const css = () => [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');

const PAGES = [
  { id: 6, title: { fr: 'Arrivée' }, published: true, placeholder: true, sharedWith: [{ name: 'Mon bain · Bain nordique' }] },
  { id: 7, title: { fr: 'Départ' }, published: false, placeholder: false, sharedWith: [] },
];

describe('PagesList — phone width', () => {
  it('lets the badges wrap and drops the move buttons under the title on xs', () => {
    renderStudio(<PagesList name="La Granja" texts={serverProps.booklet.texts} pages={PAGES} currentId={null} onOpen={() => {}} onReorder={() => {}} onTogglePublished={() => {}} onCreate={() => {}} busy={false} footer={null} />);
    const badge = screen.getByText('Page provisoire').closest('.MuiChip-root');
    expect(badge.className).toMatch(/MuiChip/);
    const rules = css();
    expect(rules).toMatch(/white-space:normal/);
    const moves = screen.getAllByTestId('page-moves')[0];
    expect(moves.parentElement.className).toBeTruthy();
    expect(rules).toMatch(/flex-wrap:wrap/);
    expect(rules).toMatch(/flex-basis:100%/);
  });

  it('clamps the bare section wrapper to one minmax(0,1fr) track', async () => {
    const targets = [{ key: 'lodging:1', type: 'lodging', id: '1', name: 'La Granja', scope: 1, self: true }];
    const props = { ...serverProps.booklet, mode: 'author', targets, library: [], soldItems: [] };
    const value = { pages: PAGES.map((p) => ({ ...p, slug: `p${p.id}` })), version: null, upToDate: false, untranslated: 0, versionLine: '' };
    api.screen.mockResolvedValue(screenOf({ sections: [section([field({ key: 'booklet', type: 'bookletPages', label: 'Livret', value, props })], { key: 'livret', title: 'Livret' })] }));
    api.previewScreen.mockResolvedValue({ model: null });
    renderStudio(<SubjectScreen subject={{ type: 'lodging', slug: 'logement', label: { one: 'logement', many: 'Logements' }, icon: 'home', singleton: false, screens: [] }} instance={{ id: '1', name: 'La Granja' }} screenKey="infos" sub={null} onInstanceChange={() => {}} />);
    const list = await screen.findByRole('list');
    expect(getComputedStyle(list.closest('section').parentElement).gridTemplateColumns).toBe('minmax(0px, 1fr)');
  });
});
