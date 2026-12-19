import React, { useEffect, useState } from 'react';
import { Alert, MenuItem, Stack, TextField, Typography } from '@mui/material';
import FormDialog from './FormDialog';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LANGUAGES = [{ value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }];

/**
 * InvoiceMailDialog — « Envoyer par e-mail » of an invoice, from GuestFlow, never from Qonto (specs/accounting/online-sale-invoices.md rules 26-28). The server renders the stored
 * template: the dialog shows the recipient (prefilled, editable), the language, the subject and the text read-only, and the attachment name; « Envoyer » is last.
 * An invalid or empty address is refused on the field (here before the call, and by the server's own 400); an English side missing is the server's refusal.
 * FormDialog: full screen under `sm`.
 *
 * Props: open, onClose, number (the invoice number), loadPreview({ to?, lang? }) → { to, lang, subject, text, attachmentName } (rejects with a message), send({ to, lang }) → { to },
 *        onSent(to) (called once sent: the caller shows « Facture envoyée à … » and closes).
 */
export default function InvoiceMailDialog({
  open, onClose, number, loadPreview, send, onSent,
}) {
  const [to, setTo] = useState('');
  const [lang, setLang] = useState('fr');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [fieldError, setFieldError] = useState(null);
  const [busy, setBusy] = useState(false);

  const read = async (body) => {
    setError(null);
    try {
      const next = await loadPreview(body);
      setPreview(next);
      return next;
    } catch (err) {
      setPreview(null);
      setError((err && err.message) || 'L’aperçu n’a pas pu être préparé.');
      return null;
    }
  };

  useEffect(() => {
    if (!open) return;
    setFieldError(null);
    setPreview(null);
    read({}).then((first) => {
      if (first) { setTo(first.to || ''); setLang(first.lang || 'fr'); }
    });
    // The dialog reads the server's own answer each time it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const changeLang = (next) => {
    setLang(next);
    read({ to, lang: next });
  };

  const judge = (value) => {
    if (!value.trim()) return 'Adresse requise.';
    return EMAIL.test(value.trim()) ? null : 'Adresse invalide.';
  };

  const submit = async () => {
    const refused = judge(to);
    setFieldError(refused);
    if (refused) return;
    setBusy(true);
    setError(null);
    try {
      const done = await send({ to: to.trim(), lang });
      onSent(done.to || to.trim());
    } catch (err) {
      if (err && err.code === 'INVALID_EMAIL') setFieldError(err.message);
      else setError((err && err.message) || 'L’e-mail n’a pas pu partir.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={`Envoyer la facture ${number}`}
      submitLabel="Envoyer"
      onSubmit={submit}
      submitBusy={busy}
      submitDisabled={!preview}
    >
      <Stack spacing={2} sx={{ pt: 1 }}>
        {error && <Alert severity="error">{error}</Alert>}
        <TextField
          label="À"
          type="email"
          value={to}
          onChange={(e) => { setTo(e.target.value); setFieldError(null); }}
          error={Boolean(fieldError)}
          helperText={fieldError || ' '}
          autoComplete="off"
          fullWidth
        />
        <TextField select label="Langue" value={lang} onChange={(e) => changeLang(e.target.value)} sx={{ maxWidth: 220 }}>
          {LANGUAGES.map((option) => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
        </TextField>
        <TextField label="Objet" value={preview ? preview.subject : ''} slotProps={{ input: { readOnly: true } }} fullWidth />
        <TextField label="Texte" value={preview ? preview.text : ''} multiline minRows={6} slotProps={{ input: { readOnly: true } }} fullWidth />
        {preview && <Typography variant="body2" color="text.secondary">{`Pièce jointe : ${preview.attachmentName}`}</Typography>}
      </Stack>
    </FormDialog>
  );
}
