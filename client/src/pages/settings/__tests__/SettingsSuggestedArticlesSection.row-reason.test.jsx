// specs/site/site-outside-resource-booking.md rule 36 (reading of 2026-11-28, loop r1 R9) — a row prints the server's sentence as it comes: the page appends
// nothing, so a row the save accepts (an archived article) is not told to be removed, and a deleted article shows « Article supprimé ».
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getSuggestedArticlesSettings: vi.fn(), saveSuggestedArticles: vi.fn(), getSuggestedArticlesCatalogue: vi.fn() } }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));

import { settingsApi } from '../../../services/settingsApi';
import SettingsSuggestedArticlesSection from '../SettingsSuggestedArticlesSection';

const row = (n, label, reason) => ({ articleRef: `option:${n}`, label, unitCents: reason ? null : 600, unitLabel: 'l’unité', reason });
const settings = (articles) => ({
  kinds: [{ kind: 'resource', label: 'Ressources à l’heure', contexts: [{ id: '3', label: 'Bain nordique', shownOn: ['arrival', 'site'], articleRefs: articles.map((a) => a.articleRef), articles }] }],
});

test('rule 36 — each row shows the server\'s sentence verbatim: the suffix only where the server put it, « Article supprimé » for a deleted article', async () => {
  settingsApi.getSuggestedArticlesSettings.mockResolvedValue(settings([
    row(1, 'Cidre', 'Prix introuvable : l’article n’est pas proposé.'),
    row(2, 'Torchon', 'Il ne se vend pas seul. Retirer pour enregistrer.'),
    row(3, 'Article supprimé', 'L’article n’existe plus dans le catalogue. Retirer pour enregistrer.'),
  ]));
  settingsApi.getSuggestedArticlesCatalogue.mockResolvedValue({ groups: [], articles: [] });
  render(<MemoryRouter><SettingsSuggestedArticlesSection barTabs={null} /></MemoryRouter>);
  const card = await screen.findByRole('region', { name: 'Ressources à l’heure · Bain nordique' });
  expect(within(card).getByText('Prix introuvable : l’article n’est pas proposé.')).toBeInTheDocument();
  expect(within(card).getByText('Il ne se vend pas seul. Retirer pour enregistrer.')).toBeInTheDocument();
  expect(within(card).getByText('L’article n’existe plus dans le catalogue. Retirer pour enregistrer.')).toBeInTheDocument();
  expect(within(card).getAllByText(/Retirer pour enregistrer/)).toHaveLength(2);
  expect(within(card).getByText('Article supprimé')).toBeInTheDocument();
});
