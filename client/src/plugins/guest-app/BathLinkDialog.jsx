/**
 * BathLinkDialog — the « Lien Mon bain » of an outside booking, opened from the fiche « Passage »'s page bar (specs/guest-app/guest-app-bath-session-access.md rule 4): the QR, « Copier le lien »,
 * « Régénérer le lien » (confirmed first: the old link and every session opened from it stop at once) and « Envoyer la confirmation » — the confirmation e-mail with the link, to the client's
 * address, on the operator's click only (nothing is sent by itself). When the server refuses the link (the resource is not in the app, no guest host) the dialog states its reason; a send the
 * server refuses (no address, template switched off) says why too.
 *
 * Props (slot `outsideBooking.barActions`, `Dialog`): open, onClose, bookingId
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Stack, Typography,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import MailOutlineIcon from '@mui/icons-material/MailOutlined';
import { FormDialog, useAppDialogs } from '../sdk';
import guestAppApi from './guestAppApi';

const TEXT = {
  lead: 'La séance, le portail, les infos pratiques et la boutique du bain, dans une application rien que pour ce client.',
  regenerateTitle: 'Régénérer le lien ?',
  regenerateMessage: 'Le lien actuel cessera de fonctionner tout de suite, sur tous les téléphones qui l’ont ouvert. Il faudra donner le nouveau au client.',
  noEmail: 'Cette séance n’a pas d’adresse e-mail.',
};

export default function BathLinkDialog({ open, onClose, bookingId }) {
  const { confirm } = useAppDialogs();
  const [link, setLink] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sent, setSent] = useState(null);

  const load = useCallback(async (regenerate = false) => {
    setBusy(true);
    setError(null);
    try {
      setLink(await (regenerate ? guestAppApi.regenerateBathLink(bookingId) : guestAppApi.getBathLink(bookingId)));
    } catch (err) {
      setLink(null);
      setError(err.message || 'Le lien Mon bain est indisponible pour cette séance.');
    } finally {
      setBusy(false);
    }
  }, [bookingId]);

  useEffect(() => { if (open && bookingId) load(false); }, [open, bookingId, load]);

  const regenerate = async () => {
    const ok = await confirm({ title: TEXT.regenerateTitle, message: TEXT.regenerateMessage, confirmLabel: 'Régénérer' });
    if (ok) load(true);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await guestAppApi.sendBathConfirmation(bookingId);
      setSent(out.email);
    } catch (err) {
      setError(err.message || 'La confirmation n’a pas pu partir.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog open={open} onClose={onClose} title="Lien Mon bain" hideSubmit cancelLabel="Fermer" maxWidth="xs">
      <Stack spacing={1.5} sx={{ alignItems: 'center', py: 1, textAlign: 'center' }}>
        {error ? <Alert severity="warning" sx={{ width: '100%', textAlign: 'left' }}>{error}</Alert> : null}
        {sent ? <Alert severity="success" sx={{ width: '100%', textAlign: 'left' }}>{`Confirmation envoyée à ${sent}.`}</Alert> : null}
        {link ? (
          <>
            <Typography variant="body1" sx={{ maxWidth: 360, textWrap: 'balance' }}>{TEXT.lead}</Typography>
            <Box component="img" src={link.qrDataUri} alt="QR du lien Mon bain" sx={{ width: 220, maxWidth: '100%', minWidth: 180, height: 'auto', display: 'block', bgcolor: '#fff', p: 1, borderRadius: 1 }} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ width: { xs: '100%', sm: 'auto' }, flexWrap: 'wrap', justifyContent: 'center' }}>
              <Button variant="contained" startIcon={<ContentCopyIcon />} onClick={copy} sx={{ minHeight: 44 }}>{copied ? 'Lien copié' : 'Copier le lien'}</Button>
              <Button variant="outlined" startIcon={<AutorenewIcon />} onClick={regenerate} disabled={busy} sx={{ minHeight: 44 }}>Régénérer le lien</Button>
            </Stack>
            <Button
              variant="outlined"
              startIcon={<MailOutlineIcon />}
              onClick={send}
              disabled={busy || !link.email}
              title={link.email ? `Envoyer à ${link.email}` : TEXT.noEmail}
              sx={{ minHeight: 44 }}
            >
              Envoyer la confirmation
            </Button>
            {link.email ? null : <Typography variant="caption" color="text.secondary">{TEXT.noEmail}</Typography>}
          </>
        ) : null}
        {!link && busy ? <Typography variant="body2" color="text.secondary">Lecture du lien Mon bain…</Typography> : null}
        {!link && !busy && error ? <Button variant="outlined" onClick={() => load(false)} sx={{ minHeight: 44 }}>Réessayer</Button> : null}
      </Stack>
    </FormDialog>
  );
}
