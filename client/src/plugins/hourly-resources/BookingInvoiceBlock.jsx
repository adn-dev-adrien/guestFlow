/**
 * BookingInvoiceBlock — the Qonto invoice of a resource booking (specs/resources/resource-booking-pricing-and-invoicing.md rules 2,
 * 13-19, 25). Before issue: « Créer la facture dans Qonto » (checked on a card payment) and the optional address. After: the stored invoice, drawn by the shared
 * `InvoiceAttachmentBlock` (online-sale-invoices rules 12-19, 23-28): its number, where the PDF was joined, « Réessayer » / « Choisir la transaction », and the three actions.
 * Every state is the server's (`booking.invoice`, `qontoReady`); this renders and forwards clicks.
 *
 * Props:
 *   booking       the stored booking, or null for a draft
 *   qontoReady    boolean — the instance can invoice now
 *   offered       boolean — rule 13 holds for the payment being typed
 *   checked       boolean — « Créer la facture » ticked
 *   onCheck       (bool) => void
 *   billing       { street, postcode, city } and onBilling(next) — the address of a guest with no client record
 *   addressAsked  boolean — Qonto refused without an address
 *   internalCash  boolean — the server answers `INTERNAL_CASH` for the payment (typed or stored)
 *   reason        string | null — the server's refusal for the payment typed (`invoiceable.reason`, not `silent`); shown instead of the
 *                 « une fois le paiement saisi » caption, which stays for a payment not typed yet
 *   pending       boolean — the server's answer for the payment being typed is on its way: the checkbox and the address are drawn, disabled, in the
 *                 place and height the offered state takes, so the answer fills the block instead of pushing the dialog (outside-booking-sas rule 54
 *                 reading, loop t21 UI21-1); nothing in a pending block can be typed into (loop t22 UI22-1). The block is a FocusKeeper: an answer that
 *                 removes the control holding the focus leaves it on the block, never on the page
 *   reserve       boolean — the block was or may be drawn pending in this payment (« Payé maintenant » can invoice): every outcome keeps at least the
 *                 height the pending block took (a refusal's caption, « Caisse interne », a silent answer the dialog hides), so the answer never
 *                 moves what is drawn around it (loop t21, verifier's reserve on UI21-1)
 *   cardDay       'JJ/MM' — the day of the card batch
 *   onIssue, onAttach  () => void — the buttons of a booking whose invoice is still to make / to join
 *   onPickTransaction (transactionId) => void
 *   busy          boolean
 *   showAddress   boolean — a guest with no client record
 *
 * A booking whose invoice was owed at payment and is not made yet carries `booking.invoiceAuto` (`pending | needs-address | failed`, online-sale-invoices rules 1-2):
 * « Facture en attente » + « Réessayer », the address fields + « Créer la facture », or Qonto's own message. A cancelled invoice keeps « Voir la facture » and
 * « Ouvrir dans Qonto » (no mail, rule 23) above whatever lets the operator issue a new one.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, Typography } from '@mui/material';
import { FocusKeeper, InvoiceAttachmentBlock } from '../sdk';
import BillingAddressFields from './BillingAddressFields';

export default function BookingInvoiceBlock({ reserve = false, ...props }) {
  const inner = useRef(null);
  const [reserved, setReserved] = useState(0);
  const { pending = false, checked, showAddress = true } = props;
  // The pending block's own height, measured before paint; the outcome that replaces it keeps that height while `reserve` holds.
  useLayoutEffect(() => {
    if (pending && inner.current) setReserved(inner.current.offsetHeight);
  }, [pending, checked, showAddress]);
  useLayoutEffect(() => { if (!reserve) setReserved(0); }, [reserve]);
  // The reservation shields the operator from the server's answer, not from their own gesture: ticking or unticking resizes freely.
  const onCheck = props.onCheck && ((value) => { setReserved(0); props.onCheck(value); });
  return (
    <FocusKeeper data-testid="invoice-block" data-reserve={reserve ? 'on' : undefined} sx={{ minHeight: reserve ? reserved : 0 }}>
      <Box ref={inner}><InvoiceBlockContent {...props} onCheck={onCheck} /></Box>
    </FocusKeeper>
  );
}

function InvoiceBlockContent(props) {
  const { booking = null, qontoReady } = props;
  const cancelled = booking && booking.invoice && booking.invoice.cancelled ? booking.invoice : null;
  const rest = <InvoiceToMake {...props} />;
  if (!cancelled) return rest;
  return (
    <Box sx={{ display: 'grid', gap: 1.25 }}>
      <InvoiceAttachmentBlock number={cancelled.number} attachment={null} invoicePath={`/resource-bookings/${booking.id}/invoice`} mailable={false}>
        <Alert severity="warning">{`Facture ${cancelled.number} annulée dans Qonto.${qontoReady ? ' Une nouvelle peut être créée.' : ''}`}</Alert>
      </InvoiceAttachmentBlock>
      {rest}
    </Box>
  );
}

function InvoiceToMake({
  booking = null, qontoReady, offered, checked, onCheck, billing, onBilling, addressAsked = false, internalCash = false, reason = null,
  pending = false, cardDay = '', onIssue, onAttach, onPickTransaction, busy = false, showAddress = true,
}) {
  const invoice = booking && booking.invoice && !booking.invoice.cancelled ? booking.invoice : null;

  if (invoice) {
    return (
      <InvoiceAttachmentBlock
        number={invoice.number}
        attachment={invoice.attachment}
        batch={Boolean(booking.payment && booking.payment.hasCard) && !invoice.attachment.creditLabel}
        cardDay={cardDay}
        onAttach={onAttach}
        onPickTransaction={onPickTransaction}
        busy={busy}
        invoicePath={`/resource-bookings/${booking.id}/invoice`}
      >
        <Alert severity="info">Facturée, donc à annuler dans Qonto avant de la modifier. Seule la note reste modifiable.</Alert>
      </InvoiceAttachmentBlock>
    );
  }

  if (booking && booking.invoice && booking.invoice.cancelled && !qontoReady) return null;
  if (!qontoReady) {
    return <Alert severity="info">Facturation Qonto non connectée. Le paiement s'enregistre, et la facture pourra être créée plus tard depuis la réservation.</Alert>;
  }
  const auto = booking && booking.invoiceAuto;
  if (auto && !internalCash) {
    if (auto.state === 'pending') {
      return (
        <Alert severity="warning" action={<Button size="small" onClick={onIssue} disabled={busy} sx={{ minHeight: 44 }}>Réessayer</Button>}>
          {`Facture en attente : ${auto.error || 'Qonto n’a pas répondu. Nouvel essai dans l’heure.'}`}
        </Alert>
      );
    }
    if (auto.state === 'needs-address') {
      return (
        <Box sx={{ display: 'grid', gap: 1.25 }}>
          <Alert severity="warning">Qonto demande l’adresse de facturation pour émettre la facture.</Alert>
          <BillingAddressFields value={billing} onChange={onBilling} required disabled={busy} />
          <Box><Button variant="contained" onClick={onIssue} disabled={busy} sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' } }}>Créer la facture</Button></Box>
        </Box>
      );
    }
    if (auto.state === 'failed') {
      return (
        <Box sx={{ display: 'grid', gap: 1.25 }}>
          <Alert severity="error">{`Facture non créée : ${auto.error || ''}`.trim()}</Alert>
          <Box><Button variant="outlined" onClick={onIssue} disabled={busy} sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' } }}>Créer la facture</Button></Box>
        </Box>
      );
    }
  }
  if (internalCash) {
    return <Alert severity="info">Caisse interne : hors comptabilité, pas de facture. Décocher « Caisse interne » pour la passer en compta et la facturer.</Alert>;
  }
  if (!offered && !pending && reason) {
    return <Typography variant="caption" color="text.secondary">{reason}</Typography>;
  }
  if (!offered && !pending) {
    return <Typography variant="caption" color="text.secondary">La facture se propose une fois le paiement saisi.</Typography>;
  }
  const stored = Boolean(booking && booking.payment);
  return (
    <Box sx={{ display: 'grid', gap: 1.25 }} aria-busy={pending || undefined} data-pending-block={pending ? '' : undefined}>
      {addressAsked && <Alert severity="error">Paiement enregistré. La facture n'a pas été créée : Qonto demande l'adresse de facturation.</Alert>}
      {stored ? (
        <Box>
          <Button variant="outlined" onClick={onIssue} disabled={busy || pending} sx={{ minHeight: 44 }}>Créer la facture</Button>
        </Box>
      ) : (
        <FormControlLabel
          control={<Checkbox checked={checked} disabled={pending} onChange={(e) => onCheck(e.target.checked)} />}
          label={(
            <Box>
              <Typography variant="body2">Créer la facture dans Qonto</Typography>
              <Typography variant="caption" color="text.secondary">Cochée d'office pour la CB, à cocher pour les autres moyens.</Typography>
            </Box>
          )}
        />
      )}
      {showAddress && (checked || stored || addressAsked) && <BillingAddressFields value={billing} onChange={onBilling} required={addressAsked} disabled={busy || pending} />}
    </Box>
  );
}
