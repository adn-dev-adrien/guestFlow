// specs/guest-app/guest-app-studio-subject-interface.md rule 7 — one renderer per field type, each drawn from its descriptor; a type this build does not know is drawn
// read-only with a notice, never dropped (§3 edge cases). Rule 11: a refusal is the server's sentence under its field, by path.
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FieldRenderer from '../components/FieldRenderer';
import { MediaContext } from '../components/MediaDialog';
import {
  fakeCtx, field, renderStudio,
} from './studioFixtures';

/** A renderer with its draft value held in state, so typing is observable. */
function Host({ descriptor, initial, ctx = fakeCtx(), errors = {}, onValue = () => {} }) {
  const [value, setValue] = useState(initial === undefined ? descriptor.value : initial);
  return (
    <MediaContext.Provider value={{ library: ctx.media, upload: ctx.uploadMedia }}>
      <FieldRenderer
        field={descriptor}
        value={value}
        onChange={(next) => { setValue(next); onValue(next); }}
        error={errors[descriptor.key]}
        errors={errors}
        ctx={ctx}
      />
    </MediaContext.Provider>
  );
}
const draw = (descriptor, extra = {}) => renderStudio(<Host descriptor={descriptor} {...extra} />);

describe('FieldRenderer — the simple types (rule 7)', () => {
  it('switch: a labelled switch with its help, written as a boolean', async () => {
    const onValue = vi.fn();
    draw(field({ key: 'soliomapEmbed', type: 'switch', label: 'Intégrer dans l’app', help: 'Seulement si Soliomap l’autorise.', value: false }), { onValue });
    expect(screen.getByText('Seulement si Soliomap l’autorise.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Intégrer dans l’app' }));
    expect(onValue).toHaveBeenCalledWith(true);
  });

  it('text: the label, a required mark, a counter under it, the server\'s refusal instead of it', async () => {
    const d = field({ key: 'wifi.network', label: 'Nom du réseau', value: 'Granja', constraints: { required: true, maxLength: 64 } });
    const { unmount } = draw(d);
    expect(screen.getByRole('textbox', { name: 'Nom du réseau' })).toBeRequired();
    expect(screen.getByText('6/64')).toBeInTheDocument();
    unmount();
    draw(d, { errors: { 'wifi.network': 'Nom du réseau : à renseigner.' } });
    expect(screen.getByText('Nom du réseau : à renseigner.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Nom du réseau' })).toHaveAttribute('aria-invalid', 'true');
  });

  it('text: says what is expected under a required field left empty (props.emptyHelp)', () => {
    draw(field({ key: 'pickupPlace', label: 'Lieu de retrait', value: '', constraints: { required: true }, props: { emptyHelp: 'Lieu où le client récupère sa commande.' } }));
    expect(screen.getByText('Lieu où le client récupère sa commande.')).toBeInTheDocument();
  });

  it('url: a refusal by the server sits under the field', () => {
    draw(field({ key: 'giftUrl', type: 'url', label: 'Adresse des bons cadeaux', value: 'http://x', help: 'Une adresse commençant par https://.' }), { errors: { giftUrl: 'L’adresse doit commencer par https://.' } });
    expect(screen.getByText('L’adresse doit commencer par https://.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Adresse des bons cadeaux' })).toHaveAttribute('aria-invalid', 'true');
  });

  it('position: a text field', async () => {
    const onValue = vi.fn();
    draw(field({ key: 'estatePosition', type: 'position', label: 'Position du domaine', value: '' }), { onValue });
    await userEvent.type(screen.getByRole('textbox', { name: 'Position du domaine' }), '45,4');
    expect(onValue).toHaveBeenLastCalledWith('45,4');
  });

  it('number: shows its unit; emptied, it is null — never 0', async () => {
    const onValue = vi.fn();
    draw(field({ key: 'maxOrderTotal', type: 'number', label: 'Montant maximal', value: 500, constraints: { min: 1, unit: '€' } }), { onValue });
    expect(screen.getByText('€')).toBeInTheDocument();
    const input = screen.getByRole('spinbutton', { name: 'Montant maximal' });
    await userEvent.clear(input);
    expect(onValue).toHaveBeenLastCalledWith(null);
    await userEvent.type(input, '60');
    expect(onValue).toHaveBeenLastCalledWith(60);
  });

  it('choice: three options or fewer are toggle buttons with the chosen one\'s note; more is a select', async () => {
    const onValue = vi.fn();
    const options = [{ value: 'delivery', label: 'Livrées au logement' }, { value: 'pickup', label: 'À retirer' }];
    const { unmount } = draw(field({ key: 'fulfilment', type: 'choice', label: 'Les commandes sont', value: 'delivery', options, props: { optionNotes: { delivery: 'L’équipe dépose la commande.' } } }), { onValue });
    expect(screen.getByRole('button', { name: 'Livrées au logement' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('L’équipe dépose la commande.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'À retirer' }));
    expect(onValue).toHaveBeenCalledWith('pickup');
    unmount();
    draw(field({ key: 'hoursScope', type: 'choice', label: 'Horaires de', value: 'shared', options: [1, 2, 3, 4].map((n) => ({ value: `${n}`, label: `Choix ${n}` })) }));
    expect(screen.getByRole('combobox', { name: 'Horaires de' })).toBeInTheDocument();
  });

  it('checkboxes: the options, ticked from the value', async () => {
    const onValue = vi.fn();
    draw(field({ key: 'accepts', type: 'checkboxes', label: 'Ce qu’on peut y déposer', value: ['verre'], options: [{ value: 'verre', label: 'Verre' }, { value: 'papier', label: 'Papier' }] }), { onValue });
    expect(screen.getByRole('checkbox', { name: 'Verre' })).toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Papier' }));
    expect(onValue).toHaveBeenCalledWith(['verre', 'papier']);
  });

  it('bilingualText: French and English side by side, « Non traduit » while the English is missing', () => {
    draw(field({ key: 'title', type: 'bilingualText', label: 'Titre', value: { fr: 'Bonjour', en: '' } }));
    expect(screen.getByRole('textbox', { name: 'Français' })).toHaveValue('Bonjour');
    expect(screen.getByText(/Non traduit/)).toBeInTheDocument();
  });

  it('readOnly: the value, with its link to GuestFlow', () => {
    draw(field({ key: 'name', type: 'readOnly', label: 'Nom', value: 'La Granja', help: 'Le nom du logement dans GuestFlow.', link: { label: 'Modifier dans GuestFlow', to: '/properties' } }));
    expect(screen.getByText('La Granja')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Modifier dans GuestFlow' })).toHaveAttribute('href', '/properties');
  });

  it('action: a button that runs the action by its key; disabled when the server says so', async () => {
    const runAction = vi.fn();
    const { unmount } = draw(field({ key: 'syncSoliomap', type: 'action', label: 'Synchroniser', icon: 'ext', disabled: false }), { ctx: fakeCtx({ runAction }) });
    await userEvent.click(screen.getByRole('button', { name: 'Synchroniser' }));
    expect(runAction).toHaveBeenCalledWith('syncSoliomap');
    unmount();
    draw(field({ key: 'syncSoliomap', type: 'action', label: 'Synchroniser', icon: 'ext', disabled: true }));
    expect(screen.getByRole('button', { name: 'Synchroniser' })).toBeDisabled();
  });
});

describe('FieldRenderer — rows, the module list and photos (rule 7)', () => {
  const contacts = field({
    key: 'contacts',
    type: 'rows',
    label: 'Contacts d’urgence',
    value: [],
    props: {
      max: 2,
      addLabel: 'Ajouter',
      removeLabel: 'Retirer ce contact',
      emptyNote: 'Aucun contact.',
      fields: [
        { key: 'name', type: 'text', label: 'Nom', constraints: { required: true }, props: {} },
        { key: 'phone', type: 'text', label: 'Téléphone', constraints: {}, props: { inputMode: 'tel' } },
      ],
    },
  });
  const withSection = { section: { key: 'contacts', title: 'Contacts d’urgence', description: null } };

  function RowsHost({ initial = [], errors = {} }) {
    const [value, setValue] = useState(initial);
    return <FieldRenderer field={contacts} value={value} onChange={setValue} errors={errors} ctx={fakeCtx()} {...withSection} />;
  }

  it('rows: « Ajouter » up to the maximum, each row removable by its first value; the empty note says what none means', async () => {
    renderStudio(<RowsHost />);
    expect(screen.getByText('Aucun contact.')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await user.type(screen.getByRole('textbox', { name: /Nom/ }), 'Dr Martin');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(screen.getByRole('button', { name: 'Ajouter' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Retirer Dr Martin' }));
    expect(screen.getAllByRole('textbox', { name: /Nom/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Retirer ce contact' })).toBeInTheDocument();
  });

  it('rows: a refusal at <key>.<row>.<subfield> sits under that sub-field and no other', () => {
    renderStudio(<RowsHost initial={[{ name: '', phone: '' }, { name: 'B', phone: '' }]} errors={{ 'contacts.0.name': 'Nom : à renseigner.' }} />);
    const [first, second] = screen.getAllByRole('textbox', { name: /Nom/ });
    expect(first).toHaveAttribute('aria-invalid', 'true');
    expect(second).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Nom : à renseigner.')).toBeInTheDocument();
  });

  it('moduleList: the server\'s labels, hints and warning; a locked module is on and cannot be switched; the others are reordered', async () => {
    const modules = [
      { key: 'session', on: true, label: 'Ma séance', hint: 'La carte.', icon: 'clock', locked: true, warning: null },
      { key: 'shop', on: true, label: 'Boutique', hint: 'Les articles.', icon: 'shop', locked: false, warning: 'Sans tuile tant qu’aucun article n’est en vente.' },
      { key: 'contacts', on: false, label: 'Urgences', hint: 'Les contacts.', icon: 'contacts', locked: false, warning: null },
    ];
    const onValue = vi.fn();
    draw(field({ key: 'modules', type: 'moduleList', label: 'Modules', value: modules, props: { offHint: 'Coupé pour ce bain.' } }), { onValue });
    expect(screen.getByRole('switch', { name: 'Ma séance, toujours affichée' })).toBeDisabled();
    expect(screen.getByText('Sans tuile tant qu’aucun article n’est en vente.')).toBeInTheDocument();
    expect(screen.getByText('Coupé pour ce bain.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Urgences pour La Granja' }));
    expect(onValue.mock.calls[0][0].map((m) => [m.key, m.on])).toEqual([['session', true], ['shop', true], ['contacts', true]]);
    await userEvent.click(screen.getByRole('button', { name: 'Monter Boutique' }));
    expect(onValue.mock.calls[1][0].map((m) => m.key)).toEqual(['shop', 'session', 'contacts']);
  });

  it('media: the picker with its ratio, « Choisir » opens the screen\'s library', async () => {
    const library = [{ id: 4, url: '/u/a.jpg', sizes: { 400: '/u/a-400.jpg' }, width: 1600, height: 1000, altFr: 'La cour', altEn: '' }];
    const onValue = vi.fn();
    draw(field({ key: 'heroMediaId', type: 'media', label: 'Photo d’accueil', value: null, props: { ratio: '4:5', removable: true, emptyLabel: 'Aucune photo' } }), { ctx: fakeCtx({ media: library }), onValue });
    expect(screen.getByText('Photo d’accueil (4:5)')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Choisir' }));
    await user.click(await screen.findByRole('button', { name: 'La cour' }));
    expect(onValue).toHaveBeenCalledWith(4);
  });

  it('mediaLibrary: each photo with its alt texts, « Enregistrer » through the saveAlt operation, a narrow photo flagged', async () => {
    const photo = { id: 9, url: '/u/b.jpg', sizes: { 400: '/u/b-400.jpg' }, width: 800, height: 600, altFr: '', altEn: '' };
    const op = vi.fn(async () => ({ media: { ...photo, altFr: 'Vue du jardin' } }));
    const setBarActions = vi.fn();
    draw(
      field({
        key: 'media', type: 'mediaLibrary', label: 'Photos', value: [photo], props: { minWidth: 1200, minWidthWarning: 'Moins de 1 200 px', maxAltLength: 200, help: 'JPG, PNG ou WEBP.', uploadLabel: 'Envoyer une photo', emptyMessage: 'Aucune photo.', altLabel: 'Texte alternatif' },
      }),
      { ctx: fakeCtx({ op, setBarActions }) },
    );
    expect(screen.getByText('Moins de 1 200 px')).toBeInTheDocument();
    expect(setBarActions).toHaveBeenCalledWith('upload', [expect.objectContaining({ tooltip: 'Envoyer une photo' })]);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Français' }), 'Vue du jardin');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(op).toHaveBeenCalledWith('media', 'saveAlt', { id: 9, altFr: 'Vue du jardin', altEn: '' });
    expect(await screen.findByRole('img', { name: 'Vue du jardin' })).toBeInTheDocument();
  });
});

describe('FieldRenderer — an unknown type (§3 edge cases)', () => {
  it('is drawn with a notice, never dropped', () => {
    draw(field({ key: 'colour', type: 'colourWheel', label: 'Couleur', value: '#fff' }));
    const notice = screen.getByRole('alert');
    expect(within(notice).getByText('Champ non pris en charge par cette version du Studio')).toBeInTheDocument();
    expect(within(notice).getByText(/Couleur/)).toBeInTheDocument();
  });
});
