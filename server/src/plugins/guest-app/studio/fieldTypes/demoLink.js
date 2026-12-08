/**
 * `demoLink` — the one demo link that opens the guest app on a fictitious stay (specs/guest-app/guest-app-demo-mode.md rules 1, 2): its URL and QR, created the first time it is
 * shown, and « Régénérer le lien » (the old link and every session opened from it stop at once). The words of the buttons and of the confirmation are the server's.
 *
 * value: `{ url, qrDataUri, createdAt }`, or `null` while the app has no address (`props.unavailable` says why). Operation: `regenerate`.
 */

const { StudioError, invoke } = require('../util');

const UNAVAILABLE = 'Il manque l’adresse de l’application (Paramètres › Intégrations).';

async function current(frame, handler) {
  const { status, body } = await invoke(handler, {});
  if (status === 409) return null;
  if (status >= 400) throw new StudioError(status, { message: (body && body.error) || 'Requête refusée.' });
  return body;
}

module.exports = {
  type: 'demoLink',
  saveable: false,
  read: (def, frame) => current(frame, frame.deps.controllers.studioSettings.demoLinkRead),
  props: () => ({
    unavailable: UNAVAILABLE,
    copyLabel: 'Copier le lien',
    openLabel: 'Ouvrir',
    regenerateLabel: 'Régénérer le lien',
    qrAlt: 'QR code du lien de démo',
    notices: { copied: 'Lien copié.', regenerated: 'Nouveau lien : l’ancien ne s’ouvre plus.', copyFailed: 'Copie impossible : sélectionner le lien et le copier à la main.' },
    confirm: {
      title: 'Régénérer le lien de démo ?',
      message: 'L’ancien lien et le QR déjà montrés ne s’ouvriront plus, et les démos en cours s’arrêtent. Il faudra scanner le nouveau.',
      confirmLabel: 'Régénérer',
    },
  }),
  validate: () => ({ skip: true }),
  ops: {
    regenerate: async (def, frame) => {
      const value = await current(frame, frame.deps.controllers.studioSettings.demoLinkRegenerate);
      if (!value) throw new StudioError(409, { code: 'NO_HOST', message: UNAVAILABLE });
      return { value, message: 'Nouveau lien : l’ancien ne s’ouvre plus.' };
    },
  },
};
