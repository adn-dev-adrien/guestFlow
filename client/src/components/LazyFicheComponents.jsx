/**
 * LazyFicheComponents — the shared fiche and SAS parts as the plugin SDK hands them out (specs/plugins/plugins-phase-1-sdk.md rule 54,
 * reading 2026-12-01; specs/tech/inte-performance.md rule 4). The SDK is part of the initial bundle, so a static re-export of these
 * ~140 kB of source made every first page pay ~31 kB gzip for the session fiche's screens. Their code is fetched apart, like the sale
 * blocks (LazySaleComponents) — `PageTabs` rides in the same chunk, to give the first page back what the eager hooks of the set still weigh. The reservation fiche and the stay SAS import the components directly and are unaffected.
 *
 * Each export takes exactly the props of the component it stands for. The first render of any of them starts the one import
 * (`ficheBundle`), and a block suspends until its own code is there — so a page that opens with `FicheLayout` waits behind its route's
 * boundary, whole, and never shows a half-built fiche; a block whose code is loaded renders at once, without suspending.
 * `ClientDialog`, mounted closed from the start, carries its own boundary so that waiting never blanks the page.
 */
import React, { Suspense, lazy, useState } from 'react';

// One import for the whole set: the parts share most of what they need, and a chunk per part split the shared code into dozens of
// small ones that weigh more once compressed apart (loop of 2026-12-01: +19 kB gzip on first load against +0 for one chunk).
let pending = null;
let loaded = null;
const load = () => {
  if (!pending) {
    pending = import('./ficheBundle').then(
      (bundle) => { loaded = bundle; return bundle; },
      (error) => { pending = null; throw error; },
    );
  }
  return pending;
};

export function preloadFicheComponents() {
  return load().then(() => undefined, () => undefined);
}

function lazyFiche(name, { boundary = false } = {}) {
  const Lazy = lazy(() => load().then((bundle) => ({ default: bundle[name] })));
  function LazyFiche(props) {
    preloadFicheComponents();
    // Chosen once per mount: switching from the lazy element to the loaded one would remount the block and drop its state.
    const [Ready] = useState(() => (loaded ? loaded[name] : null));
    if (Ready) return <Ready {...props} />;
    return boundary
      ? <Suspense fallback={null}><Lazy {...props} /></Suspense>
      : <Lazy {...props} />;
  }
  LazyFiche.displayName = `Lazy${name}`;
  return LazyFiche;
}

export const LazyFicheLayout = lazyFiche('FicheLayout');
export const LazyFicheSectionCard = lazyFiche('FicheSectionCard');
export const LazyClientSectionCard = lazyFiche('ClientSectionCard');
export const LazyClientDialog = lazyFiche('ClientDialog', { boundary: true });
export const LazyAdjustedPriceBlock = lazyFiche('AdjustedPriceBlock');
export const LazyPaymentLedger = lazyFiche('PaymentLedger');
export const LazyHistoryPanel = lazyFiche('HistoryPanel');
export const LazyMiniPlanningStrip = lazyFiche('MiniPlanningStrip');
export const LazyOptionRow = lazyFiche('OptionRow');
export const LazyPaymentMarkForm = lazyFiche('PaymentMarkForm');
export const LazySasWizardShell = lazyFiche('SasWizardShell');
export const LazySasStepBody = lazyFiche('SasStepBody');
export const LazySasSettlementButtons = lazyFiche('SasSettlementButtons');
export const LazySasAnswerButtons = lazyFiche('SasAnswerButtons');
export const LazySasIntroDateRow = lazyFiche('SasIntroDateRow');
export const LazySasQtyRow = lazyFiche('SasQtyRow');
export const LazySasRecapFrame = lazyFiche('SasRecapFrame');
export const LazySummaryCard = lazyFiche('SummaryCard');
export const LazySummaryRow = lazyFiche('SummaryRow');
export const LazySummaryGroupLabel = lazyFiche('SummaryGroupLabel');
export const LazyOfferButton = lazyFiche('OfferButton');
export const LazyOfferedAmount = lazyFiche('OfferedAmount');
export const LazyCoverageFrame = lazyFiche('CoverageFrame');
export const LazyPaymentCoverageChips = lazyFiche('PaymentCoverageChips');
export const LazySasToggleList = lazyFiche('SasToggleList');
export const LazySasToggleRow = lazyFiche('SasToggleRow');
export const LazyPageTabs = lazyFiche('PageTabs');

// Async already at its call site, so it can wait for the bundle without changing what the caller does.
export async function lazyResolveDuplicateClient(...args) {
  const bundle = await load();
  return bundle.resolveDuplicateClient(...args);
}
