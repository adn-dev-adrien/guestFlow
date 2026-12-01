/**
 * usePaymentLedgerPanels — the open panel and the folded details of a `PaymentLedger` (components/fiche/PaymentLedger.jsx), called by the host,
 * which needs them to place the panels. Apart from the ledger so the plugin SDK can hand it out eagerly while the ledger loads on demand.
 */
import { useState } from 'react';

export default function usePaymentLedgerPanels() {
  // The one open panel under a row: { key, kind: 'mark' | 'edit' | 'statement' | 'locked' }.
  const [panel, setPanel] = useState(null);
  const [folds, setFolds] = useState(() => new Set());
  const toggleFold = (key) => setFolds((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  // Closing a panel gives the focus back to what opened it (the amount, or the row's action).
  const close = () => {
    const key = panel && panel.key;
    setPanel(null);
    if (key) {
      setTimeout(() => {
        const row = document.querySelector(`[data-row="${key}"]`);
        const target = row && (row.querySelector('[data-ledger-amount]') || row.querySelector('[data-ledger-action]'));
        if (target) target.focus();
      }, 0);
    }
  };
  return { panel, setPanel, folds, toggleFold, close };
}
