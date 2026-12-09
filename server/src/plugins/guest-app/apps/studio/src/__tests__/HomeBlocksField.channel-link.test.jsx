// specs/guest-app/guest-app-home-automation.md rule 15 (amended, loop December 2 round 2, studio-c1) — the Domotique channel row carries the server's link for its state: a connector that is off
// points at « Paramètres › Plugins » (it has no Intégrations tab), never at « Paramètres › Intégrations ».
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import FieldRenderer from '../components/FieldRenderer';
import { fakeCtx, field, renderStudio } from './studioFixtures';

const texts = Object.fromEntries(['outdoor', 'rooms', 'lights', 'rain', 'energy', 'grid'].map((k) => [k, { title: k, description: `d-${k}`, picker: 'Compteur', add: 'Ajouter', max: 8 }]));
const props = (channel) => ({
  channel, pickers: {}, texts, listKinds: ['rooms', 'lights'], channelBadges: { off: 'error', ok: 'success', never: 'neutral' }, offHint: 'Coupé', itemLabel: 'Nom', heatingLabel: 'Chauffage', noHeatingLabel: 'Aucun', pickLabel: 'Choisir…', removeLabel: 'Retirer', pilotableLabel: 'Pilotable', pilotableHints: {}, itemsCount: '{n} sur {max} au plus.',
});
const blocks = ['outdoor', 'rooms', 'lights', 'rain', 'energy', 'grid'].map((kind) => ({ kind, on: false, equipmentId: null, items: ['rooms', 'lights'].includes(kind) ? [] : undefined }));
const draw = (channel) => renderStudio(<FieldRenderer field={field({ key: 'blocks', type: 'homeBlocks', value: blocks, props: props(channel) })} value={blocks} onChange={() => {}} errors={{}} ctx={fakeCtx({ name: 'La Granja' })} />);

describe('the Domotique channel row', () => {
  it('rule 15: connector off — one link, to Paramètres › Plugins; no Intégrations link', () => {
    draw({ state: 'off', message: 'Le connecteur Sowel n’est pas actif (Paramètres › Plugins).', link: { label: 'Paramètres › Plugins', to: '/parametres/plugins' } });
    expect(screen.getByRole('link', { name: 'Paramètres › Plugins' })).toHaveAttribute('href', '/parametres/plugins');
    expect(screen.queryByRole('link', { name: 'Paramètres › Intégrations' })).toBeNull();
  });
  it('rule 15: nothing received yet — the Intégrations tab of the connector', () => {
    draw({ state: 'never', message: 'Sowel n’a encore rien envoyé.', link: { label: 'Paramètres › Intégrations', to: '/settings/integrations?tab=gate-access' } });
    expect(screen.getByRole('link', { name: 'Paramètres › Intégrations' })).toHaveAttribute('href', '/settings/integrations?tab=gate-access');
  });
  it('rule 15: a healthy channel has no link', () => {
    draw({ state: 'ok', message: 'Reçu de Sowel il y a 1 min.' });
    expect(screen.queryByRole('link')).toBeNull();
  });
});
