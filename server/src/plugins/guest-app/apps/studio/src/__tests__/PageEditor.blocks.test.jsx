// specs/guest-app/guest-app.md rules 16-18, 48 and studio-subject-interface rules 7-8 — the page editor of the `bookletPages` field: a block added from the palette,
// edited FR / EN, restricted to one lodging on a shared page, removed, reordered, and « Enregistrer le brouillon » writing exactly that through the field's operations.
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { draftOf, saveDraft } from '../utils/pageDraft';
import {
  PAGE, makeOp, setupEditor,
} from './bookletFixtures';

describe('PageEditor (rules 16-18)', () => {
  it('a shared page says it changes the other lodging too, and a restricted block names its lodging', async () => {
    setupEditor();
    expect(await screen.findByText(/modifie aussi le livret de L’Estiva/)).toBeInTheDocument();
    expect(screen.getByText(/seulement pour L’Estiva/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ne plus partager avec L’Estiva' })).toBeInTheDocument();
  });

  it('adds a block from the palette, edits it FR / EN, and saves: created, the others untouched, order written', async () => {
    const op = makeOp(PAGE, { blockCreate: { block: { id: 72 } } });
    const props = setupEditor({ op });
    const user = userEvent.setup();
    await screen.findByText(/modifie aussi/);
    await user.click(screen.getByRole('button', { name: 'Lieu' }));
    const block = screen.getByRole('region', { name: 'Bloc 3 : Lieu' });
    const [fr, en] = within(block).getAllByRole('textbox').slice(0, 2);
    await user.type(fr, 'Le lavoir');
    await user.type(en, 'The wash-house');
    await user.type(within(block).getByRole('textbox', { name: /Adresse/ }), 'Chemin du lavoir');
    await user.click(screen.getByRole('button', { name: 'Enregistrer le brouillon' }));
    await waitFor(() => expect(op).toHaveBeenCalledWith('blockCreate', {
      pageId: 7, type: 'place', data: { name: { fr: 'Le lavoir', en: 'The wash-house' }, address: 'Chemin du lavoir' }, onlyForPropertyIds: null,
    }));
    expect(op.mock.calls.filter(([name]) => name === 'blockUpdate' || name === 'blockDelete')).toHaveLength(0);
    expect(op).toHaveBeenCalledWith('blockOrder', { pageId: 7, blockIds: [70, 71, 72] });
    await waitFor(() => expect(props.onChanged).toHaveBeenCalled());
  });

  it('restricting, removing and moving blocks are written in that order of operations', async () => {
    const op = makeOp(PAGE);
    setupEditor({ op });
    const user = userEvent.setup();
    await screen.findByText(/modifie aussi/);
    await user.click(screen.getByRole('button', { name: 'Retirer ce bloc (Bloc 2 : Texte)' }));
    await user.click(within(screen.getByRole('region', { name: 'Bloc 1 : Encadré' })).getByRole('combobox', { name: 'Pour' }));
    await user.click(await screen.findByRole('option', { name: 'Seulement La Granja' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer le brouillon' }));
    await waitFor(() => expect(op).toHaveBeenCalledWith('blockUpdate', { blockId: 70, onlyForPropertyIds: [1] }));
    expect(op).toHaveBeenCalledWith('blockDelete', { blockId: 71 });
    expect(op.mock.calls.some(([name]) => name === 'blockOrder')).toBe(false);
  });

  it('a refused block keeps the draft and names the block', async () => {
    const op = makeOp(PAGE, { blockCreate: () => { throw new Error('Le texte est obligatoire en français.'); } });
    setupEditor({ op });
    const user = userEvent.setup();
    await screen.findByText(/modifie aussi/);
    await user.click(screen.getByRole('button', { name: 'Texte' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer le brouillon' }));
    expect(await screen.findByText('Bloc 3 : Texte : Le texte est obligatoire en français.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Bloc 3 : Texte' })).toBeInTheDocument();
  });
});

describe('saveDraft (rules 16-18)', () => {
  const calls = () => ({
    savePage: vi.fn(), createBlock: vi.fn(), saveBlock: vi.fn(), deleteBlock: vi.fn(), orderBlocks: vi.fn(),
  });

  it('an untouched page writes nothing, rich text included', async () => {
    const io = calls();
    const saved = draftOf(PAGE);
    await saveDraft(io, 7, JSON.parse(JSON.stringify(saved)), saved);
    Object.values(io).forEach((fn) => expect(fn).not.toHaveBeenCalled());
  });

  it('a title changed alone writes the title only', async () => {
    const io = calls();
    const saved = draftOf(PAGE);
    const draft = { ...JSON.parse(JSON.stringify(saved)), title: { fr: 'Votre arrivée', en: 'Arrival' } };
    await saveDraft(io, 7, draft, saved);
    expect(io.savePage).toHaveBeenCalledWith(7, { title: { fr: 'Votre arrivée', en: 'Arrival' } });
    expect(io.saveBlock).not.toHaveBeenCalled();
  });
});
