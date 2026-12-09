// specs/guest-app/guest-app.md rules 16-18 — « Enregistrer le brouillon » leaves the page clean once the server has trimmed it,
// a save refused half-way never creates a block twice even when the page cannot be read back (§4.2), and
// « Annuler » puts the saved text back in the block editors.
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { draftOf, isDirty, saveDraft } from '../utils/pageDraft';
import { PAGE as SHARED_PAGE, makeOp, setupEditor } from './bookletFixtures';

const PAGE = {
  ...SHARED_PAGE,
  placements: [{ propertyId: 1, name: 'La Granja', sortOrder: 0, published: true }],
  blocks: [{ id: 71, pageId: 7, type: 'text', data: { html: { fr: '<p>Garez-vous sous le tilleul.</p>' } }, onlyForPropertyIds: null }],
};

const saveButton = () => screen.getByRole('button', { name: 'Enregistrer le brouillon' });

async function addPlace(user, name) {
  await user.click(screen.getByRole('button', { name: 'Lieu' }));
  const block = screen.getByRole('region', { name: /Bloc \d : Lieu/ });
  await user.type(within(block).getAllByRole('textbox')[0], name);
  await user.type(within(block).getByRole('textbox', { name: /Adresse/ }), 'Chemin du lavoir ');
}

describe('PageEditor — after a save (rules 16-18)', () => {
  it('takes the page as the server stored it: trimmed, no empty English, nothing left « modified »', async () => {
    const stored = { ...PAGE, blocks: [...PAGE.blocks, { id: 72, pageId: 7, type: 'place', data: { name: { fr: 'Le lavoir' }, address: 'Chemin du lavoir' }, onlyForPropertyIds: null }] };
    let reads = 0;
    const op = makeOp(PAGE, { blockCreate: { block: { id: 72 } } });
    op.mockImplementation(async (name) => {
      if (name === 'pageRead') { reads += 1; return { page: reads === 1 ? PAGE : stored }; }
      if (name === 'blockCreate') return { block: { id: 72 } };
      return {};
    });
    const props = setupEditor({ page: PAGE, op, upToDate: false });
    const user = userEvent.setup();
    await screen.findByRole('region', { name: 'Bloc 1 : Texte' });
    await addPlace(user, 'Le lavoir ');
    await user.click(saveButton());
    await waitFor(() => expect(props.onChanged).toHaveBeenCalled());
    await screen.findByText('Brouillon enregistré.');
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Publier' })).not.toHaveAttribute('aria-disabled');
  });

  it('a save refused half-way while the page cannot be read back, then retried, creates each block once', async () => {
    let reads = 0;
    let creates = 0;
    const op = vi.fn(async (name, body) => {
      if (name === 'pageRead') { reads += 1; if (reads === 1) return { page: PAGE }; throw new Error('Réseau indisponible.'); }
      if (name === 'blockCreate') {
        creates += 1;
        if (creates === 2) throw new Error('Le texte est obligatoire en français.');
        return { block: { id: 71 + creates } };
      }
      return {};
    });
    setupEditor({ page: PAGE, op, upToDate: false });
    const user = userEvent.setup();
    await screen.findByRole('region', { name: 'Bloc 1 : Texte' });
    await addPlace(user, 'Le lavoir');
    await user.click(screen.getByRole('button', { name: 'Texte' }));
    await user.click(saveButton());
    expect(await screen.findByText('Bloc 3 : Texte : Le texte est obligatoire en français.')).toBeInTheDocument();

    await user.type(within(screen.getByRole('region', { name: 'Bloc 3 : Texte' })).getAllByRole('textbox')[0], 'Bienvenue');
    await user.click(saveButton());
    await waitFor(() => expect(creates).toBe(3));
    const places = op.mock.calls.filter(([name, body]) => name === 'blockCreate' && body.type === 'place');
    expect(places).toHaveLength(1);
    expect(op).toHaveBeenCalledWith('blockUpdate', expect.objectContaining({ blockId: 72, data: expect.objectContaining({ address: 'Chemin du lavoir ' }) }));
  });
});

describe('PageEditor — « Annuler » (rule 18)', () => {
  it('puts the saved text back in a text block being edited', async () => {
    setupEditor({ page: PAGE, upToDate: false });
    const user = userEvent.setup();
    const block = await screen.findByRole('region', { name: 'Bloc 1 : Texte' });
    const fr = within(block).getAllByRole('textbox')[0];
    expect(fr).toHaveValue('Garez-vous sous le tilleul.');
    await user.type(fr, ' Ou pas.');
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(within(screen.getByRole('region', { name: 'Bloc 1 : Texte' })).getAllByRole('textbox')[0]).toHaveValue('Garez-vous sous le tilleul.');
    expect(saveButton()).toBeDisabled();
  });
});

describe('pageDraft — blocks compared as the server stores them (rules 18-19)', () => {
  it('an empty English and surrounding spaces are not a change, and write nothing', async () => {
    const page = { ...PAGE, blocks: [{ id: 80, type: 'place', data: { name: { fr: 'Le lavoir' }, address: 'Chemin' }, onlyForPropertyIds: null }] };
    const saved = draftOf(page);
    const draft = JSON.parse(JSON.stringify(saved));
    draft.blocks[0].data = { name: { fr: 'Le lavoir ', en: '' }, address: ' Chemin' };
    expect(isDirty(draft, saved)).toBe(false);
    const io = {
      savePage: vi.fn(), createBlock: vi.fn(), saveBlock: vi.fn(), deleteBlock: vi.fn(), orderBlocks: vi.fn(),
    };
    await saveDraft(io, 7, draft, saved);
    Object.values(io).forEach((fn) => expect(fn).not.toHaveBeenCalled());
  });
});
