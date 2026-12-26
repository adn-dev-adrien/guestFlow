import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import 'dayjs/locale/fr';
import { localIsoToday } from '../utils/isoDay';
import { Box, Typography, Button, FormControl, InputLabel, Select, MenuItem, Alert, FormControlLabel, Switch, useMediaQuery, useTheme } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DateRangeIcon from '@mui/icons-material/DateRange';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import PageActionBar from '../components/PageActionBar';
import ConfirmDialog from '../components/ConfirmDialog';
import FormDialog from '../components/FormDialog';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import PlatformPriceCard from '../components/PlatformPriceCard';
import Slot from '../plugins/sdk/Slot';
import { useToast } from '../components/DialogProvider';
import { calendarApi } from '../services/calendarApi';
import { catalogueApi } from '../services/catalogueApi';
import { pricingApi } from '../services/pricingApi';
import { usePlugin } from '../hooks/usePlugins';
import { TARIFF_RECIPES } from '../constants/plugins';
import useDayMarkers from '../hooks/useDayMarkers';
import { displayDate } from '../utils/formatters';
import { getFromParam } from '../utils/navigation';
import SeasonsCalendarSection from './propertyPricingSeasons/SeasonsCalendarSection';
import SeasonsListCard from './propertyPricingSeasons/SeasonsListCard';
import SeasonFormDialog from './propertyPricingSeasons/SeasonFormDialog';
import AssignSeasonDialog from './propertyPricingSeasons/AssignSeasonDialog';
import { DEFAULT_COLORS, monthIndexOf, parseTiers, parseDateRanges, getSortedDateRanges, upcomingRangesFrom, parseDecimalInput } from './propertyPricingSeasons/seasonsPageParts';

export default function PropertyPricingSeasonsPage() {
  const { id } = useParams();
  // A link from a fiche (« Voir la grille ») brings the operator back to it.
  const backTarget = getFromParam(window.location.search) || `/properties/${id}`;
  // The day dots (school-holiday zones) and the recipe card come from plugin modules
  // (specs/plugins/plugins-phase-1-sdk.md rule 13); the season badge only names a recipe while the plugin is
  // active — a core display of core data.
  const { markersFor, captions: markerCaptions } = useDayMarkers();
  const recipesOn = usePlugin(TARIFF_RECIPES);
  const navigate = useNavigate();

  const [property, setProperty] = useState(null);
  // Bumped after a season is saved/deleted so the « Prix plateformes » grid re-fetches its net prices.
  const [platformRefresh, setPlatformRefresh] = useState(0);
  const [allProperties, setAllProperties] = useState([]);
  const [publicHolidays, setPublicHolidays] = useState(() => new Set());
  // The calendar opens on the 12 coming months (settings-11): a month is its absolute index year * 12 + month.
  const [windowStart, setWindowStart] = useState(() => monthIndexOf(new Date()));

  const [seasonDialogOpen, setSeasonDialogOpen] = useState(false);
  const [editingSeasonId, setEditingSeasonId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [seasonSaveError, setSeasonSaveError] = useState('');
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [confirmDialogAction, setConfirmDialogAction] = useState(null); // 'close' | 'prefill' | null
  const [progressivePreview, setProgressivePreview] = useState({ weekPriceEquivalent: 0, rows: [], progressiveTiers: [] });
  const progressivePreviewRequestRef = useRef(0);
  const [applyDialogOpen, setApplyDialogOpen] = useState(false);
  const [applyTargetPropertyId, setApplyTargetPropertyId] = useState('');
  const [applyReplaceExisting, setApplyReplaceExisting] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const { showSuccess, showError } = useToast();
  const [basePriceInput, setBasePriceInput] = useState('');
  const [tierPriceInputs, setTierPriceInputs] = useState({});

  // Calendar season painting (specs/pricing/pricing-min-nights-per-range.md): drag-select a period, then a
  // dialog (re)assigns it to a season with a minimum-nights. Anchor/hover drive the highlight; the
  // refs distinguish a real drag from a plain click (which keeps the "open season for edit" behaviour).
  const [selectionAnchor, setSelectionAnchor] = useState(null);
  const [selectionHover, setSelectionHover] = useState(null);
  const isSelectingRef = useRef(false);
  const dragMovedRef = useRef(false);
  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [assignError, setAssignError] = useState('');
  const [assignForm, setAssignForm] = useState({
    startDate: '', endDate: '', minNights: 1,
    targetMode: 'existing', targetRuleId: '',
    newLabel: '', newColor: DEFAULT_COLORS[0], newPrice: 100, newMode: 'fixed',
  });

  const [seasonForm, setSeasonForm] = useState({
    label: '',
    dateRanges: [{ startDate: '', endDate: '' }],
    color: DEFAULT_COLORS[0],
    pricePerNight: 100,
    pricingMode: 'fixed',
    minNights: 1,
    maxNights: '',
    progressiveTiers: [],
    changeoverArrival: '',
    changeoverDeparture: '',
  });

  const [initialSeasonForm, setInitialSeasonForm] = useState({
    label: '',
    dateRanges: [{ startDate: '', endDate: '' }],
    color: DEFAULT_COLORS[0],
    pricePerNight: 100,
    pricingMode: 'fixed',
    minNights: 1,
    maxNights: '',
    progressiveTiers: [],
    changeoverArrival: '',
    changeoverDeparture: '',
  });

  const loadData = useCallback(async () => {
    setLoadError(false);
    let p; let props;
    try {
      [p, props] = await Promise.all([
        catalogueApi.getProperty(id),
        catalogueApi.getProperties(),
      ]);
    } catch (e) {
      setLoadError(true);
      return;
    }
    setProperty({
      ...p,
      // The server already returns the seasons ordered by the earliest date they cover, and each
      // one's closure-aware display ranges — no re-sorting, no date maths here.
      pricingRules: (p.pricingRules || []).map((r) => ({
        ...r,
        pricingMode: r.pricingMode || 'fixed',
        color: r.color || DEFAULT_COLORS[0],
        dateRanges: parseDateRanges(r.dateRanges, r.startDate, r.endDate),
        dateRangesVisible: Array.isArray(r.dateRangesVisible) ? r.dateRangesVisible : null,
        progressiveTiers: parseTiers(r.progressiveTiers),
      })),
    });
    setAllProperties(props || []);
  }, [id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Below md: the seasons render as cards and the page-bar actions collapse to icons — a labelled
  // button row and a 980 px table are both unusable on a phone.
  const theme = useTheme();
  const isCompact = useMediaQuery(theme.breakpoints.down('md'));
  // On a phone the year shows ONE month, browsed with its own arrows: twelve stacked grids pushed the
  // recipe card and the price grid ~4000 px down (2026-10-27 audit).
  const isPhone = useMediaQuery(theme.breakpoints.down('sm'));
  const [phoneIndex, setPhoneIndex] = useState(() => monthIndexOf(new Date()));

  const seasons = property?.pricingRules || [];
  // Computed once per render: today in ISO, and the per-season upcoming ranges the table shows.
  const todayIso = localIsoToday();
  const upcomingRanges = useCallback(
    (season) => upcomingRangesFrom(season.dateRangesVisible || season.dateRanges, todayIso),
    [todayIso]
  );
  const otherProperties = useMemo(
    () => (allProperties || []).filter((p) => Number(p.id) !== Number(id)),
    [allProperties, id]
  );

  const refreshProgressivePreview = useCallback(async (pricePerNight, progressiveTiers) => {
    const requestId = ++progressivePreviewRequestRef.current;
    const preview = await pricingApi.previewProgressivePricing(id, {
      pricePerNight: Number(pricePerNight || 0),
      progressiveTiers: Array.isArray(progressiveTiers) ? progressiveTiers : [],
      maxNights: 14,
    });
    if (requestId !== progressivePreviewRequestRef.current) return null;
    setProgressivePreview(preview);
    return preview;
  }, [id]);

  const localDateValidationError = useMemo(() => {
    const currentRanges = getSortedDateRanges(seasonForm.dateRanges || []);
    if (currentRanges.some((range) => range.startDate > range.endDate)) {
      return 'Une plage de dates est invalide (début après fin).';
    }

    const otherSeasons = seasons.filter((season) => Number(season.id) !== Number(editingSeasonId));
    for (const currentRange of currentRanges) {
      for (const season of otherSeasons) {
        const seasonRanges = getSortedDateRanges(season.dateRanges || []);
        const conflict = seasonRanges.find((seasonRange) => (
          currentRange.startDate <= seasonRange.endDate && currentRange.endDate >= seasonRange.startDate
        ));
        if (conflict) {
          return `Chevauchement avec la saison "${season.label}" (${displayDate(conflict.startDate)} → ${displayDate(conflict.endDate)}).`;
        }
      }
    }
    return '';
  }, [seasonForm.dateRanges, seasons, editingSeasonId]);

  const minYear = useMemo(() => {
    const years = seasons
      .flatMap((s) => (s.dateRanges || []).flatMap((range) => [range.startDate, range.endDate]))
      .filter(Boolean)
      .map((d) => Number(String(d).slice(0, 4)));
    return years.length ? Math.min(...years, new Date().getFullYear()) : new Date().getFullYear();
  }, [seasons]);

  const maxYear = useMemo(() => {
    const years = seasons
      .flatMap((s) => (s.dateRanges || []).flatMap((range) => [range.startDate, range.endDate]))
      .filter(Boolean)
      .map((d) => Number(String(d).slice(0, 4)));
    return years.length ? Math.max(...years, new Date().getFullYear()) : new Date().getFullYear();
  }, [seasons]);

  const clampIndex = useCallback((index) => Math.max(Math.min(index, maxYear * 12 + 11), minYear * 12), [minYear, maxYear]);
  useEffect(() => {
    setWindowStart(clampIndex);
    setPhoneIndex(clampIndex);
  }, [clampIndex]);

  // Desktop: the 12 months from windowStart, the arrows move by 12. Phone: one month, the arrows move by 1.
  const step = isPhone ? 1 : 12;
  const shownStart = isPhone ? phoneIndex : windowStart;
  const setShownStart = isPhone ? setPhoneIndex : setWindowStart;
  const months = useMemo(
    () => Array.from({ length: isPhone ? 1 : 12 }, (_, i) => ({ year: Math.floor((shownStart + i) / 12), month: (shownStart + i) % 12 })),
    [shownStart, isPhone],
  );
  const yearsToDisplay = useMemo(() => [...new Set(months.map((m) => m.year))], [months]);

  // Public holidays are now server-computed; fetch them for the displayed years.
  const yearsKey = yearsToDisplay.join(',');
  useEffect(() => {
    let cancelled = false;
    const years = yearsKey.split(',').filter(Boolean).map(Number);
    if (years.length === 0) return undefined;
    calendarApi.getPublicHolidays(years)
      .then((list) => { if (!cancelled) setPublicHolidays(new Set((list || []).map((h) => h.date))); })
      .catch(() => { if (!cancelled) setPublicHolidays(new Set()); });
    return () => { cancelled = true; };
  }, [yearsKey]);

  const getSeasonForDate = (dateStr) => {
    return seasons.find((s) => (s.dateRanges || []).some((range) => dateStr >= range.startDate && dateStr <= range.endDate)) || null;
  };

  // Effective minimum nights for a day = its covering range's own min, else the season default, else 1.
  // Display-only (mirrors getSeasonForDate); the authoritative check lives in the server pricing engine.
  const getMinNightsForDate = (dateStr) => {
    for (const s of seasons) {
      const range = (s.dateRanges || []).find((r) => dateStr >= r.startDate && dateStr <= r.endDate);
      if (range) return Number(range.minNights ?? s.minNights ?? 1);
    }
    return 1;
  };

  const openAssignDialog = ({ startDate = '', endDate = '' } = {}) => {
    const covering = startDate ? getSeasonForDate(startDate) : null;
    setAssignForm({
      startDate,
      endDate,
      minNights: covering ? Number(covering.minNights || 1) : 1,
      targetMode: covering || seasons.length ? 'existing' : 'new',
      targetRuleId: covering ? covering.id : (seasons[0]?.id || ''),
      newLabel: `Période ${seasons.length + 1}`,
      newColor: DEFAULT_COLORS[seasons.length % DEFAULT_COLORS.length],
      newPrice: covering ? Number(covering.pricePerNight || 100) : 100,
      newMode: 'fixed',
    });
    setAssignError('');
    setAssignDialogOpen(true);
  };

  const handleAssignSubmit = async () => {
    const { startDate, endDate, minNights, targetMode, targetRuleId, newLabel, newColor, newPrice, newMode } = assignForm;
    if (!startDate || !endDate) return;
    const target = targetMode === 'existing'
      ? { mode: 'existing', ruleId: Number(targetRuleId) }
      : { mode: 'new', label: newLabel, color: newColor, pricePerNight: Number(newPrice || 0), pricingMode: newMode };
    try {
      setAssignError('');
      const result = await pricingApi.assignPricingDateRange(id, {
        startDate, endDate, minNights: Number(minNights || 1), target,
      });
      setAssignDialogOpen(false);
      await loadData();
      setPlatformRefresh((n) => n + 1);
      showSuccess(`Minimum de ${Number(minNights || 1)} nuit(s) appliqué du ${displayDate(startDate)} au ${displayDate(endDate)}.`);
      (result?.deletedLabels || []).forEach((lbl) => showSuccess(`Saison « ${lbl} » supprimée (dates réattribuées).`));
    } catch (error) {
      setAssignError(error.message || "Impossible d'affecter la période.");
    }
  };

  const handleDayMouseDown = (event, dateStr) => {
    if (event.button !== 0) return;
    isSelectingRef.current = true;
    dragMovedRef.current = false;
    setSelectionAnchor(dateStr);
    setSelectionHover(dateStr);
  };

  const handleDayMouseEnter = (dateStr) => {
    if (!isSelectingRef.current) return;
    if (dateStr !== selectionAnchor) dragMovedRef.current = true;
    setSelectionHover(dateStr);
  };

  const handleDayClick = (cell) => {
    // A plain click (no drag) opens the covering season for edit; a drag is handled on mouse-up.
    if (dragMovedRef.current) { dragMovedRef.current = false; return; }
    if (cell.inMonth && cell.season) openEditSeason(cell.season);
  };

  useEffect(() => {
    const onMouseUp = () => {
      if (!isSelectingRef.current) return;
      isSelectingRef.current = false;
      const a = selectionAnchor;
      const b = selectionHover;
      if (dragMovedRef.current && a && b) {
        openAssignDialog({ startDate: a <= b ? a : b, endDate: a <= b ? b : a });
      }
      setSelectionAnchor(null);
      setSelectionHover(null);
    };
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionAnchor, selectionHover]);

  const selectionStart = selectionAnchor && selectionHover ? (selectionAnchor <= selectionHover ? selectionAnchor : selectionHover) : null;
  const selectionEnd = selectionAnchor && selectionHover ? (selectionAnchor <= selectionHover ? selectionHover : selectionAnchor) : null;
  const isInSelection = (dateStr) => Boolean(selectionStart && dateStr >= selectionStart && dateStr <= selectionEnd);

  const openCreateSeason = () => {
    const nextColor = DEFAULT_COLORS[seasons.length % DEFAULT_COLORS.length];
    const newForm = {
      label: `Saison ${seasons.length + 1}`,
      dateRanges: [{ startDate: '', endDate: '' }],
      color: nextColor,
      pricePerNight: 100,
      pricingMode: 'fixed',
      minNights: 1,
      maxNights: '',
      progressiveTiers: [],
      changeoverArrival: '',
      changeoverDeparture: '',
    };
    setEditingSeasonId(null);
    setSeasonForm(newForm);
    setInitialSeasonForm(JSON.parse(JSON.stringify(newForm)));
    setSeasonSaveError('');
    setBasePriceInput('');
    setTierPriceInputs({});
    setSeasonDialogOpen(true);
  };

  const openEditSeason = (season) => {
    const newForm = {
      label: season.label || '',
      dateRanges: parseDateRanges(season.dateRanges, season.startDate, season.endDate),
      color: season.color || DEFAULT_COLORS[0],
      pricePerNight: Number(season.pricePerNight || 0),
      pricingMode: season.pricingMode || 'fixed',
      minNights: Number(season.minNights || 1),
      maxNights: season.maxNights ?? '',
      progressiveTiers: parseTiers(season.progressiveTiers),
      changeoverArrival: season.changeoverArrival ?? '',
      changeoverDeparture: season.changeoverDeparture ?? '',
    };
    setEditingSeasonId(season.id);
    setSeasonForm(newForm);
    setInitialSeasonForm(JSON.parse(JSON.stringify(newForm)));
    setSeasonSaveError('');
    setBasePriceInput('');
    setTierPriceInputs({});
    setSeasonDialogOpen(true);
  };

  const hasModifications = () => {
    return JSON.stringify(seasonForm) !== JSON.stringify(initialSeasonForm);
  };

  const handleCloseDialog = () => {
    if (hasModifications()) {
      setConfirmDialogAction('close');
      setConfirmDialogOpen(true);
    } else {
      setSeasonDialogOpen(false);
      setSeasonSaveError('');
      setBasePriceInput('');
      setTierPriceInputs({});
    }
  };

  const handleConfirmDialogClose = () => {
    setConfirmDialogOpen(false);
    setConfirmDialogAction(null);
  };

  const handleConfirmDialogConfirm = () => {
    if (confirmDialogAction === 'close') {
      setSeasonDialogOpen(false);
      setSeasonSaveError('');
      handleConfirmDialogClose();
    } else if (confirmDialogAction === 'prefill') {
      handleConfirmDialogClose();
      handlePrefillProgressive();
    }
  };

  const handlePrefillProgressive = () => {
    setSeasonForm((prev) => ({
      ...prev,
      progressiveTiers: [],
    }));
  };

  const handlePrefillWithConfirm = () => {
    // Si des tarifs existent déjà, demander confirmation avant de les remplacer
    if (seasonForm.progressiveTiers && seasonForm.progressiveTiers.length > 0) {
      setConfirmDialogAction('prefill');
      setConfirmDialogOpen(true);
    } else {
      // Sinon, pré-remplir immédiatement
      handlePrefillProgressive();
    }
  };

  const handleSeasonFormField = (field, value) => {
    setSeasonForm((prev) => ({ ...prev, [field]: value }));
  };

  const updateDateRange = (index, field, value) => {
    setSeasonSaveError('');
    setSeasonForm((prev) => ({
      ...prev,
      dateRanges: (prev.dateRanges || []).map((range, rangeIndex) => (
        rangeIndex === index ? { ...range, [field]: value } : range
      )),
    }));
  };

  const addDateRange = () => {
    setSeasonSaveError('');
    setSeasonForm((prev) => ({
      ...prev,
      dateRanges: [...(prev.dateRanges || []), { startDate: '', endDate: '' }],
    }));
  };

  const removeDateRange = (index) => {
    setSeasonSaveError('');
    setSeasonForm((prev) => ({
      ...prev,
      dateRanges: (prev.dateRanges || []).filter((_, rangeIndex) => rangeIndex !== index),
    }));
  };

  const ensureProgressiveDefaults = () => {
    setSeasonForm((prev) => {
      if (prev.pricingMode !== 'progressive') return prev;
      if ((prev.progressiveTiers || []).length > 0) return prev;
      return {
        ...prev,
        progressiveTiers: [],
      };
    });
  };

  const handleBasePriceChange = (value) => {
    const parsedValue = parseDecimalInput(value);
    if (parsedValue === null) return;
    const numericValue = Number.isFinite(parsedValue) ? Math.round(Math.max(0, parsedValue) * 100) / 100 : 0;
    setSeasonForm((prev) => {
      return { ...prev, pricePerNight: numericValue };
    });
  };

  const updateTierByPrice = (nightNumber, value) => {
    const parsedValue = parseDecimalInput(value);
    if (parsedValue === null) return;
    setSeasonForm((prev) => ({
      ...prev,
      progressiveTiers: (() => {
        const currentTiers = Array.isArray(prev.progressiveTiers) ? [...prev.progressiveTiers] : [];
        const tierIndex = currentTiers.findIndex((tier) => Number(tier.nightNumber) === Number(nightNumber));
        const nextTier = {
          ...(tierIndex >= 0 ? currentTiers[tierIndex] : { nightNumber }),
          nightNumber,
          extraNightPrice: Math.max(0, Math.round(parsedValue * 100) / 100),
        };
        delete nextTier.extraNightDiscountPct;
        if (tierIndex >= 0) currentTiers[tierIndex] = nextTier;
        else currentTiers.push(nextTier);
        return currentTiers;
      })(),
    }));
  };

  const updateTierByPct = (nightNumber, value) => {
    setSeasonForm((prev) => ({
      ...prev,
      progressiveTiers: (() => {
        const currentTiers = Array.isArray(prev.progressiveTiers) ? [...prev.progressiveTiers] : [];
        const tierIndex = currentTiers.findIndex((tier) => Number(tier.nightNumber) === Number(nightNumber));
        const nextTier = {
          ...(tierIndex >= 0 ? currentTiers[tierIndex] : { nightNumber }),
          nightNumber,
          extraNightDiscountPct: Math.max(0, Math.min(100, Number(value || 0))),
        };
        delete nextTier.extraNightPrice;
        if (tierIndex >= 0) currentTiers[tierIndex] = nextTier;
        else currentTiers.push(nextTier);
        return currentTiers;
      })(),
    }));
  };

  const handleSaveSeason = async () => {
    const validDateRanges = (seasonForm.dateRanges || []).filter((range) => range.startDate && range.endDate);
    if (validDateRanges.length === 0 || localDateValidationError) return;
    const payload = {
      label: seasonForm.label,
      dateRanges: validDateRanges,
      color: seasonForm.color,
      pricePerNight: Number(seasonForm.pricePerNight || 0),
      pricingMode: seasonForm.pricingMode || 'fixed',
      minNights: Number(seasonForm.minNights || 1),
      maxNights: seasonForm.maxNights === '' ? null : Number(seasonForm.maxNights),
      progressiveTiers: seasonForm.pricingMode === 'progressive' ? seasonForm.progressiveTiers : [],
      changeoverArrival: seasonForm.changeoverArrival === '' ? null : Number(seasonForm.changeoverArrival),
      changeoverDeparture: seasonForm.changeoverDeparture === '' ? null : Number(seasonForm.changeoverDeparture),
    };
    try {
      setSeasonSaveError('');
      if (editingSeasonId) {
        await pricingApi.updatePricingRule(id, editingSeasonId, payload);
      } else {
        await pricingApi.addPricingRule(id, payload);
      }
      setSeasonDialogOpen(false);
      setEditingSeasonId(null);
      await loadData();
      setPlatformRefresh((n) => n + 1);
    } catch (error) {
      setSeasonSaveError(error.message || "Impossible d'enregistrer la saison.");
    }
  };

  const handleDeleteSeason = async () => {
    if (!deleteTarget) return;
    await pricingApi.deletePricingRule(id, deleteTarget.id);
    setDeleteTarget(null);
    await loadData();
    setPlatformRefresh((n) => n + 1);
  };

  const openApplyDialog = () => {
    setApplyTargetPropertyId(otherProperties[0]?.id || '');
    setApplyReplaceExisting(true);
    setApplyDialogOpen(true);
  };

  const handleApplyToProperty = async () => {
    if (!applyTargetPropertyId) return;
    try {
      const result = await pricingApi.applyPricingRulesToProperty(id, {
        targetPropertyId: Number(applyTargetPropertyId),
        replaceExisting: applyReplaceExisting,
      });
      setApplyDialogOpen(false);
      const targetName = otherProperties.find((p) => Number(p.id) === Number(applyTargetPropertyId))?.name || 'logement cible';
      showSuccess(`${result.copiedRules || 0} saison(s) appliquée(s) vers "${targetName}".`);
    } catch (error) {
      showError(error.message || 'Impossible d\'appliquer les saisons.');
    }
  };

  useEffect(() => {
    if (!seasonDialogOpen || seasonForm.pricingMode !== 'progressive') {
      setProgressivePreview({ weekPriceEquivalent: 0, rows: [], progressiveTiers: [] });
      return;
    }

    let cancelled = false;
    refreshProgressivePreview(seasonForm.pricePerNight, seasonForm.progressiveTiers)
      .then((preview) => {
        if (!preview || cancelled) return;
        const nextSerialized = JSON.stringify(preview.progressiveTiers || []);
        const currentSerialized = JSON.stringify(seasonForm.progressiveTiers || []);
        if (nextSerialized !== currentSerialized) {
          setSeasonForm((prev) => ({
            ...prev,
            progressiveTiers: preview.progressiveTiers || [],
          }));
          // Tiers are STORED normalized over 365 nights but previewed over 14, so opening a
          // progressive season always rewrites them here — which used to mark a merely-consulted
          // form as modified and pop the « quitter sans enregistrer ? » confirm on Annuler.
          // When the rewrite is a pure normalization (the user hasn't edited a tier yet, i.e. the
          // form still carries the pristine list), move the pristine snapshot with it so the form
          // stays clean. A real tier edit leaves the snapshot behind and still counts as dirty.
          setInitialSeasonForm((pristine) => (
            JSON.stringify(pristine.progressiveTiers || []) === currentSerialized
              ? { ...pristine, progressiveTiers: preview.progressiveTiers || [] }
              : pristine
          ));
        }
      })
      .catch(() => {
        // Keep current values if preview refresh fails.
      });

    return () => {
      cancelled = true;
    };
  }, [seasonDialogOpen, seasonForm.pricingMode, seasonForm.pricePerNight, seasonForm.progressiveTiers, refreshProgressivePreview]);

  if (loadError) {
    return <Box><PageActionBar title="Gestion tarifaire" backTo={backTarget} /><ErrorAlert message="Impossible de charger la tarification du logement." onRetry={loadData} /></Box>;
  }
  if (!property) {
    return <Box><PageActionBar title="Gestion tarifaire" backTo={backTarget} /><LoadingState label="Chargement de la tarification…" /></Box>;
  }

  return (
    <Box>
      <PageActionBar
        // The property name is a caption beside the title, never glued to it: « Gestion tarifaire -
        // La Granja — gîte… » was cut at 1280 and mixed two dashes (2026-10-27 audit). On a phone the
        // sidebar and the recipe card name the property anyway.
        title="Gestion tarifaire"
        subtitle={isCompact ? undefined : (
          <Typography variant="body2" color="text.secondary">{property.name}</Typography>
        )}
        backTo={backTarget}
        // Compact: ICON actions, which PageActionBar collapses into its « … » overflow menu past two
        // items. As custom `node` buttons they stayed inline by design and stacked into a staircase
        // that squeezed the title out.
        actionsBefore={isCompact ? [{
          icon: <ContentCopyIcon />, tooltip: 'Appliquer à un autre logement',
          onClick: openApplyDialog, disabled: otherProperties.length === 0,
        }, {
          icon: <DateRangeIcon />, tooltip: 'Affecter une période', onClick: () => openAssignDialog({}),
        }, {
          icon: <AddIcon />, tooltip: 'Nouvelle saison', onClick: openCreateSeason, color: 'primary',
        }] : [{
          node: (
            <Button key="apply-other" variant="outlined" size="small" onClick={openApplyDialog} disabled={otherProperties.length === 0}>
              Appliquer à un autre logement
            </Button>
          ),
        }, {
          node: (
            <Button key="assign-period" variant="outlined" size="small" startIcon={<DateRangeIcon />} onClick={() => openAssignDialog({})}>
              Affecter une période
            </Button>
          ),
        }, {
          node: (
            <Button key="new-season" variant="contained" size="small" startIcon={<AddIcon />} onClick={openCreateSeason}>
              Nouvelle saison
            </Button>
          ),
        }]}
      />
      {/* Calendar first (specs/pricing/pricing-min-nights-per-range.md §6): it answers « what is configured
          on which dates » at a glance; the recipe card and the season table below are the editing
          surfaces. */}
      <SeasonsCalendarSection
        months={months} isPhone={isPhone}
        canPrev={shownStart - step >= (minYear - 1) * 12} canNext={shownStart + step <= (maxYear + 2) * 12}
        onPrev={() => setShownStart((i) => i - step)} onNext={() => setShownStart((i) => i + step)}
        getSeasonForDate={getSeasonForDate} publicHolidays={publicHolidays} markersFor={markersFor} property={property}
        handleDayMouseDown={handleDayMouseDown} handleDayMouseEnter={handleDayMouseEnter} handleDayClick={handleDayClick} isInSelection={isInSelection}
        markerCaptions={markerCaptions}
      />

      {/* Plugin cards of the property tariff — the recipe: pick + preview + apply
          (specs/pricing/tariff-recipes.md §3.2). */}
      <Slot
        name="property.tariff"
        propertyId={id}
        activeRecipeId={property.tariffRecipeId || ''}
        appliedVersion={property.tariffRecipeVersion || ''}
        rateInclusions={property.rateInclusions || []}
        onApplied={async () => { await loadData(); setPlatformRefresh((n) => n + 1); showSuccess('Recette appliquée.'); }}
        onError={(message) => showError(message)}
      />

      <SeasonsListCard
        isCompact={isCompact} seasons={seasons} recipesOn={recipesOn} upcomingRanges={upcomingRanges}
        openEditSeason={openEditSeason} setDeleteTarget={setDeleteTarget}
      />

      {/* « Prix plateformes » — placed last on the page (specs/platforms/platform-price-from-commission.md §6):
          gross-up of each season net /nuit by each platform's commission %. */}
      <PlatformPriceCard propertyId={id} refreshKey={platformRefresh} />

      <SeasonFormDialog
        seasonDialogOpen={seasonDialogOpen} handleCloseDialog={handleCloseDialog} editingSeasonId={editingSeasonId} handleSaveSeason={handleSaveSeason}
        seasonForm={seasonForm} localDateValidationError={localDateValidationError} seasonSaveError={seasonSaveError} handleSeasonFormField={handleSeasonFormField}
        addDateRange={addDateRange} updateDateRange={updateDateRange} removeDateRange={removeDateRange} basePriceInput={basePriceInput}
        setBasePriceInput={setBasePriceInput} handleBasePriceChange={handleBasePriceChange} setSeasonForm={setSeasonForm} ensureProgressiveDefaults={ensureProgressiveDefaults}
        progressivePreview={progressivePreview} handlePrefillWithConfirm={handlePrefillWithConfirm} tierPriceInputs={tierPriceInputs} setTierPriceInputs={setTierPriceInputs}
        updateTierByPrice={updateTierByPrice} updateTierByPct={updateTierByPct}
      />
      <FormDialog
        open={applyDialogOpen}
        onClose={() => setApplyDialogOpen(false)}
        title="Appliquer les saisons à un autre logement"
        maxWidth="sm"
        submitLabel="Appliquer"
        onSubmit={handleApplyToProperty}
        submitDisabled={!applyTargetPropertyId}
      >
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
            <FormControl fullWidth>
              <InputLabel>Logement cible</InputLabel>
              <Select
                value={applyTargetPropertyId}
                label="Logement cible"
                onChange={(e) => setApplyTargetPropertyId(e.target.value)}
              >
                {otherProperties.map((p) => (
                  <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>
                ))}
              </Select>
            </FormControl>

            <FormControlLabel
              control={<Switch checked={applyReplaceExisting} onChange={(e) => setApplyReplaceExisting(e.target.checked)} />}
              label="Remplacer toutes les saisons existantes du logement cible"
            />

            {!applyReplaceExisting && (
              <Alert severity="info">
                En mode ajout, l'application est refusée si une saison existante du logement cible chevauche une plage copiée.
              </Alert>
            )}
          </Box>
      </FormDialog>
      <AssignSeasonDialog
        assignDialogOpen={assignDialogOpen} setAssignDialogOpen={setAssignDialogOpen} handleAssignSubmit={handleAssignSubmit} assignForm={assignForm}
        assignError={assignError} setAssignForm={setAssignForm} seasons={seasons}
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteSeason}
        title="Supprimer la saison"
        message={deleteTarget ? `Supprimer la saison ${deleteTarget.label} ?` : ''}
        confirmLabel="Supprimer"
      />
      <ConfirmDialog
        open={confirmDialogOpen}
        onClose={handleConfirmDialogClose}
        onConfirm={handleConfirmDialogConfirm}
        title={
          confirmDialogAction === 'prefill'
            ? 'Pré-remplir le modèle dégressif'
            : 'Modifications non enregistrées'
        }
        message={
          confirmDialogAction === 'prefill'
            ? 'Tous les tarifs actuels seront remplacés par le modèle dégressif standard, et les modifications en cours perdues.'
            : 'Des modifications de cette saison ne sont pas enregistrées. Continuer sans les enregistrer ?'
        }
        confirmLabel={confirmDialogAction === 'prefill' ? 'Pré-remplir' : 'Abandonner les modifications'}
        confirmColor={confirmDialogAction === 'prefill' ? 'warning' : 'error'}
      />
    </Box>
  );
}
