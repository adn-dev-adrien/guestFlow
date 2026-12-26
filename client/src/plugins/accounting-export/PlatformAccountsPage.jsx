import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Box, Card, CardContent, Typography, Table, TableHead, TableRow,
  TableCell, TableBody, TableContainer, Stack, Switch, TextField, MenuItem,
  CircularProgress, Button, Tooltip, FormControlLabel, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import SaveIcon from '@mui/icons-material/Save';
import CancelIcon from '@mui/icons-material/Cancel';
import SyncIcon from '@mui/icons-material/Sync';
import {
  api, ErrorAlert, LoadingState, ConfirmDialog, useDirtyFormGuard, useToast, formatPlatformLabel,
} from '../sdk';
import { accountGroupsFor } from './accountGroups';
import MollieJournalCard, { mollieFormOf, molliePayload } from './MollieJournalCard';

const PLUGIN = 'accounting-export';

/**
 * PlatformAccountsPage — the « Plan comptable » tab of Comptabilité (`/comptabilite?tab=plan`,
 * specs/accounting/finance-channels-and-stays.md rules 18-19; it was the page `/comptabilite/plateformes`).
 *
 * The tab where admin AND accountant configure the accounting accounts: one « Comptes » card
 * (grouped, see accountGroups.js) + per-platform commission overrides (bottom TableCard).
 *
 * The global VAT rate applied to commissions (of a platform whose regime is « France — TVA 20 % déductible », and to the VAT an EU platform's
 * commission is self-assessed on)
 * is read-only here — it lives in Settings → Général → Taux de TVA. Admins see a link to
 * Settings; accountants see plain text (they can't reach Settings server-side either).
 *
 * Driven by:
 *   - GET /api/accounting/platform-accounts → { defaultAccount, vatRateCommission,
 *       cancellationCompensationAccount, vatRateCancellationCompensation, platforms }
 *   - PUT /api/accounting/platform-accounts → saves defaultAccount + the cancellation-compensation
 *       account + per-platform rows
 *
 * Each platform carries the VAT regime of its commission (« Régime de TVA », specs/platforms/platform-host-statement-and-commission-vat.md rules 13-14):
 * choosing one proposes its account — when the platform has none, or still holds the previous regime's proposal; a typed account stays.
 *
 * The page's bar belongs to Comptabilité: this tab reports its « Rafraîchir », « Enregistrer » and « Annuler » through `onBar`
 * (the props of the bar, plus `dirty`) while it is mounted, and `null` when it leaves.
 *
 * Props:
 *   onBar?  (bar | null) => void
 *
 * Spec: accounting-platform-commission-and-no-deposit.md §3.7 + §6.
 */

const planValues = (rows) => Object.fromEntries((rows || []).map((r) => [r.key, r.value]));

function normalizeAccount(value) {
  if (value == null || value === '') return '';
  return String(value).replace(/\s+/g, '');
}

export default function PlatformAccountsPage({ onBar }) {
  const navigate = useNavigate();
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down('md'));

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errors, setErrors] = useState({});
  // Load failures stay persistent (ErrorAlert); action feedback goes through the shared toasts
  // (specs/design-system/ds-components.md §3.2).
  const [loadError, setLoadError] = useState(false);
  const { showSuccess, showError } = useToast();
  const [savedDefaultAccount, setSavedDefaultAccount] = useState('622600');
  // The two accounting VAT rates are edited here since specs/settings/settings-rationalization.md rule 14,
  // next to the accounts that use them (admin and accountant alike). Kept as typed strings.
  const [savedVatRateCommission, setSavedVatRateCommission] = useState('20');
  const [vatRateCommission, setVatRateCommission] = useState('20');
  const [savedVatRateCompensation, setSavedVatRateCompensation] = useState('0');
  // specs/payments/cancellation-compensation.md §3.3 rule 19 — the produit account for a platform indemnity.
  const [savedCompensationAccount, setSavedCompensationAccount] = useState('75880000');
  const [compensationAccount, setCompensationAccount] = useState('75880000');
  const [vatRateCompensation, setVatRateCompensation] = useState('0');
  const [savedPlatforms, setSavedPlatforms] = useState([]);
  const [defaultAccount, setDefaultAccount] = useState('622600');
  const [platforms, setPlatforms] = useState([]);
  const [planRows, setPlanRows] = useState([]);
  // The regimes the page offers and the account each proposes, from the server (the three plan roles).
  const [regimes, setRegimes] = useState([]);
  const [plan, setPlan] = useState({});
  const [savedPlan, setSavedPlan] = useState({});
  // « Sans TVA » in force (specs/accounting/vat-optional-mode.md rule 12g): the two VAT rates cannot apply, so they are not asked.
  const [notSubject, setNotSubject] = useState(false);
  // The « Journal Mollie » settings join the page's draft; null while unreadable (a role that may not read them): the card is then not drawn.
  const [mollie, setMollie] = useState(null);
  const [savedMollie, setSavedMollie] = useState(null);

  useEffect(() => {
    let mounted = true;
    api.getPluginSettings(PLUGIN).then((s) => {
      if (!mounted) return;
      setMollie(mollieFormOf(s));
      setSavedMollie(mollieFormOf(s));
    }).catch(() => {});
    (async () => {
      try {
        const data = await api.getPlatformAccounts();
        if (!mounted) return;
        setNotSubject(data.salesVatRegime === 'not_subject');
        setSavedDefaultAccount(data.defaultAccount || '622600');
        setDefaultAccount(data.defaultAccount || '622600');
        setSavedVatRateCommission(String(data.vatRateCommission ?? 20));
        setVatRateCommission(String(data.vatRateCommission ?? 20));
        setSavedCompensationAccount(data.cancellationCompensationAccount || '75880000');
        setCompensationAccount(data.cancellationCompensationAccount || '75880000');
        setSavedVatRateCompensation(String(data.vatRateCancellationCompensation ?? 0));
        setVatRateCompensation(String(data.vatRateCancellationCompensation ?? 0));
        const sortedPlatforms = (data.platforms || []).map((p) => ({
          ...p,
          commissionAccountNumber: p.commissionAccountNumber || '',
        }));
        setSavedPlatforms(sortedPlatforms);
        setPlatforms(sortedPlatforms);
        setPlanRows(data.plan || []);
        setRegimes(data.regimes || []);
        setPlan(planValues(data.plan));
        setSavedPlan(planValues(data.plan));
      } catch (err) {
        if (mounted) setLoadError(true);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  // Same fields the old manual comparator watched — projected so the guard's deep-equal doesn't
  // trip on unrelated platform metadata (specs/design-system/ds-sweep-settings.md §3.7).
  const dirtyProjection = (account, compensation, list, vatCommission, vatCompensation, accounts, mollieForm) => ({
    mollie: mollieForm,
    account,
    compensation,
    vatCommission,
    vatCompensation,
    accounts,
    rows: (list || []).map((x) => ({ id: x.id, c: x.commissionAccountNumber || '', r: x.commissionVatRegime || '' })),
  });
  const { isDirty, guardDialogOpen, dismissGuard, confirmLeave } = useDirtyFormGuard({
    draft: dirtyProjection(defaultAccount, compensationAccount, platforms, vatRateCommission, vatRateCompensation, plan, mollie),
    saved: dirtyProjection(savedDefaultAccount, savedCompensationAccount, savedPlatforms, savedVatRateCommission, savedVatRateCompensation, savedPlan, savedMollie),
    navigate,
  });

  // The bar is Comptabilité's: the handlers are read through a ref so the reported props only change with the flags.
  const handlers = useRef({});
  handlers.current = { handleSave, handleCancel, handleRefresh };
  useEffect(() => {
    if (!onBar) return;
    onBar({
      dirty: isDirty,
      actionsBefore: [
        { icon: <SyncIcon />, tooltip: 'Rafraîchir la liste', onClick: () => handlers.current.handleRefresh(), color: 'info', disabled: refreshing || saving },
      ],
      onSave: () => handlers.current.handleSave(),
      saveDisabled: !isDirty || saving,
      saveBusy: saving,
      saveTooltip: 'Enregistrer',
      onCancel: () => handlers.current.handleCancel(),
      cancelDisabled: !isDirty || saving,
      cancelTooltip: 'Annuler',
    });
  }, [onBar, isDirty, saving, refreshing]);
  useEffect(() => () => { if (onBar) onBar(null); }, [onBar]);

  function handleDefaultAccountChange(value) {
    setDefaultAccount(normalizeAccount(value));
    if (errors.defaultAccount) {
      setErrors((prev) => { const next = { ...prev }; delete next.defaultAccount; return next; });
    }
  }

  function handleCompensationAccountChange(value) {
    setCompensationAccount(normalizeAccount(value));
    if (errors.compensationAccount) {
      setErrors((prev) => { const next = { ...prev }; delete next.compensationAccount; return next; });
    }
  }

  function handleVatChange(setter, errorKey) {
    return (value) => {
      setter(value);
      if (errors[errorKey]) {
        setErrors((prev) => { const next = { ...prev }; delete next[errorKey]; return next; });
      }
    };
  }

  function updatePlanField(key, value, kind = 'account') {
    const next = kind === 'code' || key === 'journalCode' ? String(value).toUpperCase().trim() : (kind === 'switch' ? String(value) : normalizeAccount(value));
    setPlan((prev) => ({ ...prev, [key]: next }));
    if (errors[`plan-${key}`]) {
      setErrors((prev) => { const next = { ...prev }; delete next[`plan-${key}`]; return next; });
    }
  }

  // Rule 14 — the server says which account the regime leaves the platform with (`regimeAccounts`); shown while the account is the saved one,
  // a number typed since stays as typed. The save decides.
  function chooseRegime(platform, regime) {
    const saved = (savedPlatforms.find((s) => s.id === platform.id) || {}).commissionAccountNumber || '';
    const shown = platform.commissionAccountNumber === saved && platform.regimeAccounts && platform.regimeAccounts[regime] != null
      ? platform.regimeAccounts[regime] : platform.commissionAccountNumber;
    setPlatforms((prev) => prev.map((p) => (p.id === platform.id ? { ...p, commissionVatRegime: regime, commissionAccountNumber: shown } : p)));
  }

  function updatePlatformField(id, field, value) {
    setPlatforms((prev) => prev.map((p) => p.id === id ? ({ ...p, [field]: value }) : p));
    if (errors[`platform-${id}-${field}`]) {
      setErrors((prev) => { const next = { ...prev }; delete next[`platform-${id}-${field}`]; return next; });
    }
  }

  async function handleSave() {
    setSaving(true);
    setErrors({});
    try {
      const payload = {
        defaultAccount,
        cancellationCompensationAccount: compensationAccount,
        vatRateCommission,
        vatRateCancellationCompensation: vatRateCompensation,
        plan,
        platforms: platforms
          .filter((p) => !p.isDirect)
          .map((p) => ({
            id: p.id,
            account: normalizeAccount(p.commissionAccountNumber),
            regime: p.commissionVatRegime,
          })),
      };
      const result = await api.savePlatformAccounts(payload);
      setSavedDefaultAccount(result.defaultAccount);
      setDefaultAccount(result.defaultAccount);
      setSavedCompensationAccount(result.cancellationCompensationAccount);
      setCompensationAccount(result.cancellationCompensationAccount);
      setSavedVatRateCommission(String(result.vatRateCommission));
      setVatRateCommission(String(result.vatRateCommission));
      setSavedVatRateCompensation(String(result.vatRateCancellationCompensation));
      setVatRateCompensation(String(result.vatRateCancellationCompensation));
      const sortedPlatforms = (result.platforms || []).map((p) => ({
        ...p,
        commissionAccountNumber: p.commissionAccountNumber || '',
      }));
      setSavedPlatforms(sortedPlatforms);
      setPlatforms(sortedPlatforms);
      setPlanRows(result.plan || []);
      setRegimes(result.regimes || []);
      setPlan(planValues(result.plan));
      setSavedPlan(planValues(result.plan));
      if (mollie && JSON.stringify(mollie) !== JSON.stringify(savedMollie)) {
        try {
          await api.savePluginSettings(PLUGIN, molliePayload(mollie));
          setSavedMollie(mollie);
        } catch (err) {
          setErrors(Object.fromEntries(Object.entries((err && err.errors) || {}).map(([key, message]) => [`mollie-${key}`, message])));
          showError(err && err.errors ? 'Champs en erreur à vérifier.' : ((err && err.message) || 'Enregistrement impossible.'));
          return;
        }
      }
      showSuccess('Configuration enregistrée.');
    } catch (err) {
      const apiErrors = err?.errors || err?.body?.errors;
      if (apiErrors) {
        const next = {};
        if (apiErrors.defaultAccount) next.defaultAccount = apiErrors.defaultAccount;
        if (apiErrors.cancellationCompensationAccount) next.compensationAccount = apiErrors.cancellationCompensationAccount;
        if (apiErrors.vatRateCommission) next.vatRateCommission = apiErrors.vatRateCommission;
        if (apiErrors.vatRateCancellationCompensation) next.vatRateCompensation = apiErrors.vatRateCancellationCompensation;
        for (const [key, message] of Object.entries(apiErrors.plan || {})) next[`plan-${key}`] = message;
        if (Array.isArray(apiErrors.platforms)) {
          for (const row of apiErrors.platforms) {
            if (row.account) next[`platform-${row.id}-account`] = row.account;
            if (row.regime) next[`platform-${row.id}-regime`] = row.regime;
          }
        }
        setErrors(next);
        showError('Champs en erreur à vérifier.');
      } else {
        showError(err?.message || 'Échec de l\'enregistrement.');
      }
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    setDefaultAccount(savedDefaultAccount);
    setCompensationAccount(savedCompensationAccount);
    setVatRateCommission(savedVatRateCommission);
    setVatRateCompensation(savedVatRateCompensation);
    setPlatforms(savedPlatforms);
    setPlan(savedPlan);
    setMollie(savedMollie);
    setErrors({});
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const result = await api.refreshPlatformAccounts();
      const sortedPlatforms = (result.platforms || []).map((p) => ({
        ...p,
        commissionAccountNumber: p.commissionAccountNumber || '',
      }));
      // Merge into the current draft: rows already in `platforms` keep the operator's unsaved
      // edits; brand-new rows from the rescan join the bottom of the table.
      setPlatforms((prev) => {
        const draftById = new Map(prev.map((p) => [p.id, p]));
        return sortedPlatforms.map((p) => draftById.get(p.id) || p);
      });
      setSavedPlatforms(sortedPlatforms);
      const newCount = Number(result.newCount || 0);
      showSuccess(newCount > 0
        ? `+${newCount} nouvelle${newCount > 1 ? 's' : ''} plateforme${newCount > 1 ? 's' : ''} ramassée${newCount > 1 ? 's' : ''}.`
        : 'Aucune nouvelle plateforme à ramasser — la liste est à jour.');
    } catch (err) {
      showError(err?.message || 'Échec du rafraîchissement.');
    } finally {
      setRefreshing(false);
    }
  }

  const accountInput = (field, value, onChange, errorKey) => (field.kind === 'switch' ? (
    <Box key={field.key}>
      <FormControlLabel
        control={<Switch checked={String(value) !== '0'} onChange={(e) => onChange(e.target.checked ? '1' : '0')} disabled={saving} />}
        label={field.label}
      />
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{errors[errorKey] || field.helper}</Typography>
    </Box>
  ) : (
    <TextField
      key={field.key}
      label={field.label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={Boolean(errors[errorKey])}
      helperText={errors[errorKey] || field.helper}
      slotProps={{ htmlInput: field.kind === 'code' ? { maxLength: 10 } : (field.key === 'journalCode' ? { maxLength: 4 } : { inputMode: 'numeric', pattern: '[0-9]*' }) }}
      disabled={saving}
    />
  ));
  function accountField(field) {
    if (field.source === 'default') return accountInput(field, defaultAccount, handleDefaultAccountChange, 'defaultAccount');
    if (field.source === 'compensation') return accountInput(field, compensationAccount, handleCompensationAccountChange, 'compensationAccount');
    if (field.source === 'vatCompensation') {
      if (notSubject) return null;
      return (
        <TextField
          key={field.key}
          label={field.label}
          value={vatRateCompensation}
          onChange={(e) => handleVatChange(setVatRateCompensation, 'vatRateCompensation')(e.target.value)}
          error={Boolean(errors.vatRateCompensation)}
          helperText={errors.vatRateCompensation || field.helper}
          slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          disabled={saving}
        />
      );
    }
    return accountInput(field, plan[field.key] ?? '', (value) => updatePlanField(field.key, value, field.kind), `plan-${field.key}`);
  }

  // The commission account and the regime of one platform: the same two controls in the table and in the phone's cards.
  const platformAccountField = (p, sx) => (
    <TextField
      size="small"
      label="Compte commission"
      value={p.commissionAccountNumber}
      onChange={(e) => updatePlatformField(p.id, 'commissionAccountNumber', normalizeAccount(e.target.value))}
      placeholder={p.isDirect ? '—' : `${defaultAccount || '622600'} (défaut)`}
      disabled={p.isDirect || saving}
      error={Boolean(errors[`platform-${p.id}-account`])}
      helperText={errors[`platform-${p.id}-account`]}
      slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '[0-9]*', 'aria-label': `Compte commission ${formatPlatformLabel(p.name)}` } }}
      sx={sx}
    />
  );
  const platformRegimeField = (p, sx) => (
    <TextField
      select
      size="small"
      label="Régime de TVA"
      value={p.commissionVatRegime || 'no_vat'}
      onChange={(e) => chooseRegime(p, e.target.value)}
      disabled={p.isDirect || saving}
      error={Boolean(errors[`platform-${p.id}-regime`])}
      helperText={errors[`platform-${p.id}-regime`] || p.effectiveFrom || undefined}
      slotProps={{ htmlInput: { 'aria-label': `Régime de TVA de la commission ${formatPlatformLabel(p.name)}` } }}
      sx={sx}
    >
      {regimes.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
    </TextField>
  );

  return (
    <Box sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1100, mx: 'auto' }}>
      {loadError && (
        <ErrorAlert
          message="Impossible de charger la configuration."
          onRetry={() => window.location.reload()}
          sx={{ mb: 2 }}
        />
      )}

      {loading ? (
        <LoadingState />
      ) : (
        <Stack spacing={3}>
          <Card variant="outlined">
            <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
              <Stack spacing={2.5}>
                <Box>
                  <Typography variant="sectionHeader">Comptes</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Comptes de l'export des ventes, format standard (CSV).
                  </Typography>
                </Box>
                {accountGroupsFor(planRows).map((group) => (
                  <Box key={group.key}>
                    <Typography variant="subtitle2" sx={{ color: 'text.secondary', mb: 1.5 }}>{group.label}</Typography>
                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                      {group.fields.map((field) => accountField(field))}
                    </Box>
                  </Box>
                ))}
              </Stack>
            </CardContent>
          </Card>

          {/* specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 28-29 — its settings are part of the page's draft and of its single save. */}
          {mollie && (
            <MollieJournalCard
              form={mollie}
              errors={Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith('mollie-')).map(([key, message]) => [key.slice(7), message]))}
              onChange={(key, value) => {
                setMollie((prev) => ({ ...prev, [key]: value }));
                setErrors((prev) => { const next = { ...prev }; delete next[`mollie-${key}`]; return next; });
              }}
            />
          )}

          <Card variant="outlined">
            <CardContent sx={{ p: { xs: 1, sm: 2 } }}>
              <Box sx={{ px: { xs: 1, sm: 2 }, pt: { xs: 1, sm: 1.5 }, pb: 1, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'flex-start' }, gap: 1 }}>
                <Box>
                  <Typography variant="sectionHeader">Par plateforme</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {notSubject ? 'Compte commission, plateforme par plateforme.' : 'Compte commission et régime de TVA, plateforme par plateforme.'}
                  </Typography>
                </Box>
                {!notSubject && (
                  <TextField
                    label="TVA des commissions (%)"
                    value={vatRateCommission}
                    onChange={(e) => handleVatChange(setVatRateCommission, 'vatRateCommission')(e.target.value)}
                    error={Boolean(errors.vatRateCommission)}
                    helperText={errors.vatRateCommission || 'Déduite des plateformes françaises, autoliquidée pour les plateformes UE.'}
                    size="small"
                    sx={{ width: { xs: '100%', sm: 260 } }}
                    slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                    disabled={saving}
                  />
                )}
              </Box>
              {/* Scroll-contained (specs/design-system/ds-components.md §3.1) — this was the app's only raw, unwrapped <Table>. From md the table, on a phone one card per platform. */}
              {!compact && (
              <TableContainer>
              <Table size="small" sx={{ minWidth: 720 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Plateforme</TableCell>
                    <TableCell>Compte commission</TableCell>
                    {!notSubject && <TableCell>Régime de TVA</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {platforms.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell sx={{ fontWeight: p.isDirect ? 600 : 500 }}>
                        {formatPlatformLabel(p.name)}
                        {p.isDirect && (
                          <Typography variant="caption" sx={{ display: 'block', color: 'text.disabled', fontStyle: 'italic' }}>
                            Pas de commission sur les réservations directes
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>{platformAccountField(p, { width: { xs: '100%', sm: 180 } })}</TableCell>
                      {!notSubject && <TableCell>{platformRegimeField(p, { width: 260 })}</TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </TableContainer>
              )}
              {compact && (
              <Stack spacing={1.5} sx={{ px: 1, pb: 1 }}>
                {platforms.map((p) => (
                  <Box key={p.id} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5, display: 'grid', gap: 1.5 }}>
                    <Typography variant="subtitle2">
                      {formatPlatformLabel(p.name)}
                      {p.isDirect && (
                        <Typography component="span" variant="caption" sx={{ display: 'block', color: 'text.disabled', fontStyle: 'italic' }}>
                          Pas de commission sur les réservations directes
                        </Typography>
                      )}
                    </Typography>
                    {platformAccountField(p, { width: '100%' })}
                    {!notSubject && platformRegimeField(p, { width: '100%' })}
                  </Box>
                ))}
              </Stack>
              )}
            </CardContent>
          </Card>
        </Stack>
      )}
      <ConfirmDialog
        open={guardDialogOpen}
        onClose={dismissGuard}
        onConfirm={confirmLeave}
        title="Modifications non enregistrées"
        message="Des modifications ne sont pas enregistrées. Quitter sans enregistrer ?"
        confirmLabel="Quitter sans enregistrer"
        cancelLabel="Rester"
        confirmColor="error"
      />
    </Box>
  );
}
