/**
 * SettingsMeetchSection — the Meetch card of the plugin page
 * (specs/plugins/meetch-cancellation-insurance.md §6.1).
 *
 * Fetches its own state from GET /api/meetch/settings; every figure it shows (Meetch's measured rate, the worked
 * example and its commission) comes from the server.
 *
 * No Save button: the page's action bar is the only place that writes (settings-one-save). The card publishes
 * `onDirtyChange` and exposes `save()`, `isDirty()` and `reset()` through its ref.
 *
 * Blocks, top to bottom: connection (+ test), formula (products of the test), price and commission, documents.
 */
import React, {
  forwardRef, useCallback, useEffect, useImperativeHandle, useState,
} from 'react';
import {
  Alert, Box, Button, Card, CardContent, CircularProgress, FormControl, FormControlLabel, InputAdornment,
  InputLabel, MenuItem, Radio, RadioGroup, Select, Stack, TextField, Typography,
} from '@mui/material';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import { api, ErrorAlert, MaskedTextField, StatusBadge } from '../sdk';

const percentDraft = (value) => (value === null || value === undefined ? '' : String(value));
const formatPercent = (n) => `${String(Math.round(n * 100) / 100).replace('.', ',')} %`;
const formatEuro = (n) => `${n.toFixed(2).replace('.', ',')} €`;

function statusBadgeFor(settings) {
  if (!settings.hasApiKey) return { status: 'neutral', label: 'Non configurée' };
  if (!settings.ready) return { status: 'warning', label: 'Configuration incomplète' };
  if (settings.environment === 'preprod') return { status: 'warning', label: 'Connectée — pré-production' };
  return { status: 'success', label: 'Connectée' };
}

function SettingsMeetchSection({ onDirtyChange }, ref) {
  const [settings, setSettings] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [environment, setEnvironment] = useState('preprod');
  const [keyDraft, setKeyDraft] = useState(undefined);
  const [baseDraft, setBaseDraft] = useState('');
  const [commissionDraft, setCommissionDraft] = useState('');
  const [documentsDraft, setDocumentsDraft] = useState('');
  const [productDraft, setProductDraft] = useState('');
  const [products, setProducts] = useState(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [productError, setProductError] = useState('');

  const applySettings = useCallback((data) => {
    setSettings(data);
    setEnvironment(data.environment);
    setKeyDraft(undefined);
    setBaseDraft(data.productionApiBase || '');
    setCommissionDraft(percentDraft(data.commissionPercent));
    setDocumentsDraft(data.documentsUrl || '');
    setProductDraft(data.productId || '');
    setFieldErrors({});
  }, []);

  const load = useCallback(async () => {
    applySettings(await api.getMeetchSettings());
    setLoadError(false);
  }, [applySettings]);

  useEffect(() => { load().catch(() => setLoadError(true)); }, [load]);

  const connectionDirty = Boolean(settings) && (
    environment !== settings.environment
    || keyDraft !== undefined
    || baseDraft !== (settings.productionApiBase || '')
    || commissionDraft !== percentDraft(settings.commissionPercent)
    || documentsDraft !== (settings.documentsUrl || '')
  );
  const productDirty = Boolean(settings) && productDraft !== (settings.productId || '');
  const dirty = connectionDirty || productDirty;
  useEffect(() => { if (onDirtyChange) onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  const handleTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      const payload = { environment, productionApiBase: baseDraft };
      if (keyDraft) payload.apiKey = keyDraft;
      const r = await api.testMeetchConnection(payload);
      setProducts(r.products || []);
      setResult({ severity: r.message ? 'warning' : 'success', message: r.message || 'Connexion Meetch réussie.' });
    } catch (e) {
      setProducts(null);
      setResult({ severity: 'error', message: e.message || 'Meetch ne répond pas.' });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setResult(null);
    setProductError('');
    // The server forgets the product when the connection changes: the operator's choice is applied after it.
    const chosen = productDraft;
    let current = settings;
    if (connectionDirty) {
      const payload = {
        environment,
        productionApiBase: baseDraft,
        documentsUrl: documentsDraft,
        commissionPercent: commissionDraft === '' ? null : commissionDraft,
      };
      if (keyDraft !== undefined) payload.apiKey = keyDraft;
      try {
        current = await api.updateMeetchSettings(payload);
        applySettings(current);
        setProductDraft(chosen);
      } catch (e) {
        if (e.field) setFieldErrors({ [e.field]: e.message });
        throw new Error(e.message || 'Réglages Meetch : enregistrement impossible.');
      }
    }
    if (chosen && chosen !== (current.productId || '')) {
      try {
        applySettings(await api.selectMeetchProduct(chosen));
      } catch (e) {
        const message = e.message || 'Meetch : choix du produit impossible.';
        setProductError(message);
        throw new Error(message);
      }
    }
  };

  useImperativeHandle(ref, () => ({
    save,
    isDirty: () => dirty,
    reset: () => { if (settings) applySettings(settings); },
  }));

  const badge = settings ? statusBadgeFor(settings) : null;
  const rate = settings ? settings.meetchRatePercent : null;
  const example = settings ? settings.example : null;
  const shownProducts = products || (settings && settings.productId
    ? [{ id: settings.productId, title: settings.productLabel || settings.productId, insurer: '', policyNumber: '' }] : []);

  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, justifyContent: 'space-between', alignItems: { xs: 'flex-start', sm: 'center' }, gap: 1 }}>
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Souscrit automatiquement la police Meetch d’une réservation assurée, une fois son paiement reçu et rapproché avec la banque.
              </Typography>
            </Box>
            {badge && <StatusBadge status={badge.status} label={badge.label} />}
          </Box>

          {loadError && (
            <ErrorAlert message="Impossible de charger les réglages Meetch." onRetry={() => { setLoadError(false); load().catch(() => setLoadError(true)); }} />
          )}
          {!loadError && !settings && <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}><CircularProgress size={24} /></Box>}

          {settings && (
            <>
              {settings.otherInsurancePlugin && <Alert severity="warning">Un autre plugin d’assurance est actif.</Alert>}
              <Typography variant="subtitle2" component="h3">Connexion</Typography>
              <FormControl fullWidth size="small">
                <InputLabel id="meetch-env-label">Environnement</InputLabel>
                <Select labelId="meetch-env-label" label="Environnement" value={environment} onChange={(e) => setEnvironment(e.target.value)}>
                  <MenuItem value="preprod">Pré-production</MenuItem>
                  <MenuItem value="production">Production</MenuItem>
                </Select>
              </FormControl>
              <MaskedTextField label="Clé API" hasValue={settings.hasApiKey} value={keyDraft} onChange={setKeyDraft} />
              {environment === 'production' && (
                <TextField
                  fullWidth size="small" label="Adresse de l’API de production" value={baseDraft}
                  onChange={(e) => setBaseDraft(e.target.value)}
                  error={Boolean(fieldErrors.productionApiBase)}
                  helperText={fieldErrors.productionApiBase || 'Communiquée par Meetch avec le compte.'}
                />
              )}
              <Box sx={{ '& > *': { width: { xs: '100%', sm: 'auto' } } }}>
                <Button
                  variant="outlined" onClick={handleTest} disabled={testing || (!settings.hasApiKey && !keyDraft)}
                  startIcon={testing ? <CircularProgress size={16} color="inherit" /> : <TaskAltIcon />} sx={{ minHeight: 44 }}
                >
                  {testing ? 'Test en cours…' : 'Tester la connexion'}
                </Button>
              </Box>
              {result && <Alert severity={result.severity} onClose={() => setResult(null)}>{result.message}</Alert>}

              {shownProducts.length > 0 && (
                <>
                  <Typography variant="subtitle2" component="h3">Formule</Typography>
                  <RadioGroup aria-label="Formule" value={productDraft} onChange={(e) => { setProductDraft(e.target.value); setProductError(''); }}>
                    {shownProducts.map((p) => (
                      <FormControlLabel
                        key={p.id}
                        value={p.id}
                        control={<Radio />}
                        label={[p.title, p.insurer, p.policyNumber].filter(Boolean).join(' · ')}
                        sx={{ minHeight: 44, alignItems: 'center' }}
                      />
                    ))}
                  </RadioGroup>
                  {productError && <Alert severity="error">{productError}</Alert>}
                </>
              )}

              <Typography variant="subtitle2" component="h3">Prix et commission</Typography>
              <TextField
                fullWidth size="small" label="Commission Meetch (% de la prime HT)" value={commissionDraft}
                onChange={(e) => setCommissionDraft(e.target.value)}
                error={Boolean(fieldErrors.commissionPercent)}
                slotProps={{ input: { endAdornment: <InputAdornment position="end">%</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
                helperText={fieldErrors.commissionPercent || 'Comptabilisée à chaque souscription. Le client paie la prime, sans marge.'}
              />
              <Box aria-live="polite" sx={{ p: 1.5, borderRadius: 1, bgcolor: 'action.hover' }}>
                {rate === null || rate === undefined ? (
                  <Typography variant="body2">Taux Meetch inconnu : choisir la formule après un test de connexion.</Typography>
                ) : (
                  <>
                    <Typography variant="body2"><strong>{`${formatPercent(rate)} du séjour`}</strong> payés par le client</Typography>
                    {example && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                        {`Pour 1 000 € assurés : ${formatEuro(example.billed)} payés par le client${example.commission === null ? '' : `, environ ${formatEuro(example.commission)} de commission`}.`}
                      </Typography>
                    )}
                  </>
                )}
              </Box>

              <Typography variant="subtitle2" component="h3">Documents</Typography>
              <TextField
                fullWidth size="small" label="Lien de la notice d’information" value={documentsDraft}
                onChange={(e) => setDocumentsDraft(e.target.value)}
                error={Boolean(fieldErrors.documentsUrl)}
                helperText={fieldErrors.documentsUrl || 'Requis pour proposer l’assurance sur le site.'}
              />

              <Typography variant="caption" color="text.secondary">
                {`Souscriptions : ${settings.counters.pending} en attente · ${settings.counters.failed} en échec · ${settings.counters.active} active(s)`}
              </Typography>
            </>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
}

export default forwardRef(SettingsMeetchSection);
