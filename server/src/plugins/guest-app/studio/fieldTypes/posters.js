/**
 * `posters` — each lodging's QR code: « Imprimer l'affiche » (the A4 PDF of its current code) and « Régénérer » (the old code dies at once, the printed posters with it)
 * — specs/guest-app/guest-app.md rules 1, 48, studio-subject-interface rule 7. A lodging out of the app has no QR.
 *
 * value: `[{ id, name, enabled, title, description, posterUrl }]` (`posterUrl` is null while the app has no address or the lodging is out); operation: `regenerate { id }`.
 */

const { invokeOk, refuse } = require('../util');
const { TO_FILL } = require('../../appAddress');

const itemsOf = (frame) => {
  const hostMissing = !frame.deps.guestHost();
  return frame.placeInstances('lodging').map((l) => ({
    id: l.id,
    name: l.name,
    enabled: l.enabled,
    title: `QR code · ${l.name}`,
    description: l.enabled ? 'Il ouvre l’app sur ce logement, en mode visiteur. Le régénérer rend l’ancien inutilisable immédiatement.' : 'Ce logement est hors de l’application : il n’a pas de QR.',
    posterUrl: l.enabled && !hostMissing ? `/api/guest-app/lodgings/${encodeURIComponent(l.id)}/qr-poster.pdf` : null,
  }));
};

module.exports = {
  type: 'posters',
  saveable: false,
  read: (def, frame) => itemsOf(frame),
  props: (def, frame) => ({
    printLabel: 'Imprimer l’affiche (PDF)',
    regenerateLabel: 'Régénérer',
    outLabel: 'Hors application',
    hostMissing: frame.deps.guestHost() ? null : TO_FILL,
    confirm: {
      title: 'Régénérer le QR de {name} ?',
      message: 'L’affiche imprimée ne mènera plus à l’app : il faudra imprimer et poser la nouvelle. Les clients déjà dans l’app ne sont pas déconnectés.',
      confirmLabel: 'Régénérer',
    },
  }),
  validate: () => ({ skip: true }),
  ops: {
    regenerate: async (def, frame, body) => {
      const item = itemsOf(frame).find((l) => String(l.id) === String(body && body.id));
      if (!item) throw refuse(404, 'INSTANCE_NOT_FOUND', 'Logement introuvable');
      await invokeOk(frame.deps.controllers.lodgings.regenerateQr, { params: { propertyId: String(item.id) } });
      return { value: itemsOf(frame), message: `Nouveau QR pour ${item.name} : nouvelle affiche à imprimer, l’ancienne ne mène plus à l’app.` };
    },
  },
};
