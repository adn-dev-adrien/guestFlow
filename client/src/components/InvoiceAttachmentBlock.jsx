/**
 * InvoiceAttachmentBlock — the Qonto invoice of a sale once it exists, and where its PDF was joined (specs/accounting/online-sale-invoices.md rules 12-19, 23-28). Two plugins
 * show the same states: a bath booking and a gift voucher. Every state is the server's (`attachment`, `creditLabel`, `parts`); this renders and forwards clicks.
 *
 * Three kinds of attachment, told by what the server sent:
 *   online  — `attachment.creditLabel` set: the PDF follows the payment provider's credits. « jointe au virement Mollie du 12/11 » (« Paiements en ligne » for a link Qonto acquired) then « … et à celui du 10/02 (retenue de 20 %) ».
 *             Waiting is normal and is an info line (« Elle sera jointe au virement … dès son arrivée », qonto-online-payouts rule 13); after 10 days with no credit the block offers « Réessayer » and « Choisir la transaction ».
 *   batch   — `batch` true: a card taken at the desk, joined to the day's card batch (`cardDay` « JJ/MM »), failing after 7 days.
 *   transfer — `attachment.transfer` true (a stay's payment by bank transfer, stay-invoices rule 11): « Facture d'acompte F-… jointe au virement du 14/12 dans Qonto. »; waiting for the
 *             reconciliation is normal and never turns « failed »
 *             `attachment.cheque` says « à l’encaissement du chèque » instead of « au virement »
 *   none    — cash: « Facture F-… créée dans Qonto. »
 *
 * Below the line, when `invoicePath` is given (`/resource-bookings/9/invoice`, `/gift-vouchers/3/invoice`): « Voir la facture » (the PDF in a dialog from `sm`, a new tab on a
 * phone), « Ouvrir dans Qonto » (a new tab) and « Envoyer par e-mail » (hidden for a cancelled invoice, `mailable` false).
 *
 * Props:
 *   notice        string | null — the server's line under the invoice (« Facture non envoyée au client »)
 *   number        the invoice number
 *   attachment    { state: 'pending' | 'attached' | 'failed' | null, creditLabel, parts: [{ part, settledLabel, state }], error }
 *   batch         boolean — a desk card payment (default: the attachment has a state and no credit label)
 *   cardDay       'JJ/MM' — the day of the card batch
 *   onAttach      () => void — « Réessayer »
 *   onPickTransaction (transactionId) => void — « Choisir la transaction »
 *   busy          boolean
 *   invoicePath   string — the endpoints of the three actions; omit to draw none
 *   mailable      boolean (default true) — « Envoyer par e-mail » is offered
 *   kindLabel     'Facture' (default) | « Facture d'acompte » | « Facture de solde » — what a stay's invoice is called, from the server
 *   children      what to draw under the line (the booking's « Facturée, donc à annuler… » note)
 */
import React, { useState } from 'react';
import {
  Alert, Box, Button, TextField, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { pluginsApi } from '../services/pluginsApi';
import { useToast } from './DialogProvider';
import InvoicePdfDialog from './InvoicePdfDialog';
import InvoiceMailDialog from './InvoiceMailDialog';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

async function fetchPdf(path) {
  const res = await fetch(`${API_BASE}${path}/pdf`, { credentials: 'include' });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error((body && body.error) || 'La facture n’a pas pu être lue.');
  }
  return res.blob();
}

function InvoiceActions({ number, path, mailable }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const { showSuccess, showError } = useToast();
  const [pdf, setPdf] = useState({ open: false, url: null, loading: false, error: null });
  const [mailing, setMailing] = useState(false);

  const closePdf = () => {
    if (pdf.url) URL.revokeObjectURL(pdf.url);
    setPdf({ open: false, url: null, loading: false, error: null });
  };

  async function view() {
    // A phone draws an embedded PDF poorly: it opens in a tab, opened now (a popup blocker only lets a tab born of the click) and pointed at the PDF once it is read.
    const tab = phone ? window.open('', '_blank') : null;
    if (!phone) setPdf({ open: true, url: null, loading: true, error: null });
    try {
      const url = URL.createObjectURL(await fetchPdf(path));
      if (tab) { tab.location.href = url; return; }
      setPdf({ open: true, url, loading: false, error: null });
    } catch (err) {
      if (tab) tab.close();
      if (phone) showError(err.message);
      else setPdf({ open: true, url: null, loading: false, error: err.message });
    }
  }

  function download() {
    const link = document.createElement('a');
    link.href = pdf.url;
    link.download = `${number}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function openInQonto() {
    const tab = window.open('', '_blank');
    try {
      const { url } = await pluginsApi.pluginRequest(`${path}/app-url`);
      if (tab) tab.location.href = url;
    } catch (err) {
      if (tab) tab.close();
      showError((err && err.message) || 'Qonto n’a pas pu être ouvert.');
    }
  }

  const buttonSx = { minHeight: 44, width: { xs: '100%', sm: 'auto' } };
  return (
    <>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', flexDirection: { xs: 'column', sm: 'row' }, gap: 1 }} data-testid="invoice-actions">
        <Button size="small" onClick={view} sx={buttonSx}>Voir la facture</Button>
        <Button size="small" onClick={openInQonto} endIcon={<OpenInNewIcon fontSize="small" />} sx={buttonSx}>Ouvrir dans Qonto</Button>
        {mailable && <Button size="small" onClick={() => setMailing(true)} sx={buttonSx}>Envoyer par e-mail</Button>}
      </Box>
      <InvoicePdfDialog open={pdf.open} onClose={closePdf} number={number} url={pdf.url} loading={pdf.loading} error={pdf.error} onDownload={download} />
      <InvoiceMailDialog
        open={mailing}
        onClose={() => setMailing(false)}
        number={number}
        loadPreview={(body) => pluginsApi.pluginRequest(`${path}/mail/preview`, { method: 'POST', body, readOnly: true })}
        send={(body) => pluginsApi.pluginRequest(`${path}/mail`, { method: 'POST', body })}
        onSent={(to) => { setMailing(false); showSuccess(`Facture envoyée à ${to}`); }}
      />
    </>
  );
}

function PickTransaction({ onPick, busy }) {
  const [open, setOpen] = useState(false);
  const [transactionId, setTransactionId] = useState('');
  return (
    <>
      <Button size="small" onClick={() => setOpen((value) => !value)} sx={{ minHeight: 44 }}>Choisir la transaction</Button>
      {open && (
        <Box sx={{ display: 'flex', gap: 1, mt: 1, flexWrap: 'wrap', flexBasis: '100%' }}>
          <TextField size="small" label="Identifiant de la transaction Qonto" value={transactionId} onChange={(e) => setTransactionId(e.target.value)} sx={{ flex: '1 1 220px' }} />
          <Button size="small" variant="contained" disabled={!transactionId.trim() || busy} onClick={() => onPick(transactionId.trim())} sx={{ minHeight: 44 }}>Joindre</Button>
        </Box>
      )}
    </>
  );
}

function onlineLine(number, attachment, kindLabel) {
  const joined = (attachment.parts || []).filter((part) => part.state === 'attached');
  const manual = joined.find((part) => part.part === 'manual');
  if (manual) return `${kindLabel} ${number} jointe à la transaction choisie dans Qonto.`;
  const first = joined.find((part) => part.part === 'immediate');
  const release = joined.find((part) => part.part === 'release');
  const head = `${kindLabel} ${number} jointe ${attachment.cheque ? 'à l’encaissement du chèque' : 'au virement'}${attachment.creditLabel ? ` ${attachment.creditLabel}` : ''}${first && first.settledLabel ? ` du ${first.settledLabel}` : ''}`;
  if (release) return `${head}${release.settledLabel ? ` et à celui du ${release.settledLabel}` : ''}${release.reservePercentLabel ? ` (retenue de ${release.reservePercentLabel})` : ''} dans Qonto.`;
  return `${head} dans Qonto.`;
}

export default function InvoiceAttachmentBlock({
  number, attachment, batch, cardDay = '', onAttach, onPickTransaction, busy = false, invoicePath = null, mailable = true, kindLabel = 'Facture', notice = null, children = null,
}) {
  const online = Boolean(attachment && (attachment.creditLabel || attachment.transfer));
  const desk = !online && (batch === undefined ? Boolean(attachment && attachment.state) : batch);
  const state = attachment ? attachment.state : null;
  const retry = <Button size="small" onClick={onAttach} disabled={busy} sx={{ minHeight: 44 }}>Réessayer</Button>;
  let line;
  if (online && state === 'attached') line = <Alert severity="success">{onlineLine(number, attachment, kindLabel)}</Alert>;
  else if (online && state === 'failed') {
    line = (
      <Alert severity="error">
        {`${kindLabel} ${number} · pièce non rattachée : aucun virement trouvé en 10 jours.`}
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}>
          <Button size="small" variant="outlined" onClick={onAttach} disabled={busy} sx={{ minHeight: 44 }}>Réessayer</Button>
          <PickTransaction onPick={onPickTransaction} busy={busy} />
        </Box>
      </Alert>
    );
  } else if (online && !attachment.error) {
    line = <Alert severity="info">{`${kindLabel} ${number} créée dans Qonto. Elle sera jointe ${attachment.cheque ? 'à l’encaissement du chèque' : 'au virement'} ${attachment.transfer ? 'dès son rapprochement' : `« ${attachment.creditLabel} » dès son arrivée`}.`}</Alert>;
  } else if (online) {
    line = (
      <Alert severity="warning" action={retry}>
        {`${kindLabel} ${number} créée dans Qonto. En attente du virement pour y joindre la pièce.`}
        {attachment.error ? <Box component="span" sx={{ display: 'block' }}>{attachment.error}</Box> : null}
      </Alert>
    );
  } else if (desk && state === 'attached') line = <Alert severity="success">{`${kindLabel} ${number}, pièce jointe au lot CB du ${cardDay} dans Qonto.`}</Alert>;
  else if (desk && state === 'pending') line = <Alert severity="warning" action={retry}>{`${kindLabel} ${number} créée dans Qonto. En attente du lot CB du ${cardDay} pour y joindre la pièce.`}</Alert>;
  else if (desk && state === 'failed') {
    line = (
      <Alert severity="error">
        {`${kindLabel} ${number} · pièce non rattachée : aucun lot CB du ${cardDay} trouvé en 7 jours.`}
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}>
          <Button size="small" variant="outlined" onClick={onAttach} disabled={busy} sx={{ minHeight: 44 }}>Réessayer</Button>
          <PickTransaction onPick={onPickTransaction} busy={busy} />
        </Box>
      </Alert>
    );
  } else line = <Alert severity="success">{`${kindLabel} ${number} créée dans Qonto.`}</Alert>;
  return (
    <Box sx={{ display: 'grid', gap: 1 }} data-testid="invoice-attachment">
      {line}
      {notice && <Alert severity="warning">{notice}</Alert>}
      {invoicePath && <InvoiceActions number={number} path={invoicePath} mailable={mailable} />}
      {children}
    </Box>
  );
}
