// specs/guest-app/guest-app-studio-subject-interface.md rules 10-13, 19 — a screen is loaded with its values, kept as a draft, saved with the bar (`bar`), written at once
// by its composite fields (`immediate`) or read only (`none`); a refusal sits under its field by path and the first in an alert; actions run from the bar, with the
// server's confirmation; the dirty guard asks before leaving; the preview is posted debounced and a refused draft freezes it.
import { describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SubjectScreen from '../components/SubjectScreen';
import { useGuardedNavigate } from '../hooks/useDirtyGuard';
import { api } from '../services/api';
import { field, renderStudio, screen as screenOf, section } from './studioFixtures';

vi.mock('../services/api', () => ({
  api: {
    screen: vi.fn(), saveScreen: vi.fn(), previewScreen: vi.fn(), runAction: vi.fn(), op: vi.fn(),
  },
}));

const SUBJECT = {
  type: 'bath', slug: 'bain', label: { one: 'bain', many: 'Bains' }, icon: 'bath', singleton: false, screens: [{ key: 'infos', title: 'Infos du bain', icon: 'info' }],
};
const INSTANCE = { id: '5', name: 'Bain nordique' };

const infos = (values = {}) => screenOf({
  title: 'Infos du bain',
  chip: 'Bain nordique',
  previewTitle: 'Aperçu · Bain nordique',
  preview: 'home',
  sections: [
    section([field({ key: 'enabled', type: 'switch', label: 'Bain nordique dans l’application', value: values.enabled ?? true })], { key: 'enabled', title: 'Application « Mon bain »', toggle: 'enabled', offNote: 'Coupé : pas de lien.' }),
    section([
      field({ key: 'giftUrl', type: 'url', label: 'Adresse des bons cadeaux', value: values.giftUrl ?? '' }),
      field({ key: 'bookUrl', type: 'url', label: 'Adresse de la réservation du bain', value: values.bookUrl ?? '' }),
    ], { key: 'adresses', title: 'Écran de fin de séance' }),
  ],
});

const MODEL = { kind: 'home', caption: 'Ce que verront les clients après « Enregistrer ».', tabs: [] };

function Leave() {
  const go = useGuardedNavigate();
  return <button type="button" onClick={() => go('/ailleurs')}>Aller ailleurs</button>;
}

function draw(descriptor = infos(), { subject = SUBJECT, instance = INSTANCE, screenKey = 'infos', onInstanceChange = vi.fn() } = {}) {
  api.screen.mockResolvedValue(descriptor);
  api.previewScreen.mockResolvedValue({ model: MODEL });
  renderStudio(<><Leave /><SubjectScreen subject={subject} instance={instance} screenKey={screenKey} sub={null} onInstanceChange={onInstanceChange} /></>);
  return { onInstanceChange };
}

const saveButton = () => screen.getByRole('button', { name: 'Enregistrer' });
const gift = () => screen.getByRole('textbox', { name: 'Adresse des bons cadeaux' });

describe('SubjectScreen — save with the bar (rule 10)', () => {
  it('titles the bar with the screen and names the place in a chip; Save and Cancel wait for a change', async () => {
    draw();
    expect(await screen.findByText('Application « Mon bain »')).toBeInTheDocument();
    expect(screen.getByText('Infos du bain')).toBeInTheDocument();
    expect(screen.getByText('Bain nordique')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeDisabled();
  });

  it('sends the whole draft, adopts the fresh screen, tells the list the place\'s state; Cancel puts the saved values back', async () => {
    const { onInstanceChange } = draw();
    api.saveScreen.mockResolvedValue({ screen: infos({ giftUrl: 'https://x.test/bons', enabled: false }), instance: { enabled: false, stateLabel: 'Hors application' } });
    const user = userEvent.setup();
    await screen.findByRole('textbox', { name: 'Adresse des bons cadeaux' });
    await user.type(gift(), 'https://x.test/bons');
    await user.click(screen.getByRole('switch', { name: 'Bain nordique dans l’application' }));
    expect(saveButton()).toBeEnabled();
    expect(screen.getByText('Coupé : pas de lien.')).toBeInTheDocument();
    await user.click(saveButton());
    await waitFor(() => expect(api.saveScreen).toHaveBeenCalledWith({ type: 'bath', id: '5' }, 'infos', { enabled: false, giftUrl: 'https://x.test/bons', bookUrl: '' }));
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(onInstanceChange).toHaveBeenCalledWith(SUBJECT, '5', { enabled: false, stateLabel: 'Hors application' });
    expect(gift()).toHaveValue('https://x.test/bons');

    await user.type(gift(), 'zzz');
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(gift()).toHaveValue('https://x.test/bons');
    expect(saveButton()).toBeDisabled();
  });

  it('shows the success sentence the server attached to the screen', async () => {
    draw({ ...infos(), savedMessage: 'Réglages enregistrés.' });
    api.saveScreen.mockResolvedValue({ screen: { ...infos({ giftUrl: 'https://x.test' }), savedMessage: 'Réglages enregistrés.' }, instance: { enabled: true, stateLabel: null } });
    await userEvent.type(await screen.findByRole('textbox', { name: 'Adresse des bons cadeaux' }), 'https://x.test');
    await userEvent.click(saveButton());
    expect(await screen.findByText('Réglages enregistrés.')).toBeInTheDocument();
  });
});

describe('SubjectScreen — a refused save names its field (rule 11)', () => {
  it('draws the server\'s sentence under the field at that path, marks only it, keeps the draft, summarises in an alert', async () => {
    draw();
    api.saveScreen.mockRejectedValue(Object.assign(new Error('L’adresse doit commencer par https://.'), { status: 422, errors: { giftUrl: 'L’adresse doit commencer par https://.' } }));
    const user = userEvent.setup();
    await screen.findByRole('textbox', { name: 'Adresse des bons cadeaux' });
    await user.type(gift(), 'http://x.test/bons');
    await user.click(saveButton());
    expect(await screen.findByText('L’adresse doit commencer par https://.')).toBeInTheDocument();
    expect(gift()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('textbox', { name: 'Adresse de la réservation du bain' })).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Corrigez les champs signalés.');
    expect(gift()).toHaveValue('http://x.test/bons');
    expect(saveButton()).toBeEnabled();

    await user.type(gift(), 's');
    expect(gift()).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('a refusal that names no drawn field is the alert\'s own sentence', async () => {
    draw();
    api.saveScreen.mockRejectedValue(Object.assign(new Error('Le serveur ne répond pas correctement.'), { status: 500 }));
    await userEvent.type(await screen.findByRole('textbox', { name: 'Adresse des bons cadeaux' }), 'https://x.test');
    await userEvent.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Le serveur ne répond pas correctement.');
  });
});

describe('SubjectScreen — immediate and none (rule 10)', () => {
  const livret = (over = {}) => screenOf({
    key: 'livret',
    title: 'Livret',
    save: 'immediate',
    chip: 'Bain nordique',
    actions: [{ key: 'publish', label: 'Publier', icon: 'check', color: 'success', tooltip: 'Publier le livret de Bain nordique', disabled: false, confirm: null, ...over }],
    sections: [section([field({ key: 'media', type: 'readOnly', label: 'Photos', value: 'ok' })], { title: 'Photos' })],
  });
  const subject = { ...SUBJECT, screens: [{ key: 'livret', title: 'Livret', icon: 'booklet' }] };

  it('immediate: no Save, no Cancel; the declared action is in the bar and its answer\'s message is shown', async () => {
    draw(livret(), { subject, screenKey: 'livret' });
    api.runAction.mockResolvedValue({ screen: livret({ disabled: true }), message: 'Livret de Bain nordique publié.' });
    const user = userEvent.setup();
    await screen.findByText('ok');
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Publier le livret de Bain nordique' }));
    expect(api.runAction).toHaveBeenCalledWith({ type: 'bath', id: '5' }, 'livret', 'publish');
    expect(await screen.findByText('Livret de Bain nordique publié.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Publier le livret de Bain nordique' })).toHaveAttribute('aria-disabled', 'true'));
  });

  it('an action with a confirmation asks first, in the server\'s words, and runs only on « confirmer »', async () => {
    draw(livret({ confirm: { title: 'Publier le livret de {name} ?', message: 'Les clients verront ces pages.', confirmLabel: 'Publier maintenant' } }), { subject, screenKey: 'livret' });
    api.runAction.mockResolvedValue({ message: 'fait' });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Publier le livret de Bain nordique' }));
    expect(api.runAction).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Publier le livret de Bain nordique ?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Publier maintenant' }));
    expect(api.runAction).toHaveBeenCalledTimes(1);
  });

  it('none: read only — nothing to save, nothing to guard', async () => {
    draw(screenOf({ key: 'photos', title: 'Photos', save: 'none', chip: null, sections: [section([field({ key: 'media', type: 'readOnly', label: 'Photos', value: 'ok' })])] }), { subject: { ...SUBJECT, singleton: true, screens: [{ key: 'photos', title: 'Photos', icon: 'photos' }] }, instance: null, screenKey: 'photos' });
    await screen.findByText('ok');
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Aller ailleurs' }));
    expect(screen.queryByText('Quitter sans enregistrer ?')).toBeNull();
  });
});

describe('SubjectScreen — the dirty guard (rule 12)', () => {
  it('asks before leaving with unsaved changes; « Rester » keeps the draft', async () => {
    draw();
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'Adresse des bons cadeaux' }), 'https://x.test');
    await user.click(screen.getByRole('button', { name: 'Aller ailleurs' }));
    expect(await screen.findByText('Quitter sans enregistrer ?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Rester' }));
    expect(await screen.findByRole('textbox', { name: 'Adresse des bons cadeaux' })).toHaveValue('https://x.test');
  });

  it('does not ask when the draft is the saved screen again', async () => {
    draw();
    const user = userEvent.setup();
    await screen.findByRole('textbox', { name: 'Adresse des bons cadeaux' });
    await user.click(screen.getByRole('button', { name: 'Aller ailleurs' }));
    expect(screen.queryByText('Quitter sans enregistrer ?')).toBeNull();
  });
});

describe('SubjectScreen — the preview (rule 19)', () => {
  it('posts the draft once after typing (debounced), with the language, and draws the model\'s caption', async () => {
    draw();
    const user = userEvent.setup();
    expect(await screen.findByText(MODEL.caption)).toBeInTheDocument();
    expect(api.previewScreen).toHaveBeenCalledTimes(1);
    await user.type(gift(), 'https://x.test');
    await waitFor(() => expect(api.previewScreen).toHaveBeenCalledTimes(2));
    expect(api.previewScreen).toHaveBeenLastCalledWith({ type: 'bath', id: '5' }, 'infos', { values: { enabled: true, giftUrl: 'https://x.test', bookUrl: '' }, lang: 'fr' });
  });

  it('a refused draft freezes it: the last model stays and the badge says why; an unreachable server says « Aperçu hors ligne »', async () => {
    draw();
    const user = userEvent.setup();
    await screen.findByText(MODEL.caption);
    api.previewScreen.mockRejectedValueOnce(Object.assign(new Error('refusé'), { status: 422, errors: { giftUrl: 'refusé' } }));
    await user.type(gift(), 'h');
    expect(await screen.findByText('Aperçu figé : corriger les champs signalés')).toBeInTheDocument();
    expect(screen.getByText(MODEL.caption)).toBeInTheDocument();

    api.previewScreen.mockRejectedValueOnce(Object.assign(new Error('Connexion au serveur impossible.'), { status: 0, code: 'NETWORK' }));
    await user.type(gift(), 'x');
    expect(await screen.findByText('Aperçu hors ligne')).toBeInTheDocument();
    expect(screen.getByText(MODEL.caption)).toBeInTheDocument();

    await act(async () => {});
    await user.type(gift(), 'y');
    await waitFor(() => expect(screen.queryByText('Aperçu hors ligne')).toBeNull());
  });
});

describe('SubjectScreen — an address that leads nowhere (rule 17)', () => {
  it('a place GuestFlow no longer offers is the empty state with a way back, never a blank page', async () => {
    api.screen.mockRejectedValue(Object.assign(new Error('Ce lieu n’est plus proposé dans le Studio'), { status: 404, code: 'SUBJECT_UNAVAILABLE' }));
    renderStudio(<SubjectScreen subject={SUBJECT} instance={INSTANCE} screenKey="infos" sub={null} onInstanceChange={() => {}} />);
    expect(await screen.findByText('Ce lieu n’est plus proposé dans le Studio')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retour' })).toBeInTheDocument();
  });
});
