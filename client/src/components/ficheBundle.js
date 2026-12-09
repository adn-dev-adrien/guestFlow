/**
 * ficheBundle — the one chunk LazyFicheComponents loads: the shared fiche and SAS parts the plugin SDK hands out.
 */
export { default as FicheLayout } from './fiche/FicheLayout';
export { default as FicheSectionCard } from './fiche/FicheSectionCard';
export { default as ClientSectionCard } from './fiche/ClientSectionCard';
export { default as ClientDialog } from './fiche/ClientDialog';
export { default as AdjustedPriceBlock } from './fiche/AdjustedPriceBlock';
export { default as PaymentLedger } from './fiche/PaymentLedger';
export { default as HistoryPanel } from './fiche/HistoryPanel';
export { default as MiniPlanningStrip } from './MiniPlanningStrip';
export { default as OptionRow } from './reservation/OptionRow';
export { default as PaymentMarkForm } from './reservation/PaymentMarkForm';
export { default as SasWizardShell } from './sas/SasWizardShell';
export { default as SasStepBody } from './sas/SasStepBody';
export { default as SasSettlementButtons } from './sas/SasSettlementButtons';
export { default as SasAnswerButtons } from './sas/SasAnswerButtons';
export { default as SasIntroDateRow } from './sas/SasIntroDateRow';
export { default as SasQtyRow } from './sas/SasQtyRow';
export { default as SasRecapFrame } from './sas/SasRecapFrame';
export {
  SummaryCard, SummaryRow, SummaryGroupLabel, OfferButton, OfferedAmount, CoverageFrame,
} from './fiche/SummaryRows';
export { default as PaymentCoverageChips } from './fiche/PaymentCoverageChips';
export { SasToggleList, SasToggleRow } from './sas/SasToggleList';
export { default as resolveDuplicateClient } from '../utils/resolveDuplicateClient';
export { default as PageTabs } from './PageTabs';
