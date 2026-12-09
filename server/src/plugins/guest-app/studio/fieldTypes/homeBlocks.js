/**
 * `homeBlocks` — what a lodging's « Domotique » page shows (specs/guest-app/guest-app-home-automation.md §3.C, studio-subject-interface rule 7): six blocks, each on or off, in order,
 * each fed by an equipment Sowel described. Judged by today's `validateHomeBlocks` (every refusal at once, reported at `blocks.<n>.…`), written by the home-blocks model.
 *
 * value: the blocks `[{ kind, on, equipmentId } | { kind, on, items: [{ id?, label, equipmentId, … }] }]`; `props` carry the block texts, the channel's state and the pickers.
 */

const { channelView, pickersOf } = require('../../controllers/homeController');
const { validateHomeBlocks } = require('../../homeBlocksValidation');

const BLOCK_TEXTS = Object.freeze({
  outdoor: { title: 'Extérieur', description: 'Température, minimum et maximum du jour, humidité, vent.', picker: 'Station météo ou thermomètre' },
  rooms: {
    title: 'Pièces', description: 'Une température par pièce, avec son minimum et son maximum du jour.', picker: 'Thermomètre', add: 'Ajouter une pièce', max: 8,
  },
  lights: {
    title: 'Éclairage', description: 'Les lumières montrées, pilotables ou non.', picker: 'Lumière', add: 'Ajouter une lumière', max: 6,
  },
  rain: { title: 'Pluie', description: 'Dernière heure, aujourd’hui, 24 dernières heures.', picker: 'Pluviomètre' },
  energy: { title: 'Électricité', description: 'Puissance en ce moment, kWh du jour, courbe sur 24 h.', picker: 'Compteur' },
  grid: { title: 'Réseau', description: 'Échange avec EDF en ce moment, tel que la page Énergie de Sowel.', picker: 'Compteur principal' },
});

const CHANNEL_BADGES = Object.freeze({
  ok: 'success', never: 'neutral', silent: 'warning', gone: 'error', off: 'error',
});

const catalogOf = (frame) => {
  const data = frame.deps.homeData();
  return data ? data.catalog() : [];
};

module.exports = {
  type: 'homeBlocks',
  saveable: true,
  read: (def, frame) => frame.deps.models.homeBlocks().blocksOf(Number(frame.id)),
  props(def, frame) {
    const blocks = frame.deps.models.homeBlocks().blocksOf(Number(frame.id));
    return {
      channel: channelView(frame.deps.homeData(), frame.deps.now()),
      pickers: pickersOf(catalogOf(frame), blocks),
      texts: BLOCK_TEXTS,
      listKinds: ['rooms', 'lights'],
      channelBadges: CHANNEL_BADGES,
      integrationsLink: { label: 'Paramètres › Intégrations', to: '/settings/integrations?tab=gate-access' },
      offHint: 'Coupé pour ce logement.',
      itemLabel: 'Nom affiché',
      heatingLabel: 'Chauffage',
      noHeatingLabel: 'Aucun',
      pickLabel: 'Choisir…',
      removeLabel: 'Retirer',
      pilotableLabel: 'Pilotable par le voyageur',
      pilotableHints: {
        notEntrusted: 'Non confiée aux voyageurs dans Sowel : consultation seule.',
        pilotable: 'Un appui allume, un autre éteint.',
        readOnly: 'Le voyageur voit seulement si elle est allumée.',
      },
      itemsCount: '{n} sur {max} au plus.',
    };
  },
  validate(def, value, frame, path) {
    const result = validateHomeBlocks(value, catalogOf(frame));
    if (result.ok) return { value: result.blocks };
    const errors = Object.fromEntries(Object.entries(result.errors).map(([key, message]) => [key.replace(/^blocks(?=\.|$)/, path), message]));
    return { errors };
  },
  write(def, blocks, frame) {
    frame.deps.models.homeBlocks().save(Number(frame.id), blocks, frame.deps.now());
  },
};
