// The generic components and services a settings page renders with — the subset of the SDK that pulls
// no plugin registry (specs/plugins/plugins-phase-3a-online-payment.md rule 17). The control plane renders the
// Paiements page of the online-payment module from here, without loading the instance's plugin graph.

export { api } from './coreApi';
export { useToast } from '../../components/DialogProvider';
export { default as PageActionBar } from '../../components/PageActionBar';
export { default as ConfirmDialog } from '../../components/ConfirmDialog';
export { default as ErrorAlert } from '../../components/ErrorAlert';
export { default as StatusBadge } from '../../components/StatusBadge';
export { default as SummaryItem } from '../../components/SummaryItem';
export { default as MaskedTextField } from '../../components/MaskedTextField';
export { default as HelpedTextField } from '../../components/HelpedTextField';
// The Mollie card's amount still held (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 14) — a formatter with no heavy import.
export { formatCurrency } from '../../utils/formatters';
export { default as useDirtyFormGuard } from '../../hooks/useDirtyFormGuard';
// The reconciliation start date (specs/accounting/qonto-bank-reconciliation.md rule 48) — the date field and the window hint
// read from the server's day, SDK 2.20.0.
export { default as DateField } from '../../components/DateField';
export { default as useServerToday } from '../../hooks/useServerToday';
export { dateWindowMessage } from '../../utils/dateHorizon';
