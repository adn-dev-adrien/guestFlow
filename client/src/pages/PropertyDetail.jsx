import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router';
import { Box } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { TIME_OPTIONS } from '../constants/timeOptions';
import { getFromParam, navigateBackWithFrom, withFrom } from '../utils/navigation';

// A logement opened directly goes back to the list (specs/design-system/ui-review-2026-10-19-operations.md rule 26).
const PROPERTIES_LIST = '/properties';
import PageActionBar from '../components/PageActionBar';
import PageTabs from '../components/PageTabs';
import TabDot from '../components/TabDot';
import ConfirmDialog from '../components/ConfirmDialog';
import UnsavedChangesDialog from '../components/UnsavedChangesDialog';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import EmptyState from '../components/EmptyState';
import SearchOffIcon from '@mui/icons-material/SearchOff';
import { holdGuardSlot } from '../utils/backGuard';
import { navigateThroughGuard } from '../utils/guardedNavigation';
import { useToast } from '../components/DialogProvider';
import PropertyGeneralTab from '../components/property/PropertyGeneralTab';
import PropertyTariffTab from '../components/property/PropertyTariffTab';
import PropertyPaymentTab from '../components/property/PropertyPaymentTab';
import PropertyStayTab from '../components/property/PropertyStayTab';
import PropertyPlatformsTab from '../components/property/PropertyPlatformsTab';
import PropertyDocumentsTab from '../components/property/PropertyDocumentsTab';
import { catalogueApi } from '../services/catalogueApi';

const NEW_DEFAULTS = {
  name: '', nameArticle: 'au', maxGuests: 2, maxBabies: 0,
  basePriceIncludedGuests: 0,
  extraGuestPrice: 0,
  extraGuestPriceUnit: 'per_stay',
  singleBeds: 0, doubleBeds: 1,
  depositPercent: 30, depositDueDays: 7, balanceDaysBefore: 30, cancelAfterBalanceDueDays: 7,
  depositEnabled: false,
  // A deposit nobody typed is no deposit (specs/emails/guest-email-texts-made-simple.md rule 28).
  defaultCautionAmount: 0,
  parkingDistanceMeters: 0, hasWifi: true,
  cleaningIncluded: 'options', towelsProvided: 'options', bedLinenProvided: 'options', poolSeasonMode: 'none', poolSeasonStart: '', poolSeasonEnd: '',
  touristTaxPerDayPerPerson: 0,
  touristTaxMode: 'per_day_per_person',
  touristTaxPercentage: 0,
  touristTaxDepartmentPercentage: 0,
  touristTaxFixedAmount: 0,
  defaultCheckIn: '15:00', defaultCheckOut: '10:00', latestCheckIn: '17:00', cleaningHours: 3,
};

// specs/settings/settings-rationalization.md rule 21 — the property page is split into tabs; the tab lives in
// `?tab=`. Every form field belongs to one tab, so a tab can show that it holds an unsaved change
// (amber dot) or a field the server refused (red dot).
export const PROPERTY_TABS = [
  { key: 'general', label: 'Général' },
  { key: 'tarifs', label: 'Tarifs' },
  { key: 'paiement', label: 'Paiement & caution' },
  { key: 'sejour', label: 'Séjour' },
  { key: 'plateformes', label: 'Plateformes & iCal' },
  { key: 'documents', label: 'Documents' },
];
export const FIELD_TAB = {
  name: 'general', nameArticle: 'general', maxGuests: 'general', maxBabies: 'general',
  doubleBeds: 'general', singleBeds: 'general', defaultCheckIn: 'general', defaultCheckOut: 'general', latestCheckIn: 'general', cleaningHours: 'general',
  basePriceIncludedGuests: 'tarifs', extraGuestPrice: 'tarifs', extraGuestPriceUnit: 'tarifs', touristTaxMode: 'tarifs',
  touristTaxPerDayPerPerson: 'tarifs', touristTaxPercentage: 'tarifs', touristTaxDepartmentPercentage: 'tarifs', touristTaxFixedAmount: 'tarifs',
  depositEnabled: 'paiement', depositPercent: 'paiement', depositDueDays: 'paiement', balanceDaysBefore: 'paiement',
  cancelAfterBalanceDueDays: 'paiement', defaultCautionAmount: 'paiement',
  parkingDistanceMeters: 'sejour', hasWifi: 'sejour',
  cleaningIncluded: 'sejour', towelsProvided: 'sejour', bedLinenProvided: 'sejour', poolSeasonStart: 'sejour', poolSeasonEnd: 'sejour', poolSeasonMode: 'sejour',
};

// specs/emails/guest-email-texts-made-simple.md rule 28 — a fact the start assistant could not know shows
// empty, and is sent only once answered: an untouched empty field leaves the emails silent on it.
const PENDING_FIELDS = { defaultCautionAmount: 'caution', cleaningIncluded: 'cleaning', towelsProvided: 'towels', bedLinenProvided: 'linen' };
const choiceOf = (flag) => (flag == null ? 'options' : String(Number(flag)));
// Rule 30 (2026-10-18) — the article is sent only once chosen: an untouched one is not confirmed.
export function propertyFormData(form, original = {}) {
  const fd = new FormData();
  Object.entries(form).forEach(([k, v]) => {
    if (PENDING_FIELDS[k] && (v === '' || v == null)) return;
    if (k === 'nameArticle' && (!v || v === original.nameArticle)) return;
    fd.append(k, v);
  });
  return fd;
}

// The « Arrivée » fields saved with the page (rule 35): plain ones, and the two secrets, sent only
// when typed.
const ARRIVAL_PLAIN = ['address', 'mapUrl', 'accessFr', 'accessEn', 'wifiName'];
const arrivalDraftOf = (facts) => ({
  ...Object.fromEntries(ARRIVAL_PLAIN.map((k) => [k, (facts && facts[k]) || ''])),
  accessCode: undefined,
  wifiPassword: undefined,
});
const arrivalChanged = (draft, saved) => Boolean(saved) && (
  ARRIVAL_PLAIN.some((k) => draft[k] !== ((saved && saved[k]) || ''))
  || draft.accessCode !== undefined || draft.wifiPassword !== undefined
);

const SUPPORTED_PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SUPPORTED_PHOTO_FORMATS_TEXT = 'Formats pris en charge: JPG, JPEG, PNG, WEBP.';

export function getSortedSeasonRanges(rule) {
  const ranges = Array.isArray(rule?.dateRanges) ? rule.dateRanges : [];
  if (ranges.length > 0) {
    return ranges
      .filter((range) => range.startDate && range.endDate)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  }
  return [{ startDate: rule?.startDate, endDate: rule?.endDate }].filter((range) => range.startDate && range.endDate);
}

export function normalizeTimedOptionForSnapshot(option) {
  if (!option) return null;
  return {
    id: Number(option.id || 0) || null,
    autoEnabled: Boolean(option.autoEnabled),
    autoPricingMode: option.autoPricingMode || 'fixed',
    autoFullNightThreshold: option.autoFullNightThreshold || null,
    price: Number(option.price || 0),
  };
}

export function buildTimedOptionsSnapshot(options) {
  return JSON.stringify({
    early: normalizeTimedOptionForSnapshot(options?.early),
    late: normalizeTimedOptionForSnapshot(options?.late),
  });
}

export default function PropertyDetail() {
  const { id } = useParams();
  const isNew = id === 'new';
  const canManageExtras = !isNew;
  const navigate = useNavigate();
  const location = useLocation();
  const from = getFromParam(location.search);
  // Saves used to succeed SILENTLY on this page — toast the outcome (specs/design-system/ds-components.md §3.2).
  const { showSuccess, showError } = useToast();
  const dirtyRef = useRef(false);
  const [navGuardOpen, setNavGuardOpen] = useState(false);
  const pendingNavRef = useRef(null);
  const [property, setProperty] = useState(isNew ? { name: 'Nouveau logement', pricingRules: [], documents: [] } : null);
  const [loadError, setLoadError] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [form, setForm] = useState(isNew ? NEW_DEFAULTS : {});
  const [dirty, setDirty] = useState(isNew);
  const [saving, setSaving] = useState(false);
  const [originalForm, setOriginalForm] = useState(isNew ? NEW_DEFAULTS : {});
  const [errors, setErrors] = useState({});
  const [limits, setLimits] = useState(null);
  const [limitsError, setLimitsError] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = PROPERTY_TABS.some((t) => t.key === searchParams.get('tab')) ? searchParams.get('tab') : 'general';
  const selectTab = (next) => setSearchParams((prev) => {
    const params = new URLSearchParams(prev);
    if (next === 'general') params.delete('tab'); else params.set('tab', next);
    return params;
  }, { replace: true });
  const [photoFile, setPhotoFile] = useState(null);
  const [photoValidationError, setPhotoValidationError] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [timedOptions, setTimedOptions] = useState({ early: null, late: null });
  const [initialTimedOptions, setInitialTimedOptions] = useState({ early: null, late: null });
  const [timedOptionsSaving, setTimedOptionsSaving] = useState(false);
  const timedOptionsDirty = useMemo(
    () => buildTimedOptionsSnapshot(timedOptions) !== buildTimedOptionsSnapshot(initialTimedOptions),
    [timedOptions, initialTimedOptions]
  );
  const [arrivalSaved, setArrivalSaved] = useState(null);
  const [arrival, setArrival] = useState(arrivalDraftOf(null));
  const [arrivalErrors, setArrivalErrors] = useState({});
  const arrivalDirty = arrivalChanged(arrival, arrivalSaved);
  const pageDirty = dirty || timedOptionsDirty || arrivalDirty;

  const load = useCallback(async () => {
    if (isNew) return;
    setLoadError(false);
    let p; let allOptions;
    try {
      [p, allOptions] = await Promise.all([
        catalogueApi.getProperty(id).catch((e) => { if (e && e.status === 404) setNotFound(true); throw e; }),
        catalogueApi.getOptions(),
      ]);
    } catch (e) {
      setLoadError(true);
      return;
    }
    setProperty(p);
    const pending = new Set(String(p.pendingFacts || '').split(',').filter(Boolean));
    catalogueApi.getPropertyArrivalFacts(id)
      .then((facts) => { setArrivalSaved(facts); setArrival(arrivalDraftOf(facts)); setArrivalErrors({}); })
      .catch(() => setArrivalSaved(null));
    const initial = {
      name: p.name, nameArticle: Number(p.nameArticleConfirmed ?? 1) === 1 ? (p.nameArticle || 'au') : '', maxGuests: p.maxGuests, maxBabies: p.maxBabies,
      basePriceIncludedGuests: p.basePriceIncludedGuests ?? 0,
      extraGuestPrice: p.extraGuestPrice ?? 0,
      extraGuestPriceUnit: p.extraGuestPriceUnit === 'per_night' ? 'per_night' : 'per_stay',
      singleBeds: p.singleBeds ?? 0, doubleBeds: p.doubleBeds ?? 0,
      depositPercent: p.depositPercent, depositDueDays: p.depositDueDays,
      balanceDaysBefore: p.balanceDaysBefore, cancelAfterBalanceDueDays: p.cancelAfterBalanceDueDays,
      depositEnabled: Boolean(p.depositEnabled),
      defaultCautionAmount: pending.has('caution') ? '' : (p.defaultCautionAmount ?? 0),
      parkingDistanceMeters: p.parkingDistanceMeters ?? 0,
      hasWifi: p.hasWifi == null ? true : Boolean(p.hasWifi),
      cleaningIncluded: pending.has('cleaning') ? '' : choiceOf(p.cleaningIncluded),
      towelsProvided: pending.has('towels') ? '' : choiceOf(p.towelsProvided),
      bedLinenProvided: pending.has('linen') ? '' : choiceOf(p.bedLinenProvided),
      poolSeasonMode: p.poolSeasonMode || 'none', poolSeasonStart: p.poolSeasonStart || '', poolSeasonEnd: p.poolSeasonEnd || '',
      touristTaxPerDayPerPerson: p.touristTaxPerDayPerPerson ?? 0,
      touristTaxMode: p.touristTaxMode ?? 'per_day_per_person',
      touristTaxPercentage: p.touristTaxPercentage ?? 0,
      touristTaxDepartmentPercentage: p.touristTaxDepartmentPercentage ?? 0,
      touristTaxFixedAmount: p.touristTaxFixedAmount ?? 0,
      defaultCheckIn: p.defaultCheckIn || '15:00', defaultCheckOut: p.defaultCheckOut || '10:00', latestCheckIn: p.latestCheckIn || ((p.defaultCheckIn || '15:00') > '17:00' ? p.defaultCheckIn : '17:00'), cleaningHours: p.cleaningHours ?? 3
    };
    setForm(initial);
    setOriginalForm(initial);
    setDirty(false);
    setPhotoFile(null);

    const propId = Number(id);
    const scopedOptions = (allOptions || []).filter((option) => Array.isArray(option.propertyIds) && option.propertyIds.includes(propId));
    const early = scopedOptions.find((option) => option.autoOptionType === 'early_check_in');
    const late = scopedOptions.find((option) => option.autoOptionType === 'late_check_out');
    const loadedTimedOptions = {
      early: early ? {
        ...early,
        autoEnabled: Number(early.autoEnabled || 0) === 1,
        autoPricingMode: early.autoPricingMode || 'fixed',
        autoFullNightThreshold: early.autoFullNightThreshold || '10:00',
        price: Number(early.price || 0),
      } : {
        autoOptionType: 'early_check_in',
        title: 'Arrivée anticipée',
        description: 'Option automatique si arrivée avant l\'heure par défaut',
        autoEnabled: false,
        autoPricingMode: 'fixed',
        autoFullNightThreshold: '10:00',
        price: 0,
        propertyIds: [propId],
        priceType: 'per_stay',
      },
      late: late ? {
        ...late,
        autoEnabled: Number(late.autoEnabled || 0) === 1,
        autoPricingMode: late.autoPricingMode || 'fixed',
        autoFullNightThreshold: late.autoFullNightThreshold || '17:00',
        price: Number(late.price || 0),
      } : {
        autoOptionType: 'late_check_out',
        title: 'Départ tardif',
        description: 'Option automatique si départ après l\'heure par défaut',
        autoEnabled: false,
        autoPricingMode: 'fixed',
        autoFullNightThreshold: '17:00',
        price: 0,
        propertyIds: [propId],
        priceType: 'per_stay',
      },
    };
    setTimedOptions(loadedTimedOptions);
    setInitialTimedOptions(loadedTimedOptions);
  }, [id, isNew]);

  const updateTimedOptionField = (kind, field, value) => {
    setTimedOptions((prev) => {
      const option = prev[kind];
      if (!option) return prev;
      return {
        ...prev,
        [kind]: {
          ...option,
          [field]: value,
        },
      };
    });
  };

  const persistTimedOptions = useCallback(async ({ reloadAfter = true } = {}) => {
    if (!canManageExtras) return;
    const payloads = [timedOptions.early, timedOptions.late].filter(Boolean);
    if (payloads.length === 0) return;

    setTimedOptionsSaving(true);
    try {
      await Promise.all(payloads.map((option) => {
        const payload = {
          title: option.title,
          description: option.description,
          priceType: 'per_stay',
          price: Number(option.price || 0),
          propertyIds: option.propertyIds || [Number(id)],
          autoOptionType: option.autoOptionType,
          autoEnabled: Boolean(option.autoEnabled),
          autoPricingMode: option.autoPricingMode || 'fixed',
          autoFullNightThreshold: option.autoFullNightThreshold,
        };
        // Si l'option a un ID, elle existe déjà : UPDATE
        // Sinon, elle est nouvelle : CREATE
        if (option.id) {
          return catalogueApi.updateOption(option.id, payload);
        } else {
          return catalogueApi.createOption(payload);
        }
      }));
      if (reloadAfter) {
        await load();
      }
    } finally {
      setTimedOptionsSaving(false);
    }
  }, [canManageExtras, timedOptions, id, load]);

  useEffect(() => { load(); }, [load]);
  const loadLimits = useCallback(() => {
    setLimitsError(false);
    catalogueApi.getPropertyLimits().then(setLimits).catch(() => setLimitsError(true));
  }, []);
  useEffect(() => { loadLimits(); }, [loadLimits]);

  // Rule 30 (2026-10-18) — the articles as the emails write them, from the server (it contracts
  // « au Le Fournil » into « au Fournil »), following the name as it is typed.
  const [articleLabels, setArticleLabels] = useState([]);
  const [articleCertain, setArticleCertain] = useState(false);
  const typedName = form.name || '';
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      catalogueApi.getArticleLabels(typedName)
        .then((r) => { if (alive) { setArticleLabels((r && r.labels) || []); setArticleCertain(Boolean(r && r.certain)); } })
        .catch(() => {});
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [typedName]);

  // Warn on browser close/refresh
  useEffect(() => {
    if (!pageDirty) return;
    const handler = (e) => { e.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [pageDirty]);

  // Keep dirtyRef in sync
  useEffect(() => { dirtyRef.current = pageDirty; }, [pageDirty]);

  // Intercept app-level route changes (same pattern as ReservationPage)
  useEffect(() => {
    const guardHandler = (targetPath) => {
      if (!dirtyRef.current) return false;
      if (!targetPath || targetPath === window.location.pathname) return false;
      pendingNavRef.current = targetPath;
      setNavGuardOpen(true);
      return true;
    };

    window.__guestflowBeforeNavigate = guardHandler;
    return () => {
      if (window.__guestflowBeforeNavigate === guardHandler) {
        delete window.__guestflowBeforeNavigate;
      }
    };
  }, []);

  // Intercept clicks on <a> links to block navigation when dirty
  useEffect(() => {
    const handler = (e) => {
      if (!dirtyRef.current) return;
      const link = e.target.closest('a[href]');
      if (!link) return;
      const href = link.getAttribute('href');
      if (!href || href.startsWith('http') || href.startsWith('blob:')) return;
      e.preventDefault();
      e.stopPropagation();
      pendingNavRef.current = href;
      setNavGuardOpen(true);
    };
    document.addEventListener('click', handler, true);
    return () => document.removeEventListener('click', handler, true);
  }, []);

  // Browser back/forward (specs/design-system/ui-review-2026-10-19-operations.md rules 26, 40): the interceptor of
  // utils/backGuard.js asks this handler before the router moves. `dirtyRef` is cleared once the operator
  // chose to leave, so the back that follows passes.
  useEffect(() => {
    if (!pageDirty) return undefined;
    const keep = { state: window.history.state, url: window.location.href };
    return holdGuardSlot('__guestflowBeforeBack', () => {
      if (!dirtyRef.current) return null;
      pendingNavRef.current = null;
      setNavGuardOpen(true);
      return keep;
    });
  }, [pageDirty, location]);

  const handleNavGuardLeave = () => {
    setNavGuardOpen(false);
    const dest = pendingNavRef.current;
    pendingNavRef.current = null;
    dirtyRef.current = false;
    setDirty(false);
    if (dest) navigate(dest);
    else navigateBackWithFrom(navigate, from, PROPERTIES_LIST);
  };

  // Rule 42: a refused save stays on the page, its reason shown.
  const handleNavGuardSave = async () => {
    const saved = await handleSaveProperty();
    setNavGuardOpen(false);
    const dest = pendingNavRef.current;
    pendingNavRef.current = null;
    if (!saved) return;
    if (dest) navigate(dest);
    else navigateBackWithFrom(navigate, from, PROPERTIES_LIST);
  };

  const updateField = (field, value) => {
    setForm(prev => ({ ...prev, [field]: value }));
    setDirty(true);
    if (errors[field]) setErrors((prev) => { const next = { ...prev }; delete next[field]; return next; });
  };

  const handleZeroFocus = (e) => {
    if (Number(e.target.value) === 0) {
      requestAnimationFrame(() => e.target.select());
    }
  };

  const updateArrival = (field, value) => {
    setArrival((prev) => ({ ...prev, [field]: value }));
    if (arrivalErrors[field]) setArrivalErrors((prev) => { const next = { ...prev }; delete next[field]; return next; });
  };

  const handleCancel = () => {
    setArrival(arrivalDraftOf(arrivalSaved));
    setArrivalErrors({});
    setForm({ ...originalForm });
    setDirty(false);
    setTimedOptions({ ...initialTimedOptions });
    setPhotoFile(null);
    setPhotoValidationError('');
    setErrors({});
  };

  const handlePhotoFileChange = (event) => {
    const next = event.target.files?.[0] || null;
    if (!next) return;

    if (!SUPPORTED_PHOTO_MIME_TYPES.has(next.type)) {
      setPhotoValidationError(`Format non pris en charge pour la photo. ${SUPPORTED_PHOTO_FORMATS_TEXT}`);
      event.target.value = '';
      return;
    }

    setPhotoValidationError('');
    setPhotoFile(next);
    setDirty(true);
  };

  const showFieldRefusals = (fieldErrors) => {
    setErrors(fieldErrors);
    const firstTab = PROPERTY_TABS.find((t) => Object.keys(fieldErrors).some((f) => FIELD_TAB[f] === t.key));
    if (firstTab) selectTab(firstTab.key);
    showError('Enregistrement refusé : corrigez les champs en rouge.');
  };

  // Answers whether everything was saved.
  const handleSaveProperty = async () => {
    if (!form.name?.trim()) {
      showFieldRefusals({ name: 'Le nom est obligatoire.' });
      return false;
    }
    if (photoFile && !SUPPORTED_PHOTO_MIME_TYPES.has(photoFile.type)) {
      setPhotoValidationError(`Format non pris en charge pour la photo. ${SUPPORTED_PHOTO_FORMATS_TEXT}`);
      return false;
    }
    setSaving(true);
    setErrors({});
    try {
      if (isNew) {
        const fd = propertyFormData(form, {});
        if (photoFile) fd.append('photo', photoFile);
        const result = await catalogueApi.createProperty(fd);
        navigate(`/properties/${result.id}`, { replace: true });
        return true;
      }

      if (dirty || photoFile) {
        const fd = propertyFormData(form, originalForm);
        if (photoFile) fd.append('photo', photoFile);
        await catalogueApi.updateProperty(id, fd);
      }

      if (arrivalDirty) {
        const body = Object.fromEntries(ARRIVAL_PLAIN.map((k) => [k, arrival[k]]));
        if (arrival.accessCode !== undefined) body.accessCode = arrival.accessCode;
        if (arrival.wifiPassword !== undefined) body.wifiPassword = arrival.wifiPassword;
        try {
          await catalogueApi.savePropertyArrivalFacts(id, body);
        } catch (err) {
          if (err && err.errors) {
            setArrivalErrors(err.errors);
            selectTab('sejour');
            showError('Enregistrement refusé : corrigez les champs en rouge.');
            return false;
          }
          throw err;
        }
      }

      if (canManageExtras && timedOptionsDirty) {
        await persistTimedOptions({ reloadAfter: false });
      }

      setDirty(false);
      setPhotoFile(null);
      setPhotoValidationError('');
      await load();
      showSuccess('Logement enregistré.');
      return true;
    } catch (err) {
      // A refused field lands under its input and lights its tab (rule 23a); anything else toasts —
      // NOT the photo-validation field (reserved for the local file-format check).
      if (err && err.errors) showFieldRefusals(err.errors);
      else showError(err?.message || "Impossible d'enregistrer le logement.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProperty = async () => {
    try {
      await catalogueApi.deleteProperty(id);
      navigateBackWithFrom(navigate, from, PROPERTIES_LIST);
    } catch (err) {
      showError(err?.message || 'Impossible de supprimer le logement.');
    }
  };

  if (notFound) {
    return (
      <Box>
        <PageActionBar title="Logement" onBack={() => navigateBackWithFrom(navigate, from, PROPERTIES_LIST)} />
        <EmptyState
          icon={<SearchOffIcon />}
          title="Logement introuvable."
          message="Le lien est périmé ou le logement a été supprimé."
          actionLabel="Retour aux logements"
          onAction={() => navigate(PROPERTIES_LIST, { replace: true })}
        />
      </Box>
    );
  }
  if (loadError) {
    return <Box><PageActionBar title="Logement" onBack={() => navigateBackWithFrom(navigate, from, PROPERTIES_LIST)} /><ErrorAlert message="Impossible de charger le logement." onRetry={load} /></Box>;
  }
  if (!property) return <Box><PageActionBar title="Logement" /><LoadingState label="Chargement du logement…" /></Box>;

  const showSaveCancel = isNew || pageDirty;
  const tabState = (key) => {
    const fields = Object.keys(FIELD_TAB).filter((f) => FIELD_TAB[f] === key);
    if (fields.some((f) => errors[f]) || (key === 'sejour' && Object.keys(arrivalErrors).length > 0)) return 'error';
    const changed = fields.some((f) => String(form[f] ?? '') !== String(originalForm[f] ?? ''))
      || (key === 'general' && Boolean(photoFile))
      || (key === 'sejour' && (timedOptionsDirty || arrivalDirty));
    return changed ? 'dirty' : '';
  };
  const tabDot = (state) => (state ? (
    <TabDot color={state === 'error' ? 'error' : 'warning'} label={state === 'error' ? 'erreur' : 'modifié'} />
  ) : null);
  const tabItems = PROPERTY_TABS
    .filter((t) => !isNew || ['general', 'tarifs', 'paiement', 'sejour'].includes(t.key))
    .map((t) => ({ value: t.key, label: t.label, badge: tabDot(tabState(t.key)) }));
  const common = { form, errors, updateField, onZeroFocus: handleZeroFocus, limits };

  return (
    <Box>
      <PageActionBar
        title={isNew ? 'Nouveau logement' : (property.name || 'Logement')}
        tabs={<PageTabs value={tab} onChange={selectTab} items={tabItems} ariaLabel="Onglets du logement" />}
        {...(showSaveCancel ? {
          onSave: handleSaveProperty,
          saveTooltip: isNew ? 'Créer le logement' : 'Enregistrer',
          saveDisabled: saving || !form.name?.trim(),
          saveBusy: saving,
          onCancel: isNew ? () => navigateBackWithFrom(navigate, from, PROPERTIES_LIST) : handleCancel,
        } : {})}
        actionsAfter={!isNew ? [{
          icon: <DeleteIcon />,
          tooltip: 'Supprimer le logement',
          onClick: () => setDeleteOpen(true),
          color: 'error',
        }] : []}
      />
      <Box sx={{ maxWidth: 980, mx: 'auto', px: { xs: 0, sm: 1 } }}>
        {tab === 'general' && (
          <PropertyGeneralTab
            {...common}
            property={property}
            isNew={isNew}
            photoFile={photoFile}
            photoValidationError={photoValidationError}
            onPhotoChange={handlePhotoFileChange}
            articleLabels={articleLabels}
            articleCertain={articleCertain}
            photoFormatsText={SUPPORTED_PHOTO_FORMATS_TEXT}
            timeOptions={TIME_OPTIONS}
          />
        )}
        {tab === 'tarifs' && (
          <PropertyTariffTab
            {...common}
            property={property}
            canManage={canManageExtras}
            getSortedSeasonRanges={getSortedSeasonRanges}
            onOpenTariffs={() => navigateThroughGuard(navigate, withFrom(`/properties/${id}/pricing-seasons`, `/properties/${id}?tab=tarifs`))}
          />
        )}
        {tab === 'paiement' && (limits ? <PropertyPaymentTab {...common} /> : (
          limitsError
            ? <ErrorAlert message="Impossible de charger les réglages de paiement." onRetry={loadLimits} />
            : <LoadingState label="Chargement…" />
        ))}
        {tab === 'sejour' && (
          <PropertyStayTab
            {...common}
            timedOptions={timedOptions}
            updateTimedOptionField={updateTimedOptionField}
            timeOptions={TIME_OPTIONS}
            propertyId={isNew ? null : property.id}
            savedSeason={originalForm.poolSeasonMode === 'season' ? { start: originalForm.poolSeasonStart, end: originalForm.poolSeasonEnd } : undefined}
            arrival={arrivalSaved ? { draft: arrival, saved: arrivalSaved, errors: arrivalErrors, onChange: updateArrival } : null}
          />
        )}
        {tab === 'plateformes' && !isNew && (
          <PropertyPlatformsTab propertyId={property.id} propertyName={property.name} canManage={canManageExtras} />
        )}
        {tab === 'documents' && !isNew && (
          <PropertyDocumentsTab propertyId={id} documents={property.documents || []} canManage={canManageExtras} onChanged={load} />
        )}
      </Box>
      <UnsavedChangesDialog
        open={navGuardOpen}
        onStay={() => setNavGuardOpen(false)}
        onDiscard={handleNavGuardLeave}
        onSaveAndQuit={handleNavGuardSave}
      />
      {!isNew && <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDeleteProperty}
        title="Supprimer le logement"
        message={`Supprimer « ${property.name} » ?`}
        confirmLabel="Supprimer"
      />}
    </Box>
  );
}
