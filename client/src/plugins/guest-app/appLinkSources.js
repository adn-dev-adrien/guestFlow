// The adapters `AppLinkPanel` serves: one per kind of link, built on `guestAppApi` (specs/guest-app/guest-app-link-email.md §4.2).
// A source is created once per record (`useMemo` in the host) so the panel's effects do not restart on every render.
import guestAppApi from './guestAppApi';

export const STAY_APP_TEXT = {
  lead: 'Commander le petit déjeuner, les repas et les boissons, piloter le portail et la domotique.',
  regenerateMessage: 'Le lien actuel cessera de fonctionner tout de suite, sur tous les téléphones qui l’ont ouvert. '
    + 'Il faudra donner le nouveau aux voyageurs.',
};

export const stayLinkSource = (reservationId) => ({
  load: () => guestAppApi.getStayLink(reservationId),
  regenerate: () => guestAppApi.regenerateStayLink(reservationId),
  send: () => guestAppApi.sendStayLink(reservationId),
  lead: STAY_APP_TEXT.lead,
  shareTitle: 'Mon séjour',
  shareText: 'Notre séjour au Domaine Solio : petit déjeuner, bain, portail…',
  qrAlt: 'QR du lien Mon séjour',
  loadingText: 'Lecture du lien Mon séjour…',
  regenerateMessage: STAY_APP_TEXT.regenerateMessage,
  errorText: (error) => (error && error.message) || 'Le lien « Mon séjour » est indisponible pour ce séjour.',
});

export const bathLinkSource = (bookingId) => ({
  load: () => guestAppApi.getBathLink(bookingId),
  regenerate: () => guestAppApi.regenerateBathLink(bookingId),
  send: () => guestAppApi.sendBathLink(bookingId),
  lead: 'La séance, le portail, les infos pratiques et la boutique du bain, dans une application rien que pour ce client.',
  shareTitle: 'Mon bain',
  shareText: 'Ma séance de bain nordique au Domaine Solio.',
  qrAlt: 'QR du lien Mon bain',
  loadingText: 'Lecture du lien Mon bain…',
  regenerateMessage: 'Le lien actuel cessera de fonctionner tout de suite, sur tous les téléphones qui l’ont ouvert. Il faudra donner le nouveau au client.',
  errorText: (error) => (error && error.message) || 'Le lien Mon bain est indisponible pour cette séance.',
});
