// Factures de séjour — client module (specs/accounting/stay-invoices.md § 4.2): the invoice of a payment, under its row of the fiche's « Paiements » ledger.
import { lazy } from 'react';

export default {
  id: 'stay-invoices',
  contributes: {
    'ledger.invoice': [{ key: 'stay-invoice', Component: lazy(() => import('./StayInvoiceSlot')) }],
  },
};
