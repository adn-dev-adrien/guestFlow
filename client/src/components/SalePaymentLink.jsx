/**
 * SalePaymentLink — the « Envoyer un lien » block of a sale's reste (specs/sas/outside-booking-sas.md rules 39-42): a Qonto payment link for what is still owed, shown, copied
 * and sent only by the operator's click. Generic: it renders the server's `paymentLink` payload and tells its parent what was clicked; the amount of a link is the server's
 * SETTLEMENT reste, never typed here.
 *
 * States, all from the payload:
 *   unavailable  `reason` PROVIDER_NOT_READY (or NOTHING_DUE) — nothing is rendered (the parent says « Rien à encaisser. » itself)
 *   needsEmail   `reason` NO_EMAIL — the action is shown disabled with « Adresse e-mail requise. » and an « E-mail » field; a valid address enables it
 *   ready        the action « Envoyer un lien »
 *   minted       `open` is set — « Lien · {amount} · valable jusqu'au {date} », « Copier le lien », « Envoyer par e-mail », « Retirer le lien »
 *
 * Props:
 *   link          { available, reason, email, hasEmail?, open: { id, url, amountCents, expiresAt, expiresLabel } | null } | null — `expiresLabel` is the server's
 *                 Europe/Paris « 16/11 à 14:30 », rendered as is
 *   onMint(email)         the click on « Envoyer un lien » (the typed address, or null)
 *   onSendEmail(open)     the click on « Envoyer par e-mail » — the only thing that mails
 *   onWithdraw(open)      « Retirer le lien »
 *   busy                  an action is in flight
 *   error                 the server's refusal, shown under the block
 *   sentTo                the address the e-mail was sent to (shows « E-mail envoyé à … »)
 *   disabled              read-only
 *   actionLabel           the mint action's wording (default « Envoyer un lien »; « Envoyer un lien de paiement » in the arrival SAS, specs/resources/outside-booking-fiche-page.md rule 34)
 *   waitingNote           shown once the e-mail left (`sentTo`): the SAS reads « Lien envoyé — en attente du paiement »
 *   hint                  a caption under the mint action (why it is disabled)
 *   emailTypable          default true: a missing e-mail can be typed here. false (an outside session, whose client record holds the e-mail): no field, the caption sends the operator to the client card
 *
 * `onWithdraw` is optional: without it « Retirer le lien » is not drawn (the stay's link is withdrawn from its fiche).
 */
import React, { useState } from 'react';
import { Alert, Box, Button, TextField, Typography } from '@mui/material';
import { formatCurrency } from '../utils/formatters';
import FocusKeeper from './FocusKeeper';

const TEXTS = Object.freeze({
  action: 'Envoyer un lien',
  needsEmail: 'Adresse e-mail requise.',
  needsEmailOnRecord: 'Adresse e-mail requise : ajoutez-la sur la fiche du client.',
  emailLabel: 'E-mail',
  emailInvalid: 'Adresse e-mail invalide.',
  copy: 'Copier le lien',
  copied: 'Lien copié.',
  copyFailed: 'Copie impossible : le lien est affiché ci-dessus.',
  email: 'Envoyer par e-mail',
  withdraw: 'Retirer le lien',
  minted: (amount, until) => `Lien · ${amount}${until ? ` · valable jusqu’au ${until}` : ''}`,
  sent: (to) => `E-mail envoyé à ${to}.`,
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function SalePaymentLink({
  link, onMint, onSendEmail, onWithdraw = null, busy = false, error = null, sentTo = null, disabled = false, actionLabel = TEXTS.action, waitingNote = null, hint = null, emailTypable = true,
}) {
  const [email, setEmail] = useState('');
  const [copyState, setCopyState] = useState(null);
  if (!link || link.reason === 'PROVIDER_NOT_READY') return null;
  const { open } = link;
  if (!open && link.reason === 'NOTHING_DUE') return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(open.url);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  if (open) {
    return (
      <FocusKeeper sx={{ display: 'grid', gap: 1, p: 1.5, borderRadius: 1.5, border: 1, borderColor: 'divider', bgcolor: 'background.default' }}>
        <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{TEXTS.minted(formatCurrency(open.amountCents / 100), open.expiresLabel)}</Typography>
        <Typography variant="caption" sx={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{open.url}</Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          <Button variant="outlined" size="small" onClick={copy} disabled={busy} sx={{ minHeight: 44, textTransform: 'none' }}>{TEXTS.copy}</Button>
          <Button variant="outlined" size="small" onClick={() => onSendEmail(open)} disabled={disabled || busy || !(link.email || link.hasEmail)} sx={{ minHeight: 44, textTransform: 'none' }}>{TEXTS.email}</Button>
          {onWithdraw && <Button color="error" size="small" onClick={() => onWithdraw(open)} disabled={disabled || busy} sx={{ minHeight: 44, textTransform: 'none' }}>{TEXTS.withdraw}</Button>}
        </Box>
        <Box aria-live="polite">
          {copyState === 'copied' && <Typography variant="caption" color="text.secondary">{TEXTS.copied}</Typography>}
          {copyState === 'failed' && <Typography variant="caption" color="error">{TEXTS.copyFailed}</Typography>}
          {sentTo && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{TEXTS.sent(sentTo)}</Typography>}
          {sentTo && waitingNote && <Typography variant="body2" sx={{ fontWeight: 600, display: 'block' }}>{waitingNote}</Typography>}
        </Box>
        {error && <Alert severity="error">{error}</Alert>}
      </FocusKeeper>
    );
  }

  const needsEmail = link.reason === 'NO_EMAIL';
  const typed = email.trim();
  const typedInvalid = typed !== '' && !EMAIL.test(typed);
  const canMint = !disabled && !busy && (!needsEmail || (emailTypable && EMAIL.test(typed)));
  // Loop t22 UI22-1 — both states share one root (a FocusKeeper): the link that replaces « Créer le lien » keeps the focus in the block.
  return (
    <FocusKeeper sx={{ display: 'grid', gap: 1 }}>
      <Box>
        <Button variant="outlined" onClick={() => onMint(needsEmail && emailTypable ? typed : null)} disabled={!canMint} sx={{ minHeight: 44, textTransform: 'none' }}>{actionLabel}</Button>
      </Box>
      {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      {needsEmail && !emailTypable && <Typography variant="caption" color="text.secondary">{TEXTS.needsEmailOnRecord}</Typography>}
      {needsEmail && emailTypable && (
        <>
          <Typography variant="caption" color="text.secondary">{TEXTS.needsEmail}</Typography>
          <TextField
            size="small"
            type="email"
            label={TEXTS.emailLabel}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={typedInvalid}
            helperText={typedInvalid ? TEXTS.emailInvalid : ' '}
            disabled={disabled}
            slotProps={{ htmlInput: { style: { fontSize: 16 }, autoComplete: 'off' } }}
          />
        </>
      )}
      {error && <Alert severity="error">{error}</Alert>}
    </FocusKeeper>
  );
}
