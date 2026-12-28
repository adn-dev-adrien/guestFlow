// What a plugin's client files may import from the core (specs/plugins/plugins-phase-1-sdk.md rule 16).
// A plugin file imports its own folder, this module or an npm package — nothing else (rule 3).

import { lazy } from 'react';
import onDemand from './onDemand';

export { api } from './coreApi';
export { useAuth } from '../../hooks/useAuth';
export { usePlugin } from '../../hooks/usePlugins';
export { useAppDialogs, useToast } from '../../components/DialogProvider';
export { default as PageActionBar } from '../../components/PageActionBar';
export { default as FormDialog } from '../../components/FormDialog';
// « Imprimer… » of a two-sided A6 document (gift-voucher-week-weekend-and-print spec rules 22-23, SDK 2.38.0).
export { default as PrintSheetsDialog } from './PrintSheetsDialogOnDemand';
// The settings card of a plugin that reads booking mails (specs/plugins/sdk-mail-intake-base.md §4.2).
export const MailIntakeSettings = onDemand(() => import('./MailIntakeSettings'));
// The secret / install / regenerate block of a plugin whose userscript hands a platform page to GuestFlow (specs/platforms/airbnb-contact-userscript.md §4.3).
export const UserscriptSettings = onDemand(() => import('./UserscriptSettings'));
export const PropertyIdentifierInput = onDemand(() => import('./PropertyIdentifierInput'));
export { default as ConfirmDialog } from '../../components/ConfirmDialog';
export { default as IconAction } from '../../components/IconAction';
export { default as LoadingState } from '../../components/LoadingState';
export { default as ErrorAlert } from '../../components/ErrorAlert';
export { default as EmptyState } from '../../components/EmptyState';
export { default as StatusBadge } from '../../components/StatusBadge';
// school-holidays — the head and the list of a section of « Fermetures & absences » (specs/pricing/closures-absences-split.md rules 5-6, 9).
// The SDK is in the initial bundle: the section blocks are fetched with the plugin page that shows them (budget, inte-performance rule 4).
export const SectionEffects = lazy(() => import('../../components/SectionEffects'));
export const SectionEntries = lazy(() => import('../../components/SectionEntries'));
// A titled card with a badge, rows and an actions footer (specs/platforms/airbnb-scheduled-messages.md §4.3).
export { default as StatusCard } from '../../components/StatusCard';
// hourly-resources — the badges of the stay's client card, worn by the session fiche's (specs/resources/outside-booking-client-record.md rule 6) — SDK 2.72.0.
export { default as LanguageBadge } from '../../components/LanguageBadge';
export { default as OriginBadge } from '../../components/OriginBadge';
// One subject of the home's attention (specs/planning/shell-and-home-day-first.md rules 9, 13) — SDK 1.4.0.
export { default as AttentionCard } from '../../components/AttentionCard';
export { default as SummaryItem } from '../../components/SummaryItem';
export { default as MaskedTextField } from '../../components/MaskedTextField';
export const RepeatedRowsField = onDemand(() => import('../../components/RepeatedRowsField'));
export { default as SecretRevealField } from '../../components/SecretRevealField';
export { default as SasKeypadCode } from '../../components/sas/SasKeypadCode';
// The tile of the home's « Événements à venir » (specs/planning/dashboard-upcoming-events.md rules 9-10) — SDK 2.65.0.
export { default as DayEventTile } from '../../components/DayEventTile';
// The SAS button of a card or a tile (specs/planning/dashboard-events-fiche-and-sas.md rule 4) — SDK 2.68.0.
export { default as SasLaunchButton } from '../../components/SasLaunchButton';
// The identity line of a row about one reservation, linking to its fiche (specs/planning/mobile-dashboard-exercise-cash.md rule 8) — SDK 2.34.0.
export { default as ReservationLinkLine } from '../../components/ReservationLinkLine';
// A home card fed by one read-only endpoint, polled every 5 minutes (specs/guest-app/guest-app.md rule 44bis).
export { default as PolledAlertList } from '../../components/PolledAlertList';
// The banner every intake plugin shows on the fiche (specs/platforms/airbnb-mail-intake.md §4.1).
export { default as IntakeBanner } from '../../components/IntakeBanner';
export { displayDate } from '../../utils/formatters';
// website-booking — the home's one row per website request (specs/devis/devis-created-date-and-home-rows.md rules 5-7) — SDK 2.39.0.
export { displayDateShort, relativeFromNow } from '../../utils/formatters';
export { devisPath } from '../../utils/devisPath';
// sas — what the guided arrival/departure dialog and its « Facturables » tab render with
// (specs/plugins/plugins-phase-2-hosts.md rule 8). The steps of other plugins reach it through the slots.
export { default as Slot, Contribution } from './Slot';
export { useSlot } from './useSlot';
export { default as OccurrenceGrid } from '../../components/OccurrenceGrid';
export { default as SlotPickerGrid } from '../../components/SlotPickerGrid';
export { default as WheatIcon } from '../../components/WheatIcon';
export { default as BaguetteIcon } from '../../components/BaguetteIcon';
export { default as useDirtyFormGuard } from '../../hooks/useDirtyFormGuard';
export { formatCurrency, formatCents, displayDateLong } from '../../utils/formatters';
export { getPlatformColor, formatPlatformLabel } from '../../constants/platforms';
export { PRICE_TYPE_LABELS } from '../../components/reservation/extrasLabels';
export { sasLockTitle, sasLockMessage } from '../../constants/receptionSasLock';
// The one line of the planning (specs/planning/planning-two-views.md rules 9, 15): the plugins' cards of the days are drawn with it.
export { default as PlanningLine, LineDetails } from '../../components/PlanningLine';
export { ARRIVAL_COPY } from '../../constants/planningCopy';
// hourly-resources (specs/plugins/plugins-phase-3c-hourly-resources.md §3.E) — its planning cards and pages.
export { default as OptionDayCard } from '../../components/OptionDayCard';
export { withFrom } from '../../utils/navigation';
// accounting-export
export { default as MonthYearPicker } from '../../components/MonthYearPicker';
export { default as PlatformChip } from '../../components/PlatformChip';
export { default as TableCard } from '../../components/TableCard';
export { LazyPageTabs as PageTabs } from '../../components/LazyFicheComponents';
export { ADMIN, userHasRole } from '../../constants/roles';
// The report grammar (specs/design-system/report-grammar.md) — the accounting synthesis renders with it
// (specs/accounting/accounting-synthesis.md rules 23-33) — SDK 2.23.0.
export { default as SelectableTile } from '../../components/SelectableTile';
export { default as NoComparisonNotice } from '../../components/NoComparisonNotice';
export { default as Panel } from '../../components/Panel';
// The charts load Recharts on first use, never with the shell (specs/design-system/report-grammar.md rule 20).
export { LazyTrendChart as TrendChart, LazyAlignedDailyCumulativeCharts as AlignedDailyCumulativeCharts } from '../../components/LazyReportCharts';
export { default as ShareTable } from '../../components/ShareTable';
export { default as useServerToday } from '../../hooks/useServerToday';
export { customWindowError } from '../../utils/periodWindow';
export { formatCurrencyRounded } from '../../utils/formatters';
// linen (specs/plugins/plugins-phase-2-hosts.md §3.D)
export { default as DateField } from '../../components/DateField';
// field-labels-and-notes.md — the raised-title time field and the note under a group of fields or a switch.
export { default as TimeField } from '../../components/TimeField';
export { default as DurationField } from '../../components/DurationField';
export { default as FieldNote } from '../../components/FieldNote';
export { default as QuantityField } from '../../components/QuantityField';
export { default as CollapsibleSection } from '../../components/CollapsibleSection';
export { isReceptionOnly } from '../../constants/roles';
// online-payment (specs/plugins/plugins-phase-3a-online-payment.md rule 17) — its pages import `./ui`.
export { default as HelpedTextField } from '../../components/HelpedTextField';
// gift-vouchers — the visual library's image upload field (specs/gift-vouchers/gift-voucher-campaigns.md rule 47).
export { default as ImageDropField } from '../../components/ImageDropField';
// The debounced, latest-wins server preview hook (specs/resources/resource-supplements-total-server-side.md Q5) — SDK 2.1.0.
export { default as useLatestPreview } from '../../hooks/useLatestPreview';
// reconciliation-assisted-matching (rule 11) — the active-filter chip — SDK 2.9.0.
export { default as FilterChip } from '../../components/FilterChip';
// reconciliation-assisted-matching (rule 24) — the platform penalty dialog, opened from a gap — SDK 2.9.0.
export const PlatformPenaltyDialog = onDemand(() => import('../../components/reservation/PlatformPenaltyDialog'));
// sas — one payment split over several methods (specs/payments/mixed-method-payments.md rule 32) — SDK 2.24.0.
export { default as TenderLines } from '../../components/TenderLines';
export { TENDER_TEXTS } from '../../constants/tenderMethods';
// sas — the lines' report a commit may send: only the one answering the due on screen (specs/payments/mixed-method-payments.md rule 59, loop t25) — SDK 2.32.0.
export { tendersForDue } from '../../components/TenderLines';
// sas, hourly-resources — the planned bank date of a cheque: its field and the two readings around it (specs/payments/cheque-planned-bank-date.md §4.2).
export { default as ChequeDateField } from '../../components/ChequeDateField';
export { CHEQUE_TEXTS } from '../../constants/tenderMethods';
export { chequeDateOf, isChequeDateRefusal, isChequeNumberRefusal } from '../../utils/chequeDate';
// hourly-resources — the communes of a postcode (specs/resources/resource-booking-pricing-and-invoicing.md rule 27) — SDK 2.25.0.
export { default as usePostalCodeCities } from '../../hooks/usePostalCodeCities';
// hourly-resources — the client picker ordered by stay (specs/resources/resource-booking-client-picker.md §4.2) — SDK 2.27.0.
export { default as ClientPickerField } from '../../components/ClientPickerField';
// online-payment — an external identifier shortened in the middle, with a copy button (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 12) — SDK 2.29.0.
export { default as TransactionRef } from '../../components/TransactionRef';
// sas — the sale lines of a stay, offered / moved / removed from the SAS (specs/pricing/pricing-components.md rules 31, 37) — SDK 2.30.0.
// The four sale blocks load apart from the shell, started when their dialog opens (specs/plugins/plugins-phase-1-sdk.md rule 54, loops t19 A19-1, t20 UI20-1).
export { LazyStaySalesSection as StaySalesSection } from '../../components/LazySaleComponents';
// hourly-resources — the generic « Proposés à l'arrivée » step and the payment-link block (specs/sas/outside-booking-sas.md rules 35, 39-42) — SDK 2.32.0.
export { LazySuggestedArticlesStep as SuggestedArticlesStep, LazySalePaymentLink as SalePaymentLink } from '../../components/LazySaleComponents';
// hourly-resources — « Nouvelle vente » on the client of an invoiced visit (specs/sas/outside-booking-sas.md rule 24, loop t1 AV-8) — SDK 2.32.0.
export { LazyStandaloneSaleDialog as StandaloneSaleDialog } from '../../components/LazySaleComponents';
// sas, hourly-resources — a dialog that renders a sale block starts its code when it opens and shows its content once it is there (specs/plugins/plugins-phase-1-sdk.md rule 54, reading 2026-11-18, loop t20 UI20-1) — SDK 2.32.0.
export { useSaleComponentsReady } from '../../components/LazySaleComponents';
// sas, hourly-resources — a region that keeps the focus when a server answer removes the control holding it (specs/plugins/plugins-phase-1-sdk.md rule 54, reading 2026-11-18, loop t22 UI22-1) — SDK 2.32.0.
export { default as FocusKeeper } from '../../components/FocusKeeper';
// online-sale-invoices (SDK 2.61.0) — the stored Qonto invoice of a sale, where its PDF was joined, and « Voir / Ouvrir dans Qonto / Envoyer par e-mail »; shared by a bath booking and a gift voucher.
export { default as InvoiceAttachmentBlock } from '../../components/InvoiceAttachmentBlock';
// sas, hourly-resources, online-payment — the money-dialog contract in one module: commit gating, typed lines kept, failure with its way
// out, the actions row as a focus region (specs/plugins/plugins-phase-1-sdk.md rule 58, loop t26) — SDK 2.32.0.
export { default as useMoneyCommit, PreviewFailure, MoneyActions, useTenderDraft, isRetryable } from '../../hooks/useMoneyCommit';
// hourly-resources — the session fiche is built from the parts it shares with the reservation fiche (specs/resources/outside-booking-fiche-page.md rules 22-23, §4.2) — SDK 2.53.0.
export { LazyFicheLayout as FicheLayout, LazyFicheSectionCard as FicheSectionCard, LazyClientSectionCard as ClientSectionCard, LazyClientDialog as ClientDialog, LazyAdjustedPriceBlock as AdjustedPriceBlock, LazyPaymentLedger as PaymentLedger, LazyHistoryPanel as HistoryPanel, LazyMiniPlanningStrip as MiniPlanningStrip, LazyOptionRow as OptionRow, LazyPaymentMarkForm as PaymentMarkForm, LazySummaryCard as SummaryCard, LazySummaryRow as SummaryRow, LazySummaryGroupLabel as SummaryGroupLabel, LazyOfferButton as OfferButton, LazyOfferedAmount as OfferedAmount, LazySasToggleList as SasToggleList, LazySasToggleRow as SasToggleRow } from '../../components/LazyFicheComponents';
export { EMPTY_CLIENT } from '../../utils/clientDraft';
export { lazyResolveDuplicateClient as resolveDuplicateClient } from '../../components/LazyFicheComponents';
export { default as usePaymentLedgerPanels } from '../../hooks/usePaymentLedgerPanels';
export { ReservationFormProvider } from '../../components/reservation/ReservationFormContext';
export { default as useUnsavedGuard } from '../../hooks/useUnsavedGuard';
export { getFromParam, navigateBack, navigateBackWithFrom } from '../../utils/navigation';
// hourly-resources — a push notification's deep link opens a SAS, then clears its params; the same hook as the planning's (specs/resources/resource-ignition-and-session-push.md rule 8) — SDK 2.76.0.
export { default as useSasDeepLink } from '../../hooks/useSasDeepLink';
// hourly-resources — `CoverageFrame` and `PaymentCoverageChips` say which payment settled which line of a summary (specs/payments/fiche-payment-coverage.md) — SDK 2.69.0.
export { LazyCoverageFrame as CoverageFrame, LazyPaymentCoverageChips as PaymentCoverageChips } from '../../components/LazyFicheComponents';
// The fiche and SAS components load on demand like the sale blocks (components/LazyFicheComponents.jsx, specs/plugins/plugins-phase-1-sdk.md rule 54, reading 2026-12-01); the helpers, hooks and the two light list parts stay eager.
// sas, hourly-resources — the arrival SAS wizard's shared parts: shell, step body, settlement buttons, payment step, toggle list, recap frame (specs/resources/outside-booking-fiche-page.md rules 31, 35) — SDK 2.53.0.
export { LazySasWizardShell as SasWizardShell, LazySasStepBody as SasStepBody, LazySasSettlementButtons as SasSettlementButtons, LazySasAnswerButtons as SasAnswerButtons, LazySasIntroDateRow as SasIntroDateRow, LazySasQtyRow as SasQtyRow, LazySasRecapFrame as SasRecapFrame } from '../../components/LazyFicheComponents';
export { sasLockTooltip } from '../../constants/receptionSasLock';
// promo-codes (specs/site/promo-codes.md §4.2) — the standard list page: the bar with its create action, the states, the cards — SDK 2.78.0.
// Loaded on demand (specs/tech/inte-performance.md rule 4): a static re-export put its ~1.7 kB gzip in every first load. Plugin pages are lazy routes, so their boundary covers it.
export const DataPageScaffold = lazy(() => import('../../components/DataPageScaffold'));
