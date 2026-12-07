import React from 'react';
import { Alert, Box, CircularProgress } from '@mui/material';
import FormDialog from './FormDialog';

/**
 * InvoicePdfDialog — Qonto's own PDF of an invoice, shown inside the app (specs/accounting/online-sale-invoices.md rule 24). The server streams it and stores nothing;
 * the caller fetched it and hands the object URL. Full screen under `sm` (FormDialog); a phone opens the PDF in a new tab instead, so this dialog is for `sm` and up.
 *
 * Props: open, onClose, number (the invoice number, in the title), url (an object URL of the PDF, null while it loads), loading, error (a French sentence or null),
 *        onDownload (« Télécharger »).
 */
export default function InvoicePdfDialog({
  open, onClose, number, url = null, loading = false, error = null, onDownload,
}) {
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={`Facture ${number}`}
      maxWidth="md"
      cancelLabel="Fermer"
      submitLabel="Télécharger"
      onSubmit={onDownload}
      submitDisabled={!url}
      sheet
    >
      {loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress aria-label="Chargement de la facture" /></Box>}
      {error && <Alert severity="warning">{error}</Alert>}
      {url && <Box component="iframe" title={`Facture ${number}`} src={url} sx={{ width: '100%', height: '100%', minHeight: { xs: '70vh', sm: '60vh' }, border: 0 }} />}
    </FormDialog>
  );
}
