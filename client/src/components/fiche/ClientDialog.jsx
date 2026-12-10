/**
 * ClientDialog — the client create / edit dialog of a booking fiche, the same on the reservation fiche and on the session fiche
 * (specs/resources/outside-booking-fiche-page.md rule 23): `FormDialog` + `ClientFormFields`, the mail and phone checks, the communes of the postcode.
 *
 * Controlled: the page owns the draft (`form`, started from `EMPTY_CLIENT`) and what a submit does — a record written at once, or kept until the booking is.
 *
 * Props:
 *   open      boolean
 *   mode      'create' | 'edit'   the title
 *   form      the draft client (`EMPTY_CLIENT` shape; in edit mode its `id` is the record whose history ends the dialog)
 *   setForm   (draft | (prev) => draft) => void
 *   onClose   () => void
 *   onSubmit  (payload) => void   only called with a valid draft; `payload` is `clientPayloadOf(form)`
 *   emailRequired?  boolean   the e-mail is mandatory (a session outside a stay): « Email * », its helper, « Enregistrer » disabled while it is empty or invalid
 *   autoFocusEmail? boolean   the e-mail field takes the focus (a client picked without one)
 *
 * The draft helpers are apart, so the plugin SDK can hand them out without loading this dialog: `EMPTY_CLIENT` and `clientPayloadOf(form)` (the address composed, the phone trimmed)
 * in utils/clientDraft.js; `resolveDuplicateClient(payload, { api, confirm })` in utils/resolveDuplicateClient.js (specs/clients/clients.md rules 12, 14: the client already
 * holding the mail or phone is offered before a second one is made).
 */
import React from 'react';
import { Box } from '@mui/material';
import FormDialog from '../FormDialog';
import ClientFormFields from '../ClientFormFields';
import ClientHistorySection from '../ClientHistorySection';
import usePostalCodeCities from '../../hooks/usePostalCodeCities';
import { EMPTY_CLIENT, clientPayloadOf } from '../../utils/clientDraft';
import { isValidEmail, isValidPhone } from '../../utils/validation';

export default function ClientDialog({
  open, mode, form, setForm, onClose, onSubmit, emailRequired = false, autoFocusEmail = false,
}) {
  const cityOptions = usePostalCodeCities(form.postalCode, form.city, { enabled: open });
  const emailMissing = emailRequired && !String(form.email || '').trim();
  const emailError = !isValidEmail(form.email);
  const phoneError = !isValidPhone(form.phone);
  const invalid = !form.lastName || !form.firstName || emailError || emailMissing || phoneError;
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
      <ClientFormFields
        form={form}
        setForm={setForm}
        cityOptions={cityOptions}
        emailError={emailError}
        phoneError={phoneError}
        emailRequired={emailRequired}
        autoFocusEmail={autoFocusEmail}
      />
      {mode === 'edit' && form.id && <Box sx={{ mt: 2 }}><ClientHistorySection key={form.id} clientId={form.id} /></Box>}
    </FormDialog>
  );
}
