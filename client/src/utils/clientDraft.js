/**
 * The client draft of a booking fiche's `ClientDialog`: its empty shape and the payload it sends.
 * Apart from the dialog so the plugin SDK can hand them out eagerly while the dialog loads on demand.
 */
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
