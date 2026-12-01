/**
 * The duplicate check of a booking fiche's client create. Apart from clientDraft.js so the plugin SDK can hand it out without loading it at boot.
 */
/**
 * → `{ existing }` the client to use instead, `{ payload }` the payload to create (`allowDuplicate` set when the operator wants a second one anyway), or `{ cancelled: true }` to go back to the dialog.
 */
export default async function resolveDuplicateClient(payload, { api, confirm }) {
  const duplicate = await api.findDuplicateClient({ email: payload.email, phone: payload.phone }).catch(() => null);
  if (!duplicate || !duplicate.client) return { payload };
  const choice = await confirm({
    title: 'Client existant',
    message: duplicate.message,
    confirmLabel: 'Utiliser ce client',
    secondaryLabel: 'Créer quand même',
    cancelLabel: 'Modifier la saisie',
    confirmColor: 'primary',
  });
  if (!choice) return { cancelled: true };
  if (choice === 'secondary') return { payload: { ...payload, allowDuplicate: true } };
  const existing = await api.getClient(duplicate.client.id).catch(() => duplicate.client);
  return { existing };
}
