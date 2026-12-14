/**
 * FinanceDataChecksCard — « À vérifier » at the bottom of the Suivi financier (specs/accounting/finance-data-checks.md
 * rules 12-17): reads `/finance/data-checks` for the page's exercise and logement and hands the checks to
 * the generic DataChecksPanel. A stay links to its fiche (back to this page), a month to the tourist-tax
 * page on that month. A refusal stays inside the card, with a retry: the page around it is untouched.
 * Feature-local (it knows the finance endpoint and the two link targets).
 *
 * Props:
 *   fiscalYear: number|string   the exercise the page shows (its end year)
 *   propertyId: string          the page's logement filter ('' = all)
 *   refreshKey: number          bumped by the page's refresh action
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import DataChecksPanel from './DataChecksPanel';
import Panel from './Panel';
import LoadingState from './LoadingState';
import ErrorAlert from './ErrorAlert';
import { financeApi } from '../services/financeApi';
import useLatestRequest from '../hooks/useLatestRequest';
import { withFrom } from '../utils/navigation';

const LABEL = 'À vérifier';
const EMPTY = 'Rien à vérifier sur l’exercice.';
const FAILED = 'Impossible de charger les contrôles.';
const ACTION_FAILED = 'Impossible d’enregistrer ce choix.';

export default function FinanceDataChecksCard({ fiscalYear, propertyId, refreshKey }) {
  const location = useLocation();
  const from = `${location.pathname}${location.search}`;
  const [state, setState] = useState({ data: null, error: null, refused: false });
  // specs/accounting/finance-data-checks.md rule 23 — after a refusal of the exercise, the current one is read (no `fiscalYear`).
  const [currentExercise, setCurrentExercise] = useState(false);
  useEffect(() => { setCurrentExercise(false); }, [fiscalYear, propertyId]);
  const begin = useLatestRequest();

  const load = useCallback(async () => {
    const current = begin();
    setState((s) => ({ data: s.data, error: null, refused: false }));
    try {
      const data = await financeApi.getFinanceDataChecks({ fiscalYear: currentExercise ? undefined : fiscalYear, propertyId });
      if (current()) setState({ data, error: null, refused: false });
    } catch (err) {
      if (current()) setState({ data: null, error: (err && err.error) || FAILED, refused: Boolean(err && err.code === 'UNKNOWN_EXERCISE') });
    }
  }, [fiscalYear, propertyId, currentExercise, begin]);

  useEffect(() => { load(); }, [load, refreshKey]);

  // Rule 24 — « Accepter » / « Rétablir » on a stay of the missing-tax checks: stored per stay, the panel reads again.
  const onItemAction = async (item, check) => {
    try {
      await financeApi.setTouristTaxMissingAccepted(item.reservationId, check.key === 'tourist-tax-missing');
    } catch (err) {
      setState((s) => ({ ...s, actionError: (err && err.error) || ACTION_FAILED }));
      return;
    }
    await load();
  };

  const itemHref = (item) => {
    if (item.reservationId != null) return withFrom(`/reservations/${item.reservationId}`, from);
    // specs/tourist-tax/tourist-tax-report-v2.md rule 31 (review R4-6) — the logement the item was counted on goes with it.
    if (item.devisId != null) return withFrom(`/reservations/new?mode=devis&devisId=${item.devisId}`, from);
    if (item.month) {
      const logement = propertyId ? `&propertyId=${encodeURIComponent(propertyId)}` : '';
      return withFrom(`/finance/tourist-tax?month=${encodeURIComponent(item.month)}${logement}`, from);
    }
    return null;
  };

  if (state.error) {
    const offerCurrent = state.refused && !currentExercise && fiscalYear != null && fiscalYear !== '';
    return (
      <Panel label={LABEL}>
        <ErrorAlert
          message={state.error}
          onRetry={offerCurrent ? () => setCurrentExercise(true) : load}
          retryLabel={offerCurrent ? 'Exercice en cours' : undefined}
        />
      </Panel>
    );
  }
  if (!state.data) {
    return <Panel label={LABEL}><LoadingState label="Chargement des contrôles…" py={2} /></Panel>;
  }
  return (
    <>
      {state.actionError && <ErrorAlert message={state.actionError} />}
      <DataChecksPanel
        checks={state.data.checks}
        itemHref={itemHref}
        onItemAction={onItemAction}
        label={LABEL}
        caption={`Exercice ${state.data.exercise.label}`}
        emptyText={EMPTY}
      />
    </>
  );
}
