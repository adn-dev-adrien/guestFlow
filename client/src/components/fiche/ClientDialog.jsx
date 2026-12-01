/**
 * ClientDialog — the client create / edit dialog of a booking fiche, the same on the reservation fiche and on the session fiche
 * (specs/resources/outside-booking-fiche-page.md rule 23): `FormDialog` + `ClientFormFields`, the mail and phone checks, the communes of the postcode.
 *
 * Controlled: the page owns the draft (`form`, started from `EMPTY_CLIENT`) and what a submit does — a record written at once, or kept until the booking is.
 *
 * Props:
 *   open      boolean
 *   mode      'create' | 'edit'   the title
 *   form      the draft client (`EMPTY_CLIENT` shape)
 *   setForm   (draft | (prev) => draft) => void
 *   onClose   () => void
 *   onSubmit  (payload) => void   only called with a valid draft; `payload` is `clientPayloadOf(form)`
 *
 * Also exported: `EMPTY_CLIENT`, `clientPayloadOf(form)` (the address composed, the phone trimmed) and `resolveDuplicateClient(payload, { api, confirm })`
 * (specs/clients/clients.md rules 12, 14: the client already holding the mail or phone is offered before a second one is made).
 */
import React from 'react';
import FormDialog from '../FormDialog';
import ClientFormFields from '../ClientFormFields';
import usePostalCodeCities from '../../hooks/usePostalCodeCities';
import { isValidEmail, isValidPhone } from '../../utils/validation';

export const EMPTY_CLIENT = {
  lastName: '',
  firstName: '',
  streetNumber: '',
  street: '',
  postalCode: '',
  city: '',
  address: '',
  phone: '',
  email: '',
  notes: '',
  // Without this the dialog sends no emailLanguage, and the model used to read that silence as « français » — editing a phone number reset an English guest.
  emailLanguage: 'fr',
};

export const clientPayloadOf = (form) => ({
  ...form,
  address: [form.streetNumber, form.street].filter(Boolean).join(' ').trim(),
  phone: String(form.phone || '').trim(),
});

/**
 * → `{ existing }` the client to use instead, `{ payload }` the payload to create (`allowDuplicate` set when the operator wants a second one anyway), or `{ cancelled: true }` to go back to the dialog.
 */
export async function resolveDuplicateClient(payload, { api, confirm }) {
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

export default function ClientDialog({
  open, mode, form, setForm, onClose, onSubmit,
}) {
  const cityOptions = usePostalCodeCities(form.postalCode, form.city, { enabled: open });
  const emailError = !isValidEmail(form.email);
  const phoneError = !isValidPhone(form.phone);
  const invalid = !form.lastName || !form.firstName || emailError || phoneError;
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={mode === 'edit' ? 'Modifier la fiche client' : 'Créer un nouveau client'}
      onSubmit={() => { if (!invalid) onSubmit(clientPayloadOf(form)); }}
      submitDisabled={invalid}
      submitLabel="Enregistrer"
      maxWidth="md"
    >
      <ClientFormFields form={form} setForm={setForm} cityOptions={cityOptions} emailError={emailError} phoneError={phoneError} />
    </FormDialog>
  );
}
