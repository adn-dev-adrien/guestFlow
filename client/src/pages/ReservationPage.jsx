import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DATA_CHANGED_EVENT } from '../constants/appEvents';
import { versionAfterOwnWrite } from '../utils/ficheVersion';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router';
import {
  Box, TextField, Autocomplete, Button, FormControl, InputLabel, Select,
  MenuItem, Typography, Chip, Stack,
  useMediaQuery,
  ToggleButton, ToggleButtonGroup, Tooltip, Alert, Link
} from '@mui/material';
import { useTheme, alpha } from '@mui/material/styles';
import DeleteIcon from '@mui/icons-material/Delete';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import SearchOffIcon from '@mui/icons-material/SearchOff';
import DescriptionIcon from '@mui/icons-material/Description';
import MailOutlineIcon from '@mui/icons-material/MailOutlined';
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import PaymentsIcon from '@mui/icons-material/Payments';
import RequestQuoteIcon from '@mui/icons-material/RequestQuote';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import PersonAddAltIcon from '@mui/icons-material/PersonAddAlt1';
import LanguageIcon from '@mui/icons-material/Language';
import PageActionBar from '../components/PageActionBar';
import OriginBadge from '../components/OriginBadge';
import StatusBadge from '../components/StatusBadge';
import LanguageBadge from '../components/LanguageBadge';
import ReservationConflictBadge from '../components/ReservationConflictBadge';
import ConfirmDialog from '../components/ConfirmDialog';
import DatesTakenBadge from '../components/DatesTakenBadge';
import ConflictList from '../components/ConflictList';
import EmailManualSendDialog from '../components/EmailManualSendDialog';
import PricingSummary from '../components/PricingSummary';
import FicheLayout from '../components/fiche/FicheLayout';
import FicheSectionCard, { ficheSectionCardSx, ficheSectionContentSx } from '../components/fiche/FicheSectionCard';
import ClientSectionCard from '../components/fiche/ClientSectionCard';
import PlatformPriceAlert from '../components/reservation/PlatformPriceAlert';
import PricingNotices from '../components/reservation/PricingNotices';
import DevisValidityChip from '../components/reservation/DevisValidityChip';
import DevisExtensionSummary from '../components/reservation/DevisExtensionSummary';
import ClientDialog from '../components/fiche/ClientDialog';
import { EMPTY_CLIENT } from '../utils/clientDraft';
import resolveDuplicateClient from '../utils/resolveDuplicateClient';
import ChoiceDialog from '../components/ChoiceDialog';
import ManualPriceReviewContent, { manualPriceChoices, MANUAL_PRICE_REVIEW_TEXT } from '../components/reservation/ManualPriceReviewContent';
import { ReservationFormProvider } from '../components/reservation/ReservationFormContext';
import StaySection from '../components/reservation/StaySection';
import GuestsBedsSection from '../components/reservation/GuestsBedsSection';
import ExtrasSection from '../components/reservation/ExtrasSection';
import ExtraSalesPanel from '../components/ExtraSalesPanel';
import FinanceSection from '../components/reservation/FinanceSection';
import { isLinkAlreadyPaid } from '../constants/paymentLinks';
import Slot, { Contribution } from '../plugins/sdk/Slot';
import { useSlot } from '../plugins/sdk/useSlot';
import useDepartureFromMinNights from '../hooks/useDepartureFromMinNights';
import useComposedOptionDefaults from '../hooks/useComposedOptionDefaults';
import HistoryPanel from '../components/HistoryPanel';
import TermsAcceptanceLine, { ActivityTermsAcceptanceLines } from '../components/reservation/TermsAcceptanceLine';
import usePlatforms from '../hooks/usePlatforms';
import { formatPlatformLabel } from '../constants/platforms';
import { useAppDialogs, useToast } from '../components/DialogProvider';
import PluginGate from '../components/PluginGate';
import { WEBSITE_BOOKING } from '../constants/plugins';
import useUnsavedGuard from '../hooks/useUnsavedGuard';
import { computeTimeConflict } from '../utils/reservationTimeConflict';
import ReservationCancelDialog from '../components/ReservationCancelDialog';
import { catalogueApi } from '../services/catalogueApi';
import { clientsApi } from '../services/clientsApi';
import { devisApi } from '../services/devisApi';
import { paymentsApi } from '../services/paymentsApi';
import { reservationsApi } from '../services/reservationsApi';
import { expandOptionGroups } from '../utils/optionGroups';
import { getRangeOccupancyConflictInfo, isPlacementUnchanged } from '../utils/reservationConflicts';
import { devisPrefillForm } from '../utils/devisPrefill';
import { DEFAULT_BACK_PATH, getFromParam, navigateBack, navigateBackWithFrom } from '../utils/navigation';
import { applyQuoteToForm as applyQuoteToFormPure, applyQuoteToBaseline } from '../utils/applyQuoteToForm';
import { resolvePlatformTouristTaxPrefill } from '../utils/platformTouristTaxPrefill';
import { COARSE_POINTER, TOUCH_TARGET } from '../utils/touchHitArea';
import { midStayNoteAccess, countMidStayNotes } from '../utils/midStayNoteAccess';
import useWelcomePack from '../hooks/useWelcomePack';
import useComposedWelcomePack from '../hooks/useComposedWelcomePack';
import useServerToday from '../hooks/useServerToday';
import useLatestRequest from '../hooks/useLatestRequest';
import { localIsoToday } from '../utils/isoDay';
import { applyWelcomePack, releaseWelcomePackLine, packKey } from '../utils/welcomePackApply';
import {
  hydrateSelectedOptions, hydrateCustomOptions, hydrateSelectedResources, hydrateLaterLines,
  hydrateOfferedOptionIds, frozenUnitPrices, storedCustomIdsByKey, adoptStoredCustomLines,
} from '../utils/bookingFormHydration';
import {
  ficheQuoteBody, stayDiscountFieldsOf, selectedOptionsPayload, customOptionsPayload, selectedResourcesPayload,
} from '../utils/ficheQuoteBody';
import { isBathrobeOption } from '../utils/optionTypedCount';
import { stayCompositionOf, draftsFromBlocks } from '../utils/stayComposition';
import {
  buildInitialGrid as buildInitialCardGrid,
  buildGridFromStored as buildCardGridFromStored,
  reconcileGrid as reconcileCardGrid,
  toWireOccurrences as toWireCardOccurrences,
  isDailyCard,
} from '../utils/cardOccurrences';
import { formatCurrency, displayDate } from '../utils/formatters';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import FocusKeeper from '../components/FocusKeeper';
import EmptyState from '../components/EmptyState';
import { useAuth } from '../hooks/useAuth';
import { ADMIN, userHasRole } from '../constants/roles';
import { optionLineKey, resourceLineKey } from '../utils/arrivalLineKey';
import {
  LOCKED_FICHE_BANNER, MID_STAY_EXTRAS_BANNER, UNLOCKED_FICHE_BANNER, UNLOCKED_NEW_FICHE_BANNER,
} from '../constants/reservationLock';
import { isQuotableStay, stayDatesMessage } from '../utils/stayDates';

const DEVIS_STATUS_OPTIONS = [
  { value: 'draft', label: 'Brouillon' },
  { value: 'sent', label: 'Envoyé' },
  { value: 'accepted', label: 'Accepté' },
];

function formatDate(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function shiftDate(dateStr, daysDelta) {
  if (!dateStr) return '';
  const date = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  date.setDate(date.getDate() + daysDelta);
  return formatDate(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseDate(dateStr) {
  if (!dateStr) return null;
  const date = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function diffDays(startDate, endDate) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return 0;
  return Math.round((end - start) / 86400000);
}

function addDays(dateStr, days) {
  const date = parseDate(dateStr);
  if (!date) return '';
  date.setDate(date.getDate() + days);
  return formatDate(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseCustomPrice(value) {
  if (value === '' || value === null || value === undefined) return '';
  return Number(value);
}

// specs/payments/payment-link-lifecycle.md rule 46 (audit R12-C1) — the devis is built from the stored stay, not the typed values;
// payment-schedule-and-cancellation §6 (audit R44-C-L2) — « Annuler le séjour » and « Supprimer » wait for the save too.
const SAVE_FIRST_REASON = "Enregistrer d'abord les modifications.";
// Pricing-components rule 101 (reading 2026-11-17, loop t14) — why a save-first action of the bar is disabled while the fiche re-reads.
const SAVE_BLOCKED_REASON = 'Fiche à relire.';
const COMPOSED_QUOTE_DELAY_MS = 300;
const STAY_PLACEMENT_ANCHOR_ID = 'stay-composition-placement';
const EMPTY_GROUPS = [];
// The scope of a line sold for the whole stay of a composed fiche (composed-stay-shared-options rule 3).
const STAY_SCOPE = 'stay';
// The property a composed fiche opens on until the server names its lead: the largest one (rule 22).
const largestProperty = (list) => list.reduce((best, p) => (Number(p.maxGuests || 0) > Number(best.maxGuests || 0) ? p : best), list[0]);
// specs/reservations/domain-privatization.md §4.3 — the save refusals of a composed stay, each shown on the field it names.
const STAY_COMPOSITION_REFUSALS = new Set(['OVER_CAPACITY', 'UNPLACED', 'OVER_PLACED', 'NONE_OCCUPIED']);
// Rule 101 — the sale is stored, the fiche could not read it back: it stays read-only until a retry succeeds.
const REREAD_FAILED_MESSAGE = 'Fiche non relue après la vente.';
// Loop t24 S24-3 — the live quote failed: the figures below are the older quote's, not this fiche's.
const QUOTE_FAILED_MESSAGE = 'Tarif non recalculé : les montants ci-dessous ne sont pas à jour.';
// The clean baseline of a prefilled devis: no form snapshot equals it (rule 51).
const PREFILLED_DEVIS_BASELINE = 'prefilled-devis';
// Thrown by a page load once a newer load of the page has started: it stops there, silently.
const STALE_LOAD = Symbol('stale-load');
const NO_ARRIVAL_LINES = {};
const NO_FROZEN_CUSTOM_IDS = [];

// specs/payments/reservation-refunds.md — an empty refund register: what a devis, a creation form or a
// reservation without any refund reads.
const EMPTY_REFUND_REGISTER = {
  refunds: [],
  refundableLines: [],
  refundTotals: { book: 0, withCash: 0 },
  collectedTtc: 0,
};


// Only the 404 of the fiche or quote being opened means « introuvable »; a 404 on a side lookup (the
// property of a new stay) is an ordinary load failure.
function markMissingLookup(err) {
  if (err && err.status === 404) err.missingLookup = true;
  throw err;
}
const withoutTypedAtTags = (lines) => (lines || []).map(({ typedAtParty, typedAtNights, ...line }) => line);
const withoutRowIds = (lines) => (lines || []).map(({ customOptionId, ...line }) => line);

export default function ReservationPage() {
  const { reservationId } = useParams();
  const { user: currentUser } = useAuth();
  const isAdmin = userHasRole(currentUser, ADMIN);
  // specs/tech/reservations-backend-mvc.md rule 13 — the date window is judged from the server's day once known.
  const windowToday = useServerToday() || localIsoToday();
  // Per-fiche unlock of a past reservation (specs/settings/settings-rationalization.md rule 17a): an admin
  // clicks « Déverrouiller cette fiche »; it lasts as long as this fiche is open and every write it
  // sends carries `unlockPast`. Leaving or reloading the fiche puts the lock back.
  const [pastUnlocked, setPastUnlocked] = useState(false);
  const unlockPayload = pastUnlocked ? { unlockPast: true } : {};
  const editingReservationId = reservationId ? Number(reservationId) : null;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { confirm, alert } = useAppDialogs();
  // Pure-info confirmations toast instead of modaling (specs/design-system/ds-components.md §3.2).
  const { showSuccess, showError, showWarning } = useToast();
  const from = getFromParam(searchParams);
  
  // Check if in devis mode
  const isDevisMode = searchParams.get('mode') === 'devis';
  const devisIdFromUrl = searchParams.get('devisId');
  const editingDevisId = isDevisMode && devisIdFromUrl ? Number(devisIdFromUrl) : null;
  const prefillDevis = isDevisMode && !editingDevisId ? location.state?.prefillDevis : null;
  // specs/options/welcome-pack-auto-options.md §3.2 rules 4-5 — the pack is applied to a booking being
  // created from scratch and to nothing else: a saved reservation or devis carries its own option
  // set (history), and a fiche prefilled from a devis carries the devis'. A blank DEVIS is a
  // creation like any other and gets the pack too: same channel, same rate, same promise
  // (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 5).
  const isBlankNewBooking = !editingReservationId && !editingDevisId && !prefillDevis;
  // specs/payments/deposit-blocks-the-dates.md rule 19 — a devis not saved yet is quoted as the devis its create stores.
  const newDevisQuoteMarker = isDevisMode && !editingDevisId ? { kind: 'devis' } : {};

  const theme = useTheme();
  const downSm = useMediaQuery(theme.breakpoints.down('sm'));
  const downMd = useMediaQuery(theme.breakpoints.down('md'));
  const downLg = useMediaQuery(theme.breakpoints.down('lg'));

  const [loading, setLoading] = useState(true);
  const [initError, setInitError] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [properties, setProperties] = useState([]);
  const [selectedProp, setSelectedProp] = useState('');
  const [selectedProperty, setSelectedProperty] = useState(null);
  const [reservations, setReservations] = useState([]);
  const [clients, setClients] = useState([]);
  const [clientSearch, setClientSearch] = useState('');
  const [createClientOpen, setCreateClientOpen] = useState(false);
  // Inline client display/edit (replaces the old dropdown). `selectedClient` is the source of truth
  // for the bold name; `clientSearchOpen` reveals the search to attach a DIFFERENT existing client;
  // `clientDialogMode` switches the shared ClientDialog between create and edit.
  const [selectedClient, setSelectedClient] = useState(null);
  // specs/clients/clients.md rule 13 — a client typed for a stay not saved yet: sent as `newClient` with the
  // first save, written with it, never before.
  const [pendingClient, setPendingClient] = useState(null);
  const [clientSearchOpen, setClientSearchOpen] = useState(false);
  const [clientDialogMode, setClientDialogMode] = useState('create');
  // specs/emails/email-automation.md §6.6 — opens EmailManualSendDialog from the action bar.
  const [emailSendOpen, setEmailSendOpen] = useState(false);
  // specs/payments/payment-schedule-and-cancellation.md §3.5 rule 21 — « Annuler le séjour » from the bar.
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  // specs/sas/mid-stay-notes.md §3.5 rule 17 — l'état vit ICI et non dans FinanceSection : la fenêtre
  // s'ouvre depuis deux endroits, la barre d'actions collante (point d'entrée principal) et le bloc
  // « Encaissements en séjour » plus bas dans la carte Finance.
  const [midStayNoteOpen, setMidStayNoteOpen] = useState(false);
  // specs/payments/reservation-refunds.md — the refund register is SERVER-OWNED: it never joins `form` (which is
  // the operator's editable draft), it is replaced wholesale by whatever the API returns.
  const [refundRegister, setRefundRegister] = useState(EMPTY_REFUND_REGISTER);
  // specs/plugins/plugins-phase-3b-neat.md rule 12 — what live plugins show on this stay, by plugin id
  // (Neat: the subscription under the insurance line). Server-shaped; a plugin replaces its own.
  const [pluginBlocks, setPluginBlocks] = useState({});
  // Bumped by a plugin banner that changed the reservation server-side: re-runs the page load.
  const [reloadToken, setReloadToken] = useState(0);
  // specs/pricing/pricing-components.md rule 27 — a re-read after a write of « Ventes du séjour » keeps the page on screen (no spinner, no lost
  // scroll, the admin unlock kept): the fiche is clean then, since the panel holds its writes while it is dirty.
  const quietReloadRef = useRef(false);
  // Rule 101 (reading 2026-11-16) — while that re-read is in flight the fiche is busy: fields read-only, « Enregistrer » spinning.
  // A note typed in that window was saved on a form older than the server's (the sold line dropped, or the note overwritten).
  const [rereading, setRereading] = useState(false);
  // Between the new logement showing in the select and its option list being applied, the extras take no input.
  const [switchingProperty, setSwitchingProperty] = useState(false);
  // A quiet re-read that failed keeps the page (the sale is already stored) but not the form: it stays read-only, with a retry,
  // until the fiche has read the server's version again.
  const [rereadFailed, setRereadFailed] = useState(false);
  // Rule 101 (reading 2026-11-17, loop t16 UI16-1) — a « Ventes du séjour » write on its way: its re-read follows, so what is typed
  // meanwhile would be wiped by it. The panel reports the write; the fiche holds until the re-read answers.
  const [panelWriting, setPanelWriting] = useState(false);
  // A save in flight, whichever caller started it (bar, leave dialog, note, ledger mark, devis actions): a second one is refused.
  const saveInFlightRef = useRef(false);
  // The figures on screen while a quiet re-read and its quote are on their way: the last quote, never a blank summary.
  // Display only — the clean baseline and the quote effects read `pricingQuote`.
  const [heldQuote, setHeldQuote] = useState(null);
  // Rule 31 — the sale detail the fiche read with the stay: the panel renders it without a second request.
  const [storedSaleDetail, setStoredSaleDetail] = useState(null);
  // The `updatedAt` this fiche was built on, sent back on save: the server refuses a save made on an
  // older version instead of reverting what an import, a mail or another tab wrote meanwhile.
  const loadedUpdatedAtRef = useRef(null);
  const initLoadSeqRef = useRef(0);
  // « Enregistrer quand même » : the one save that goes without the version, an explicit overwrite.
  const overwriteOnceRef = useRef(false);
  // specs/guest-app/guest-bath-session-move.md rule 8 — set while the save repeats after « Déplacer quand même ».
  const heatingMoveConfirmedRef = useRef(false);
  useEffect(() => {
    const versionedId = reservationId || editingDevisId;
    if (!versionedId) return undefined;
    const adoptOwnWrites = (event) => {
      loadedUpdatedAtRef.current = versionAfterOwnWrite(versionedId, loadedUpdatedAtRef.current, event.detail);
    };
    window.addEventListener(DATA_CHANGED_EVENT, adoptOwnWrites);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, adoptOwnWrites);
  }, [reservationId, editingDevisId]);
  const [restoring, setRestoring] = useState(false);
  const [settingAside, setSettingAside] = useState(false);
  const [confirmSetAside, setConfirmSetAside] = useState(false);
  // Where a cancelled fiche keeps its « Nouveau remboursement » button, outside the disabled fieldset.
  const [refundHost, setRefundHost] = useState(null);
  const setPluginBlock = useCallback((pluginId, block) => {
    setPluginBlocks((prev) => ({ ...prev, [pluginId]: block }));
  }, []);
  // specs/reservations/domain-privatization.md §4.3 — what a plugin that composes the stay keeps while the fiche is edited, by plugin
  // id (the privatization's properties and extra beds). The draft rides every quote and save as `stayComposition`; the server
  // owns what it means. `setPluginDraft` takes a value or an updater.
  const [pluginDrafts, setPluginDrafts] = useState({});
  const setPluginDraft = useCallback((pluginId, draft) => {
    setPluginDrafts((prev) => ({ ...prev, [pluginId]: typeof draft === 'function' ? draft(prev[pluginId]) : draft }));
  }, []);
  // specs/reservations/multi-property-stays.md rule 1 — what the operator chose in « Logement »: a composition of a plugin (`plugin`, `mode`) or a
  // property (`plugin: null`). `seq` tells the plugin's card a new choice was made; the address's `?composition=` is the choice of a link.
  const [compositionChoice, setCompositionChoice] = useState(null);
  const propertyChoices = useSlot('reservation.propertyChoices');
  // specs/sas/arrival-sas-rework.md rule 19 — icons plugins put in the page bar, each opening a dialog of its own (the stay's « Mon séjour » QR).
  const barActions = useSlot('reservation.barActions');
  const [barDialogKey, setBarDialogKey] = useState(null);
  // The last caution the composition wrote (an edited caution is never overwritten).
  const cautionAutoRef = useRef(null);
  const urlComposition = searchParams.get('composition');
  const compositionRequest = compositionChoice || (urlComposition ? { plugin: urlComposition, mode: 'privatization', seq: 'url' } : null);
  // A save the composition refused (OVER_CAPACITY, UNPLACED…): shown on the field it names, never only in a dialog.
  const [stayRefusal, setStayRefusal] = useState(null);
  useEffect(() => { setStayRefusal(null); }, [pluginDrafts]);
  // specs/reservations/terms-acceptance-record.md rules 21-22 — the CGV acceptance block, shaped by the server.
  const [cgvBlock, setCgvBlock] = useState(null);
  // specs/plugins/plugins-phase-3a-online-payment.md rule 18 — the payment buttons follow the server: null
  // while no payment provider is ready.
  const [onlinePayment, setOnlinePayment] = useState(null);
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);
  // Bumped after any server-side finance mutation the live quote depends on — un remboursement, une
  // note en séjour, le report du complément en fin de séjour — pour que l'effet de devis re-tourne et
  // que le « total de séjour » et le split des compléments suivent.
  const [refundsVersion, setRefundsVersion] = useState(0);
  const [newClient, setNewClient] = useState(EMPTY_CLIENT);
  const [propertyOptions, setPropertyOptions] = useState([]);
  // Server-computed option grouping for the fiche (specs/options/option-categories.md §4.2) — `{ ungrouped,
  // groups }`, already visibility-filtered and ordered. null until a property is loaded, and on
  // payloads that predate the feature: ExtrasSection then falls back to the flat list.
  const [propertyOptionGroups, setPropertyOptionGroups] = useState(null);
  const [availableResources, setAvailableResources] = useState([]);
  // specs/plugins/plugins-phase-3c-hourly-resources.md rule 18 — the resources this stay carries that the
  // catalogue now hides (sold by the hour, plugin off), drawn read-only beside the others.
  const [frozenResources, setFrozenResources] = useState([]);
  const [nightlyBreakdown, setNightlyBreakdown] = useState([]);
  const [pricingQuote, setPricingQuote] = useState(null);
  const pricingQuoteRef = useRef(null);
  // Loop t24 S24-3 (specs/plugins/plugins-phase-1-sdk.md rule 54 reading) — a live quote that fails: its reason with « Réessayer », the finance
  // figures dimmed as not up to date, until a quote lands. The failure is about the quote it failed over (`over`): any new quote — this
  // effect's, the save's, a reset — ends it. « Réessayer » (`quoteRetry`) keeps it while it asks; a request for an edited fiche drops it.
  const [quoteFailure, setQuoteFailure] = useState(null);
  // A live quote is on its way: what it answers (the note's live remainder, mid-stay-notes rule 22 reading of 2026-11-19) is not yet current.
  const [quotePending, setQuotePending] = useState(false);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const quoteRetryRef = useRef(0);
  // What the last resource-availability read was for: the effect that follows the dates does not ask again
  // for the answer the init just got, and a new property context forgets it (specs/tech/inte-performance.md rule 23).
  const availabilityKey = useRef('');
  const babyBedKey = useRef('');
  // Out-of-order answers (audit R22-C4, C6): only the latest question of each loader reaches the fiche.
  const beginResourcesRequest = useLatestRequest();
  const beginBabyBedRequest = useLatestRequest();
  const beginClientSearch = useLatestRequest();
  const beginOccupiedRequest = useLatestRequest();
  pricingQuoteRef.current = pricingQuote;
  if (pricingQuote && heldQuote) setHeldQuote(null);
  const shownQuote = pricingQuote || heldQuote;
  const [minNightsState, setMinNightsState] = useState({ breached: false, required: 0, nights: 0 });
  const [useCurrentPricing, setUseCurrentPricing] = useState(false);
  // specs/tourist-tax/tourist-tax-freeze-past-with-refresh.md — past reservations keep a FROZEN tourist tax; this
  // flag (set by the refresh button) forces a one-off live recompute until the reservation is reloaded.
  const [touristTaxRefreshRequested, setTouristTaxRefreshRequested] = useState(false);
  const [offeredOptionIds, setOfferedOptionIds] = useState(new Set());
  // specs/options/welcome-pack-auto-options.md rule 11 — options the operator took out of the pack's hands.
  // Unticking a pack line deletes it, tag included, so the tag alone cannot remember the refusal:
  // without this set the next context change (platform, dates, guests) would put the line back.
  const [welcomePackOptOut, setWelcomePackOptOut] = useState(() => new Set());
  // The key of a composed line names its property: a pack refused at one property stays offered at the other (multi-property-stays rule 17).
  const releaseFromWelcomePack = useCallback((optionId, propertyId) => {
    const key = packKey(optionId, propertyId != null ? propertyId : null);
    setWelcomePackOptOut((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  }, []);

  // §3.7 — cache of the current property's option defaults. Refreshed whenever `form.propertyId`
  // changes (incl. on edit-load), so `setOptionQuantity` can apply the offered flag when the
  // operator re-toggles an option ON. Map<optionId, { offered }>. Empty when no property or no
  // defaults exist (the GET fails soft → empty list). The state declaration is here (early
  // because `applyPropertyDefaultsAsync` below seeds it), but the useEffect that watches
  // `form.propertyId` lives further down — AFTER the `form` state is declared — to avoid a
  // TDZ crash in the minified prod bundle when accessing `form` before its useState ran.
  const [propertyOptionDefaults, setPropertyOptionDefaults] = useState([]);
  const propertyOptionDefaultsMap = useMemo(() => {
    const m = new Map();
    for (const d of propertyOptionDefaults) {
      m.set(Number(d.optionId), { offered: Boolean(d.offered) });
    }
    return m;
  }, [propertyOptionDefaults]);

  // §3.7 — apply per-property option defaults to a fresh form. Called from the new-reservation
  // init path AND from the property-change handler (both reset selectedOptions: []). NEVER called
  // from the edit path (the historical option set on a saved reservation must stay frozen —
  // rule 30). The function merges defaults into selectedOptions + offeredOptionIds; existing
  // entries are preserved (no duplicate, no override of operator picks).
  const applyPropertyDefaultsAsync = useCallback(async (propertyId, isCurrent = () => true) => {
    if (!propertyId) return;
    try {
      const defaults = await catalogueApi.getPropertyOptionDefaults(propertyId);
      if (!isCurrent()) return;
      const list = Array.isArray(defaults) ? defaults : [];
      // Cache the list so the toggle behaviour (setOptionQuantity) can consult it later when
      // the operator manually re-adds an option on an existing reservation.
      setPropertyOptionDefaults(list);
      if (list.length === 0) return;
      setForm((prev) => {
        const existing = new Set((prev.selectedOptions || []).map((so) => Number(so.optionId)));
        const toAdd = list
          .filter((d) => !existing.has(Number(d.optionId)))
          .map((d) => ({ optionId: Number(d.optionId), quantity: 1, totalPrice: 0, ...(d.countsAsBathrobe ? { countFollowsParty: 1 } : {}) }));
        if (toAdd.length === 0) return prev;
        return { ...prev, selectedOptions: [...(prev.selectedOptions || []), ...toAdd] };
      });
      setOfferedOptionIds((prev) => {
        const next = new Set(prev);
        for (const d of list) {
          if (d.offered) next.add(Number(d.optionId));
        }
        return next;
      });
    } catch (_) {
      // Soft fail — a defaults fetch must never block the reservation flow.
    }
  }, []);

  // The ONE way this page populates « what this logement offers »: catalogue options (with their
  // per-property price + card config), the server-computed category grouping, and the resources.
  // Every entry point goes through it — edit a reservation, edit a devis, create from the calendar
  // with dates, create blank (« Nouveau devis », Dashboard « + »), or switch the Logement select.
  // Before that, the blank path deliberately emptied the catalogue and no branch ever refilled it,
  // so a new devis showed a fiche with no option at all (specs/devis/devis-extras-parity-and-price-lock.md
  // §1 root cause 1). Returns the effective option list so callers can read an option's config
  // without re-fetching the catalogue.
  // `isCurrent` false once the load that asked is superseded: nothing is written (audit R33-C-L1).
  const loadPropertyContext = useCallback(async (propertyId, propertiesList = [], isCurrent = () => true) => {
    const numId = Number(propertyId);
    if (!numId) return { property: null, options: [] };
    // The fiche reads no pricing season: `view=stay` leaves them out (specs/tech/inte-performance.md rule 14).
    const propDetails = await catalogueApi.getProperty(numId, 'stay');
    if (!isCurrent()) return { property: null, options: [] };
    // `propDetails.options` is the property-scoped, priced, grouped list.
    const options = Array.isArray(propDetails?.options) ? propDetails.options : [];
    availabilityKey.current = '';
    babyBedKey.current = '';
    setSelectedProp(numId);
    setSelectedProperty(propDetails || propertiesList.find((p) => p.id === numId) || null);
    setPropertyOptions(options);
    setPropertyOptionGroups(expandOptionGroups(propDetails?.optionGroups, options) || null);
    if (Array.isArray(propDetails?.resources)) {
      setAvailableResources(propDetails.resources.map((r) => ({
        ...r,
        available: Number(r.available ?? r.quantity ?? 0),
      })));
    }
    return { property: propDetails, options };
  }, []);

  // specs/plugins/plugins-phase-3b-neat.md rule 22 — the options this stay carries that the catalogue now
  // hides (the insurance without Neat), drawn read-only beside the others. Returns the full list.
  const addFrozenOptions = useCallback((options, frozen) => {
    const extra = (frozen || []).filter((f) => !options.some((o) => Number(o.id) === Number(f.id)));
    if (extra.length === 0) return options;
    setPropertyOptions((prev) => [...prev, ...extra]);
    setPropertyOptionGroups((prev) => (prev ? { ...prev, ungrouped: [...(prev.ungrouped || []), ...extra] } : prev));
    return [...options, ...extra];
  }, []);

  // Validity state of the devis being edited, straight from the server (`validUntil` + `expired`).
  // Drives the action-bar chip and the price lock — the fiche decides nothing here.
  const [devisValidity, setDevisValidity] = useState({ validUntil: null, expired: false, extendable: false, converted: false });
  // specs/payments/payment-link-lifecycle.md rule 48 — the server's « Dates prises » marker of this devis or unpaid stay.
  const [datesTaken, setDatesTaken] = useState(null);

  const [babyBedAvailability, setBabyBedAvailability] = useState({ totalQuantity: 0, reserved: 0, available: null });
  const [existingReservationLocked, setExistingReservationLocked] = useState(false);
  // specs/sas/mid-stay-extras-on-locked-fiche.md rule 13 — the lock as the server decided it: whether the
  // fiche is locked, whether its extras are still editable, and the floor of each line sold at arrival.
  const [editLock, setEditLock] = useState(null);
  // specs/pricing/pricing-components.md rule 108 — the server's `refundedLoweredLines`, by line key.
  const [refundedLoweredKeys, setRefundedLoweredKeys] = useState(() => new Set());
  const [isIcalImportedBlankPrice, setIsIcalImportedBlankPrice] = useState(false);
  const [isIcalSource, setIsIcalSource] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [initialSnapshot, setInitialSnapshot] = useState(null);
  // The form exactly as loaded (before any quote or edit): the clean baseline of an existing record starts here.
  const [loadedSnapshot, setLoadedSnapshot] = useState(null);
  const [miniCalendarStart, setMiniCalendarStart] = useState(formatDate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()));
  const [miniSelectionAnchor, setMiniSelectionAnchor] = useState('');
  // specs/reservations/manual-price-on-placement-change.md — the review the live quote returns when a move changed the tariff behind a manual
  // price; the placement that price was decided against (rule 4); the last placement no review questioned, and the fiche as it was
  // there, which « Annuler le changement » puts back (rule 13).
  const [manualPriceReview, setManualPriceReview] = useState(null);
  const customPriceReferenceRef = useRef(null);
  const settledPlacementRef = useRef(null);
  const preMoveSnapshotRef = useRef(null);
  const [occupiedDates, setOccupiedDates] = useState([]);
  const [excludeReservationIdForDevis, setExcludeReservationIdForDevis] = useState(null);
  const miniCenteredOnceRef = useRef(false);
  const manualDateInputChangeRef = useRef(false);
  const arrivalEditRangeRef = useRef(null);
  const miniStripDateChangeRef = useRef(false);
  const initialPricingContextRef = useRef({ propertyId: null, startDate: '', endDate: '' });
  // The arrival a new fiche opened with but no departure (a new devis, a lone `?startDate=`): rule 24 completes it once the fiche is loaded.
  const arrivalToCompleteRef = useRef('');
  const frozenOptionUnitByQuantityRef = useRef({});
  // Rule 94 reading (loop t16 VS16-1) — the `customKey`s of the free lines typed on this fiche that a save has already stored. A typed line
  // is sent `newLine` until then; once stored it is not new any more, even though the form, kept open, never learnt its row id.
  const savedCustomKeysRef = useRef(new Set());
  const frozenResourceUnitByQuantityRef = useRef({});
  const pricingQuoteRequestRef = useRef(0);
  // Leaving the page drops the quote in flight and the one waiting its quiet moment (an answer landing after the page is gone has nothing to apply it to).
  useEffect(() => () => { pricingQuoteRequestRef.current += 1; }, []);
  // The catalogue lines the live quote was asked with: what `applyQuoteToBaseline` reads to pair that quote's answer with the form. No
  // quote body is ever kept to be sent again (rule 94 reading, loop t17 UI17-1): every request builds its own at call time.
  const lastQuoteAskedLinesRef = useRef(null);
  // specs/payments/reservation-payment-ledger.md rule 7 — the STORED ledger (GET), outside the form so that
  // re-reading it never makes the fiche « modified ».
  const [storedLedger, setStoredLedger] = useState(null);
  const [storedHeadline, setStoredHeadline] = useState(null);
  const [storedSummary, setStoredSummary] = useState(null);
  // specs/payments/disable-deposit-per-reservation.md rule 13 — why « Sans acompte » is locked, as the GET last said.
  const [storedDepositDisabledLockedReason, setStoredDepositDisabledLockedReason] = useState(null);
  // specs/payments/quote-full-or-installments.md rule 2 — the server says whether the establishment asks any acompte.
  const [generalDepositOff, setGeneralDepositOff] = useState(false);
  // guest-app rule 113 a — the notes paid online the fiche neither adjusts nor puts back, served by the GET.
  const [midStayNoteLocks, setMidStayNoteLocks] = useState({});
  const [storedTaxInComplementLockedReason, setStoredTaxInComplementLockedReason] = useState(null);
  // The live quote reads the stored payments afresh; the GET answers until it arrives.
  const taxInComplementLockedReason = shownQuote && shownQuote.touristTaxInComplementLockedReason !== undefined
    ? shownQuote.touristTaxInComplementLockedReason : storedTaxInComplementLockedReason;
  // specs/payments/payment-link-lifecycle.md rule 46 — null while « Transformer en devis » can be tried.
  const [convertToDevisLockedReason, setConvertToDevisLockedReason] = useState(null);
  // specs/payments/direct-installments.md — the plan of a direct reservation, as the server last sent it.
  const [installmentPlan, setInstallmentPlan] = useState(null);
  // specs/payments/reservation-payment-ledger.md rule 23 — the ledger edit the next save carries for the history.
  const ledgerEditMarkerRef = useRef(null);

  const [form, setForm] = useState({
    clientId: null, adults: 1, children: 0, teens: 0, babies: 0, platform: 'direct',
    status: 'draft',
    // Human-readable reservation number (specs/reservations/reservation-number-and-search.md). Generated server-side
    // on first save; editable (overridable). '' for a new reservation until the first save returns it.
    reservationNumber: '',
    bookingConflictAt: null, // online-payment date conflict (specs/site/public-online-payment.md §6)
    // specs/payments/payment-schedule-and-cancellation.md §3.5 — set once the stay was cancelled for
    // non-payment. The fiche then opens read-only: the dates are back on sale and the amounts are
    // history the accounting still reads.
    cancelledAt: null,
    // specs/planning/calendar-property-parity.md rule 22 — a duplicate set aside opens read-only, naming the stay it
    // duplicates; an admin can put it back.
    kind: 'reservation', supersededByReservationId: null, supersededByReservationNumber: null,
    singleBeds: '', doubleBeds: '', babyBeds: '',
    extraGuestSurchargeOffered: false,
    totalPrice: 0, touristTaxRate: 0, touristTaxTotal: 0, discountPercent: 0, discountTarget: 'nights', stayDiscountMode: 'percent', stayDiscountValue: '', stayDiscountLabel: '', finalPrice: 0, customPrice: '',
    depositAmount: 0, depositDueDate: '', balanceAmount: 0, balanceDueDate: '',
    // Manual deposit override (specs/payments/editable-deposit-amount.md). '' = automatic (percentage);
    // a number freezes the deposit and lets the solde absorb tariff changes.
    depositAmountOverride: '',
    // Operator-set complement amounts (specs/sas/adjustable-complement-amounts.md §3.1). '' = automatic;
    // a number freezes the bucket at what was announced to the guest.
    complementAmountOverride: '',
    endOfStayComplementAmountOverride: '',
    endOfStayComplementAmountAuto: 0,
    complementAdjustment: null,
    depositDisabled: false, // per-reservation opt-out (specs/payments/disable-deposit-per-reservation.md)
    cautionAmount: 0, cautionReceived: false, cautionReceivedDate: '', cautionReturned: false, cautionReturnedDate: '',
    notes: '', selectedOptions: [], customOptions: [], selectedResources: [], laterOptions: [], laterResources: [], checkInTime: '15:00', checkOutTime: '10:00',
    // Desired breakfast time (specs/options/breakfast-time.md); '' = use the breakfast option's default.
    breakfastTime: '',
    startDate: '', endDate: '', propertyId: null,
    // Per-item routing to Complément (spec force-item-to-complement.md). The flag is binary:
    // ON = the tourist tax lives 100 % in the Complément entry; OFF = it follows the auto
    // deposit/balance split. Per-line `inComplement` lives inside each selected* entry.
    touristTaxInComplement: false,
    // List of optionIds (auto-options only: early check-in / late check-out / ...) the user
    // wants routed to Complément. Auto-options aren't in `selectedOptions` (the engine derives
    // them from `option.autoEnabled`), so they need this parallel channel.
    autoOptionsInComplement: [],
    // specs/platforms/platform-commission-line.md — operator-entered platform commission (€), '' = none. Drives
    // the « total séjour − commission = net perçu » block on the fiche (platform reservations only).
    platformCommissionAmount: '',
    // specs/platforms/platform-per-echeance-commission.md — commission on the acompte (platform only), '' = none.
    acompteCommissionAmount: '',
    // specs/platforms/platform-payment-entry.md — brut (pins the total séjour) + virement (reconciliation), '' = unset.
    platformGrossAmount: '',
    platformPayoutAmount: '',
    // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 2 — '' means « the brut carries no
    // tourist tax », which is what every reservation stored before this feature says. Never 0.
    platformTouristTaxAmount: '',
    platformOptionsAmount: '',
  });

  // §3.7 — keep the defaults cache in sync with the form's current property. This covers the
  // EDIT-existing-reservation path: we don't auto-merge defaults on edit (rule 30), but the
  // cache must be populated so that when the operator manually toggles an option back on, the
  // setOptionQuantity logic can apply the offered flag per the property's contract.
  // **Declared AFTER `form`** to avoid a TDZ crash in the minified prod bundle that fired on
  // the first render before the `form` useState had initialised.
  useEffect(() => {
    const propId = Number(form.propertyId);
    if (!propId) {
      setPropertyOptionDefaults([]);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await catalogueApi.getPropertyOptionDefaults(propId);
        if (!cancelled) setPropertyOptionDefaults(Array.isArray(data) ? data : []);
      } catch (_) {
        if (!cancelled) setPropertyOptionDefaults([]);
      }
    })();
    return () => { cancelled = true; };
  }, [form.propertyId]);

  // specs/sas/force-extras-complement-on-platform.md §3 rule 4: non-direct platforms route every
  // extras line to the Complément. Used below to project the pricing engine's preview before
  // the server enforces the same rule on save — see the `quoteInput` useMemo.
  // Dynamic platform list (built-ins ∪ DB platforms, incl. iCal-added). specs/platforms/ical-platforms-in-dropdowns.md.
  const platforms = usePlatforms();
  // Guard against an out-of-range <Select> value: a just-saved reservation whose platform isn't
  // (yet) in the list still renders its own value.
  const platformOptions = form.platform && !platforms.includes(form.platform)
    ? [...platforms, form.platform]
    : platforms;
  // specs/plugins/plugins-phase-p-productisation.md rule 45 — whether the stay is a platform SALE is the
  // server's answer (a channel « Compté comme vente directe » is not one); before its first quote
  // comes back, any named channel reads as a platform so the panels do not flicker.
  const isPlatformReservation = shownQuote
    ? Boolean(shownQuote.platformSale)
    : Boolean(form.platform) && String(form.platform).toLowerCase() !== 'direct';
  // A cancelled stay is read-only (specs/payments/payment-schedule-and-cancellation.md §3.5 rule 25): the
  // server refuses every write on it, so the fiche must not offer any.
  const isCancelledReservation = Boolean(form.cancelledAt);
  const isSupersededReservation = form.kind === 'superseded';
  // A cancelled stay and a duplicate set aside are history: the fiche only shows them (the server answers 409).
  const isClosedFiche = isCancelledReservation || isSupersededReservation;
  // Rule 101 — a closed fiche and a fiche being re-read after a sale take no input. The fieldset disables the native
  // fields; an MUI Select is a div, so the sections read this flag for their selects too.
  // Rule 101 (reading 2026-11-17, loop t14 UI14-1) — the one flag every save, and every bar action that saves first, reads:
  // the save refuses while it is set, so those actions are disabled rather than doing nothing.
  // Rule 101 (reading 2026-11-17, loop t16 UI16-1) — ONE state « this fiche is not the server's, or is being written »: the re-read
  // in flight or failed, a panel write before its re-read, a save in flight, a logement switch. Every write path reads it: the
  // fieldset (disabled + inert), the bar and its overflow menu, the pricing summary's toggles, the leave dialog and the save itself.
  const saveBlocked = rereading || rereadFailed || switchingProperty || panelWriting || saving;
  const formReadOnly = isClosedFiche || saveBlocked;
  // `typedAtParty` / `typedAtNights` only say what a number was typed against during this edit: they
  // are not a change of their own (specs/options/non-card-option-served-persons.md rule 23). A client typed for a stay not
  // saved yet lives outside the form and is an edit too (specs/design-system/ui-review-2026-10-19-operations.md rule 40, R24-1).
  const stayComposition = stayCompositionOf(pluginDrafts);
  // The composition the fiche shows its stay by: the plugin's draft, or the server's quote of a stored one.
  const stayComposed = Boolean(stayComposition || (pricingQuote || heldQuote)?.composition);
  // The plugin's detail of the quote: its option groups, one per property included, the largest first — the first is the server's lead (rule 22).
  const composedDetail = (pricingQuote || heldQuote)?.composition || null;
  const composedGroups = stayComposed && composedDetail && Array.isArray(composedDetail.optionGroups) ? composedDetail.optionGroups : EMPTY_GROUPS;
  const composedLeadId = composedGroups.length ? Number(composedGroups[0].propertyId) : null;
  // composed-stay-shared-options rules 3-8 — the stay-wide catalogue the quote answers, already priced: the « Options du séjour » card renders it as it comes.
  const composedStayCatalogue = stayComposed ? (pricingQuote || heldQuote)?.composedStayOptions || null : null;
  const composedGroupsKey = composedGroups.map((g) => g.propertyId).join(',');
  const composedDefaultOf = (propertyId, optionId) => {
    const group = composedGroups.find((g) => Number(g.propertyId) === Number(propertyId));
    const found = group && (group.defaults || []).find((d) => Number(d.optionId) === Number(optionId));
    return found ? { offered: Boolean(found.offered) } : null;
  };
  const formSnapshot = useMemo(() => JSON.stringify({
    selectedProp: selectedProp ? Number(selectedProp) : null,
    // A free line's row id is its identity, never an edit: the save that keeps the fiche open hands the form the ids it wrote (VS16-2).
    form: { ...form, selectedOptions: withoutTypedAtTags(form.selectedOptions), customOptions: withoutRowIds(form.customOptions) },
    pendingClient,
    pluginDrafts,
  }), [selectedProp, form, pendingClient, pluginDrafts]);
  // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-12 — the freeze is the SERVER's
  // decision (has the instalment carrying the tax been collected? has the line been declared?), so the
  // page no longer derives it from the dates. It only ever asks for the opposite, through
  // « Recalculer la taxe de séjour », and reads back what the engine did in `quote.touristTaxFrozen`.
  const refreshTouristTax = touristTaxRefreshRequested;
  const isTouristTaxFrozen = Boolean(shownQuote?.touristTaxFrozen);
  // Reset the manual refresh when switching to another reservation (the frozen value is re-loaded).
  useEffect(() => { setTouristTaxRefreshRequested(false); }, [editingReservationId]);

  const pricingQuoteSignature = useMemo(() => JSON.stringify({
    propertyId: selectedProp ? Number(selectedProp) : null,
    refreshTouristTax,
    stayComposition,
    startDate: form.startDate,
    endDate: form.endDate,
    checkInTime: form.checkInTime,
    checkOutTime: form.checkOutTime,
    adults: Number(form.adults || 0),
    children: Number(form.children || 0),
    teens: Number(form.teens || 0),
    // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 16 — a baby is not a paying guest, but it
    // IS an occupant, and the tourist tax divides the night by the occupants. Missing here, the live
    // preview divided by one head too few and announced a tax the save then contradicted.
    babies: Number(form.babies || 0),
    // specs/options/baby-bed-supplement.md — the cot count is a PRICING input (5 € per cot for the stay), so
    // the live quote must re-fire on it like it does on the guest counts.
    babyBeds: Number(form.babyBeds || 0),
    extraGuestSurchargeOffered: Boolean(form.extraGuestSurchargeOffered),
    discountPercent: Number(form.discountPercent || 0),
    discountTarget: form.discountTarget,
    stayDiscountMode: form.stayDiscountMode,
    stayDiscountValue: form.stayDiscountValue,
    stayDiscountLabel: form.stayDiscountLabel,
    customPrice: form.customPrice === '' ? '' : Number(form.customPrice),
    // specs/platforms/platform-commission-line.md — recompute when the platform commission changes (it drives the
    // « net perçu » line + the solde).
    platformCommissionAmount: form.platformCommissionAmount === '' ? '' : Number(form.platformCommissionAmount),
    acompteCommissionAmount: form.acompteCommissionAmount === '' ? '' : Number(form.acompteCommissionAmount),
    // specs/platforms/platform-payment-entry.md — the brut pins the total séjour (recompute when it changes).
    platformGrossAmount: form.platformGrossAmount === '' ? '' : Number(form.platformGrossAmount),
    platformTouristTaxAmount: form.platformTouristTaxAmount === '' ? '' : Number(form.platformTouristTaxAmount),
    platformOptionsAmount: form.platformOptionsAmount === '' ? '' : Number(form.platformOptionsAmount),
    depositPaid: Boolean(form.depositPaid),
    balancePaid: Boolean(form.balancePaid),
    complementPaid: Boolean(form.complementPaid),
    depositAmount: form.depositPaid ? Number(form.depositAmount || 0) : null,
    balanceAmount: form.depositPaid && form.balancePaid ? Number(form.balanceAmount || 0) : null,
    complementAmount: form.complementPaid ? Number(form.complementAmount || 0) : null,
    // Manual deposit override (specs/payments/editable-deposit-amount.md): '' → null = automatic.
    depositAmountOverride: form.depositAmountOverride === '' ? null : Number(form.depositAmountOverride),
    // specs/sas/adjustable-complement-amounts.md §3.2 — the operator's complement rides every quote and
    // every save, so the preview, the fiche total and the stored amount can never disagree.
    complementAmountOverride: form.complementAmountOverride === '' ? null : Number(form.complementAmountOverride),
    depositDisabled: Boolean(form.depositDisabled),
    // specs/sas/force-extras-complement-on-platform.md §3 rule 4: on non-direct platforms, every
    // extras line is routed to the Complément server-side at save. We mirror that bit here
    // so the live preview shows the correct totals immediately, without mutating form state
    // (operators keep their toggles intact if they switch back to direct mid-edit). The server
    // re-applies the same forcing in reservationsModel.replace{Options,CustomOptions,Resources}
    // so the wire payload doesn't have to be sanitized here.
    selectedOptions: (form.selectedOptions || [])
      // Exclude only options the pricing engine derives ITSELF (early/late check-in/out, i.e.
      // `autoEnabled = 1`). Options that merely carry `autoOptionType` for the undeletability
      // marker (linen options, since 2026-06-02) ARE part of the manual selection and must
      // round-trip to the server.
      .filter((item) => Number(propertyOptions.find((o) => o.id === Number(item.optionId))?.autoEnabled || 0) !== 1)
      .map((item) => {
        const line = { optionId: Number(item.optionId), quantity: Number(item.quantity || 0), inComplement: item.inComplement == null ? null : (item.inComplement ? 1 : 0) };
        // specs/reservations/multi-property-stays.md rule 15 — a line of a composed stay names the property it is sold on.
        if (item.propertyId != null) {
          line.propertyId = Number(item.propertyId);
          if (item.offered != null) line.offered = Boolean(item.offered);
        }
        // composed-stay-shared-options rule 3 — an article bought for the whole stay is one line, naming no property.
        if (item.stayWide) {
          line.stayWide = true;
          if (item.offered != null) line.offered = Boolean(item.offered);
        }
        // Include the checked occurrences so the live preview re-fetches when the selection changes.
        if (Array.isArray(item.cardOccurrences)) line.cardOccurrences = toWireCardOccurrences(item.cardOccurrences);
        // …and how many covers they serve (specs/options/card-option-served-persons.md §3.2 rule 9).
        if (item.cardPersons != null) line.cardPersons = Number(item.cardPersons);
        if (item.cardNights != null) line.cardNights = Number(item.cardNights);
        if (item.countFollowsParty != null) line.countFollowsParty = Number(item.countFollowsParty) === 1 ? 1 : 0;
        if (item.stayCount != null) line.stayCount = Number(item.stayCount);
        if (item.typedAtParty != null) line.typedAtParty = item.typedAtParty;
        if (item.typedAtNights != null) line.typedAtNights = item.typedAtNights;
        return line;
      })
      .sort((a, b) => a.optionId - b.optionId || Number(a.propertyId || 0) - Number(b.propertyId || 0) || Number(Boolean(a.stayWide)) - Number(Boolean(b.stayWide)))
      // The later lines of an article (rule 85) ride as they are, each naming its own stored line.
      .concat(form.laterOptions || []),
    customOptions: (form.customOptions || [])
      .map((line, index) => ({
        customKey: String(line.customKey || `custom_${index + 1}`),
        description: String(line.description || '').trim(),
        amount: Number(line.amount || 0),
        offered: Boolean(line.offered),
        inComplement: line.inComplement == null ? null : (line.inComplement ? 1 : 0),
      }))
      .filter((line) => line.description && Number(line.amount || 0) > 0)
      .sort((a, b) => a.customKey.localeCompare(b.customKey)),
    selectedResources: (form.selectedResources || [])
      .map((item) => ({ resourceId: Number(item.resourceId), quantity: Number(item.quantity || 0), offered: Boolean(item.offered), inComplement: item.inComplement == null ? null : (item.inComplement ? 1 : 0), sessions: Array.isArray(item.sessions) ? item.sessions : [] }))
      .sort((a, b) => a.resourceId - b.resourceId)
      .concat(form.laterResources || []),
    offeredOptionIds: Array.from(offeredOptionIds).map(Number).sort((a, b) => a - b),
    platform: form.platform,
    touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
    // The explicit operator set only — on a platform sale the engine routes every auto-option to
    // Complément by itself, exactly as on save.
    autoOptionsInComplement: [...(form.autoOptionsInComplement || [])].map(Number).sort((a, b) => a - b),
    // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md — `refreshTouristTax` MUST be a dependency:
    // « Recalculer » flips it (via `touristTaxRefreshRequested`), and without it here the memo
    // stays stale, the live-preview effect never re-fires, and the tax only recomputes after a save.
  }), [selectedProp, form.startDate, form.endDate, form.checkInTime, form.checkOutTime, form.adults, form.children, form.teens, form.babies, form.babyBeds, form.extraGuestSurchargeOffered, form.discountPercent, form.discountTarget, form.stayDiscountMode, form.stayDiscountValue, form.stayDiscountLabel, form.customPrice, form.depositPaid, form.balancePaid, form.depositAmount, form.balanceAmount, form.depositAmountOverride, form.complementAmountOverride, form.selectedOptions, form.laterOptions, form.laterResources, form.customOptions, form.selectedResources, propertyOptions, offeredOptionIds, form.platform, form.depositDisabled, form.touristTaxInComplement, form.autoOptionsInComplement, form.platformCommissionAmount, form.acompteCommissionAmount, form.platformGrossAmount, form.platformOptionsAmount, form.platformTouristTaxAmount, refreshTouristTax, pluginDrafts]);
  // The clean baseline of the unsaved-changes guard, derived in the render that needs it — never in an effect,
  // which would leave a render comparing the quoted form with no baseline (a flash of « modified »).
  // For an existing record it is the form AS LOADED, with what the quote writes into it once the quote is
  // there (the server recalc reshapes the loaded form once on mount: offered flags, derived amounts); never
  // the live form, so whatever the operator typed meanwhile stays an edit. New records snapshot at once.
  // Once the quote is in it is frozen into `initialSnapshot`; a save or a payment mark moves it from there.
  // A quiet re-read (rule 101) is a load too: its baseline is the form it applies, not the one it replaces.
  const formSettling = loading || rereading;
  if (!formSettling && loadedSnapshot === null) setLoadedSnapshot(formSnapshot);
  let cleanBaseline = initialSnapshot;
  // Rule 40 — a blank new fiche: the logement's defaults, the welcome pack and the quote land on their own and none is an
  // edit, so the baseline follows the form until the operator's first gesture, which freezes what stood before it.
  const baselineFollowsForm = isBlankNewBooking && cleanBaseline === null && !loading;
  if (baselineFollowsForm) cleanBaseline = formSnapshot;
  else if (cleanBaseline === null && !formSettling) {
    const isExistingRecord = Boolean(editingReservationId || editingDevisId);
    // Rule 51 (R25-C2) — a devis prefilled by « Créer un devis » holds a draft saved nowhere: an edit until its first save.
    if (prefillDevis) cleanBaseline = PREFILLED_DEVIS_BASELINE;
    else cleanBaseline = loadedSnapshot !== null ? loadedSnapshot : formSnapshot;
    if (isExistingRecord && pricingQuote) {
      try {
        const loaded = JSON.parse(cleanBaseline);
        const preserveBlankPrice = isIcalImportedBlankPrice && loaded.form.customPrice === '' && loaded.form.totalPrice === '';
        cleanBaseline = JSON.stringify({ ...loaded, form: applyQuoteToBaseline(loaded.form, pricingQuote, lastQuoteAskedLinesRef.current, { preserveBlankPrice }) });
      } catch { /* the loaded form stands */ }
    }
    if (!isExistingRecord || pricingQuote) setInitialSnapshot(cleanBaseline);
  }
  const isDirty = cleanBaseline !== null && formSnapshot !== cleanBaseline;
  const formSnapshotRef = useRef(formSnapshot);
  formSnapshotRef.current = formSnapshot;
  useEffect(() => {
    if (!baselineFollowsForm) return undefined;
    const freeze = () => setInitialSnapshot(formSnapshotRef.current);
    const gestures = ['pointerdown', 'keydown', 'input', 'change', 'click'];
    gestures.forEach((gesture) => document.addEventListener(gesture, freeze, true));
    return () => gestures.forEach((gesture) => document.removeEventListener(gesture, freeze, true));
  }, [baselineFollowsForm]);
  // Review of #727 (H2) — a mark re-reads what the server wrote, then the quote re-prices the form on
  // that state: neither is an edit. A fiche that was clean takes its baseline again once that quote has
  // landed.
  const isDirtyRef = useRef(false);
  isDirtyRef.current = isDirty;
  const resnapshotAfterQuoteRef = useRef(null);
  useEffect(() => {
    if (!resnapshotAfterQuoteRef.current || !pricingQuote) return;
    if (pricingQuote === resnapshotAfterQuoteRef.current.quote) return;
    resnapshotAfterQuoteRef.current = null;
    // The baseline takes what the quote wrote into the form, and nothing else: whatever the operator typed
    // while the quote was on its way (a note, a count) stays an edit, so Enregistrer lights up.
    const askedLines = lastQuoteAskedLinesRef.current;
    setInitialSnapshot((prevSnapshot) => {
      // Not frozen yet: the baseline is still derived from the loaded form and the quote, which is right.
      if (!prevSnapshot) return prevSnapshot;
      try {
        const snap = JSON.parse(prevSnapshot);
        return JSON.stringify({ ...snap, form: applyQuoteToBaseline(snap.form, pricingQuote, askedLines, { preserveBlankPrice: false }) });
      } catch { return prevSnapshot; }
    });
  }, [pricingQuote, formSnapshot]);
  const miniVisibleDays = downSm ? 5 : downMd ? 6 : downLg ? 7 : 8;
  // A saved booking keeps the prices it was sold at as long as its placement doesn't move. For a devis
  // that promise has an end date: while the quote is valid its prices are frozen exactly like a
  // reservation's, once expired everything re-prices (specs/devis/devis-extras-parity-and-price-lock.md §3
  // rules 13-14). The server applies the same rule on save — this only keeps the preview honest.
  const isExistingReservationPricingLocked = Boolean(
    (editingReservationId || (editingDevisId && !devisValidity.expired))
      && initialPricingContextRef.current.startDate
      && Number(selectedProp) === Number(initialPricingContextRef.current.propertyId)
      && form.startDate === initialPricingContextRef.current.startDate
      && form.endDate === initialPricingContextRef.current.endDate
  );
  const shouldLockExistingPricing = isExistingReservationPricingLocked && !useCurrentPricing;

  const centerMiniCalendarOnRange = (startDate, endDate) => {
    if (!startDate) return;
    const nights = Math.max(1, diffDays(startDate, endDate || addDays(startDate, 1)));
    const centerDate = addDays(startDate, Math.floor((nights - 1) / 2));
    const newStart = addDays(centerDate, -Math.floor(miniVisibleDays / 2));
    if (newStart) setMiniCalendarStart(newStart);
  };

  // specs/reservations/multi-property-stays.md rules 24-26 — the properties whose minimum stay counts: the fiche's property; in multi the chosen ones; in a
  // privatization every property of the establishment. The minimum itself is the server's.
  const minNightsPropertyIds = () => {
    if (!stayComposition) return selectedProp ? [Number(selectedProp)] : [];
    if (stayComposition.mode === 'multi') return (stayComposition.properties || []).filter((row) => row.occupied).map((row) => Number(row.propertyId));
    return properties.map((p) => Number(p.id));
  };
  const { note: departureNote, proposeDeparture, clearNote: clearDepartureNote } = useDepartureFromMinNights({
    form,
    setDeparture: (endDate) => setForm((prev) => ({ ...prev, endDate })),
    propertyIds: minNightsPropertyIds(),
  });

  // Composed-stay-solo-parity rule 12 — a composed stay's default times are the server's (the latest check-in, the earliest check-out of its properties), else the property's.
  const quotedDefaults = stayComposed ? (pricingQuote || heldQuote) : null;
  const stayDefaultCheckIn = (quotedDefaults && quotedDefaults.defaultCheckIn) || selectedProperty?.defaultCheckIn || '15:00';
  const stayDefaultCheckOut = (quotedDefaults && quotedDefaults.defaultCheckOut) || selectedProperty?.defaultCheckOut || '10:00';

  const handleMiniDateClick = (dateStr) => {
    if (isReservationLocked || formReadOnly) return;
    miniStripDateChangeRef.current = true;

    const defaultCheckIn = stayDefaultCheckIn;
    const defaultCheckOut = stayDefaultCheckOut;

    if (!miniSelectionAnchor || miniSelectionAnchor === dateStr) {
      setMiniSelectionAnchor(dateStr);
      updateForm({
        startDate: dateStr,
        endDate: addDays(dateStr, 1),
        checkInTime: defaultCheckIn,
        checkOutTime: defaultCheckOut,
      });
      clearDepartureNote();
      proposeDeparture(dateStr);
      return;
    }

    if (dateStr < miniSelectionAnchor) {
      setMiniSelectionAnchor(dateStr);
      updateForm({
        startDate: dateStr,
        endDate: addDays(dateStr, 1),
        checkInTime: defaultCheckIn,
        checkOutTime: defaultCheckOut,
      });
      clearDepartureNote();
      proposeDeparture(dateStr);
      return;
    }

    updateForm({
      startDate: miniSelectionAnchor,
      endDate: dateStr,
      checkInTime: defaultCheckIn,
      checkOutTime: defaultCheckOut,
    });
    setMiniSelectionAnchor('');
  };

  const endArrivalEdit = () => { arrivalEditRangeRef.current = null; };

  const handleManualDateInputChange = (changes) => {
    manualDateInputChangeRef.current = true;
    // specs/reservations/multi-property-stays.md rule 35 — an arrival picked on or after the departure carries the stay along: same number of nights.
    // The nights come from the range the fiche had when the arrival started being edited: a native date input fires a change per typed segment.
    if (changes.startDate && !arrivalEditRangeRef.current && form.startDate && form.endDate) {
      arrivalEditRangeRef.current = { nights: Math.max(1, diffDays(form.startDate, form.endDate)), endDate: form.endDate };
    }
    // The carry is judged against the departure the fiche had when the edit began, so an intermediate value later than it is undone by an earlier final one.
    const range = arrivalEditRangeRef.current;
    let carriedDeparture = {};
    if (changes.startDate && range) {
      carriedDeparture = { endDate: changes.startDate >= range.endDate ? addDays(changes.startDate, range.nights) : range.endDate };
    }
    if (changes.endDate) arrivalEditRangeRef.current = null;
    updateForm({
      ...changes,
      ...carriedDeparture,
      checkInTime: stayDefaultCheckIn,
      checkOutTime: stayDefaultCheckOut,
    });
    clearDepartureNote();
    if (changes.startDate) proposeDeparture(changes.startDate);
  };

  useEffect(() => {
    miniCenteredOnceRef.current = false;
    manualDateInputChangeRef.current = false;
    miniStripDateChangeRef.current = false;
    setMiniSelectionAnchor('');
  }, [selectedProp]);

  useEffect(() => {
    if (!form.startDate) return;

    if (!miniCenteredOnceRef.current) {
      centerMiniCalendarOnRange(form.startDate, form.endDate);
      miniCenteredOnceRef.current = true;
      return;
    }

    // Do not recenter when dates come from mini strip clicks.
    if (miniStripDateChangeRef.current) {
      miniStripDateChangeRef.current = false;
      return;
    }

    // Recenter only when user changed date manually through date inputs.
    if (manualDateInputChangeRef.current) {
      manualDateInputChangeRef.current = false;
      centerMiniCalendarOnRange(form.startDate, form.endDate);
    }
  }, [form.startDate, form.endDate, miniVisibleDays]);

  useEffect(() => {
    if (!miniSelectionAnchor) return;
    if (form.startDate !== miniSelectionAnchor) setMiniSelectionAnchor('');
  }, [form.startDate, miniSelectionAnchor]);

  // Thin wrapper over the pure helper (src/utils/applyQuoteToForm.js). Kept as a useCallback so
  // setForm closures don't re-create the dependency on every render.
  const applyQuoteToForm = useCallback(
    (prev, quote, preserveBlankPrice = false) => applyQuoteToFormPure(prev, quote, { preserveBlankPrice }),
    [],
  );

  const applyQuoteMinNights = useCallback((quote) => {
    setMinNightsState({
      breached: Boolean(quote?.minNightsBreached),
      required: Number(quote?.requiredMinNights || 0),
      nights: Number(quote?.nights || 0),
    });
  }, []);

  // ==================== INITIALIZATION & DATA LOADING ====================
  useEffect(() => {
    // Audit R33-C-L1 — one load per route: a load superseded by a newer one (the re-read after a re-issued devis save,
    // still on its way when « Accepté » has converted and navigated) stops at its next step and writes nothing more.
    const loadSeq = initLoadSeqRef.current + 1;
    initLoadSeqRef.current = loadSeq;
    const isCurrentLoad = () => initLoadSeqRef.current === loadSeq;
    const current = (value) => {
      if (!isCurrentLoad()) throw STALE_LOAD;
      return value;
    };
    const quiet = quietReloadRef.current;
    quietReloadRef.current = false;
    const initPage = async () => {
      try {
        if (!quiet) { setLoading(true); setStoredSaleDetail(null); }
        setRereadFailed(false);
        setHeldQuote(quiet ? pricingQuoteRef.current : null);
        // A (re)load decides its manual price against what it loads (specs/reservations/manual-price-on-placement-change.md rule 4).
        customPriceReferenceRef.current = null;
        settledPlacementRef.current = null;
        setManualPriceReview(null);
        // A (re)load takes its clean baseline again, from what it loads (see the baseline effect).
        setInitialSnapshot(null);
        setLoadedSnapshot(null);
        setPendingClient(null);
        setPricingQuote(null);
        if (!quiet) { setPluginDrafts({}); setStayRefusal(null); }
        resnapshotAfterQuoteRef.current = null;
        setNotFound(false);
        arrivalToCompleteRef.current = '';
        const props = current(await catalogueApi.getProperties());
        setProperties(props);

        // Determine initial property
        const urlPropId = searchParams.get('propertyId');
        const startDate = searchParams.get('startDate');
        const endDate = searchParams.get('endDate');
        const initialPropId = reservationId || editingDevisId
          ? null
          : (urlPropId ? Number(urlPropId) : (props.length > 0 ? (searchParams.get('composition') ? largestProperty(props).id : props[0].id) : ''));
        // Rule 101 (reading 2026-11-17, loop t15 UI15-1) — a quiet re-read keeps the lock it had until the stay read back
        // replaces it: a failed or in-flight re-read never shows a started stay as unlocked.
        if (!quiet) {
          setExistingReservationLocked(false);
          setFrozenResources([]);
        }

        if (prefillDevis?.form) {
          const prefillPropertyId = Number(prefillDevis.propertyId || prefillDevis.form.propertyId || 0) || null;
          if (prefillPropertyId) {
            current(await loadPropertyContext(prefillPropertyId, props, isCurrentLoad));

            const allRes = current(await reservationsApi.getReservations({ propertyId: prefillPropertyId, view: 'occupancy' }));
            setReservations(allRes || []);
            setExcludeReservationIdForDevis(null);
          }

          setForm((prev) => ({
            ...prev,
            ...prefillDevis.form,
            status: prefillDevis.form.status || prev.status || 'draft',
            propertyId: prefillPropertyId || prefillDevis.form.propertyId || prev.propertyId,
            selectedOptions: prefillDevis.form.selectedOptions || [],
            customOptions: prefillDevis.form.customOptions || [],
            selectedResources: prefillDevis.form.selectedResources || [],
          }));
          setOfferedOptionIds(new Set(prefillDevis.offeredOptionIds || []));
          setPendingClient(prefillDevis.pendingClient || null);
          setLoading(false);
          return;
        }
        
        // Load reservation details if editing
        if (reservationId) {
          const res = current(await reservationsApi.getReservation(reservationId).catch(markMissingLookup));
          loadedUpdatedAtRef.current = res.updatedAt || null;
          setDatesTaken(res.datesTaken || null);
          setExistingReservationLocked(Boolean(res.editLock?.locked));
          setEditLock(res.editLock || null);
          setRefundedLoweredKeys(new Set((res.refundedLoweredLines || []).map((line) => line.key)));
          setStoredSaleDetail(res.saleDetail || null);
          if (!quiet) setPastUnlocked(false);
          const loaded = current(await loadPropertyContext(res.propertyId, props, isCurrentLoad));
          const catalogueOptions = addFrozenOptions(loaded.options, res.frozenOptions);
          setFrozenResources(Array.isArray(res.frozenResources) ? res.frozenResources : []);

          // Load all reservations for this property to check conflicts
          const allRes = current(await reservationsApi.getReservations({ propertyId: res.propertyId, view: 'occupancy' }));
          setReservations(allRes);
          setExcludeReservationIdForDevis(null);

          const importedBlankPrice = res.sourceType === 'ical' && res.totalPrice == null && res.finalPrice == null;
          setForm({
            clientId: res.clientId,
            reservationNumber: res.reservationNumber || '',
            // Where this booking came from. Read-only on the fiche — it is a fact about the past,
            // not a setting (specs/site/site-english-version.md rule 13).
            requestOrigin: res.requestOrigin || null,
            // …and from which source, labelled by the server (specs/site/site-traffic-analytics.md rule 19).
            originLabel: res.originLabel || null,
            originDetail: res.originDetail || null,
            bookingConflictAt: res.bookingConflictAt || null,
            cancelledAt: res.cancelledAt || null,
            kind: res.kind || 'reservation',
            supersededByReservationId: res.supersededByReservationId || null,
            supersededByReservationNumber: res.supersededByReservationNumber || null,
            adults: res.adults || 1,
            children: res.children || 0,
            teens: res.teens || 0,
            babies: res.babies || 0,
            platform: res.platform || 'direct',
            singleBeds: res.singleBeds ?? '',
            doubleBeds: res.doubleBeds ?? '',
            babyBeds: res.babyBeds ?? '',
            breakfastTime: res.breakfastTime || '',
            extraGuestSurchargeOffered: Boolean(res.extraGuestSurchargeOffered),
            totalPrice: importedBlankPrice ? '' : res.totalPrice || 0,
            touristTaxRate: res.touristTaxRate || 0,
            touristTaxTotal: res.touristTaxTotal || 0,
            discountPercent: res.discountPercent || 0,
            discountTarget: res.discountTarget || 'nights',
            stayDiscountMode: res.stayDiscountMode || 'percent',
            stayDiscountValue: res.stayDiscountValue ?? '',
            stayDiscountLabel: res.stayDiscountLabel || '',
            finalPrice: importedBlankPrice ? '' : res.finalPrice || 0,
            customPrice: importedBlankPrice ? '' : parseCustomPrice(res.customPrice),
            depositAmount: res.depositAmount || 0,
            depositDueDate: res.depositDueDate || '',
            // Manual deposit override (specs/payments/editable-deposit-amount.md): server returns '' when auto.
            depositAmountOverride: res.depositAmountOverride === '' || res.depositAmountOverride == null ? '' : Number(res.depositAmountOverride),
            balanceAmount: res.balanceAmount || 0,
            balanceDueDate: res.balanceDueDate || '',
            cautionAmount: res.cautionAmount || 0,
            cautionReceived: res.cautionReceived || false,
            cautionReceivedDate: res.cautionReceivedDate || '',
            cautionReturned: res.cautionReturned || false,
            cautionReturnedDate: res.cautionReturnedDate || '',
            notes: res.notes || '',
            // Per-item routing (spec force-item-to-complement.md): hydrate `inComplement` +
            // captured contribs so PricingSummary can render `[compl.]` chips and split lines
            // where current totalPrice > acompteContribTtc + soldeContribTtc. Shared with the devis
            // branch below — one mapper, so neither can drift again.
            selectedOptions: hydrateSelectedOptions(res.options, res, catalogueOptions, buildCardGridFromStored),
            ...hydrateLaterLines(res.options, res.resources),
            customOptions: hydrateCustomOptions(res.options),
            selectedResources: hydrateSelectedResources(res.resources),
            checkInTime: res.checkInTime || '15:00',
            checkOutTime: res.checkOutTime || '10:00',
            startDate: res.startDate,
            endDate: res.endDate,
            propertyId: res.propertyId,
            depositPaid: res.depositPaid || false,
            depositPaidDate: res.depositPaidDate || '',
            depositDisabled: Boolean(res.depositDisabled),
            balancePaid: res.balancePaid || false,
            balancePaidDate: res.balancePaidDate || '',
            // specs/sas/collect-stay-payment-at-check-in.md §3.4 rule 20 — read-only markers: the séjour
            // was collected at the door in the caisse interne. The choice is made in the SAS; the
            // fiche only says so (and the server clears the flag when a bucket is un-ticked here).
            depositPaidCash: Boolean(res.depositPaidCash),
            balancePaidCash: Boolean(res.balancePaidCash),
            complementPaid: Boolean(res.complementPaid),
            complementPaidDate: res.complementPaidDate || '',
            complementPaidCash: Boolean(res.complementPaidCash),
            // End-of-stay complement (departure SAS) — surfaced on the fiche like the arrival complement
            // (specs/sas/cash-complement-and-endofstay-finance.md §3.1).
            endOfStayComplementAmount: Number(res.endOfStayComplementAmount || 0),
            endOfStayComplementPaid: Boolean(res.endOfStayComplementPaid),
            endOfStayComplementPaidDate: res.endOfStayComplementPaidDate || '',
            endOfStayComplementPaidCash: Boolean(res.endOfStayComplementPaidCash),
            endOfStayComplementDetail: res.endOfStayComplementDetail || null,
            // specs/sas/mid-stay-notes.md §3.1 — history of what was collected DURING the stay.
            midStaySettledNotes: res.midStaySettledNotes || null,
            // specs/payments/single-payment-at-check-in.md §3.4 — the single payment made at the door, already
            // shaped by the server (amount, means, buckets covered). `null` when there was none.
            arrivalPayment: res.arrivalPayment || null,
            // specs/sas/lock-at-arrival-time-and-arrival-complement-lines.md rule 7 — what the arrival complement contains.
            arrivalComplementLines: res.arrivalComplementLines || [],
            // specs/sas/defer-arrival-complement-to-checkout.md §3.2 — « En fin de séjour » at check-in:
            // the fiche then shows ONE complement, built server-side (amount + lines + paid state).
            complementDeferredToCheckout: Boolean(res.complementDeferredToCheckout),
            checkoutComplement: res.checkoutComplement || null,
            // specs/sas/adjustable-complement-amounts.md §3.1 — '' when the bucket is on automatic.
            complementAmountOverride: res.complementAmountOverride == null ? '' : res.complementAmountOverride,
            endOfStayComplementAmountOverride: res.endOfStayComplementAmountOverride == null ? '' : res.endOfStayComplementAmountOverride,
            endOfStayComplementAmountAuto: Number(res.endOfStayComplementAmountAuto || 0),
            // specs/sas/adjustable-complement-amounts.md §3.6 — plancher + ventilation prêts à rendre.
            complementAdjustment: res.complementAdjustment || null,
            platformCommissionAmount: res.platformCommissionAmount == null || res.platformCommissionAmount === '' ? '' : res.platformCommissionAmount,
            acompteCommissionAmount: res.acompteCommissionAmount == null || res.acompteCommissionAmount === '' ? '' : res.acompteCommissionAmount,
            platformGrossAmount: res.platformGrossAmount == null || res.platformGrossAmount === '' ? '' : res.platformGrossAmount,
            platformPayoutAmount: res.platformPayoutAmount == null || res.platformPayoutAmount === '' ? '' : res.platformPayoutAmount,
            platformTouristTaxAmount: res.platformTouristTaxAmount == null || res.platformTouristTaxAmount === '' ? '' : res.platformTouristTaxAmount,
            platformOptionsAmount: res.platformOptionsAmount == null || res.platformOptionsAmount === '' ? '' : res.platformOptionsAmount,
            touristTaxInComplement: Boolean(res.touristTaxInComplement),
            // Auto-options that were flipped to Complément on this reservation. Their inComplement
            // bit lives in `reservation_options`, but they're not part of form.selectedOptions
            // (auto-options have their own server-side channel) — keep them in a parallel array.
            // Discriminator: `autoEnabled = 1` only, NOT autoOptionType (which the linen options
            // also carry since 2026-06-02 — they ARE in form.selectedOptions like any manual option).
            autoOptionsInComplement: (res.options || [])
              .filter((o) => !o.isCustom && Number(o.autoEnabled || 0) === 1 && Number(o.inComplement || 0) === 1)
              .map((o) => Number(o.optionId)),
          });
          // specs/payments/reservation-refunds.md §4.3 — the register rides the fiche payload.
          setRefundRegister({
            refunds: res.refunds || [],
            refundableLines: res.refundableLines || [],
            refundTotals: res.refundTotals || { book: 0, withCash: 0 },
            collectedTtc: Number(res.collectedTtc || 0),
          });
          setPluginBlocks(res.pluginBlocks || {});
          setPluginDrafts(draftsFromBlocks(res.pluginBlocks));
          setCgvBlock(res.cgv || null);
          setOnlinePayment(res.onlinePayment || null);
          setStoredLedger(res.ledger || null);
          setStoredHeadline(res.storedHeadline || null);
          setStoredSummary(res.storedSummary || null);
          setStoredDepositDisabledLockedReason(res.depositDisabledLockedReason || null);
    setGeneralDepositOff(Boolean(res.generalDepositOff));
          setGeneralDepositOff(Boolean(res.generalDepositOff));
          setMidStayNoteLocks(res.midStayNoteLocks || {});
          setStoredTaxInComplementLockedReason(res.touristTaxInComplementLockedReason || null);
          setConvertToDevisLockedReason(res.convertToDevisLockedReason || null);
          setInstallmentPlan(res.installmentPlan || null);
          setPricingQuote(null);
          setIsIcalImportedBlankPrice(importedBlankPrice);
          setIsIcalSource(res.sourceType === 'ical');

          initialPricingContextRef.current = {
            propertyId: res.propertyId,
            startDate: res.startDate,
            endDate: res.endDate,
          };
          
          // Charger les options offertes depuis le flag persistant
          setOfferedOptionIds(hydrateOfferedOptionIds(res.options));

          setUseCurrentPricing(false);
          frozenOptionUnitByQuantityRef.current = frozenUnitPrices(res.options, 'optionId');
          savedCustomKeysRef.current = new Set();
          frozenResourceUnitByQuantityRef.current = frozenUnitPrices(res.resources, 'resourceId');

          // Load resources
          current(await loadResourcesAvailability(res.startDate, res.endDate, res.propertyId, res.id));
          current(await loadBabyBedAvailability(res.startDate, res.endDate, res.propertyId, res.id));
        } else if (editingDevisId) {
          const devis = current(await devisApi.getDevisById(editingDevisId).catch(markMissingLookup));
          loadedUpdatedAtRef.current = devis.updatedAt || null;
          setCgvBlock(devis.cgv || null);
          setOnlinePayment(devis.onlinePayment || null);
          const loaded = current(await loadPropertyContext(devis.propertyId, props, isCurrentLoad));
          const catalogueOptions = addFrozenOptions(loaded.options, devis.frozenOptions);
          setFrozenResources(Array.isArray(devis.frozenResources) ? devis.frozenResources : []);

          const allRes = current(await reservationsApi.getReservations({ propertyId: devis.propertyId, view: 'occupancy' }));
          setReservations(allRes || []);

          // Exclude the reservation that matches this devis' dates (if it was transformed into a reservation)
          const matchingRes = (allRes || []).find(
            (r) => r.startDate === devis.startDate && r.endDate === devis.endDate
          );
          if (matchingRes) {
            setExcludeReservationIdForDevis(matchingRes.id);
          }

          setForm({
            clientId: devis.clientId,
            requestOrigin: devis.requestOrigin || null,
            publicUpdatedAfterSendAt: devis.publicUpdatedAfterSendAt || null,
            originLabel: devis.originLabel || null,
            originDetail: devis.originDetail || null,
            adults: devis.adults || 1,
            children: devis.children || 0,
            teens: devis.teens || 0,
            babies: devis.babies || 0,
            platform: devis.platform || 'direct',
            status: devis.status || 'draft',
            singleBeds: devis.singleBeds ?? '',
            doubleBeds: devis.doubleBeds ?? '',
            babyBeds: devis.babyBeds ?? '',
            breakfastTime: devis.breakfastTime || '',
            extraGuestSurchargeOffered: Boolean(devis.extraGuestSurchargeOffered),
            totalPrice: devis.totalPrice || 0,
            touristTaxRate: devis.touristTaxRate || 0,
            touristTaxTotal: devis.touristTaxTotal || 0,
            discountPercent: devis.discountPercent || 0,
            stayDiscountMode: devis.stayDiscountMode || 'percent',
            stayDiscountValue: devis.stayDiscountValue ?? '',
            stayDiscountLabel: devis.stayDiscountLabel || '',
            finalPrice: devis.finalPrice || 0,
            customPrice: parseCustomPrice(devis.customPrice),
            depositAmount: devis.depositAmount || 0,
            depositDueDate: devis.depositDueDate || '',
            balanceAmount: devis.balanceAmount || 0,
            balanceDueDate: devis.balanceDueDate || '',
            cautionAmount: devis.cautionAmount || 0,
            cautionReceived: false,
            cautionReceivedDate: '',
            cautionReturned: false,
            cautionReturnedDate: '',
            notes: devis.notes || '',
            // Same mapper as the reservation branch above — occurrences, sessions, routing and
            // custom-option ids all come back (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 12).
            selectedOptions: hydrateSelectedOptions(devis.options, devis, catalogueOptions, buildCardGridFromStored),
            customOptions: hydrateCustomOptions(devis.options),
            selectedResources: hydrateSelectedResources(devis.resources),
            checkInTime: devis.checkInTime || '15:00',
            checkOutTime: devis.checkOutTime || '10:00',
            startDate: devis.startDate,
            endDate: devis.endDate,
            propertyId: devis.propertyId,
            // 2026-06-06 — bilingual PDF (specs/devis/devis-english-language.md §3 rule 1).
            pdfLanguage: devis.pdfLanguage || 'fr',
            depositPaid: false,
            depositPaidDate: '',
            balancePaid: false,
            balancePaidDate: '',
            complementPaid: false,
            complementPaidDate: '',
            complementPaidCash: false,
            endOfStayComplementAmount: 0,
            endOfStayComplementPaid: false,
            endOfStayComplementPaidDate: '',
            endOfStayComplementPaidCash: false,
            endOfStayComplementDetail: null,
            midStaySettledNotes: null,
            arrivalPayment: null,
            complementDeferredToCheckout: false,
            checkoutComplement: null,
            complementAmountOverride: '',
            endOfStayComplementAmountOverride: '',
            endOfStayComplementAmountAuto: 0,
            complementAdjustment: null,
            platformCommissionAmount: '',
            acompteCommissionAmount: '',
            platformGrossAmount: '',
            platformPayoutAmount: '',
            platformTouristTaxAmount: '',
            platformOptionsAmount: '',
            touristTaxInComplement: Boolean(devis.touristTaxInComplement),
            autoOptionsInComplement: (devis.options || [])
              .filter((o) => !o.isCustom && Number(o.autoEnabled || 0) === 1 && Number(o.inComplement || 0) === 1)
              .map((o) => Number(o.optionId)),
          });

          setOfferedOptionIds(hydrateOfferedOptionIds(devis.options));
          setPluginBlocks(devis.pluginBlocks || {});
          setPluginDrafts(draftsFromBlocks(devis.pluginBlocks));
          // A devis carries no money movement, so it can carry no refund either.
          setRefundRegister(EMPTY_REFUND_REGISTER);
          setPricingQuote(null);
          setIsIcalImportedBlankPrice(false);
          setIsIcalSource(false);
          setUseCurrentPricing(false);
          // The server replays the quoted prices while the devis is valid; the fiche mirrors that by
          // pinning the same unit prices in its live preview (§3 rule 13).
          setDevisValidity({
            validUntil: devis.validUntil || null,
            expired: Boolean(devis.expired),
            extendable: Boolean(devis.extendable),
            converted: devis.status === 'converted',
          });
          setDatesTaken(devis.datesTaken || null);
          frozenOptionUnitByQuantityRef.current = frozenUnitPrices(devis.options, 'optionId');
          savedCustomKeysRef.current = new Set();
          frozenResourceUnitByQuantityRef.current = frozenUnitPrices(devis.resources, 'resourceId');
          initialPricingContextRef.current = {
            propertyId: devis.propertyId,
            startDate: devis.startDate,
            endDate: devis.endDate,
          };

          current(await loadResourcesAvailability(devis.startDate, devis.endDate, devis.propertyId, null));
          current(await loadBabyBedAvailability(devis.startDate, devis.endDate, devis.propertyId, null));
        } else if (initialPropId) {
          // A brand-new booking — reservation OR devis. One branch for the three entry points
          // (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 2): the calendar (propertyId +
          // both dates), the dashboard « + » (a start date only) and the blank forms
          // (« Nouvelle réservation », « Nouveau devis »). Whatever the URL carries, the logement's
          // context — catalogue, categories, resources, defaults, caution, horaires — is loaded the
          // same way; only the pricing quote needs a complete stay range.
          const { property: prop } = current(await loadPropertyContext(initialPropId, props, isCurrentLoad));
          const hasStayRange = isQuotableStay(startDate, endDate, { today: windowToday });
          // specs/reservations/multi-property-stays.md rule 34 — a new devis opens on today's arrival; a lone arrival gets its departure from rule 24.
          const arrival = startDate || (isDevisMode ? windowToday : '');
          arrivalToCompleteRef.current = arrival && !hasStayRange ? arrival : '';
          const defaultCheckIn = prop?.defaultCheckIn || '15:00';
          const defaultCheckOut = prop?.defaultCheckOut || '10:00';

          const calc = hasStayRange
            ? await reservationsApi.calculatePrice({
              propertyId: initialPropId,
              startDate,
              endDate,
              checkInTime: defaultCheckIn,
              checkOutTime: defaultCheckOut,
              adults: 1,
              children: 0,
              teens: 0,
              extraGuestSurchargeOffered: false,
              offeredOptionIds: [],
              platform: 'direct',
              ...newDevisQuoteMarker,
            })
            : null;
          current();
          if (calc) {
            setPricingQuote(calc);
            setNightlyBreakdown(calc.nightlyBreakdown || []);
            applyQuoteMinNights(calc);
          }

          const allRes = current(await reservationsApi.getReservations({ propertyId: initialPropId, view: 'occupancy' }));
          setReservations(allRes);
          setExcludeReservationIdForDevis(null);

          setForm({
            clientId: null,
            adults: 1,
            children: 0,
            teens: 0,
            babies: 0,
            platform: 'direct',
            singleBeds: '',
            doubleBeds: '',
            babyBeds: '',
            extraGuestSurchargeOffered: false,
            totalPrice: calc ? calc.totalPrice : 0,
            touristTaxRate: calc?.touristTaxRate || 0,
            touristTaxTotal: calc?.touristTaxTotal || 0,
            discountPercent: 0,
            stayDiscountMode: 'percent',
            stayDiscountValue: '',
            stayDiscountLabel: '',
            finalPrice: calc ? calc.totalPrice : 0,
            customPrice: '',
            depositAmount: calc ? calc.depositAmount : 0,
            depositDueDate: calc ? calc.depositDueDate : '',
            balanceAmount: calc ? calc.balanceAmount : 0,
            balanceDueDate: calc ? calc.balanceDueDate : '',
            cautionAmount: prop?.defaultCautionAmount ?? 0,
            cautionReceived: false,
            cautionReceivedDate: '',
            cautionReturned: false,
            cautionReturnedDate: '',
            notes: '',
            selectedOptions: [],
            customOptions: [],
            selectedResources: [],
            checkInTime: calc?.defaultCheckIn || defaultCheckIn,
            checkOutTime: calc?.defaultCheckOut || defaultCheckOut,
            // A lone `?startDate=` (dashboard / calendar « + ») is honoured too — it used to be
            // dropped on the floor because only the complete-range branch read the URL.
            startDate: arrival,
            endDate: hasStayRange ? endDate : '',
            propertyId: initialPropId,
            depositPaid: false,
            depositPaidDate: '',
            balancePaid: false,
            balancePaidDate: '',
            complementPaid: false,
            complementPaidDate: '',
            complementPaidCash: false,
            endOfStayComplementAmount: 0,
            endOfStayComplementPaid: false,
            endOfStayComplementPaidDate: '',
            endOfStayComplementPaidCash: false,
            endOfStayComplementDetail: null,
            midStaySettledNotes: null,
            arrivalPayment: null,
            complementDeferredToCheckout: false,
            checkoutComplement: null,
            complementAmountOverride: '',
            endOfStayComplementAmountOverride: '',
            endOfStayComplementAmountAuto: 0,
            complementAdjustment: null,
            platformCommissionAmount: '',
            acompteCommissionAmount: '',
            platformGrossAmount: '',
            platformPayoutAmount: '',
            platformTouristTaxAmount: '',
            platformOptionsAmount: '',
          });

          // A URL range the fiche refuses (rules 12-13) is asked for nothing: its departure is dropped above.
          current(await loadResourcesAvailability(startDate, hasStayRange ? endDate : '', initialPropId));
          current(await loadBabyBedAvailability(startDate, hasStayRange ? endDate : '', initialPropId));
          // §3.7 — pre-populate selectedOptions with the property's defaults (linen options
          // typically). Soft-fail; awaiting so the form is consistent before the user can interact.
          // A fiche opened to compose the stay takes each property's defaults from the composition, never the first property's (multi-property-stays rule 17).
          if (!searchParams.get('composition')) current(await applyPropertyDefaultsAsync(initialPropId, isCurrentLoad));
        }

        setLoading(false);
      } catch (err) {
        if (err === STALE_LOAD || !isCurrentLoad()) return;
        if (quiet) setRereadFailed(true);
        else if (err && err.status === 404 && err.missingLookup) setNotFound(true);
        else setInitError(true);
        setLoading(false);
      } finally {
        if (isCurrentLoad()) setRereading(false);
      }
    };

    initPage();
  }, [reservationId, editingDevisId, searchParams, prefillDevis, reloadToken]);

  // ==================== DATA LOADING FUNCTIONS ====================
  const loadResourcesAvailability = async (startDate, endDate, propertyId, excludeReservationId = null) => {
    // No stay range yet (blank fiche, « Nouveau devis », a half-filled date pair): the availability
    // endpoint has nothing to answer, but the resources themselves are already known — they came with
    // the property context. Leave them alone instead of blanking the Ressources block; the refinement
    // (« déjà réservée », remaining quantity) lands as soon as both dates are set.
    const current = beginResourcesRequest();
    if (!propertyId || !startDate || !endDate) return;
    const resources = await catalogueApi.getResourcesAvailability({
      propertyId,
      startDate,
      endDate,
      ...(excludeReservationId ? { excludeReservationId } : {}),
    });
    if (!current()) return;
    availabilityKey.current = [propertyId, startDate, endDate, excludeReservationId || ''].join('|');
    setAvailableResources(resources);
  };


  // The availability used to refresh only at init and when the Logement select changed — so typing
  // the dates on a blank fiche never triggered it, and « déjà réservée » / the remaining quantity
  // stayed stale (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.2 rule 9). Until both dates
  // are set the catalogue from the property context stands in, so the block is never empty. A range the server
  // refuses (specs/tech/reservations-backend-mvc.md rules 12-13) is not asked either.
  useEffect(() => {
    if (loading) return;
    if (!selectedProp || !isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday })) {
      beginResourcesRequest();
      return;
    }
    const excludeId = editingReservationId || excludeReservationIdForDevis || null;
    if (availabilityKey.current === [selectedProp, form.startDate, form.endDate, excludeId || ''].join('|')) {
      // Back on the range already shown: an answer still on its way is for the range just left.
      beginResourcesRequest();
      return;
    }
    loadResourcesAvailability(form.startDate, form.endDate, selectedProp, excludeId).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, selectedProp, form.startDate, form.endDate, editingReservationId, excludeReservationIdForDevis, windowToday]);

  const loadBabyBedAvailability = async (startDate, endDate, propertyId, excludeReservationId = null) => {
    const current = beginBabyBedRequest();
    if (!propertyId || !startDate || !endDate) {
      babyBedKey.current = '';
      setBabyBedAvailability({ totalQuantity: 0, reserved: 0, available: null });
      return;
    }
    const data = await catalogueApi.getBabyBedAvailability({
      propertyId,
      startDate,
      endDate,
      ...(excludeReservationId ? { excludeReservationId } : {}),
    });
    if (!current()) return;
    babyBedKey.current = [propertyId, startDate, endDate, excludeReservationId || ''].join('|');
    setBabyBedAvailability(data || { totalQuantity: 0, reserved: 0, available: 0 });
  };

  // The cots follow the dates like the resources above (audit R22-C6; specs/tech/reservations-backend-mvc.md
  // rule 17). A range the server would refuse has no answer: the hint waits and the ceiling stands aside.
  useEffect(() => {
    if (loading) return;
    if (!selectedProp || !isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday })) {
      loadBabyBedAvailability('', '', selectedProp).catch(() => {});
      return;
    }
    const excludeId = editingReservationId || excludeReservationIdForDevis || null;
    if (babyBedKey.current === [selectedProp, form.startDate, form.endDate, excludeId || ''].join('|')) {
      beginBabyBedRequest();
      return;
    }
    loadBabyBedAvailability(form.startDate, form.endDate, selectedProp, excludeId).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, selectedProp, form.startDate, form.endDate, editingReservationId, excludeReservationIdForDevis, windowToday]);

  const loadClientsForSearch = async (q) => {
    const current = beginClientSearch();
    const data = await clientsApi.getClients(q);
    if (current()) setClients(data);
  };

  // The list feeds the search box only: it is read when the box is what the page shows. An existing stay
  // shows its client by name until « changer » opens the search; while that client is being looked up
  // the box is not shown yet, and if the lookup fails it is (specs/tech/inte-performance.md rule 15).
  const [clientLookupFailed, setClientLookupFailed] = useState(false);
  const clientLookupPending = Boolean(reservationId) && (loading || (Boolean(form.clientId) && !selectedClient && !clientLookupFailed));
  const clientSearchShown = !(selectedClient && !clientSearchOpen) && !clientLookupPending;
  useEffect(() => { if (clientSearchShown) loadClientsForSearch(clientSearch); }, [clientSearch, clientSearchShown]);
  // Keep `selectedClient` (the bold-name display) in sync with the attached clientId — from the
  // search list when present, otherwise fetched directly so it works on initial load / deep-links.
  useEffect(() => {
    if (!form.clientId) { setSelectedClient(pendingClient ? { ...pendingClient, id: null } : null); return undefined; }
    const inList = clients.find((c) => c.id === form.clientId);
    if (inList) { setSelectedClient(inList); return undefined; }
    let cancelled = false;
    setClientLookupFailed(false);
    clientsApi.getClient(form.clientId).then((c) => { if (!cancelled && c) setSelectedClient(c); }).catch(() => { if (!cancelled) setClientLookupFailed(true); });
    return () => { cancelled = true; };
  }, [form.clientId, clients, pendingClient]);
  // Load occupied dates from backend when property or dates change. A range the server refuses (reversed,
  // too long, past the horizon — specs/pricing/establishment-closures.md rule 20) is not asked: it has none.
  useEffect(() => {
    const current = beginOccupiedRequest();
    if (!selectedProp || !isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday })) {
      setOccupiedDates([]);
      return;
    }

    const loadOccupiedDates = async () => {
      try {
        const occupied = await reservationsApi.getOccupiedDates(selectedProp, form.startDate, form.endDate, editingReservationId);
        if (current()) setOccupiedDates(occupied || []);
      } catch (err) {
        console.error('Failed to load occupied dates:', err);
        if (current()) setOccupiedDates([]);
      }
    };

    loadOccupiedDates();
  }, [selectedProp, form.startDate, form.endDate, editingReservationId, windowToday]);

  // specs/reservations/manual-price-on-placement-change.md rule 4 — the placement a manual price was decided against: the one it was typed or
  // reviewed on, else the stored placement. The server prices it; no amount is sent.
  const manualPriceReferenceFor = (customPrice) => {
    if (customPrice === '' || customPrice == null) return null;
    const stored = initialPricingContextRef.current;
    const reference = customPriceReferenceRef.current || (stored.startDate ? stored : null);
    return reference && reference.propertyId
      ? { propertyId: Number(reference.propertyId), startDate: reference.startDate, endDate: reference.endDate }
      : null;
  };
  const currentPlacement = { propertyId: Number(selectedProp), startDate: form.startDate, endDate: form.endDate };
  const isSamePlacement = (a, b) => Boolean(a && b) && Number(a.propertyId) === Number(b.propertyId)
    && a.startDate === b.startDate && a.endDate === b.endDate;
  // A manual price typed (or set by a review) is decided against the placement shown at that moment.
  useEffect(() => {
    if (form.customPrice === '' || form.customPrice == null || !selectedProp || !form.startDate || !form.endDate) return;
    customPriceReferenceRef.current = { propertyId: Number(selectedProp), startDate: form.startDate, endDate: form.endDate };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.customPrice]);
  // The fiche as it stands on its settled placement: frozen as soon as a move leaves it, put back by « Annuler le changement ».
  useEffect(() => {
    const settled = settledPlacementRef.current;
    if (manualPriceReview || (settled && !isSamePlacement(settled, currentPlacement))) return;
    preMoveSnapshotRef.current = { propertyId: selectedProp, form, offeredOptionIds };
  });
  // Rule 16 — a move whose review has not come back yet: the save waits for it.
  const manualPriceReviewAwaited = quotePending && Boolean(manualPriceReferenceFor(form.customPrice))
    && !isSamePlacement(manualPriceReferenceFor(form.customPrice), currentPlacement);

  const handleManualPriceReviewConfirm = (key) => {
    const choice = (manualPriceReview?.choices || []).find((c) => c.key === key);
    if (!choice) return;
    const placement = manualPriceReview.placement;
    customPriceReferenceRef.current = { propertyId: placement.propertyId, startDate: placement.startDate, endDate: placement.endDate };
    settledPlacementRef.current = customPriceReferenceRef.current;
    if (key !== 'keep') updateForm({ customPrice: choice.customPrice });
    setManualPriceReview(null);
  };

  const handleManualPriceReviewCancel = async () => {
    const snapshot = preMoveSnapshotRef.current;
    setManualPriceReview(null);
    setMiniSelectionAnchor('');
    if (!snapshot) return;
    if (Number(snapshot.propertyId) !== Number(selectedProp)) {
      await loadPropertyContext(snapshot.propertyId, properties);
      reservationsApi.getReservations({ propertyId: Number(snapshot.propertyId), view: 'occupancy' })
        .then((list) => setReservations(list || []))
        .catch(() => {});
    }
    setOfferedOptionIds(snapshot.offeredOptionIds);
    setForm(snapshot.form);
  };

  // Auto-refresh base price when reservation parameters change
  useEffect(() => {
    const retrying = quoteRetryRef.current !== quoteRetry;
    quoteRetryRef.current = quoteRetry;
    if (!retrying) setQuoteFailure(null);
    if (!selectedProp || !form.startDate || !form.endDate) { setQuotePending(false); return; }

    const start = new Date(`${form.startDate}T00:00:00`);
    const end = new Date(`${form.endDate}T00:00:00`);
    // specs/tech/reservations-backend-mvc.md rule 12 — a stay the server refuses (reversed, too long) is not quoted.
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || !isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday })) {
      setMinNightsState({ breached: false, required: 0, nights: 0 });
      setQuotePending(false);
      return;
    }

    const requestId = ++pricingQuoteRequestRef.current;
    setQuotePending(true);

    const refreshBasePrice = async () => {
      try {
        // A composed stay costs the engine 2N+1 runs (one per property, then the tax): typing waits for a quiet moment.
        if (stayComposition) {
          await new Promise((resolve) => { setTimeout(resolve, COMPOSED_QUOTE_DELAY_MS); });
          if (requestId !== pricingQuoteRequestRef.current) return;
        }
        const reference = manualPriceReferenceFor(form.customPrice);
        const quoteBody = buildFicheQuoteBody(reference ? { customPriceReference: reference } : {});
        lastQuoteAskedLinesRef.current = quoteBody.selectedOptions;
        const calc = await reservationsApi.calculatePrice(quoteBody);

        if (requestId !== pricingQuoteRequestRef.current) return;
        setQuotePending(false);
        setPricingQuote(calc);
        setManualPriceReview(calc.manualPriceReview || null);
        if (!calc.manualPriceReview) {
          settledPlacementRef.current = { propertyId: Number(selectedProp), startDate: form.startDate, endDate: form.endDate };
        }
        setNightlyBreakdown(calc.nightlyBreakdown || []);
        applyQuoteMinNights(calc);

        const preserveBlankPrice = isIcalImportedBlankPrice && form.customPrice === '' && form.totalPrice === '';

        setForm(prev => {
          if (prev.startDate !== form.startDate || prev.endDate !== form.endDate || prev.adults !== form.adults || prev.children !== form.children || prev.teens !== form.teens) {
            return prev;
          }
          const next = applyQuoteToForm(prev, calc, preserveBlankPrice);
          // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rules 4 + 21 — a fiche whose brut has
          // not been entered yet starts from the engine's figure, so everything typed from now on
          // follows the tax-inclusive convention. An iCal-imported booking is already saved, so the
          // test is the brut, not the fiche's age. The decision itself lives in a pure helper.
          const seededTouristTax = resolvePlatformTouristTaxPrefill({
            grossEntered: next.platformGrossAmount !== '' && next.platformGrossAmount != null,
            currentValue: next.platformTouristTaxAmount,
            quote: calc,
          });
          if (seededTouristTax != null) return { ...next, platformTouristTaxAmount: seededTouristTax };
          return next;
        });
      } catch (err) {
        // The form keeps its state (the save quotes again before writing); the screen says the figures are not up to date.
        if (requestId !== pricingQuoteRequestRef.current) return;
        setQuotePending(false);
        // A refusal (4xx: the fiche asks something the server will not price) is not retried as is: its reason shows without
        // « Réessayer », and the next edit asks again. A network or server failure keeps « Réessayer ».
        const status = Number(err && err.status);
        const refused = status >= 400 && status < 500 && status !== 408 && status !== 429;
        setQuoteFailure({ error: err, refused, over: pricingQuoteRef.current });
      }
    };

    refreshBasePrice();
  }, [selectedProp, pricingQuoteSignature, shouldLockExistingPricing, applyQuoteToForm, applyQuoteMinNights, useCurrentPricing, offeredOptionIds, refundsVersion, windowToday, pastUnlocked, quoteRetry]);
  const quoteFailed = Boolean(quoteFailure && quoteFailure.over === pricingQuote);

  // ==================== COMPOSED STAY (specs/reservations/multi-property-stays.md) ====================
  // Rules 24-25 — a change of the properties the minimum stay reads (the fiche's property, a ticked property, the switch to a privatization) asks the
  // rule again: the departure moves only when the stay has become too short. The first value of a fiche (its load) is no change.
  const minNightsIdsKey = minNightsPropertyIds().join(',');
  useEffect(() => {
    if (loading || !arrivalToCompleteRef.current) return;
    const arrival = arrivalToCompleteRef.current;
    arrivalToCompleteRef.current = '';
    if (form.startDate === arrival && !form.endDate) proposeDeparture(arrival);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);
  const lastMinNightsIdsKeyRef = useRef('');
  useEffect(() => {
    const previous = lastMinNightsIdsKeyRef.current;
    lastMinNightsIdsKeyRef.current = minNightsIdsKey;
    if (loading || !previous || previous === minNightsIdsKey || !form.startDate || isReservationLocked || formReadOnly) return;
    proposeDeparture(form.startDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minNightsIdsKey, loading]);
  useEffect(() => { lastMinNightsIdsKeyRef.current = ''; clearDepartureNote(); }, [editingReservationId, editingDevisId]);

  // Rule 22 — the fiche follows the server's lead (the largest property included) once the quote answers: its context, catalogue and caution are the lead's,
  // never those of the first property of the list.
  useEffect(() => {
    if (loading || !composedLeadId || Number(selectedProp) === composedLeadId) return;
    loadPropertyContext(composedLeadId, properties).catch(() => {});
  }, [loading, composedLeadId, selectedProp, properties, loadPropertyContext]);

  // Rule 15 — each group lists its own property's catalogue.
  const [groupCatalogues, setGroupCatalogues] = useState({});
  useEffect(() => {
    const missing = composedGroups.map((g) => Number(g.propertyId)).filter((id) => !groupCatalogues[id]);
    if (missing.length === 0) return undefined;
    let cancelled = false;
    Promise.all(missing.map((id) => catalogueApi.getProperty(id, 'stay').then((detail) => [id, detail]).catch(() => [id, null]))).then((entries) => {
      if (cancelled) return;
      setGroupCatalogues((prev) => {
        const next = { ...prev };
        entries.forEach(([id, detail]) => {
          if (!detail) return;
          const options = Array.isArray(detail.options) ? detail.options : [];
          next[id] = { options, optionGroups: expandOptionGroups(detail.optionGroups, options) || null };
        });
        return next;
      });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composedGroupsKey]);
  // The shared lookups (card config, auto options) read `propertyOptions`: the groups' options join it, whenever the lead's context replaced it.
  useEffect(() => {
    if (!stayComposed) return;
    const known = new Set(propertyOptions.map((o) => Number(o.id)));
    const extra = composedGroups.flatMap((g) => (groupCatalogues[g.propertyId] ? groupCatalogues[g.propertyId].options : []))
      .filter((o, index, all) => !known.has(Number(o.id)) && all.findIndex((x) => Number(x.id) === Number(o.id)) === index);
    if (extra.length) setPropertyOptions((prev) => [...prev, ...extra]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupCatalogues, propertyOptions, composedGroupsKey, stayComposed]);

  // Rule 17 — a group's defaults are its pre-selection when it appears (a new fiche, a ticked property, another mode), and only then.
  const { reset: resetGroupDefaults } = useComposedOptionDefaults({
    composed: stayComposed,
    groups: composedGroups,
    stayDefaults: composedStayCatalogue ? composedStayCatalogue.defaultOptionIds || [] : [],
    mode: (composedDetail && composedDetail.mode) || 'privatization',
    leadId: composedLeadId,
    freezeFirstGroups: Boolean(editingReservationId || editingDevisId) && !(compositionChoice && compositionChoice.plugin),
    resetKey: `${editingReservationId || ''}:${editingDevisId || ''}`,
    setForm,
  });

  // Rule 19 — the caution of a composed fiche is the sum the server answers for the properties included, unless the operator typed another.
  const composedCaution = composedDetail && composedDetail.cautionAmount != null ? Number(composedDetail.cautionAmount) : null;
  useEffect(() => {
    if (!stayComposed || composedCaution == null || loading) return;
    const ref = cautionAutoRef.current;
    const write = () => {
      cautionAutoRef.current = { written: composedCaution, seen: composedCaution };
      setForm((prev) => ({ ...prev, cautionAmount: composedCaution }));
    };
    if (ref === null) {
      // A stored fiche keeps its caution until the composition changes; a new one starts from the server's sum.
      if (editingReservationId || editingDevisId) cautionAutoRef.current = { written: Number(form.cautionAmount || 0), seen: composedCaution };
      else write();
      return;
    }
    if (ref.seen === composedCaution) return;
    if (Number(form.cautionAmount || 0) !== ref.written) { ref.seen = composedCaution; return; }
    write();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composedCaution, stayComposed, loading]);


  // ==================== CAPACITY & PRICING CALCULATIONS ====================
  const maxSingleBeds = selectedProperty ? Number(selectedProperty.singleBeds ?? 0) : null;
  const maxDoubleBeds = selectedProperty ? Number(selectedProperty.doubleBeds ?? 0) : null;
  const maxGuestsAllowed = selectedProperty ? Number(selectedProperty.maxGuests ?? 0) : null;
  const maxBabiesAllowed = selectedProperty ? Number(selectedProperty.maxBabies ?? 0) : null;

  const bedsEntered = form.singleBeds !== '' || form.doubleBeds !== '' || form.babyBeds !== '';
  const adultsCount = Number(form.adults) || 0;
  const childrenCount = Number(form.children) || 0;
  const teensCount = Number(form.teens) || 0;
  const babiesCount = Number(form.babies) || 0;
  // ONE total for everyone over 2, babies apart (specs/reservations/property-capacity-single-total.md §3).
  // Mirrors server/src/domains/reservations/utils/capacity.js for the inline warning only — the server decides.
  const guestsCount = adultsCount + childrenCount + teensCount;
  // maxGuests 0 = capacity not configured (guard off); maxBabies 0 = no babies accepted (enforced).
  // A composed stay is placed property by property by the server, never against the fiche's one logement.
  const exceedsGuestsCapacity = !stayComposed && Boolean(maxGuestsAllowed) && guestsCount > maxGuestsAllowed;
  const exceedsBabiesCapacity = !stayComposed && maxBabiesAllowed !== null && babiesCount > maxBabiesAllowed;
  const reservationBedCapacity = (Number(form.singleBeds) || 0) + (Number(form.doubleBeds) || 0) * 2;
  const exceedsSingleBedsLimit = !stayComposed && maxSingleBeds !== null && form.singleBeds !== '' && Number(form.singleBeds) > maxSingleBeds;
  const exceedsDoubleBedsLimit = !stayComposed && maxDoubleBeds !== null && form.doubleBeds !== '' && Number(form.doubleBeds) > maxDoubleBeds;

  const babyAvailableNumber = babyBedAvailability.available === null ? null : Number(babyBedAvailability.available || 0);
  // specs/options/baby-bed-count-independent.md rule 1 — the counter needs a property that accepts babies and reaches cots at all.
  const babyBedsOffered = Boolean(maxBabiesAllowed) && (babyBedAvailability.available === null || Number(babyBedAvailability.totalQuantity || 0) > 0);
  const maxBabyBedsByRule = babyAvailableNumber;
  const selectedBabyBeds = Number(form.babyBeds || 0);
  const childrenSleepingInBabyBeds = Math.max(0, selectedBabyBeds - babiesCount);
  const childrenSleepingInRegularBeds = Math.max(0, childrenCount - childrenSleepingInBabyBeds);
  const exceedsGuestCapacity = exceedsGuestsCapacity || exceedsBabiesCapacity;
  const requiredRegularBeds = adultsCount + teensCount + childrenSleepingInRegularBeds;
  const bedsCapacityMismatch = bedsEntered && reservationBedCapacity < requiredRegularBeds;
  const remainingBabyBeds = babyAvailableNumber === null
    ? null
    : Math.max(0, babyAvailableNumber - selectedBabyBeds);

  // specs/reservations/reservation-option-immutability.md rule 4 — the "forced ON / Inclus" property-default
  // display applies ONLY when creating a new reservation. In edit mode an existing reservation is
  // frozen: its options render exactly as it carries them, so we never force a property default it
  // does not already have. (This reverses the former rule 4.bis, which forced the option on every
  // reservation of the property, including pre-default-era ones.)
  const propertyDefaultOptionIds = new Set(propertyOptionDefaults.map((d) => Number(d.optionId)));
  // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 4 — a service INCLUDED IN THE RATE (a
  // property default marked « offerte ») is not optional: it is sold inside the night, it leaves the
  // tourist-tax base, and its Switch reads ON and disabled. In EDIT mode the lock is limited to the
  // lines the reservation actually carries — one it never had stays a normal off Switch, or the
  // fiche would force an option onto a booking that predates the default
  // (specs/reservations/reservation-option-immutability.md rules 3-4, unchanged).
  const lockedIncludedOptionIds = (() => {
    // A composed stay locks per property group (the group's own « Comprise » lines), never by the lead's defaults.
    if (stayComposed) return new Set();
    const offeredDefaults = propertyOptionDefaults
      .filter((d) => d.offered)
      .map((d) => Number(d.optionId));
    if (!editingReservationId) return new Set(offeredDefaults);
    const carried = new Set((form.selectedOptions || []).map((so) => Number(so.optionId)));
    return new Set(offeredDefaults.filter((id) => carried.has(id)));
  })();
  const bedLinenForcedOptionIds = editingReservationId || stayComposed
    ? new Set()
    : new Set(
        propertyOptions
          .filter((opt) => Number(opt.countsAsBedLinen || 0) === 1 && propertyDefaultOptionIds.has(opt.id))
          .map((opt) => opt.id),
      );

  // specs/linen/bed-config-in-linen-card.md §3 rules 2 + 10 — bed inputs live inside the FIRST
  // enabled `countsAsBedLinen = 1` option card. The boolean drives the rendering on both
  // sides: `GuestsBedsSection` no longer renders bed inputs at all, and `ExtrasSection`
  // mounts the bed-inputs sub-block exactly once, under the card whose id matches
  // `firstEnabledBedLinenOptionId`. An option that's "forced on" by a property default
  // counts as enabled even if it's not (yet) in `form.selectedOptions`.
  const firstEnabledBedLinenOptionId = (() => {
    // multi-property-stays rule 4 — a composed fiche asks no single/double bed counts, for any property.
    if (stayComposed) return null;
    for (const opt of propertyOptions) {
      if (Number(opt.countsAsBedLinen || 0) !== 1) continue;
      const sel = form.selectedOptions.find((so) => so.optionId === opt.id);
      const explicitlyEnabled = Boolean(sel && Number(sel.quantity) > 0);
      if (explicitlyEnabled || bedLinenForcedOptionIds.has(opt.id)) return opt.id;
    }
    return null;
  })();
  const bedLinenOptionEnabled = firstEnabledBedLinenOptionId !== null;

  // specs/options/baby-bed-count-independent.md rule 5 — the counter is hidden on a party with no baby and no child, and hidden means zero;
  // it is the only party change that moves the count. A move of the dates onto a range with no cot left keeps the fiche's number, and the
  // save says why it is refused (specs/tech/reservations-backend-mvc.md rule 17).
  const hadUnderAgeRef = useRef(false);
  useEffect(() => {
    const hasUnderAge = babiesCount + childrenCount > 0;
    if (hadUnderAgeRef.current && !hasUnderAge && Number(form.babyBeds || 0) > 0) {
      setForm(prev => ({ ...prev, babyBeds: 0 }));
    }
    hadUnderAgeRef.current = hasUnderAge;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.babies, form.children]);

  const handleSuggestBeds = async () => {
    if (!selectedProp) return;
    try {
      const suggestion = await reservationsApi.suggestBeds({
        propertyId: Number(selectedProp),
        adults: Number(form.adults) || 0,
        children: Number(form.children) || 0,
        teens: Number(form.teens) || 0,
        babies: Number(form.babies) || 0,
      });

      updateForm({
        singleBeds: Number(suggestion.singleBeds || 0),
        doubleBeds: Number(suggestion.doubleBeds || 0),
      });
    } catch (err) {
      await alert({ title: 'Suggestion impossible', message: err.message || 'Impossible de suggérer les lits pour ce logement.' });
    }
  };

  const updateForm = (changes) => {
    setForm(prev => ({ ...prev, ...changes }));
  };

  // ==================== OPTIONS & RESOURCES ====================
  // specs/reservations/multi-property-stays.md rule 15 — a line of a composed stay is the line of one article on one property: `propertyId`
  // undefined means « any » (a one-property fiche); a line stored before the change names no property and belongs to the lead's group.
  // composed-stay-shared-options rule 3 — `STAY_SCOPE` names the line of an article bought for the whole stay (no property).
  const lineIs = (line, optionId, propertyId) => Number(line.optionId) === Number(optionId)
    && (propertyId === undefined
      || (propertyId === STAY_SCOPE ? Boolean(line.stayWide) : (!line.stayWide && Number(line.propertyId ?? composedLeadId) === Number(propertyId))));
  // What a NEW line of a composed stay carries to say where it is sold.
  const placementOf = (propertyId, optionId, { withOffered = false } = {}) => {
    if (propertyId === undefined) return {};
    if (propertyId === STAY_SCOPE) return { stayWide: true };
    return { propertyId: Number(propertyId), ...(withOffered ? { offered: Boolean(composedDefaultOf(propertyId, optionId)?.offered) } : {}) };
  };
  // composed-stay-shared-options rules 12-13, 16 — the doubles / singles / cots the operator types for ONE property ride its row of the composition draft; null puts it back
  // to the server's suggestion. Typing cots clears the server's « Ramené à N » note about the previous number.
  const setPropertyBeds = (propertyId, patch) => {
    if (!stayComposition) return;
    setPluginDraft(stayComposition.plugin, (draft) => (draft ? {
      ...draft,
      properties: (draft.properties || []).map((row) => (Number(row.propertyId) === Number(propertyId) ? { ...row, ...patch, ...('babyBeds' in patch ? { babyBedsNote: null } : {}) } : row)),
    } : draft));
  };
  // composed-stay-solo-parity rule 5quater — « Offert » on the extra-guest surcharge of ONE property rides its row of the composition draft.
  const setPropertySurchargeOffered = (propertyId, offered) => setPropertyBeds(propertyId, { extraGuestSurchargeOffered: Boolean(offered) });
  const setOptionQuantity = (optionId, quantity, propertyId) => {
    // Snapshot the transition outcome so we can react to it OUTSIDE of the setForm updater
    // (e.g. mirror the property's `offered` default into offeredOptionIds). React forbids
    // calling another setState inside an updater function — track the side effect here.
    let didAdd = false;
    let didReleasePack = false;
    setForm(prev => {
      const parsed = Number(quantity);
      const normalizedQty = Number.isNaN(parsed) ? 0 : Math.max(0, parsed);
      // specs/options/welcome-pack-auto-options.md rule 11 — the operator just took ownership of this
      // option: the pack stops managing it (no removal on a platform change, no rebuild).
      const selected = releaseWelcomePackLine(prev.selectedOptions, optionId, propertyId);
      if (selected !== prev.selectedOptions) didReleasePack = true;
      const exists = selected.find(so => lineIs(so, optionId, propertyId));
      let newOpts;
      if (normalizedQty <= 0) {
        newOpts = selected.filter(so => !lineIs(so, optionId, propertyId));
      } else if (exists) {
        newOpts = selected.map(so =>
          lineIs(so, optionId, propertyId) ? { ...so, quantity: normalizedQty } : so
        );
      } else {
        // Absent → present transition. Mark for the offered-mirror side effect below.
        didAdd = true;
        // The bathrobe's count is the server's (its default follows the party): a line added is untouched.
        const bathrobe = isBathrobeOption((propertyOptions || []).find((o) => Number(o.id) === Number(optionId)));
        newOpts = [...selected, {
          optionId, quantity: normalizedQty, totalPrice: 0, ...(bathrobe ? { countFollowsParty: 1 } : {}), ...placementOf(propertyId, optionId, { withOffered: true }),
        }];
      }
      return { ...prev, selectedOptions: newOpts };
    });
    // §3.7 fix — when the operator toggles an option BACK ON on an existing reservation,
    // inherit the offered flag from the property's default. Without this, the option keeps
    // whatever the offeredOptionIds had at load time, ignoring the property contract.
    // Only fires on a fresh add AND when a default actually exists for this option — no
    // default → leave the historical state alone.
    if (didReleasePack) releaseFromWelcomePack(optionId, propertyId);
    // A composed line carries its own « offered » (set above, from its property's default): the page-wide set is for a one-property fiche.
    if (didAdd && propertyId === undefined) {
      const def = propertyOptionDefaultsMap.get(Number(optionId));
      if (def) {
        setOfferedOptionIds((prev) => {
          const next = new Set(prev);
          if (def.offered) next.add(Number(optionId));
          else next.delete(Number(optionId));
          return next;
        });
      }
    }
  };

  // Option-driven planning cards (specs/options/option-planning-card.md §3.2). Set the working occurrence
  // grid ({date,time,slot,checked}[]) on a card-option's selected line. Adds the line if absent.
  const setOptionCardOccurrences = (optionId, occurrences, propertyId) => {
    let didReleasePack = false;
    setForm((prev) => {
      // Rule 11 again: editing the occurrences is an operator act, so the line leaves the pack's hands.
      const selected = releaseWelcomePackLine(prev.selectedOptions || [], optionId, propertyId);
      if (selected !== (prev.selectedOptions || [])) didReleasePack = true;
      const exists = selected.some((so) => lineIs(so, optionId, propertyId));
      const next = exists
        ? selected.map((so) => (lineIs(so, optionId, propertyId) ? { ...so, cardOccurrences: occurrences } : so))
        : [...selected, { optionId: Number(optionId), quantity: 1, totalPrice: 0, cardOccurrences: occurrences, ...placementOf(propertyId, optionId) }];
      return { ...prev, selectedOptions: next };
    });
    if (didReleasePack) releaseFromWelcomePack(optionId, propertyId);
  };

  // How many people a per-person card option actually serves (specs/options/card-option-served-persons.md
  // §3.2 rule 7). Same welcome-pack release as the occurrence grid: adjusting the covers is an
  // operator act, so the line leaves the pack's hands. The server clamps the value and decides what
  // to persist — this only carries the intent.
  //
  // specs/options/non-card-option-served-persons.md rules 8, 19, 23 and 26 — the same intent for a non-card
  // option, and for its nights. Equal to the party or the stay, the number is dropped: the line follows
  // them again, which is also what the circular-arrows button does. A line already flagged keeps its
  // reference, so retyping another number leaves it flagged.
  const setOptionTypedCount = (optionId, kind, count, propertyId) => {
    const column = kind === 'nights' ? 'cardNights' : 'cardPersons';
    const tag = kind === 'nights' ? 'typedAtNights' : 'typedAtParty';
    const current = kind === 'nights' ? quantityNights : quantityPersons;
    const flagged = (pricingQuote?.typedCountAlerts || [])
      .some((alert) => alert.optionId === Number(optionId) && alert.kind === kind);
    const isCard = Boolean((propertyOptions || []).find((o) => Number(o.id) === Number(optionId))?.showsPlanningCard);
    const value = Math.max(1, Math.floor(Number(count)) || 1);
    let didReleasePack = false;
    setForm((prev) => {
      const selected = releaseWelcomePackLine(prev.selectedOptions || [], optionId, propertyId);
      if (selected !== (prev.selectedOptions || [])) didReleasePack = true;
      const exists = selected.some((so) => lineIs(so, optionId, propertyId));
      const base = exists
        ? selected
        : [...selected, { optionId: Number(optionId), quantity: 1, totalPrice: 0, ...placementOf(propertyId, optionId) }];
      const next = base.map((so) => {
        if (!lineIs(so, optionId, propertyId)) return so;
        const { [column]: dropped, [tag]: previousTag, servedPersons, servedNights, ...line } = so;
        return {
          ...line,
          ...(isCard ? {} : { quantity: 1 }),
          ...(value === current ? {} : { [column]: value }),
          ...(flagged ? (previousTag != null ? { [tag]: previousTag } : {}) : { [tag]: current }),
        };
      });
      return { ...prev, selectedOptions: next };
    });
    if (didReleasePack) releaseFromWelcomePack(optionId, propertyId);
  };
  const setOptionCardPersons = (optionId, persons, propertyId) => setOptionTypedCount(optionId, 'persons', persons, propertyId);

  // specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis — the stay's bathrobes: the field holds the stay part, the line's quantity adds
  // the bath sessions' units. The default (adults + teens) is the server's: a count equal to it, or none, follows the party again.
  const setOptionStayCount = (optionId, count, propertyId) => {
    const stay = Math.max(0, Math.floor(Number(count)) || 0);
    const flagged = (pricingQuote?.typedCountAlerts || [])
      .some((alert) => alert.optionId === Number(optionId) && alert.kind === 'persons');
    setForm((prev) => {
      const line = (prev.selectedOptions || []).find((so) => lineIs(so, optionId, propertyId));
      const sessions = Number(line?.sessionsCount) || 0;
      if (stay + sessions <= 0) {
        return { ...prev, selectedOptions: (prev.selectedOptions || []).filter((so) => !lineIs(so, optionId, propertyId)) };
      }
      const follows = stay > 0 && stay === Number(line?.countDefault);
      const base = line
        ? prev.selectedOptions
        : [...(prev.selectedOptions || []), { optionId: Number(optionId), quantity: 1, totalPrice: 0, ...placementOf(propertyId, optionId, { withOffered: true }) }];
      const next = base.map((so) => {
        if (!lineIs(so, optionId, propertyId)) return so;
        const { typedAtParty: previousTag, ...rest } = so;
        return {
          ...rest,
          quantity: stay + sessions,
          stayCount: stay,
          countFollowsParty: follows ? 1 : 0,
          ...(follows ? {} : { typedAtParty: flagged && previousTag != null ? previousTag : quantityPersons }),
        };
      });
      return { ...prev, selectedOptions: next };
    });
  };
  const setOptionFollowsParty = (optionId, propertyId) => {
    setForm((prev) => ({
      ...prev,
      selectedOptions: (prev.selectedOptions || []).map((so) => {
        if (!lineIs(so, optionId, propertyId)) return so;
        const { typedAtParty, ...rest } = so;
        // After arrival nothing follows the party: the server takes this as the count typed at the default, so the default is sent too.
        const defaulted = Number(rest.countDefault) > 0
          ? { stayCount: Number(rest.countDefault), quantity: Number(rest.countDefault) + (Number(rest.sessionsCount) || 0) }
          : {};
        return { ...rest, ...defaulted, countFollowsParty: 1 };
      }),
    }));
  };

  // specs/options/non-card-option-served-persons.md rule 31 — what the mid-stay note's « Annuler » puts back, whole:
  // the lines with their grids and typed counts, plus what removing or re-adding a line moves elsewhere
  // (the offered set, the bed counters of a bed-linen option, the welcome pack's refusals).
  const captureOptionsState = () => ({
    selectedOptions: JSON.parse(JSON.stringify(form.selectedOptions || [])),
    offeredOptionIds: Array.from(offeredOptionIds),
    welcomePackOptOut: Array.from(welcomePackOptOut),
    singleBeds: form.singleBeds,
    doubleBeds: form.doubleBeds,
  });
  const restoreOptionsState = (state) => {
    setForm((prev) => ({
      ...prev, selectedOptions: state.selectedOptions, singleBeds: state.singleBeds, doubleBeds: state.doubleBeds,
    }));
    setOfferedOptionIds(new Set(state.offeredOptionIds));
    setWelcomePackOptOut(new Set(state.welcomePackOptOut));
  };

  const setOptionEnabled = (optionId, enabled, propertyId) => {
    const existing = form.selectedOptions.find((so) => lineIs(so, optionId, propertyId));
    const catalogOpt = (propertyOptions || []).find((o) => Number(o.id) === Number(optionId));
    if (enabled) {
      setOptionQuantity(optionId, Math.max(1, Number(existing?.quantity) || 1), propertyId);
      // Seed the occurrence grid (all candidates pre-checked, §3.2) on first enable of a card-option.
      if (catalogOpt && catalogOpt.showsPlanningCard && !(existing && Array.isArray(existing.cardOccurrences) && existing.cardOccurrences.length)) {
        setOptionCardOccurrences(optionId, buildInitialCardGrid(catalogOpt, form.startDate, form.endDate, form.checkInTime, form.checkOutTime), propertyId);
      }
      return;
    }
    setOptionQuantity(optionId, 0, propertyId);
    // specs/linen/bed-config-in-linen-card.md §3 rule 3 — disabling a `countsAsBedLinen = 1`
    // option zeroes the single/double bed counters in form state, mirroring the server invariant
    // on save (rule 7). Baby beds are NOT cleared (§10 follow-up 2026-06-08): they are independent
    // of the bed-linen option and stay editable in the Voyageurs card whenever babies > 0.
    const opt = propertyOptions.find((o) => o.id === optionId);
    if (opt && Number(opt.countsAsBedLinen || 0) === 1 && propertyId === undefined) {
      updateForm({ singleBeds: '', doubleBeds: '' });
    }
  };

  // Option-driven planning cards (specs/options/option-planning-card.md §3.4): when the stay dates change,
  // reconcile every enabled daily card-option's occurrence grid — new in-range days appear
  // pre-checked, out-of-range days drop, existing check/time state is preserved.
  useEffect(() => {
    setForm((prev) => {
      let changed = false;
      const next = (prev.selectedOptions || []).map((so) => {
        if (!Array.isArray(so.cardOccurrences)) return so;
        const cat = (propertyOptions || []).find((o) => Number(o.id) === Number(so.optionId));
        if (!cat || !cat.showsPlanningCard || !isDailyCard(cat)) return so;
        const reconciled = reconcileCardGrid(cat, prev.startDate, prev.endDate, so.cardOccurrences, prev.checkInTime, prev.checkOutTime);
        if (reconciled === so.cardOccurrences) return so;
        changed = true;
        return { ...so, cardOccurrences: reconciled };
      });
      return changed ? { ...prev, selectedOptions: next } : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.startDate, form.endDate, form.checkInTime, form.checkOutTime, propertyOptions]);

  // Welcome pack (specs/options/welcome-pack-auto-options.md). The server answers « what does the rate
  // already cover for THIS context » — own channel, party size, stay dates — and returns lines that
  // are safe to apply as-is; the effect below is the only thing the client decides: put them in,
  // take them back out. It is declared AFTER the grid reconcile above so that, on a date change,
  // the pack's single morning wins over the reconcile's « new day ⇒ pre-checked » rule.
  const singleWelcomePackLines = useWelcomePack({
    // A composed stay sells its options property by property (multi-property-stays rule 17): no pack of the lead alone.
    enabled: isBlankNewBooking && !stayComposed,
    propertyId: selectedProp || null,
    today: windowToday,
    platform: form.platform,
    startDate: form.startDate,
    endDate: form.endDate,
    checkInTime: form.checkInTime,
    checkOutTime: form.checkOutTime,
    adults: form.adults,
    children: form.children,
    teens: form.teens,
  });

  // Rule 17 — a multi fiche has the pack of each property, for the people placed there; a privatization has none.
  const composedWelcomePackLines = useComposedWelcomePack({
    enabled: isBlankNewBooking && stayComposed && composedDetail?.mode === 'multi',
    groups: composedGroups.map((g) => ({ propertyId: g.propertyId, adults: g.adults, children: g.children })),
    today: windowToday,
    platform: form.platform,
    startDate: form.startDate,
    endDate: form.endDate,
    checkInTime: form.checkInTime,
    checkOutTime: form.checkOutTime,
  });
  // A stay-wide article is bought for the whole stay: no property's pack pre-sells it (composed-stay-shared-options rule 3).
  const stayWideOptionIds = useMemo(() => new Set(propertyOptions.filter((o) => Number(o.stayWide || 0) === 1).map((o) => Number(o.id))), [propertyOptions]);
  const composedPackLines = useMemo(() => composedWelcomePackLines.filter((line) => !stayWideOptionIds.has(Number(line.optionId))), [composedWelcomePackLines, stayWideOptionIds]);
  const welcomePackLines = stayComposed ? composedPackLines : singleWelcomePackLines;

  useEffect(() => {
    if (!isBlankNewBooking) return;
    setForm((prev) => {
      const nextOptions = applyWelcomePack(prev.selectedOptions, welcomePackLines, {
        options: propertyOptions,
        excludedOptionIds: welcomePackOptOut,
        startDate: prev.startDate,
        endDate: prev.endDate,
        checkInTime: prev.checkInTime,
        checkOutTime: prev.checkOutTime,
      });
      return nextOptions === prev.selectedOptions ? prev : { ...prev, selectedOptions: nextOptions };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [welcomePackLines, propertyOptions, isBlankNewBooking, welcomePackOptOut]);

  const setResourceQuantity = (resourceId, quantity) => {
    setForm(prev => {
      const resource = availableResources.find(r => r.id === resourceId);
      const isPerHourResource = Boolean(resource?.isComplex) || resource?.priceType === 'per_hour';
      const maxAvailable = Math.max(0, Number(resource?.available || 0));
      const parsed = Number(quantity);
      const normalizedQty = Number.isNaN(parsed)
        ? 0
        : Math.max(0, isPerHourResource ? parsed : Math.min(maxAvailable, parsed));

      const exists = prev.selectedResources.find(sr => sr.resourceId === resourceId);
      let newResources = prev.selectedResources;

      if (normalizedQty <= 0) {
        newResources = prev.selectedResources.filter(sr => sr.resourceId !== resourceId);
      } else if (exists) {
        newResources = prev.selectedResources.map(sr =>
          sr.resourceId === resourceId
            ? { ...sr, quantity: normalizedQty }
            : sr
        );
      } else {
        newResources = [
          ...prev.selectedResources,
          {
            resourceId,
            quantity: normalizedQty,
            unitPrice: Number(resource?.price || 0),
            totalPrice: 0,
            offered: false,
          }
        ];
      }

      return { ...prev, selectedResources: newResources };
    });
  };

  const setResourceEnabled = (resourceId, enabled) => {
    const existing = form.selectedResources.find((sr) => sr.resourceId === resourceId);
    if (enabled) {
      setResourceQuantity(resourceId, Math.max(1, Number(existing?.quantity) || 1));
      return;
    }
    setResourceQuantity(resourceId, 0);
  };

  const setResourceOffered = (resourceId, offered) => {
    setForm((prev) => ({
      ...prev,
      selectedResources: (prev.selectedResources || []).map((sr) => (
        Number(sr.resourceId) === Number(resourceId)
          ? { ...sr, offered: Boolean(offered) }
          : sr
      )),
    }));
  };

  // Per-item routing toggles (spec force-item-to-complement.md). Each helper mutates the
  // line's `inComplement` flag — the engine then drops the line from the auto deposit/balance
  // split + routes it 100 % into the Complément entry.
  const setOptionInComplement = (optionId, inComplement, propertyId) => {
    setForm((prev) => ({
      ...prev,
      selectedOptions: (prev.selectedOptions || []).map((so) => (
        lineIs(so, optionId, propertyId)
          ? { ...so, inComplement: Boolean(inComplement) }
          : so
      )),
    }));
  };

  const setResourceInComplement = (resourceId, inComplement) => {
    setForm((prev) => ({
      ...prev,
      selectedResources: (prev.selectedResources || []).map((sr) => (
        Number(sr.resourceId) === Number(resourceId)
          ? { ...sr, inComplement: Boolean(inComplement) }
          : sr
      )),
    }));
  };

  // Hourly-scheduled resource sessions (specs/resources/resource-hourly-scheduling.md §3.2): the fiche editor
  // owns the [{date,start,end}] list; the server prices it from the time-banded grid.
  const setResourceSessions = (resourceId, sessions) => {
    setForm((prev) => {
      const list = Array.isArray(sessions) ? sessions : [];
      const exists = (prev.selectedResources || []).find((sr) => Number(sr.resourceId) === Number(resourceId));
      if (exists) {
        return {
          ...prev,
          selectedResources: prev.selectedResources.map((sr) => (
            Number(sr.resourceId) === Number(resourceId) ? { ...sr, sessions: list } : sr
          )),
        };
      }
      const resource = availableResources.find((r) => r.id === resourceId);
      return {
        ...prev,
        selectedResources: [
          ...(prev.selectedResources || []),
          { resourceId, quantity: 1, unitPrice: Number(resource?.price || 0), totalPrice: 0, offered: false, sessions: list },
        ],
      };
    });
  };

  // Auto-options (early check-in / late check-out / ...) aren't in `selectedOptions`, so their
  // routing-to-complément flag travels through a parallel array of optionIds. Toggling membership
  // here drives both the live recompute (via the snapshot dependency) and the persisted state
  // (the engine applies the override + the model writes `inComplement = 1` on the option row).
  const setAutoOptionInComplement = (optionId, inComplement) => {
    setForm((prev) => {
      const set = new Set((prev.autoOptionsInComplement || []).map(Number));
      if (inComplement) set.add(Number(optionId));
      else set.delete(Number(optionId));
      return { ...prev, autoOptionsInComplement: Array.from(set) };
    });
  };

  // Generic per-line toggle used by PricingSummary so the user can flip a line in/out of
  // Complément directly from the summary chip. The summary doesn't know whether a given
  // option is auto-typed → it passes the metadata via `kind`.
  const setOptionInComplementFromSummary = (optionId, isAuto, inComplement) => {
    if (isAuto) setAutoOptionInComplement(optionId, inComplement);
    else setOptionInComplement(optionId, inComplement);
  };
  const setCustomOptionInComplementFromSummary = (customKey, inComplement) => {
    updateCustomOption(customKey, { inComplement: Boolean(inComplement) });
  };

  const addCustomOption = () => {
    setForm((prev) => ({
      ...prev,
      customOptions: [
        ...(prev.customOptions || []),
        { customKey: `custom_${Date.now()}`, description: '', amount: 0, offered: false },
      ],
    }));
  };

  const updateCustomOption = (customKey, changes) => {
    setForm((prev) => ({
      ...prev,
      customOptions: (prev.customOptions || []).map((line) => (
        line.customKey === customKey ? { ...line, ...changes } : line
      )),
    }));
  };

  const removeCustomOption = (customKey) => {
    setForm((prev) => ({
      ...prev,
      customOptions: (prev.customOptions || []).filter((line) => line.customKey !== customKey),
    }));
  };

  // Payload builders thread `inComplement` (spec force-item-to-complement.md) to the server so
  // the engine routes the line correctly. They never send the captured contribs — those are
  // owned by the payment-flip code path; the server re-reads them from the DB-side snapshot.
  const buildSelectedOptionsPayload = () => selectedOptionsPayload(form, propertyOptions);
  const buildCustomOptionsPayload = () => customOptionsPayload(form.customOptions, savedCustomKeysRef.current);
  // Every save that stores the fiche's free lines and keeps it open (« Enregistrer » with an after-save action: PDF, « Accepté », payment
  // requests, a note, a ledger mark; a devis) passes here: the lines it sent are stored, the next save must not send them as new.
  const markCustomLinesSaved = (lines) => {
    for (const line of lines || []) savedCustomKeysRef.current.add(String(line.customKey));
  };
  // Rule 94 reading (loop t16 VS16-2) — the save rewrote the free lines (new row ids): the fiche kept open takes the ids its re-read answers,
  // on the lines it sent (by `customKey`, whatever was typed since), so a rename before the next save is found on its row as after a reload.
  const adoptStoredCustomIds = (sentLines, storedOptions) => {
    if (!storedCustomIdsByKey(sentLines, storedOptions)) return;
    setForm((prev) => ({ ...prev, customOptions: adoptStoredCustomLines(prev.customOptions, sentLines, storedOptions) }));
    // VS16-3 — the stored label a line takes is what the save wrote, not an edit: the clean baseline takes it too (as a reload's would).
    setInitialSnapshot((prevSnapshot) => {
      if (!prevSnapshot) return prevSnapshot;
      try {
        const snap = JSON.parse(prevSnapshot);
        if (!snap.form) return prevSnapshot;
        return JSON.stringify({ ...snap, form: { ...snap.form, customOptions: withoutRowIds(adoptStoredCustomLines(snap.form.customOptions, sentLines, storedOptions)) } });
      } catch { return prevSnapshot; }
    });
  };
  // ONE post-save sequence for every save that keeps the fiche open, a stay's and a devis's (loop t17 S17-1): the sent lines are marked
  // stored, the clean baseline becomes what was saved, THEN the stored ids and labels are adopted on the form and on that baseline. Returns
  // the adoption, which the caller runs once the stored lines are known (a devis's save answers them, a stay's re-read does).
  const settleSavedFiche = (savedSnapshot, sentLines) => {
    markCustomLinesSaved(sentLines);
    setInitialSnapshot(savedSnapshot);
    return (storedOptions) => adoptStoredCustomIds(sentLines, storedOptions);
  };
  const buildSelectedResourcesPayload = () => selectedResourcesPayload(form);

  // ONE body for every quote of the fiche's own figures (rule 94 reading, loop t16 S16-2 — `utils/ficheQuoteBody.js`): the live
  // preview, the save-time quote (its `resourceLines` are what the save stores), « Actualiser les tarifs » and the ledger re-quote — each
  // built when it is sent, so a save that kept the fiche open (stored row ids, lines no longer new) is in the next one (loop t17 UI17-1).
  const buildFicheQuoteBody = (overrides = {}) => ficheQuoteBody({
    form,
    propertyId: selectedProp,
    catalogue: propertyOptions,
    offeredOptionIds,
    lockedOptionUnits: shouldLockExistingPricing ? frozenOptionUnitByQuantityRef.current : {},
    lockedResourceUnits: shouldLockExistingPricing ? frozenResourceUnitByQuantityRef.current : {},
    forceCurrentPricing: useCurrentPricing,
    refreshTouristTax,
    reservationId: editingReservationId,
    devisId: editingDevisId,
    newDevisQuoteMarker,
    unlockPast: pastUnlocked,
    savedCustomKeys: savedCustomKeysRef.current,
    stayComposition,
  }, overrides);

  // ==================== CLIENT CREATE / EDIT ====================
  const closeCreateClient = () => {
    setCreateClientOpen(false);
    setNewClient(EMPTY_CLIENT);
    setClientDialogMode('create');
  };

  const openCreateClient = () => {
    setClientDialogMode('create');
    setNewClient(EMPTY_CLIENT);
    setCreateClientOpen(true);
  };

  // Edit the attached client's record in the SAME dialog/fields as create. Prefill instantly from
  // the cached client, then refine with the full record from the API.
  const openEditClient = () => {
    if (!form.clientId && pendingClient) {
      setClientDialogMode('edit');
      setNewClient({ ...EMPTY_CLIENT, ...pendingClient });
      setCreateClientOpen(true);
      return;
    }
    if (!form.clientId) return;
    setClientDialogMode('edit');
    setNewClient({ ...EMPTY_CLIENT, ...(selectedClient || {}) });
    setCreateClientOpen(true);
    clientsApi.getClient(form.clientId).then((c) => { if (c) setNewClient({ ...EMPTY_CLIENT, ...c }); }).catch(() => {});
  };

  const handleSaveClient = async (payload) => {
    if (clientDialogMode === 'edit' && !form.clientId && pendingClient) {
      setPendingClient(pendingClient.allowDuplicate ? { ...payload, allowDuplicate: true } : payload);
      closeCreateClient();
      return;
    }

    if (clientDialogMode === 'edit' && form.clientId) {
      const updatedRow = await clientsApi.updateClient(form.clientId, payload);
      const updated = updatedRow && updatedRow.id ? updatedRow : { ...(selectedClient || {}), ...payload, id: form.clientId };
      setSelectedClient(updated);
      setClients(prev => prev.map(client => (client.id === updated.id ? updated : client)));
    } else {
      // specs/clients/clients.md rule 12 — an email or phone already known: use that client, or — a couple or a
      // family sharing one phone — create a second one anyway (rule 14).
      const resolved = await resolveDuplicateClient(payload, { api: clientsApi, confirm });
      if (resolved.cancelled) return;
      if (resolved.existing) {
        const { existing } = resolved;
        setPendingClient(null);
        setForm(prev => ({ ...prev, clientId: existing.id }));
        setClients(prev => prev.some(client => client.id === existing.id) ? prev : [...prev, existing]);
        setClientSearchOpen(false);
        closeCreateClient();
        return;
      }
      payload = resolved.payload;
      if (!reservationId && !editingDevisId) {
        // specs/clients/clients.md rule 13 — nothing is written until the stay is.
        setPendingClient(payload);
        setForm(prev => ({ ...prev, clientId: null }));
        setClientSearchOpen(false);
        closeCreateClient();
        return;
      }
      const c = await clientsApi.createClient(payload);
      setForm(prev => ({ ...prev, clientId: c.id }));
      setClients(prev => prev.some(client => client.id === c.id) ? prev : [...prev, c]);
      setClientSearchOpen(false);
    }
    closeCreateClient();
  };

  // ==================== PROPERTY MANAGEMENT ====================
  // A change of « Logement » drops the options of the previous choice: the operator confirms it on a stored fiche or devis that has some to lose.
  // A new fiche holds only the defaults its first choice put in (Logement is its first field): they are swapped without a question.
  const confirmStayChange = async () => {
    if (isBlankNewBooking) return true;
    if (!(form.selectedOptions || []).length && !(form.customOptions || []).length) return true;
    return confirm({
      title: 'Changer de logement',
      message: 'Les options choisies seront remplacées par celles du nouveau choix.',
      confirmLabel: 'Changer',
      confirmColor: 'warning',
    });
  };

  // specs/reservations/multi-property-stays.md rule 1 — « Plusieurs logements » and « Privatisation du domaine » make the fiche composed; the plugin's
  // card starts the draft of the chosen mode, the party and the dates stay, the options go back to the new mode's defaults.
  const chooseStayComposition = async (pluginId, mode) => {
    if (stayComposition && stayComposition.plugin === pluginId && (stayComposition.mode || 'privatization') === mode) return;
    if (!(await confirmStayChange())) return;
    resetGroupDefaults();
    cautionAutoRef.current = null;
    setWelcomePackOptOut(new Set());
    setOfferedOptionIds(new Set());
    setForm((prev) => ({
      ...prev, selectedOptions: [], customOptions: [], singleBeds: '', doubleBeds: '', babyBeds: '', platform: 'direct',
    }));
    setCompositionChoice((prev) => ({ plugin: pluginId, mode, seq: (prev && typeof prev.seq === 'number' ? prev.seq : 0) + 1 }));
  };

  const handleReservationPropertyChange = async (propertyId) => {
    const nextPropertyId = Number(propertyId);
    if (!nextPropertyId) return;
    const previousDefaultCheckIn = stayDefaultCheckIn;
    const previousDefaultCheckOut = stayDefaultCheckOut;
    if (stayComposed && !(await confirmStayChange())) return;
    if (stayComposed) {
      setPluginDrafts({});
      setCompositionChoice((prev) => ({ plugin: null, mode: null, seq: (prev && typeof prev.seq === 'number' ? prev.seq : 0) + 1 }));
      resetGroupDefaults();
    }
    setSwitchingProperty(true);
    try {
      // specs/tech/reservations-backend-mvc.md rule 12 — only a complete, sound stay is quoted (the server refuses
      // the rest): a « Nouveau devis » switched before its dates are typed has no quote yet, like on opening.
      const hasStayRange = isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday });
      const [{ property: prop }, calc, allRes] = await Promise.all([
        loadPropertyContext(nextPropertyId, properties),
        hasStayRange ? reservationsApi.calculatePrice({
          propertyId: nextPropertyId,
          startDate: form.startDate,
          endDate: form.endDate,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          adults: form.adults,
          children: form.children,
          teens: form.teens,
          babyBeds: Number(form.babyBeds || 0),
          extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
          offeredOptionIds: Array.from(offeredOptionIds),
          platform: form.platform,
          touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
          autoOptionsInComplement: form.autoOptionsInComplement || [],
          refreshTouristTax,
          ...(editingReservationId ? { reservationId: editingReservationId } : {}),
          // A saved devis locks its prices while it is still valid — the server replays its stored
          // lines so this preview equals what the save will store (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 13).
          ...(editingDevisId ? { devisId: editingDevisId } : {}),
          ...newDevisQuoteMarker,
          ...unlockPayload,
        }) : null,
        reservationsApi.getReservations({ propertyId: nextPropertyId, view: 'occupancy' }),
      ]);

      // A different logement is a different pack — the refusals of the previous one mean nothing here.
      setWelcomePackOptOut(new Set());
      setReservations(allRes || []);
      setPricingQuote(calc);
      applyQuoteMinNights(calc);
      setUseCurrentPricing(false);
      // A quote of the previous logement still in flight would write its option lines back into the list cleared here
      // (rule 11): it is dropped, and the emptied offered set below asks the new logement's quote.
      pricingQuoteRequestRef.current += 1;
      setForm(prev => ({
        ...prev,
        selectedOptions: [],
        customOptions: [],
        selectedResources: [],
        singleBeds: '',
        doubleBeds: '',
        babyBeds: '',
        totalPrice: Number(calc?.totalPrice || 0),
        cautionAmount: prop?.defaultCautionAmount ?? 0,
        // specs/devis/devis-extras-parity-and-price-lock.md rule 3 — a time still at the previous logement's default takes the new one's; a time the operator chose stays.
        checkInTime: prev.checkInTime && prev.checkInTime !== previousDefaultCheckIn
          ? prev.checkInTime : (calc?.defaultCheckIn || prop?.defaultCheckIn || '15:00'),
        checkOutTime: prev.checkOutTime && prev.checkOutTime !== previousDefaultCheckOut
          ? prev.checkOutTime : (calc?.defaultCheckOut || prop?.defaultCheckOut || '10:00'),
      }));
      // specs/options/per-property-default-options.md rule 11 — the offered set belongs to the option list just
      // cleared: kept, the previous logement's « offert » defaults would make the same option free here.
      setOfferedOptionIds(new Set());

      await Promise.all([
        loadResourcesAvailability(form.startDate, form.endDate, nextPropertyId, editingReservationId || null),
        loadBabyBedAvailability(form.startDate, form.endDate, nextPropertyId, editingReservationId || null),
      ]);
      // §3.7 — re-apply defaults for the NEW property. We skip this when the user is editing an
      // existing reservation BUT switched property: per rule 30 the historical state stays frozen
      // — except the operator just reset their option list by changing property, so re-applying
      // the new property's defaults is the only sane behaviour. The `editingReservationId`
      // discriminator is intentionally NOT used here: changing property is an explicit reset.
      await applyPropertyDefaultsAsync(nextPropertyId);
    } finally {
      setSwitchingProperty(false);
    }
  };

  // ==================== CONFLICT CHECKING ====================
  const getTimeConflictState = (reservationForm) => computeTimeConflict({
    form: reservationForm,
    cleaning: selectedProperty ? (selectedProperty.cleaningHours ?? 3) : 3,
    others: editingReservationId ? reservations.filter(r => r.id !== editingReservationId) : reservations,
  });

  const getDateRangeConflictInfo = useCallback((startDate, endDate) => {
    if (!selectedProp || !startDate || !endDate || isClosedFiche) return null;
    const excludeId = editingReservationId || excludeReservationIdForDevis;
    return getRangeOccupancyConflictInfo({
      startDate,
      endDate,
      occupiedDates,
      reservations,
      excludeReservationId: excludeId,
    });
  }, [selectedProp, occupiedDates, editingReservationId, excludeReservationIdForDevis, reservations, isClosedFiche]);

  // ==================== SAVE & DELETE ====================
  const refreshToCurrentPricing = async () => {
    if (isReservationLocked) return;
    if (!editingReservationId && !isDevisMode) return;
    const proceed = await confirm({
      title: 'Actualiser les tarifs',
      message: isDevisMode
        ? 'Recalculer ce devis avec les derniers tarifs en vigueur ? Le prix saisi manuellement sera réinitialisé.'
        : 'Recalculer cette réservation avec les derniers tarifs en vigueur ? Les anciens prix restent conservés tant que la fiche n\'est pas enregistrée.',
      confirmLabel: 'Actualiser',
      cancelLabel: 'Annuler',
      confirmColor: 'warning',
    });
    if (!proceed) return;

    try {
      const calc = await reservationsApi.calculatePrice(buildFicheQuoteBody({
        lockedOptionUnits: {},
        lockedResourceUnits: {},
        forceCurrentPricing: true,
        customPrice: '',
      }));
      setPricingQuote(calc);
      applyQuoteMinNights(calc);
      setNightlyBreakdown(calc.nightlyBreakdown || []);
      setUseCurrentPricing(true);
      // Reverting to current pricing also clears any manual price override.
      setForm((prev) => applyQuoteToForm({ ...prev, customPrice: '' }, calc));
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible d\'actualiser les tarifs.' });
    }
  };

  // Saved: what was typed is the new reference, nothing stays flagged (specs/options/non-card-option-served-persons.md rule 23).
  const clearTypedCountFlags = () => {
    setForm((prev) => ({ ...prev, selectedOptions: withoutTypedAtTags(prev.selectedOptions) }));
    setPricingQuote((prev) => (prev ? { ...prev, typedCountAlerts: [] } : prev));
  };

  // specs/reservations/composed-stay-solo-parity.md rules 8-9 — a refusal that cannot be lifted ends on « Annuler » alone; reached from « Enregistrer et quitter » (the guard
  // hands over the leave it is carrying) it also offers « Quitter sans enregistrer ». « Annuler » leaves the fiche as it is: the guard's dialog is not asked again.
  const leaveActionRef = useRef(null);
  const refuseSave = async ({ title, message, details }) => {
    const leave = leaveActionRef.current;
    if (!leave) {
      await alert({ title, message, details });
      return;
    }
    const quit = await confirm({
      title, message, details, confirmLabel: 'Quitter sans enregistrer', cancelLabel: 'Annuler', confirmColor: 'warning',
    });
    if (quit === true) leave();
  };

  // specs/payments/payment-link-lifecycle.md rules 46, 55 — a devis saved, moved or made from this stay onto held or closed
  // nights: the stays that hold them, or the closure, each to open. True when the error was that refusal.
  const alertDevisDatesRefusal = async (err, title = 'Devis non enregistré') => {
    if (err?.code !== 'DATES_HELD' && err?.code !== 'CLOSED_DATES') return false;
    const records = err.code === 'DATES_HELD' ? err.stays : err.closures;
    await refuseSave({
      title,
      message: err.message,
      details: <ConflictList severity="error" items={(records || []).map((row) => ({ key: row.id, label: row.label, url: row.url }))} newTab={!downSm} />,
    });
    return true;
  };

  const saveReservationOnce = async (afterSaveAction = null, forceMinNights = false, forceCapacity = false, forceChangeover = false, forceMaxNights = false, forceOverpayment = false, forceTypedCounts = false) => {
    const safeAfterSaveAction = typeof afterSaveAction === 'function' ? afterSaveAction : null;

    if (!selectedProp) {
      await refuseSave({ title: 'Erreur', message: 'Logement à sélectionner.' });
      return false;
    }

    if (!form.startDate || !form.endDate) {
      await refuseSave({ title: 'Erreur', message: 'Dates à sélectionner.' });
      return false;
    }

    // specs/tech/reservations-backend-mvc.md rules 12-13 — a departure on or before the arrival, a stay too long or a date
    // past the horizon is refused here too.
    const datesMessage = stayDatesMessage(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday });
    if (datesMessage) {
      await refuseSave({ title: 'Erreur', message: datesMessage });
      return false;
    }

    if (!form.clientId && !pendingClient) {
      await refuseSave({ title: 'Erreur', message: 'Client à sélectionner.' });
      return false;
    }

    if (form.startDate < todayStr && !reservationId) {
      await refuseSave({ title: 'Conflit de réservation', message: 'Impossible de réserver dans le passé.' });
      return false;
    }

    // specs/reservations/edit-reservation-blocked-by-overlap.md — on an EXISTING reservation, don't re-block on a
    // pre-existing overlap / capacity conflict the edit didn't introduce (mirrors the server guard).
    // Compare the current form against the loaded snapshot (initialSnapshot = JSON of { selectedProp, form }).
    let loadedSnapshot = null;
    try { loadedSnapshot = initialSnapshot ? JSON.parse(initialSnapshot) : null; } catch { loadedSnapshot = null; }
    const loadedForm = loadedSnapshot && loadedSnapshot.form;
    const placementUnchanged = Boolean(reservationId && loadedForm
      && isPlacementUnchanged({ loadedProp: loadedSnapshot.selectedProp, loadedForm, selectedProp, form }));

    // specs/payments/payment-link-lifecycle.md rule 46 — a devis blocks nothing and is refused only on nights a stay holds,
    // which the server judges (409 DATES_HELD with the stays): the fiche's occupancy check is for reservations.
    if (!placementUnchanged && !isDevisMode) {
      const dateRangeConflictInfo = getDateRangeConflictInfo(form.startDate, form.endDate);
      if (dateRangeConflictInfo) {
        await refuseSave({ title: 'Conflit de réservation', message: dateRangeConflictInfo.message });
        return false;
      }

      const timeConflictState = getTimeConflictState(form);
      if (timeConflictState.message) {
        await refuseSave({ title: 'Conflit de réservation', message: timeConflictState.message });
        return false;
      }
    }

    for (const sr of (form.selectedResources || [])) {
      const resource = availableResources.find(r => r.id === sr.resourceId);
      if (!resource) continue;
      if (resource.isComplex || resource.priceType === 'per_hour') continue;
      if ((Number(sr.quantity) || 0) > Number(resource.available || 0)) {
        await refuseSave({ title: 'Conflit de réservation', message: `La ressource '${resource.name}' n'est plus disponible en quantité suffisante.` });
        return false;
      }
    }

    try {
      // Rule 94 reading (loop t16 S16-2) — the save prices the very body the live preview priced, unlock included.
      const quote = await reservationsApi.calculatePrice(buildFicheQuoteBody());
      setPricingQuote(quote);
      applyQuoteMinNights(quote);

      // specs/reservations/platform-stays-always-saveable.md rule 3 — the SERVER says whether this save judges the
      // capacity (never for a platform stay, nor when neither the party nor the property moved).
      // specs/reservations/composed-stay-solo-parity.md rule 7 — the beds above the inventory are lifted by the same « Forcer l'enregistrement » (the server lifts the beds guard with it).
      const guestsRefused = exceedsGuestCapacity && quote.capacityJudged !== false;
      const bedsRefused = exceedsSingleBedsLimit || exceedsDoubleBedsLimit;
      if ((guestsRefused || bedsRefused) && !forceCapacity) {
        const capacityParts = [];
        if (exceedsGuestsCapacity) capacityParts.push(`voyageurs: ${guestsCount}/${maxGuestsAllowed}`);
        if (exceedsBabiesCapacity) capacityParts.push(`bébés: ${babiesCount}/${maxBabiesAllowed}`);
        const guestsMessage = `Le nombre de personnes dépasse la capacité configurée (${capacityParts.join(' • ')}).`;
        const bedsMessage = 'Le nombre de lits saisi dépasse la capacité configurée du logement.';
        const proceed = await confirm({
          title: guestsRefused ? 'Capacité du logement dépassée' : 'Lits au-delà de la capacité',
          message: `${[guestsRefused ? guestsMessage : null, bedsRefused ? bedsMessage : null].filter(Boolean).join(' ')} Forcer l'enregistrement ?`,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (proceed) {
          return await saveReservationOnce(safeAfterSaveAction, forceMinNights, true, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
        }
        return false;
      }
      if (quote.minNightsBreached && !forceMinNights) {
        const proceed = await confirm({
          title: 'Durée minimale non respectée',
          message: `Cette réservation contient ${quote.nights} nuit(s), inférieur au minimum requis de ${quote.requiredMinNights} nuit(s). Forcer l'enregistrement ?`,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(safeAfterSaveAction, true, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
      }

      // specs/pricing/tariff-recipes.md §3.4 rule 23 — changeover breach: same confirm + force-override
      // pattern as the minimum-nights guard just above.
      if (quote.changeoverBreached && !forceChangeover) {
        const parts = [];
        if (quote.changeoverArrivalBreached) parts.push(`une arrivée le ${quote.requiredArrivalDayLabel}`);
        if (quote.changeoverDepartureBreached) parts.push(`un départ le ${quote.requiredDepartureDayLabel}`);
        const proceed = await confirm({
          title: 'Jour de changement non respecté',
          message: `Ces dates imposent ${parts.join(' et ')}. Forcer l'enregistrement ?`,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, true, forceMaxNights, forceOverpayment, forceTypedCounts);
      }

      // specs/pricing/tariff-recipes.md §3.4 rule 20bis — maximum stay, mirror of the minimum guard.
      if (quote.maxNightsBreached && !forceMaxNights) {
        const proceed = await confirm({
          title: 'Durée maximale dépassée',
          message: `Cette réservation contient ${quote.nights} nuit(s), au-delà du maximum autorisé de ${quote.requiredMaxNights} nuit(s). Forcer l'enregistrement ?`,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, true, forceOverpayment, forceTypedCounts);
      }

      // specs/options/non-card-option-served-persons.md rule 22 — same confirm + force-override as the stay
      // guards above; the server decides which lines, and refuses the save without this answer.
      if (quote.typedCountAlerts?.length > 0 && !forceTypedCounts) {
        const proceed = await confirm({
          title: 'Quantités saisies à vérifier',
          message: quote.typedCountAlerts.map((alert) => `${alert.title} : ${alert.typed}. ${alert.label}.`).join(' '),
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, true);
      }

      if (isDevisMode) {
        const devisPayload = {
          propertyId: Number(selectedProp),
          ...(stayComposition ? { stayComposition } : {}),
          clientId: form.clientId,
          ...(!form.clientId && pendingClient && !editingDevisId ? { newClient: pendingClient } : {}),
          startDate: form.startDate,
          endDate: form.endDate,
          adults: form.adults,
          children: form.children,
          teens: form.teens,
          babies: form.babies,
          singleBeds: form.singleBeds === '' ? null : Number(form.singleBeds),
          doubleBeds: form.doubleBeds === '' ? null : Number(form.doubleBeds),
          babyBeds: form.babyBeds === '' ? null : Number(form.babyBeds),
          breakfastTime: form.breakfastTime || null,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          platform: form.platform,
        touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
        autoOptionsInComplement: form.autoOptionsInComplement || [],
        refreshTouristTax,
          status: form.status || 'draft',
          totalPrice: quote.totalPrice,
          touristTaxRate: quote.touristTaxRate || 0,
          touristTaxTotal: quote.touristTaxTotal || 0,
          discountPercent: form.discountPercent,
          discountTarget: form.discountTarget,
          ...stayDiscountFieldsOf(form, quote.platformSale),
          finalPrice: quote.finalPrice,
          customPrice: form.customPrice,
          extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
          depositAmount: quote.depositAmount,
          depositDueDate: quote.depositDueDate,
          balanceAmount: quote.balanceAmount,
          balanceDueDate: quote.balanceDueDate,
          cautionAmount: form.cautionAmount,
          notes: form.notes,
          offeredOptionIds: Array.from(offeredOptionIds),
          selectedOptions: buildSelectedOptionsPayload(),
          customOptions: buildCustomOptionsPayload(),
          // Engine output, exactly like `resources` on a reservation save: it already carries the
          // hourly sessions, the billed units and the routing.
          selectedResources: quote.resourceLines,
          // « Actualiser les tarifs » is the one way to re-price a devis that is still valid — the
          // server otherwise replays the prices it was quoted at (specs/devis/devis-extras-parity-and-price-lock.md
          // §3 rules 13 + 15).
          refreshPricingToCurrent: useCurrentPricing,
          forceTypedCounts,
          // 2026-06-06 — bilingual devis PDF (specs/devis/devis-english-language.md §3 rule 1).
          // Defaults to 'fr' for new devis; persists whatever the operator picked.
          pdfLanguage: form.pdfLanguage || 'fr',
        };

        if (editingDevisId) {
          const savedDevis = await devisApi.updateDevis(editingDevisId, {
            ...devisPayload,
            loadedUpdatedAt: overwriteOnceRef.current ? undefined : (loadedUpdatedAtRef.current || undefined),
          });
          settleSavedFiche(formSnapshot, devisPayload.customOptions)(savedDevis?.options);
          if (overwriteOnceRef.current) loadedUpdatedAtRef.current = savedDevis?.updatedAt || null;
          overwriteOnceRef.current = false;
          if (savedDevis?.retiredPaymentLinks) showSuccess('Devis enregistré. Le lien de paiement en cours est retiré : le montant a changé.');
          // Rule 48 — the marker is live: moved onto free nights, the devis is no longer « Dates prises ».
          setDatesTaken(savedDevis?.datesTaken || null);
          // specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.2 rule 7 reading R32-RES-M1 — the chip shows the validity the save
          // wrote; a quote the save re-issued is re-read so its price lock follows the new promise.
          if (savedDevis) {
            setDevisValidity({
              validUntil: savedDevis.validUntil || null,
              expired: Boolean(savedDevis.expired),
              extendable: Boolean(savedDevis.extendable),
              converted: savedDevis.status === 'converted',
            });
            if (Boolean(savedDevis.expired) !== devisValidity.expired) setReloadToken((token) => token + 1);
          }
          clearTypedCountFlags();
          if (safeAfterSaveAction) {
            safeAfterSaveAction();
          }
          return true;
        } else {
          const created = await devisApi.createDevis(devisPayload);
          // Rule 52 (audit R25 N1, D1) — the prefilled entry carries the draft and its client: Back must not re-open
          // them, whichever save created the devis, the bar's or « Enregistrer et quitter ».
          if (created?.id && prefillDevis && safeAfterSaveAction) {
            navigate(`/reservations/new?mode=devis&devisId=${created.id}`, { replace: true });
          }
          if (safeAfterSaveAction) {
            safeAfterSaveAction();
          } else if (created?.id) {
            navigate(`/reservations/new?mode=devis&devisId=${created.id}`, { replace: Boolean(prefillDevis) });
          } else {
            navigate('/devis');
          }
          return true;
        }
      } else if (reservationId) {
        const sentCustomOptions = buildCustomOptionsPayload();
        await reservationsApi.updateReservation(reservationId, {
          ...unlockPayload,
          loadedUpdatedAt: overwriteOnceRef.current ? undefined : (loadedUpdatedAtRef.current || undefined),
          propertyId: Number(selectedProp),
          ...(stayComposition ? { stayComposition } : {}),
          clientId: form.clientId,
          // '' = keep the existing number; a non-empty value is an override (unique-checked server-side).
          reservationNumber: form.reservationNumber || '',
          startDate: form.startDate,
          endDate: form.endDate,
          adults: form.adults,
          children: form.children,
          teens: form.teens,
          babies: form.babies,
          singleBeds: form.singleBeds === '' ? null : Number(form.singleBeds),
          doubleBeds: form.doubleBeds === '' ? null : Number(form.doubleBeds),
          babyBeds: form.babyBeds === '' ? null : Number(form.babyBeds),
          breakfastTime: form.breakfastTime || null,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          platform: form.platform,
        touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
        autoOptionsInComplement: form.autoOptionsInComplement || [],
        refreshTouristTax,
          totalPrice: quote.totalPrice,
          discountPercent: form.discountPercent,
          discountTarget: form.discountTarget,
          ...stayDiscountFieldsOf(form, quote.platformSale),
          finalPrice: quote.finalPrice,
          customPrice: form.customPrice,
          extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
          depositAmount: quote.depositAmount,
          depositDueDate: quote.depositDueDate,
          // Manual deposit override (specs/payments/editable-deposit-amount.md): '' → null = automatic.
          depositAmountOverride: form.depositAmountOverride === '' ? null : Number(form.depositAmountOverride),
          // specs/sas/adjustable-complement-amounts.md §3.2 — the operator's complement rides every quote and
          // every save, so the preview, the fiche total and the stored amount can never disagree.
          complementAmountOverride: form.complementAmountOverride === '' ? null : Number(form.complementAmountOverride),
          endOfStayComplementAmountOverride: form.endOfStayComplementAmountOverride === '' ? null : Number(form.endOfStayComplementAmountOverride),
          // Per-reservation deposit opt-out (specs/payments/disable-deposit-per-reservation.md).
          // When ON, depositPaid + depositPaidDate are force-zeroed both client-side here
          // and server-side in reservationsController.update.
          depositDisabled: Boolean(form.depositDisabled),
          depositPaid: form.depositDisabled ? false : form.depositPaid,
          depositPaidDate: form.depositDisabled ? null : (form.depositPaidDate || null),
          balanceAmount: quote.balanceAmount,
          balanceDueDate: quote.balanceDueDate,
          balancePaid: form.balancePaid,
          balancePaidDate: form.balancePaidDate || null,
          complementPaid: form.complementPaid,
          complementPaidDate: form.complementPaidDate || null,
          complementAmount: quote.complementAmount,
          platformCommissionAmount: form.platformCommissionAmount === '' ? null : form.platformCommissionAmount,
          acompteCommissionAmount: form.acompteCommissionAmount === '' ? null : form.acompteCommissionAmount,
          platformGrossAmount: form.platformGrossAmount === '' ? null : form.platformGrossAmount,
          platformPayoutAmount: form.platformPayoutAmount === '' ? null : form.platformPayoutAmount,
          platformTouristTaxAmount: form.platformTouristTaxAmount === '' ? null : form.platformTouristTaxAmount,
          platformOptionsAmount: form.platformOptionsAmount === '' ? null : form.platformOptionsAmount,
          cautionAmount: form.cautionAmount,
          // specs/payments/reservation-payment-ledger.md rule 13 — the caution columns are not sent: only the
          // payment PATCH changes them. Rule 23 — the ledger edit this save carries, for the history.
          ledgerAmountEdit: ledgerEditMarkerRef.current || undefined,
          notes: form.notes,
          refreshPricingToCurrent: useCurrentPricing,
          forceMinNights,
          forceCapacity,
          forceChangeover,
          forceMaxNights,
          forceOverpayment,
          forceTypedCounts,
          ...(heatingMoveConfirmedRef.current ? { confirmHeatingMove: true } : {}),
          offeredOptionIds: Array.from(offeredOptionIds),
          options: buildSelectedOptionsPayload(),
          customOptions: sentCustomOptions,
          resources: quote.resourceLines,
        });
        const adoptStored = settleSavedFiche(formSnapshot, sentCustomOptions);
        const overwritten = overwriteOnceRef.current;
        overwriteOnceRef.current = false;
        ledgerEditMarkerRef.current = null;
        // Rule 7 — the stored ledger is what the fiche shows once clean again: re-read it after a save (and the live
        // « Dates prises » marker, specs/payments/payment-link-lifecycle.md rule 48).
        reservationsApi.getReservation(reservationId).then((r) => { if (overwritten) loadedUpdatedAtRef.current = r.updatedAt || null; setDatesTaken(r.datesTaken || null); setStoredLedger(r.ledger || null); setStoredHeadline(r.storedHeadline || null); setStoredSummary(r.storedSummary || null); setStoredDepositDisabledLockedReason(r.depositDisabledLockedReason || null); setGeneralDepositOff(Boolean(r.generalDepositOff)); setMidStayNoteLocks(r.midStayNoteLocks || {}); setRefundedLoweredKeys(new Set((r.refundedLoweredLines || []).map((line) => line.key))); setConvertToDevisLockedReason(r.convertToDevisLockedReason || null); setInstallmentPlan(r.installmentPlan || null); adoptStored(r.options); }).catch(() => {});
        clearTypedCountFlags();
        if (safeAfterSaveAction) {
          safeAfterSaveAction();
          // The page stays open: refetch so the server's `editLock` (floors, window) is fresh. Only on a
          // locked fiche: elsewhere the after-save action is the ledger's mark, whose form must stay
          // open to show a refusal (specs/payments/reservation-payment-ledger.md rules 9-10) — a full reload
          // would close it — and a locked fiche never saves whole to mark a payment.
          if (isReservationLocked) setReloadToken((token) => token + 1);
        } else {
          navigateBackWithFrom(navigate, buildBackUrlWithReservationFocus());
        }
        return true;
      } else {
        await reservationsApi.createReservation({
          ...unlockPayload,
          propertyId: Number(selectedProp),
          ...(stayComposition ? { stayComposition } : {}),
          clientId: form.clientId,
          ...(!form.clientId && pendingClient ? { newClient: pendingClient } : {}),
          // Optional override; blank → the server generates the AAAA-MM-### number.
          reservationNumber: form.reservationNumber || '',
          startDate: form.startDate,
          endDate: form.endDate,
          adults: form.adults,
          children: form.children,
          teens: form.teens,
          babies: form.babies,
          singleBeds: form.singleBeds === '' ? null : Number(form.singleBeds),
          doubleBeds: form.doubleBeds === '' ? null : Number(form.doubleBeds),
          babyBeds: form.babyBeds === '' ? null : Number(form.babyBeds),
          breakfastTime: form.breakfastTime || null,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          platform: form.platform,
        touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
        autoOptionsInComplement: form.autoOptionsInComplement || [],
        refreshTouristTax,
          totalPrice: quote.totalPrice,
          discountPercent: form.discountPercent,
          discountTarget: form.discountTarget,
          ...stayDiscountFieldsOf(form, quote.platformSale),
          finalPrice: quote.finalPrice,
          customPrice: form.customPrice,
          extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
          depositAmount: quote.depositAmount,
          depositDueDate: quote.depositDueDate,
          // Manual deposit override (specs/payments/editable-deposit-amount.md): '' → null = automatic.
          depositAmountOverride: form.depositAmountOverride === '' ? null : Number(form.depositAmountOverride),
          // specs/sas/adjustable-complement-amounts.md §3.2 — the operator's complement rides every quote and
          // every save, so the preview, the fiche total and the stored amount can never disagree.
          complementAmountOverride: form.complementAmountOverride === '' ? null : Number(form.complementAmountOverride),
          endOfStayComplementAmountOverride: form.endOfStayComplementAmountOverride === '' ? null : Number(form.endOfStayComplementAmountOverride),
          balanceAmount: quote.balanceAmount,
          balanceDueDate: quote.balanceDueDate,
          platformCommissionAmount: form.platformCommissionAmount === '' ? null : form.platformCommissionAmount,
          acompteCommissionAmount: form.acompteCommissionAmount === '' ? null : form.acompteCommissionAmount,
          platformGrossAmount: form.platformGrossAmount === '' ? null : form.platformGrossAmount,
          platformPayoutAmount: form.platformPayoutAmount === '' ? null : form.platformPayoutAmount,
          platformTouristTaxAmount: form.platformTouristTaxAmount === '' ? null : form.platformTouristTaxAmount,
          platformOptionsAmount: form.platformOptionsAmount === '' ? null : form.platformOptionsAmount,
          cautionAmount: form.cautionAmount,
          notes: form.notes,
          forceMinNights,
          forceCapacity,
          forceChangeover,
          forceMaxNights,
          forceTypedCounts,
          offeredOptionIds: Array.from(offeredOptionIds),
          options: buildSelectedOptionsPayload(),
          customOptions: buildCustomOptionsPayload(),
          resources: quote.resourceLines,
        });
        setInitialSnapshot(formSnapshot);
        clearTypedCountFlags();
        if (safeAfterSaveAction) {
          safeAfterSaveAction();
        } else {
          navigateBackWithFrom(navigate, buildBackUrlWithReservationFocus());
        }
        return true;
      }
    } catch (err) {
      if (err?.code === 'MIN_NIGHTS' && !forceMinNights) {
        const proceed = await confirm({
          title: 'Durée minimale non respectée',
          message: err.message || 'La durée minimale configurée pour cette saison n\'est pas respectée. Forcer l\'enregistrement ?',
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (proceed) {
          return await saveReservationOnce(safeAfterSaveAction, true, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
        }
        return false;
      }
      if (err?.code === 'CHANGEOVER' && !forceChangeover) {
        const proceed = await confirm({
          title: 'Jour de changement non respecté',
          message: err.message || 'Le jour d\'arrivée ou de départ imposé pour ces dates n\'est pas respecté. Forcer l\'enregistrement ?',
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (proceed) {
          return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, true, forceMaxNights, forceOverpayment, forceTypedCounts);
        }
        return false;
      }
      // specs/payments/reservation-refunds.md rule 34 — the save would leave more collected than the stay now
      // costs. Confirmed, it is saved, the fiche stays open and the refund dialog opens on the amount.
      if (err?.code === 'OVERPAID' && !forceOverpayment) {
        const proceed = await confirm({
          title: 'Trop-perçu',
          message: err.message || 'Le nouveau total est inférieur au montant encaissé.',
          confirmLabel: 'Enregistrer et rembourser',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(
          safeAfterSaveAction || (() => openOverpaymentRefund(Number(err.overpaymentTtc || 0), err.overpaymentLines, err.overpaymentMethod, err.overpaymentCash)),
          forceMinNights, forceCapacity, forceChangeover, forceMaxNights, true, forceTypedCounts,
        );
      }
      if (err?.code === 'MAX_NIGHTS' && !forceMaxNights) {
        const proceed = await confirm({
          title: 'Durée maximale dépassée',
          message: err.message || 'La durée maximale configurée pour cette saison est dépassée. Forcer l\'enregistrement ?',
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (proceed) {
          return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, true, forceOverpayment, forceTypedCounts);
        }
        return false;
      }
      // specs/guest-app/guest-bath-session-move.md rule 8 — a bath that heats or is lit is not moved without a word: confirmed, the same save goes again.
      if (err?.code === 'SESSION_MOVE_LOCKED' && !heatingMoveConfirmedRef.current) {
        const proceed = await confirm({
          title: 'Le bain est déjà en chauffe',
          message: 'Le déplacer quand même ?',
          confirmLabel: 'Déplacer quand même',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        heatingMoveConfirmedRef.current = true;
        try {
          return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
        } finally {
          heatingMoveConfirmedRef.current = false;
        }
      }
      if (err?.code === 'STALE_FICHE') {
        overwriteOnceRef.current = false;
        const choice = await confirm({
          title: 'Fiche modifiée entre-temps',
          message: 'Recharger efface la saisie en cours. Enregistrer écrase la version à jour.',
          confirmLabel: 'Recharger',
          secondaryLabel: 'Enregistrer quand même',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (choice === true) setReloadToken((token) => token + 1);
        if (choice === 'secondary') {
          overwriteOnceRef.current = true;
          try {
            return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
          } finally {
            overwriteOnceRef.current = false;
          }
        }
        return false;
      }
      if (await alertDevisDatesRefusal(err)) return false;
      if (STAY_COMPOSITION_REFUSALS.has(err?.code)) {
        setStayRefusal({ code: err.code, field: err.field || null, message: err.message });
        return false;
      }
      await refuseSave({ title: 'Erreur', message: err.message });
      // The end-of-stay complement was collected elsewhere while this fiche was open: reload it so the
      // extras card shows its locked state (specs/sas/mid-stay-extras-on-locked-fiche.md).
      if (err?.code === 'MID_STAY_EXTRAS_CLOSED') setReloadToken((token) => token + 1);
      return false;
    }
  };

  const handleDeleteReservation = async () => {
    if (!reservationId) return;
    const isLockedReservation = Boolean(existingReservationLocked && !pastUnlocked);
    if (isLockedReservation) {
      await alert({
        title: 'Suppression impossible',
        message: 'Cette réservation n\'est plus modifiable. Seules les réservations à venir peuvent être modifiées.',
      });
      return;
    }
    const ok = await confirm({
      title: 'Confirmer la suppression',
      message: 'Supprimer cette réservation ? Cette action est irréversible.',
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      await reservationsApi.deleteReservation(reservationId, { unlockPast: pastUnlocked });
      navigateBackWithFrom(navigate, from);
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message });
    }
  };

  // specs/payments/payment-schedule-and-cancellation.md §3.5 — cancelling for non-payment. Unlike a delete,
  // the reservation survives: its dates go back on sale, its acompte is requalified into an
  // indemnity, and the fiche stays readable. So we reload rather than navigate away.
  const handleCancelReservation = async ({ reason, notifyClient }) => {
    if (!reservationId) return;
    setCancelBusy(true);
    try {
      const result = await reservationsApi.cancelReservation(reservationId, { reason, notifyClient });
      setCancelDialogOpen(false);
      await alert({
        title: 'Séjour annulé',
        message: [
          result?.indemnityAmount > 0
            ? `Les dates sont remises à la vente. ${formatCurrency(result.indemnityAmount)} conservés à titre d'indemnité (hors TVA).`
            : 'Les dates sont remises à la vente. Rien n\'est conservé en indemnité.',
          // Rule 60 reading (audit R45-C-L1) — the sum the notice states, when it is not the indemnity alone.
          result?.keptFromGuest > 0 && Math.round(result.keptFromGuest * 100) !== Math.round((result.indemnityAmount || 0) * 100)
            ? `Somme conservée : ${formatCurrency(result.keptFromGuest)}.`
            : null,
          // specs/plugins/plugins-phase-3a-online-payment.md rule 9 — worded by the server.
          result?.paymentLinksWarning,
          // specs/emails/email-language-fr-en.md rule 12 — the notice asked for and not sent, worded by the server.
          result?.emailWarning,
        ].filter(Boolean).join(' '),
      });
      navigateBackWithFrom(navigate, from);
    } catch (err) {
      await alert({ title: 'Annulation impossible', message: err.message });
    } finally {
      setCancelBusy(false);
    }
  };

  // Every save-first caller (PDF, payment or balance request, status « Accepté », the unsaved-changes dialog, a note, a ledger mark)
  // passes here: mid-switch the logement is the new one while the options are still the old one's (per-property-default-options
  // rule 11); during a panel sale's re-read the form is older than the server's and would delete the sold line (pricing-components
  // rule 101); and while a save is on its way a second one would send the same version and be refused STALE_FICHE after the first
  // lands (rule 101 reading loop t16). The ref answers before React re-renders, so two clicks in one frame cannot both pass.
  const handleSaveReservation = async (...args) => {
    if (saveBlocked || saveInFlightRef.current) return false;
    saveInFlightRef.current = true;
    setSaving(true);
    try {
      return await saveReservationOnce(...args);
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
    }
  };

  // « Enregistrer et quitter »: the leave rides along while the save runs, so a refusal that cannot be lifted can offer « Quitter sans enregistrer » (rule 9).
  const handleSaveAndLeave = async (leave) => {
    leaveActionRef.current = typeof leave === 'function' ? leave : null;
    try {
      return await handleSaveReservation(leave);
    } finally {
      leaveActionRef.current = null;
    }
  };

  const { requestLeave, dialog: unsavedDialog } = useUnsavedGuard({
    isDirty,
    save: handleSaveAndLeave,
    saveDisabledReason: saveBlocked ? SAVE_BLOCKED_REASON : null,
  });

  // Bar-button entry point: handleSaveReservation toggles the `saving` flag around the (recursive) save so the bar Save shows a
  // spinner and can't be double-submitted. specs/design-system/ds-sweep-reservations.md rule 1.
  // Rule 101 — the quiet re-read after a write of « Ventes du séjour » (and its retry when it failed).
  // Rule 94 (reading 2026-11-17, loop t16 UI16-2) — the admin unlock re-asks the quote with `unlockPast`; what that quote writes
  // (an unlocked routing's balance) is not an edit: a clean fiche takes its baseline again once it lands, as after a mark.
  const unlockFiche = () => {
    if (!isDirtyRef.current) resnapshotAfterQuoteRef.current = { quote: pricingQuoteRef.current };
    setPastUnlocked(true);
  };
  const rereadFiche = () => { quietReloadRef.current = true; setRereading(true); setReloadToken((token) => token + 1); };

  const handleSaveClick = () => {
    // specs/reservations/manual-price-on-placement-change.md rule 16 — a pending review is answered before any save.
    if (manualPriceReviewAwaited) return;
    if (manualPriceReview) { setMiniSelectionAnchor(''); return; }
    handleSaveReservation();
  };

  // specs/sas/mid-stay-notes.md §4.2 — a note validated with a catalogue addition must go through the
  // STANDARD save (pricing engine, planning cards, laundry counts…) before it can be settled: the
  // note never bypasses the normal pipeline. `handleSaveReservation(action)` runs the action instead
  // of navigating away, so the operator stays on the fiche.
  const saveThenRun = useCallback((action) => handleSaveReservation(action), [handleSaveReservation]);

  // Re-read the money the server owns after a note was settled / cancelled. Only the finance fields
  // are patched: the rest of the form is the operator's (possibly dirty) draft and must not move.
  // Best effort (specs/sas/mid-stay-notes.md rule 24 reading R32-C-L2): the re-read follows a write whose outcome is already
  // known, so a failed one never turns a stored write into an error, nor leaves a dialog or a mark waiting.
  const reloadReservationFinance = useCallback(async () => {
    if (!editingReservationId) return;
    let res;
    try { res = await reservationsApi.getReservation(editingReservationId); } catch { return; }
    setStoredLedger(res.ledger || null);
    // specs/pricing/pricing-components.md rule 108 — a refund on the trop-perçu (or its deletion) moves the lines that are no longer put back.
    setRefundedLoweredKeys(new Set((res.refundedLoweredLines || []).map((line) => line.key)));
    // The sold lines moved with the write (specs/payments/reservation-refunds.md rule 43): the refund dialog reads them.
    setRefundRegister({
      refunds: res.refunds || [],
      refundableLines: res.refundableLines || [],
      refundTotals: res.refundTotals || { book: 0, withCash: 0 },
      collectedTtc: Number(res.collectedTtc || 0),
    });
    // specs/accounting/qonto-bank-reconciliation.md rule 39 — the plugins' blocks follow a write that moved the money.
    setPluginBlocks(res.pluginBlocks || {});
    setStoredHeadline(res.storedHeadline || null);
    setStoredSummary(res.storedSummary || null);
    setStoredSaleDetail(res.saleDetail || null);
    setStoredDepositDisabledLockedReason(res.depositDisabledLockedReason || null);
    setMidStayNoteLocks(res.midStayNoteLocks || {});
    setStoredTaxInComplementLockedReason(res.touristTaxInComplementLockedReason || null);
    setConvertToDevisLockedReason(res.convertToDevisLockedReason || null);
    setInstallmentPlan(res.installmentPlan || null);
    const serverWritten = {
      // L'état d'encaissement du complément d'arrivée est écrit par le serveur (les boutons de la
      // carte le PATCHent immédiatement) : le relire ici évite que le formulaire et la base ne
      // divergent, ce qui faisait échouer la fusion des cartes après un dé-marquage.
      complementPaid: Boolean(res.complementPaid),
      complementPaidDate: res.complementPaidDate || '',
      complementPaidCash: Boolean(res.complementPaidCash),
      // specs/payments/single-payment-from-the-fiche.md rule 11bis — les deux échéances du séjour aussi.
      // « Encaisser en une fois » les marque payées côté serveur ; sans ce rafraîchissement le
      // formulaire gardait « non payé », l'affichage retombait dessus au premier re-rendu, et
      // l'enregistrement suivant renvoyait la valeur périmée — ce qui dissolvait le paiement unique.
      depositPaid: Boolean(res.depositPaid),
      depositPaidDate: res.depositPaidDate || '',
      depositPaidCash: Boolean(res.depositPaidCash),
      balancePaid: Boolean(res.balancePaid),
      balancePaidDate: res.balancePaidDate || '',
      balancePaidCash: Boolean(res.balancePaidCash),
      endOfStayComplementAmount: Number(res.endOfStayComplementAmount || 0),
      endOfStayComplementPaid: Boolean(res.endOfStayComplementPaid),
      endOfStayComplementPaidDate: res.endOfStayComplementPaidDate || '',
      endOfStayComplementPaidCash: Boolean(res.endOfStayComplementPaidCash),
      endOfStayComplementDetail: res.endOfStayComplementDetail || null,
      midStaySettledNotes: res.midStaySettledNotes || null,
      arrivalPayment: res.arrivalPayment || null,
      arrivalComplementLines: res.arrivalComplementLines || [],
      checkoutComplement: res.checkoutComplement || null,
      complementDeferredToCheckout: Boolean(res.complementDeferredToCheckout),
      // specs/payments/reservation-payment-ledger.md — the caution is written by the PATCH only (rule 13), and
      // the ledger as stored (rule 1).
      cautionReceived: Boolean(res.cautionReceived),
      cautionReceivedDate: res.cautionReceivedDate || '',
      cautionReturned: Boolean(res.cautionReturned),
      cautionReturnedDate: res.cautionReturnedDate || '',
      cautionAmount: res.cautionAmount,
      platformPayoutAmount: res.platformPayoutAmount == null ? '' : res.platformPayoutAmount,
      platformCommissionAmount: res.platformCommissionAmount == null ? '' : res.platformCommissionAmount,
      // specs/platforms/platform-statement-after-payout.md rule 5 — the statement written by its own PATCH, and the solde it moved.
      platformGrossAmount: res.platformGrossAmount == null || res.platformGrossAmount === '' ? '' : res.platformGrossAmount,
      platformTouristTaxAmount: res.platformTouristTaxAmount == null ? '' : res.platformTouristTaxAmount,
      platformOptionsAmount: res.platformOptionsAmount == null ? '' : res.platformOptionsAmount,
      acompteCommissionAmount: res.acompteCommissionAmount == null ? '' : res.acompteCommissionAmount,
      balanceAmount: Number(res.balanceAmount || 0),
      // Rule 35 — undoing a received acompte freezes it server-side: the form must carry it on.
      depositAmountOverride: res.depositAmountOverride === '' || res.depositAmountOverride == null ? '' : Number(res.depositAmountOverride),
      endOfStayComplementAmountOverride: res.endOfStayComplementAmountOverride == null ? '' : res.endOfStayComplementAmountOverride,
      endOfStayComplementAmountAuto: Number(res.endOfStayComplementAmountAuto || 0),
      complementAdjustment: res.complementAdjustment || null,
    };
    if (!isDirtyRef.current) resnapshotAfterQuoteRef.current = { quote: pricingQuoteRef.current };
    setForm((prev) => ({ ...prev, ...serverWritten }));
    // Review of #727 (H2) — what the server just wrote is not an edit of the operator: the clean
    // baseline moves with it, so a mark never makes the fiche « modified ».
    // Both baselines: the frozen one (once the first quote has landed) and the loaded form the baseline is
    // derived from before that — whichever is current moves with what the server wrote.
    const withServerWritten = (prevSnapshot) => {
      if (!prevSnapshot) return prevSnapshot;
      try {
        const snap = JSON.parse(prevSnapshot);
        return JSON.stringify({ ...snap, form: { ...snap.form, ...serverWritten } });
      } catch { return prevSnapshot; }
    };
    setInitialSnapshot(withServerWritten);
    setLoadedSnapshot(withServerWritten);
    // Le devis live dépend de l'état serveur qu'on vient de changer (report du complément, note
    // encaissée / ajustée) : sans ce rafraîchissement, le panneau de droite garderait l'ancien split
    // pendant que la carte affiche déjà le nouveau (specs/sas/defer-arrival-complement-to-checkout.md
    // §3.3 rule 16).
    setRefundsVersion((v) => v + 1);
  }, [editingReservationId]);

  // ── specs/payments/reservation-payment-ledger.md — the ledger's round-trips ───────────────────────────────
  // Rule 21 — the amount editor asks the live quote; the server answers the refusal or the effects.
  // The body is the fiche's as it stands (rule 94 reading, loop t17 UI17-1), never the one the last live quote cached.
  const checkLedgerEdit = async (row, amount) => {
    if (!selectedProp || !form.startDate || !form.endDate) return { ok: false, reason: 'Calcul en cours : réessayer.' };
    const quote = await reservationsApi.calculatePrice(buildFicheQuoteBody({ ledgerEdit: { row, amount } }));
    return quote.ledgerEdit || { ok: false, reason: 'Calcul impossible.' };
  };
  // specs/platforms/platform-host-statement-and-commission-vat.md rule 10 — what the server says of a statement still in the editor: the fiche's quote with
  // the draft figures on it. The lines, warnings and refusals come back worded; the adjusted option lines of rule 2 are in them.
  // Stable across renders: the editor reads again only when its own figures change, not each time the fiche renders.
  const quoteBodyBuilderRef = useRef(null);
  quoteBodyBuilderRef.current = buildFicheQuoteBody;
  const previewStatementDraft = useCallback(async (draft) => {
    const quote = await reservationsApi.calculatePrice(quoteBodyBuilderRef.current(draft));
    return quote.platformStatement || null;
  }, []);
  // « Valider » applies the server's form fields verbatim; the save traces it (rule 23).
  const applyLedgerPatch = useCallback((patch) => {
    const { ledgerAmountEdit, ...fields } = patch || {};
    if (ledgerAmountEdit) ledgerEditMarkerRef.current = ledgerAmountEdit;
    if (Object.keys(fields).length > 0) setForm((prev) => ({ ...prev, ...fields }));
  }, []);

  // Rule 10 — a mark saves the fiche first only when the operator changed something, so it is never
  // recorded against an amount the server has not stored, and never forces a re-pricing on its own.
  const markFromLedger = (body) => new Promise((resolve) => {
    const action = async () => {
      try {
        const answer = await reservationsApi.markPayment(editingReservationId, body);
        await reloadReservationFinance();
        // Rule 37 — recorded, but its accounting split falls back to the stored amounts.
        if (answer && answer.warning) showWarning(answer.warning);
        resolve({ ok: true });
      } catch (err) {
        if (err && err.code === 'AMOUNT_CHANGED') await reloadReservationFinance();
        resolve({ ok: false, error: err?.message || 'Enregistrement impossible.', field: err?.field || null });
      }
    };
    if (!isDirty) { action(); return; }
    // A locked fiche is never saved whole to record a payment (review of #727, B1): the operator
    // saves or cancels his edits first.
    if (isReservationLocked) {
      resolve({ ok: false, error: 'Fiche modifiée : enregistrer ou annuler les modifications avant de marquer un paiement.' });
      return;
    }
    Promise.resolve(handleSaveReservation(action)).then((saved) => { if (saved === false) resolve({ ok: false }); });
  });

  // Rule 28 — « Renvoyer la demande » on a still-due row whose link was retired. On LINK_ALREADY_PAID the
  // server booked the payment (specs/payments/payment-link-lifecycle.md rule 50): the fiche re-reads its money, like the
  // solde and devis senders below.
  const resendPaymentRequest = async (type) => {
    try {
      const r = await paymentsApi.sendPaymentRequestOfType(editingReservationId, type);
      showSuccess(`Demande envoyée — lien de paiement de ${formatCurrency(Number(r.amountCents || 0) / 100)} envoyé à ${r.recipientEmail || 'le client'}.`);
      await reloadReservationFinance();
    } catch (e) {
      showError(e.message || 'Envoi impossible.');
      if (isLinkAlreadyPaid(e)) await reloadReservationFinance();
    }
  };

  // specs/payments/payment-link-lifecycle.md rule 42 — « Retirer le lien ». The fiche re-reads its finance; a devis
  // re-runs its quote, whose ledger carries the links. A link just paid was booked by the server: re-read too.
  const withdrawPaymentLink = async (linkId) => {
    const reread = () => (editingReservationId ? reloadReservationFinance() : setRefundsVersion((v) => v + 1));
    try {
      await paymentsApi.withdrawPaymentLink(linkId);
      showSuccess('Lien retiré.');
      await reread();
    } catch (e) {
      showError(e.message || 'Retrait impossible.');
      if (isLinkAlreadyPaid(e)) await reread();
    }
  };

  // specs/payments/payment-link-lifecycle.md rule 56 — a payment received after a withdrawal by hand, settled by the operator.
  const settlePaymentLink = async (linkId, outcome) => {
    const reread = () => (editingReservationId ? reloadReservationFinance() : setRefundsVersion((v) => v + 1));
    try {
      await paymentsApi.settlePaymentLink(linkId, outcome);
      showSuccess(outcome === 'refunded' ? 'Paiement marqué remboursé.' : 'Paiement enregistré sur le séjour.');
      await reread();
    } catch (e) {
      showError(e.message || 'Enregistrement impossible.');
    }
  };

  // specs/payments/reservation-refunds.md §4.3 — the two mutations. Both replace the whole register with the
  // server's answer and bump `refundsVersion` so the quote (and thus the fiche's « total de séjour »)
  // is recomputed. `createRefund` lets the API error bubble up: the dialog renders it inline.
  const applyRefundPayload = useCallback((payload) => {
    if (!payload) return;
    setRefundRegister({
      refunds: payload.refunds || [],
      refundableLines: payload.refundableLines || [],
      refundTotals: payload.refundTotals || { book: 0, withCash: 0 },
      collectedTtc: Number(payload.collectedTtc || 0),
    });
    setRefundsVersion((v) => v + 1);
  }, []);

  // specs/payments/reservation-refunds.md rule 34 — after a save confirmed over a trop-perçu: re-read the paid
  // state and open the refund dialog on the amount the server announced.
  // specs/pricing/pricing-components.md rule 112 — the cash part the server named (`overpaymentCash`) opens the dialog's two steps, as the ledger row does.
  const openOverpaymentRefund = useCallback(async (overpaymentTtc, overpaymentLines, method, cashPart) => {
    await reloadReservationFinance();
    if (overpaymentTtc > 0) {
      setRefundDialogOpen({
        overpaymentTtc, overpaymentLines: Array.isArray(overpaymentLines) ? overpaymentLines : null, method: method || undefined, ...(cashPart ? { cashPart } : {}),
      });
    }
  }, [reloadReservationFinance]);

  const createRefund = useCallback(async (payload) => {
    const res = await reservationsApi.createReservationRefund(editingReservationId, payload);
    applyRefundPayload(res);
    // The stored ledger moved with the refund (the trop-perçu row, the « Remboursement » row): re-read it, or a
    // second click refunds the same money again.
    await reloadReservationFinance();
  }, [editingReservationId, applyRefundPayload, reloadReservationFinance]);

  const deleteRefund = useCallback(async (refundId) => {
    try {
      applyRefundPayload(await reservationsApi.deleteReservationRefund(editingReservationId, refundId));
      await reloadReservationFinance();
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible de supprimer ce remboursement.' });
    }
  }, [editingReservationId, applyRefundPayload, reloadReservationFinance, alert]);

  const buildBackUrlWithReservationFocus = useCallback(() => {
    if (!from) return from;
    if (!from.startsWith('/calendar')) return from;

    const [basePath, rawQuery = ''] = from.split('?');
    const params = new URLSearchParams(rawQuery);

    if (selectedProp) params.set('propertyId', String(selectedProp));
    if (form.startDate) params.set('focusStartDate', form.startDate);
    if (form.endDate) params.set('focusEndDate', form.endDate);

    const query = params.toString();
    return query ? `${basePath}?${query}` : basePath;
  }, [from, selectedProp, form.startDate, form.endDate]);

  const loadHistory = useCallback(async () => {
    if (!editingReservationId) return;
    try {
      setHistoryLoading(true);
      const rows = await reservationsApi.getReservationHistory(editingReservationId);
      setHistoryEntries(Array.isArray(rows) ? rows : []);
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible de charger l\'historique.' });
    } finally {
      setHistoryLoading(false);
    }
  }, [editingReservationId, alert]);

  const toggleHistory = async () => {
    if (!historyOpen && historyEntries.length === 0) {
      await loadHistory();
    }
    setHistoryOpen((prev) => !prev);
  };

  if (notFound) {
    return (
      <Box>
        <PageActionBar title={isDevisMode ? 'Devis' : 'Réservation'} onBack={() => navigateBack(navigate, isDevisMode ? '/devis' : DEFAULT_BACK_PATH)} />
        <EmptyState
          icon={<SearchOffIcon />}
          title={isDevisMode ? 'Devis introuvable.' : 'Réservation introuvable.'}
          message="Le lien est périmé ou la fiche a été supprimée."
          actionLabel={isDevisMode ? 'Retour aux devis' : 'Retour au planning'}
          onAction={() => navigate(isDevisMode ? '/devis' : DEFAULT_BACK_PATH, { replace: true })}
        />
      </Box>
    );
  }

  if (initError) {
    return (
      <Box>
        <PageActionBar title="Réservation" onBack={() => navigateBack(navigate)} />
        <ErrorAlert message="Impossible de charger la réservation." onRetry={() => window.location.reload()} />
      </Box>
    );
  }

  if (loading) {
    return (
      <Box sx={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <LoadingState label="Chargement de la réservation…" />
      </Box>
    );
  }

  const goBackToOrigin = () => {
    ledgerEditMarkerRef.current = null;
    if (isDevisMode) {
      requestLeave(() => navigateBack(navigate, '/devis'));
      return;
    }
    requestLeave(() => navigateBackWithFrom(navigate, buildBackUrlWithReservationFocus()));
  };

  // ── Devis helpers ─────────────────────────────────────────────────────────
  const handleCreateDevisFromForm = () => {
    navigate('/reservations/new?mode=devis', {
      state: {
        prefillDevis: {
          propertyId: Number(selectedProp || form.propertyId || 0) || null,
          form: devisPrefillForm(form),
          offeredOptionIds: Array.from(offeredOptionIds || []),
          // Rule 50 (R25-C1) — the client typed for this stay goes with it: nothing was written yet.
          pendingClient,
        },
      },
    });
  };

  const handleConvertToDevis = async () => {
    if (!editingReservationId) return;
    const ok = await confirm({
      title: 'Transformer en devis',
      message: 'Créer un devis à partir de cette réservation ? La réservation actuelle ne sera pas modifiée.',
      confirmLabel: 'Créer le devis',
      confirmColor: 'info',
    });
    if (!ok) return;
    try {
      const devis = await devisApi.createDevisFromReservation(editingReservationId);
      navigate(`/reservations/new?mode=devis&devisId=${devis.id}`);
    } catch (e) {
      if (await alertDevisDatesRefusal(e, 'Devis non créé')) return;
      await alert({ title: 'Erreur', message: e.message || 'Impossible de créer le devis.' });
    }
  };

  const handleOpenDevisPdf = async () => {
    if (!editingDevisId) return;
    try {
      const saved = await handleSaveReservation(() => {});
      if (!saved) return;

      const blob = await devisApi.getDevisPdfBlob(editingDevisId);
      const fileUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = fileUrl;
      link.download = `devis-${editingDevisId}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(fileUrl);
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Impossible de télécharger le PDF du devis.' });
    }
  };

  // Devis status change. Moving a saved devis to "Accepté" saves the current edits, converts the devis
  // into a (persisted) reservation after confirmation, and lands on that reservation — this replaces the
  // former standalone "Passer en réservation" action. Other status changes (draft/sent) just update the
  // form. The landing reservation carries a back-target to the calendar centered on it, so "Annuler"
  // returns there.
  const handleDevisStatusChange = async (nextStatus) => {
    if (nextStatus === 'accepted' && editingDevisId) {
      const ok = await confirm({
        title: 'Accepter le devis',
        message: 'En acceptant ce devis, il sera enregistré puis converti en réservation (les dates seront bloquées). Continuer ?',
        confirmLabel: 'Convertir en réservation',
        cancelLabel: 'Annuler',
        confirmColor: 'warning',
      });
      if (!ok) return;
      try {
        // Persist current devis edits first so the reservation reflects them, then convert.
        const saved = await handleSaveReservation(() => {});
        if (!saved) return;
        let result;
        try {
          result = await devisApi.convertDevisToReservation(editingDevisId);
        } catch (e) {
          if (e?.code !== 'BEDS_OVER_CAPACITY') throw e;
          const force = await confirm({
            title: 'Lits au-delà de la capacité',
            message: e.message,
            confirmLabel: 'Forcer l\'enregistrement',
            cancelLabel: 'Annuler',
            confirmColor: 'warning',
          });
          if (!force) return;
          result = await devisApi.convertDevisToReservation(editingDevisId, { forceCapacity: true });
        }
        if (result?.reservationId) {
          // Land on the saved reservation; "Annuler"/retour goes back to the calendar centered on it.
          navigate(`/reservations/${result.reservationId}?from=${encodeURIComponent('/calendar')}`);
        } else {
          navigate('/reservations/new');
        }
      } catch (e) {
        await alert({ title: 'Erreur', message: e.message || 'Impossible de convertir le devis.' });
      }
      return;
    }
    updateForm({ status: nextStatus });
  };

  // Online payments (specs/payments/online-payments-qonto.md §3.4): create + open the payment link for this
  // devis, then offer to poll for the payment (which converts the devis on success). What is asked
  // for — acompte or paiement intégral — is decided by the server and echoed back
  // (specs/payments/deposit-blocks-the-dates.md rules 10 + 12).
  const handleSendPaymentRequest = async () => {
    if (!editingDevisId) {
      await alert({ title: 'Devis à enregistrer', message: 'Enregistrement requis avant la demande de paiement.' });
      return;
    }
    try {
      // Persist current edits first so the link amount matches what the fiche shows
      // (the server recomputes from the SAVED devis).
      const saved = await handleSaveReservation(() => {});
      if (!saved) return;
      // The server creates/reuses the provider's link AND emails it to the client in one action.
      const r = await paymentsApi.sendPaymentRequestEmail(editingDevisId);
      const euros = formatCurrency(Number(r.amountCents || 0) / 100);
      const isDeposit = r.type === 'deposit';
      const check = await confirm({
        title: isDeposit ? 'Demande d’acompte envoyée ✓' : 'Demande de paiement envoyée ✓',
        message: `Un email avec le lien de paiement ${isDeposit ? 'de l’acompte' : 'du séjour'} (${euros}) a été envoyé à ${r.recipientEmail}. Le règlement bloquera les dates. Une fois payé : « Vérifier le paiement ».`,
        confirmLabel: 'Vérifier le paiement',
        cancelLabel: 'Fermer',
        confirmColor: 'primary',
      });
      if (check) await handleCheckDepositPayment();
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || `Impossible d’envoyer la demande de paiement (${onlinePayment?.label || 'paiement en ligne'} connecté ? email client renseigné ?).` });
      if (isLinkAlreadyPaid(e)) setReloadToken((token) => token + 1);
    }
  };

  // Online-deposit flow (specs/site/public-online-deposit.md §3 rule 8): manually send / re-send the balance
  // payment request for a reservation whose deposit was collected online but whose solde is still due.
  const handleSendBalanceRequest = async () => {
    if (!editingReservationId) return;
    try {
      // Persist current edits first so the link amount matches the solde shown on the fiche.
      const saved = await handleSaveReservation(() => {});
      if (!saved) return;
      const r = await paymentsApi.sendBalanceRequestEmail(editingReservationId);
      const euros = formatCurrency(Number(r.amountCents || 0) / 100);
      showSuccess(`Demande de solde envoyée — email avec le lien de paiement (${euros}) envoyé à ${r.recipientEmail || 'le client'}.`);
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || `Impossible d’envoyer la demande de solde (${onlinePayment?.label || 'paiement en ligne'} connecté ? email client renseigné ?).` });
      if (isLinkAlreadyPaid(e)) await reloadReservationFinance();
    }
  };

  const handleCheckDepositPayment = async () => {
    try {
      const summary = await paymentsApi.pollPayments();
      const conv = (summary.results || []).find((x) => Number(x.reservationId) === Number(editingDevisId) && x.status === 'paid');
      // The link type says what was actually collected — an acompte, or the whole stay on a
      // last-minute devis (specs/payments/deposit-blocks-the-dates.md rule 12).
      const paidTitle = conv && conv.type === 'deposit' ? 'Acompte reçu ✓' : 'Paiement reçu ✓';
      if (conv && (conv.effect === 'converted' || conv.effect === 'already-converted')) {
        await alert({ title: paidTitle, message: 'Le devis a été converti en réservation (dates bloquées).' });
        navigate(`/reservations/${conv.reservationId}?from=${encodeURIComponent('/calendar')}`);
      } else if (conv) {
        await alert({ title: paidTitle, message: 'Le paiement est enregistré.' });
      } else {
        await alert({ title: 'Pas encore payé', message: 'Aucun paiement détecté pour ce devis. Lien pas encore réglé.' });
      }
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Vérification impossible.' });
    }
  };

  const handleDeleteDevis = async () => {
    if (!editingDevisId) return;
    const ok = await confirm({
      title: 'Supprimer le devis',
      message: 'Supprimer ce devis ? Cette action est irréversible.',
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      await devisApi.deleteDevis(editingDevisId);
      navigate('/devis');
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Impossible de supprimer le devis.' });
    }
  };

  // Date bounds to visually block unavailable dates in native date picker.
  const otherReservations = reservationId
    ? reservations.filter((r) => r.id !== Number(reservationId)).sort((a, b) => a.startDate.localeCompare(b.startDate))
    : [...reservations].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const todayStr = formatDate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  const prevResBound = otherReservations.filter((r) => r.endDate <= (form.startDate || todayStr));
  const arrivalMin = prevResBound.length > 0 ? prevResBound[prevResBound.length - 1].endDate : todayStr;
  const departureMin = form.startDate || '';
  const nextResBound = otherReservations.filter((r) => r.startDate >= (form.endDate || ''));
  const departureMax = nextResBound.length > 0 ? nextResBound[0].startDate : '';
  const isReservationLocked = Boolean(reservationId && existingReservationLocked && !pastUnlocked);
  // specs/payments/reservation-payment-ledger.md rules 7, 39 — the stored money (ledger and headline) until the
  // operator changes the fiche, never the live one on a locked fiche.
  const showLiveMoney = !storedLedger || (isDirty && !isReservationLocked);
  // The stay's own lock first: saving the draft would not lift it.
  const convertToDevisBlockedReason = convertToDevisLockedReason || (isDirty ? SAVE_FIRST_REASON : null);
  const headline = showLiveMoney ? shownQuote?.headline : (storedHeadline || shownQuote?.headline);
  // Rules 44-45 — while the stored ledger shows and today's quote differs from the stored money, the
  // pricing summary (desktop panel and phone sheet) is the stored one, whole: never live lines next to
  // stored totals. Without a difference the live summary already says the same.
  const showStoredSummary = !showLiveMoney && Boolean(storedSummary) && Boolean(shownQuote?.storedDrift);
  const todayIso = formatDate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  // A new reservation dated in the past can only be recorded by an admin who unlocks it.
  const pastNewReservation = Boolean(!reservationId && !isDevisMode && form.startDate && form.startDate < todayIso);
  const lockedSectionSx = isReservationLocked ? { opacity: 0.55, pointerEvents: 'none' } : undefined;
  const extrasWindowOpen = Boolean(isReservationLocked && editLock?.extrasEditable);
  // Rules 27, 37 — a started stay still sells while the server keeps its mid-stay window open (`extrasEditable`); only a closed fiche or
  // a closed window takes « Ajouter un produit » and the « Moment » menu away.
  const salesPanelLocked = Boolean(isClosedFiche || (editLock?.locked && !editLock?.extrasEditable));
  const arrivalLines = extrasWindowOpen ? (editLock.arrivalLines || {}) : NO_ARRIVAL_LINES;
  const frozenCustomOptionIds = extrasWindowOpen ? (editLock.frozenCustomOptionIds || []) : NO_FROZEN_CUSTOM_IDS;
  // Rule 123 — the free lines a note or a collected complement paid, whatever the window: their label stays.
  const paidCustomOptionIds = editLock?.paidCustomOptionIds || NO_FROZEN_CUSTOM_IDS;
  // specs/pricing/pricing-components.md rule 108 — the server names the offered paid lines whose money a refund gave back; they are not put back.
  const isRefundedOfferedLine = (kind, line) => {
    if (!refundedLoweredKeys.size) return false;
    if (kind === 'custom') return Boolean(line.key) && refundedLoweredKeys.has(line.key);
    return refundedLoweredKeys.has(kind === 'option' ? optionLineKey(line.optionId, line) : resourceLineKey(line.resourceId, line));
  };
  const isFrozenArrivalLine = (kind, line) => {
    if (kind === 'custom') return line.customOptionId != null && frozenCustomOptionIds.includes(Number(line.customOptionId));
    return Boolean(arrivalLines[kind === 'option' ? optionLineKey(line.optionId, line) : resourceLineKey(line.resourceId, line)]);
  };
  const dateRangeConflictInfo = getDateRangeConflictInfo(form.startDate, form.endDate);
  const datesUnavailableForProperty = Boolean(dateRangeConflictInfo);
  const datesUnavailableMessage = dateRangeConflictInfo?.message || 'Ces dates ne sont pas dispo pour ce logement.';
  const stayDatesHint = stayDatesMessage(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday });
  const minNightsWarning = minNightsState.breached
    ? `Séjour trop court: ${minNightsState.nights} nuit(s) pour un minimum saisonnier de ${minNightsState.required} nuit(s).`
    : '';
  const liveTimeConflictState = getTimeConflictState(form);
  const liveTimeConflictMessage = liveTimeConflictState.message;
  const defaultCheckInTime = stayDefaultCheckIn;
  const defaultCheckOutTime = stayDefaultCheckOut;
  const quantityPersons = (Number(form.adults) || 1) + (Number(form.children) || 0) + (Number(form.teens) || 0);
  // Nights of the stay, used for the « ×N j. » hint on per-night options. A fiche can now show its
  // options BEFORE the dates are entered (« Nouveau devis » lands on a dateless form), so an invalid
  // range must read 1, not NaN.
  const quantityNights = (() => {
    const span = Math.round((new Date(form.endDate) - new Date(form.startDate)) / 86400000);
    return Number.isFinite(span) ? Math.max(1, span) : 1;
  })();
  const getQuantityMultiplier = (priceType) => {
    if (priceType === 'per_person') return quantityPersons;
    if (priceType === 'per_night') return quantityNights;
    if (priceType === 'per_person_per_night') return quantityPersons * quantityNights;
    return 1;
  };
  const toDisplayedQuantity = (baseQuantity, priceType) => {
    const multiplier = getQuantityMultiplier(priceType);
    const value = (Number(baseQuantity) || 0) * multiplier;
    return Number.isInteger(value) ? value : Number(value.toFixed(2));
  };
  const toBaseQuantity = (displayedQuantity, priceType) => {
    const parsed = Number(displayedQuantity);
    if (Number.isNaN(parsed)) return 0;
    const multiplier = getQuantityMultiplier(priceType);
    if (!multiplier) return parsed;
    const value = parsed / multiplier;
    return Number.isInteger(value) ? value : Number(value.toFixed(4));
  };
  const parsedTotalPrice = form.totalPrice === '' ? null : Number(form.totalPrice || 0);
  const parsedCustomPrice = form.customPrice === '' ? null : Number(form.customPrice || 0);
  const accommodationBasePriceDisplay = parsedTotalPrice !== null ? parsedTotalPrice.toFixed(2) : null;
  const accommodationDiscountedPriceDisplay = shownQuote?.accommodationAdjustedPrice != null
    ? Number(shownQuote.accommodationAdjustedPrice).toFixed(2)
    : (parsedCustomPrice !== null ? Number(parsedCustomPrice).toFixed(2) : accommodationBasePriceDisplay);
  const displayableResources = [
    ...availableResources,
    ...frozenResources.filter((frozen) => !availableResources.some((r) => Number(r.id) === Number(frozen.id))),
  ].filter((resource) => {
    const name = String(resource?.name || '').toLowerCase();
    return !(name.includes('lit') && (name.includes('bébé') || name.includes('bebe')));
  });
  const hasExtrasSection = true;
  const formSectionCardSx = ficheSectionCardSx;
  const sectionGridSx = { width: '100%', m: 0 };
  const formSectionContentSx = ficheSectionContentSx;

  const computedTitle = isDevisMode
    ? (editingDevisId ? 'Modifier le devis' : 'Nouveau devis')
    : (reservationId ? 'Modifier la réservation' : 'Nouvelle réservation');

  // Which promise this quote still carries (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 16).
  // Both the date and the expiry verdict come from the server; the fiche only picks the wording — a
  // terser one on xs, where the bar shares its row with the language toggle and the action buttons.
  // specs/design-system/ui-review-2026-10-19-operations.md rule 20 — « prolonger » announces the new price and the
  // new schedule (the server's preview) before re-issuing the quote, then reloads the fiche from it.
  const handleExtendDevis = async () => {
    let preview;
    try {
      preview = await devisApi.getDevisExtension(editingDevisId);
    } catch (e) {
      showError(e.message || 'Prolongation impossible.');
      return;
    }
    const ok = await confirm({
      title: 'Prolonger le devis',
      message: <DevisExtensionSummary preview={preview} unsavedChanges={isDirty} />,
      confirmLabel: 'Prolonger',
      confirmColor: 'primary',
    });
    if (!ok) return;
    try {
      const devis = await devisApi.extendDevis(editingDevisId);
      setDevisValidity({
        validUntil: devis.validUntil || null,
        expired: Boolean(devis.expired),
        extendable: Boolean(devis.extendable),
        converted: devis.status === 'converted',
      });
      setReloadToken((token) => token + 1);
      showSuccess(`Devis prolongé jusqu'au ${displayDate(devis.validUntil)}.`);
    } catch (e) {
      showError(e.message || 'Prolongation impossible.');
    }
  };

  const devisValidityChip = (editingDevisId && devisValidity.validUntil && !devisValidity.converted) ? (
    <DevisValidityChip
      validUntil={(!devisValidity.expired && shownQuote?.validUntil) || devisValidity.validUntil}
      expired={devisValidity.expired}
      extendable={devisValidity.extendable}
      converted={devisValidity.converted}
      compact={downSm}
      onExtend={handleExtendDevis}
    />
  ) : null;

  // specs/sas/mid-stay-notes.md §3.5 rule 17 — « Nouvelle note » en TÊTE de barre : c'est l'action la
  // plus fréquente d'un séjour en cours (le client prend une consommation au comptoir), et le bloc
  // qui la portait se trouvait à 81 % du défilement d'une fiche de 4500 px. Même règle d'affichage
  // que le bloc, partagée via `midStayNoteAccess` pour que les deux ne divergent jamais.
  const midStayNote = midStayNoteAccess({
    editingReservationId,
    isDevisMode,
    startDate: form.startDate,
    notesCount: countMidStayNotes(form.midStaySettledNotes),
    endOfStaySettled: Boolean(form.endOfStayComplementPaid) || Boolean(form.endOfStayComplementPaidCash),
    today: todayStr,
  });

  // Rule 101 (reading 2026-11-17, loop t14 UI14-1/UI14-2) — a bar action that saves first is disabled while the save refuses;
  // the phone's overflow menu prints its name with the reason beneath.
  const heldWhileRereading = (action) => (saveBlocked
    ? { ...action, tooltip: SAVE_BLOCKED_REASON, ariaLabel: `${action.label} : ${SAVE_BLOCKED_REASON}`, disabled: true }
    : { ...action, tooltip: action.tooltip || action.label });

  const actionBarBefore = isClosedFiche ? [] : [
    ...(midStayNote.visible ? [heldWhileRereading({
      icon: <PointOfSaleIcon />,
      label: 'Nouvelle note (encaissement en séjour)',
      tooltip: midStayNote.disabled ? midStayNote.reason : 'Nouvelle note (encaissement en séjour)',
      onClick: () => setMidStayNoteOpen(true),
      color: 'success',
      disabled: midStayNote.disabled,
    })] : []),
    ...(!isDevisMode && !reservationId
      ? [heldWhileRereading({ icon: <DescriptionIcon />, label: 'Créer un devis', onClick: handleCreateDevisFromForm, color: 'info' })] : []),
    // Réservation PLATEFORME → pas de devis : le tarif a été fixé par la plateforme, nous ne
    // devisons pas ce séjour. Le bouton n'a de sens que sur une réservation directe.
    ...(!isDevisMode && reservationId && !isPlatformReservation
      ? [heldWhileRereading({
          icon: <DescriptionIcon />,
          label: 'Transformer en devis',
          tooltip: convertToDevisBlockedReason || 'Transformer en devis',
          ariaLabel: convertToDevisBlockedReason ? `Transformer en devis : ${convertToDevisBlockedReason}` : 'Transformer en devis',
          onClick: handleConvertToDevis,
          color: 'info',
          // Focusable while blocked, so Tab reaches the reason in the tooltip.
          ariaDisabled: Boolean(convertToDevisBlockedReason),
        })] : []),
    ...(!isDevisMode && reservationId
      ? barActions.map((c) => {
        const BarIcon = c.Icon;
        return {
          icon: <BarIcon />, label: 'Action de plugin', tooltip: c.tooltip, color: 'info', onClick: () => setBarDialogKey(c.key),
        };
      }) : []),
    // specs/emails/email-automation.md §6.6 — manual email send on an existing reservation. Disabled
    // when the client has no email; the dialog otherwise surfaces SMTP / template errors clearly.
    ...(!isDevisMode && reservationId
      ? [{
          icon: <MailOutlineIcon />,
          tooltip: form.clientId ? 'Envoyer un email' : 'Pas de client lié',
          onClick: () => setEmailSendOpen(true),
          color: 'info',
          disabled: !form.clientId,
        }] : []),
    ...(isDevisMode ? [{
      node: (
        <FormControl size="small" sx={{ minWidth: 150 }} disabled={saveBlocked}>
          <InputLabel>Statut</InputLabel>
          <Select value={form.status || 'draft'} label="Statut" onChange={(e) => handleDevisStatusChange(e.target.value)}>
            {DEVIS_STATUS_OPTIONS.map((opt) => (
              <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
            ))}
          </Select>
        </FormControl>
      ),
    }] : []),
    ...(isDevisMode ? [{
      // Bilingual devis PDF (specs/devis/devis-english-language.md §3 rule 1 + §6.1) — FR / EN toggle
      // beside the Statut Select. Default 'fr'. Marking the form dirty is handled by `updateForm`.
      node: (
        <Tooltip title="Langue du PDF de devis">
          <ToggleButtonGroup
            size="small"
            value={form.pdfLanguage || 'fr'}
            exclusive
            onChange={(e, next) => { if (next) updateForm({ pdfLanguage: next }); }}
            aria-label="Langue du devis"
            sx={{ height: 36 }}
          >
            <ToggleButton value="fr" sx={{ px: 1.5 }}>FR</ToggleButton>
            <ToggleButton value="en" sx={{ px: 1.5 }}>EN</ToggleButton>
          </ToggleButtonGroup>
        </Tooltip>
      ),
    }] : []),
    ...(isDevisMode
      ? [heldWhileRereading({ icon: <DescriptionIcon />, label: 'Télécharger PDF', onClick: handleOpenDevisPdf, color: 'info', disabled: !editingDevisId })] : []),
    // specs/payments/online-payments-qonto.md §3.4 — generate + send the deposit payment link for this devis,
    // while a payment provider is ready (specs/plugins/plugins-phase-3a-online-payment.md rule 18).
    ...(onlinePayment && isDevisMode && editingDevisId
      ? [heldWhileRereading({ icon: <PaymentsIcon />, label: 'Envoyer la demande de paiement', onClick: handleSendPaymentRequest, color: 'success' })] : []),
    // specs/site/public-online-deposit.md §3 rule 8 — send/re-send the balance link when the deposit was
    // collected online but the solde is still due (reservation, positive balance, not yet paid).
    // Réservation PLATEFORME exclue : le solde est encaissé par la plateforme et nous est reversé,
    // on ne le réclame jamais au client — envoyer ce lien serait une double demande de paiement.
    ...(onlinePayment && !isDevisMode && editingReservationId && !isPlatformReservation
      && !form.balancePaid && Number(shownQuote?.balanceAmount || 0) > 0
      ? [heldWhileRereading({ icon: <RequestQuoteIcon />, label: 'Envoyer la demande de solde', onClick: handleSendBalanceRequest, color: 'info' })] : []),
  ];

  // specs/planning/calendar-property-parity.md rules 22, 24, 31 — « Rétablir » a duplicate set aside; the server refuses
  // when its dates were booked since or its stock is gone.
  const handleRestoreSuperseded = async () => {
    setRestoring(true);
    try {
      await reservationsApi.restoreSupersededReservation(reservationId);
      setReloadToken((token) => token + 1);
      showSuccess('Réservation rétablie.');
    } catch (e) {
      showError(e.message || 'Rétablissement impossible.');
    } finally {
      setRestoring(false);
    }
  };

  // « Écarter comme doublon » (loop r1 prod-data-2): the server picks the one stay on the same nights and refuses when there is none or several.
  const handleSetAsideAsDuplicate = async () => {
    setSettingAside(true);
    try {
      await reservationsApi.setAsideReservationAsDuplicate(reservationId);
      setConfirmSetAside(false);
      setReloadToken((token) => token + 1);
      showSuccess('Réservation écartée comme doublon.');
    } catch (e) {
      setConfirmSetAside(false);
      showError(e.message || 'Impossible d’écarter ce séjour.');
    } finally {
      setSettingAside(false);
    }
  };

  const heldWhileDirty = (action) => (isDirty
    ? { ...action, tooltip: SAVE_FIRST_REASON, ariaLabel: `${action.label} : ${SAVE_FIRST_REASON}`, ariaDisabled: true }
    : { ...action, tooltip: action.label });

  const actionBarAfter = [
    // specs/payments/payment-schedule-and-cancellation.md §3.5 rule 21 — cancelling from the fiche, for the
    // phone call that never turns into a payment. Direct channels only: a platform booking is
    // cancelled through the iCal alert flow (specs/payments/cancellation-compensation.md).
    // Audit R44-C-L2 — held while the fiche has unsaved changes, as « Transformer en devis » (#918): the stay would leave
    // and the typed edits with it, or the leave guard would offer a save the server can only refuse.
    // Rule 101 (reading 2026-11-17, loop t15 UI15-1) — and held while the fiche is re-read: they act on a stay not read back.
    ...(!isDevisMode && reservationId && !isPlatformReservation && !isClosedFiche
      ? [heldWhileRereading(heldWhileDirty({ icon: <EventBusyIcon />, label: 'Annuler le séjour', onClick: () => setCancelDialogOpen(true), color: 'error', disabled: isReservationLocked }))] : []),
    ...(!isDevisMode && reservationId
      ? [heldWhileRereading(heldWhileDirty({ icon: <DeleteIcon />, label: 'Supprimer', onClick: handleDeleteReservation, color: 'error', disabled: isReservationLocked }))] : []),
    ...(isDevisMode && editingDevisId
      ? [heldWhileRereading({ icon: <DeleteIcon />, label: 'Supprimer le devis', onClick: handleDeleteDevis, color: 'error' })] : []),
  ];

  // Single bundle exposed to the form section components (StaySection / GuestsBedsSection /
  // ExtrasSection / FinanceSection) via ReservationFormContext. The page keeps owning all state,
  // the pricing pipeline and the handlers — this object is only an exposure layer (no logic moved).
  const formContextValue = {
    // shared styles
    formSectionCardSx, lockedSectionSx, formSectionContentSx, sectionGridSx,
    // core
    form, updateForm,
    // specs/plugins/plugins-phase-p-productisation.md rule 45 — the server's « platform sale » answer.
    isPlatformSale: isPlatformReservation,
    // catalogs
    properties, propertyOptions, propertyOptionGroups, displayableResources,
    // stay
    selectedProp, handleReservationPropertyChange,
    miniCalendarStart, setMiniCalendarStart, miniVisibleDays, reservations,
    editingReservationId, handleMiniDateClick, centerMiniCalendarOnRange,
    arrivalMin, departureMin, departureMax, handleManualDateInputChange, endArrivalEdit,
    datesUnavailableForProperty, datesUnavailableMessage, stayDatesHint, minNightsState, minNightsWarning,
    stayRuleNotes: pricingQuote?.stayRuleNotes || [],
    liveTimeConflictState, liveTimeConflictMessage, defaultCheckInTime, defaultCheckOutTime,
    isReservationLocked, formReadOnly, extrasWindowOpen, arrivalLines, frozenCustomOptionIds, paidCustomOptionIds,
    refundHost: isCancelledReservation ? refundHost : null,
    closedActionsHost: isClosedFiche ? refundHost : null,
    // guests / beds
    maxGuestsAllowed, maxBabiesAllowed, maxSingleBeds, maxDoubleBeds,
    exceedsGuestsCapacity, exceedsBabiesCapacity,
    exceedsSingleBedsLimit, exceedsDoubleBedsLimit, bedsCapacityMismatch,
    guestsCount, reservationBedCapacity, requiredRegularBeds,
    maxBabyBedsByRule, remainingBabyBeds, babyBedsOffered, handleSuggestBeds,
    // specs/linen/bed-config-in-linen-card.md — drives the bed-inputs sub-block in ExtrasSection
    // and suppresses the (now-removed) bed inputs from GuestsBedsSection.
    firstEnabledBedLinenOptionId, bedLinenOptionEnabled,
    // §3 rule 4.bis (hotfix follow-up) — bed-linen-flagged option IDs that are property
    // defaults. ExtrasSection forces the Switch ON + disabled for these.
    bedLinenForcedOptionIds,
    // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 4 — the services included in the rate,
    // locked ON so they cannot be removed from the booking.
    lockedIncludedOptionIds,
    // extras
    quantityPersons, quantityNights, toDisplayedQuantity, toBaseQuantity, getQuantityMultiplier,
    setOptionEnabled, setOptionQuantity, setResourceEnabled, setResourceQuantity,
    addCustomOption, updateCustomOption, removeCustomOption,
    setOptionInComplement, setResourceInComplement, setAutoOptionInComplement,
    // Option-driven planning cards (specs/options/option-planning-card.md §3.2) — occurrence checklist.
    setOptionCardOccurrences,
    // specs/options/card-option-served-persons.md §3.2 — « Personnes servies » on a per-person card option.
    setOptionCardPersons,
    setOptionTypedCount, setOptionStayCount, setOptionFollowsParty,
    captureOptionsState, restoreOptionsState,
    // Hourly-scheduled resource sessions (specs/resources/resource-hourly-scheduling.md §3.2).
    setResourceSessions,
    // finance
    isDevisMode, reservationId, refreshToCurrentPricing,
    // Rule 45 — the brut card follows the stored summary when it shows.
    accommodationBasePriceDisplay: showStoredSummary && storedSummary.accommodationBase != null ? storedSummary.accommodationBase : accommodationBasePriceDisplay,
    pricingQuote: shownQuote,
    pricingQuotePending: quotePending,
    // The stored summary carries the stay's regime before the first live quote arrives.
    storedSummary,
    // specs/sas/mid-stay-notes.md — the « Encaissements en séjour » block drives the save + reload
    // through the page (it owns the pipeline); the block itself holds no reservation logic.
    saveThenRun, reloadReservationFinance,
    // La fenêtre « Nouvelle note » s'ouvre depuis la barre d'actions ET depuis le bloc Finance :
    // l'état et la règle d'accès sont donc calculés ici, une seule fois.
    midStayNoteOpen, setMidStayNoteOpen, midStayNote,
    // specs/payments/reservation-refunds.md — server-owned register + the two mutations, consumed by the
    // « Remboursements » block of the Finance card.
    refunds: refundRegister.refunds,
    refundableLines: refundRegister.refundableLines,
    refundTotals: refundRegister.refundTotals,
    refundCollectedTtc: refundRegister.collectedTtc,
    // specs/payments/reservation-refunds.md rule 34 — the trop-perçu, computed by the server with the live quote.
    refundOverpaymentTtc: Number(shownQuote?.overpaymentTtc || 0),
    refundOverpaymentLines: Array.isArray(shownQuote?.overpaymentLines) ? shownQuote.overpaymentLines : [],
    refundDialogOpen, setRefundDialogOpen, createRefund, deleteRefund,
    // specs/payments/reservation-payment-ledger.md — the ledger (live quote first, the stored one until then)
    // and its round-trips.
    // Rule 7 (review of #727) — the stored ledger by default, the live one only once the operator has
    // changed the fiche, never on a locked one; a fiche never saved has only the live one.
    ledger: showLiveMoney ? (shownQuote?.ledger || storedLedger) : storedLedger,
    checkLedgerEdit, applyLedgerPatch, markFromLedger, resendPaymentRequest, withdrawPaymentLink, settlePaymentLink, previewStatementDraft,
    installmentPlan, setInstallmentPlan, fichePristine: !isDirty,
    // The live quote reads the stored payments afresh; the GET answers until it arrives.
    depositDisabledLockedReason: shownQuote && shownQuote.depositDisabledLockedReason !== undefined
      ? shownQuote.depositDisabledLockedReason : storedDepositDisabledLockedReason,
    generalDepositOff: shownQuote && shownQuote.generalDepositOff !== undefined ? Boolean(shownQuote.generalDepositOff) : generalDepositOff,
    touristTaxInComplementLockedReason: taxInComplementLockedReason,
    midStayNoteLocks,
    // specs/plugins/plugins-phase-3b-neat.md rule 16 — what plugins draw under an option line: their block,
    // its setter, and what they may need to know about the stay.
    pluginBlocks, setPluginBlock,
    stayComposed,
    stayPropertyLabel: pricingQuote?.composition?.display?.propertyLabel || heldQuote?.composition?.display?.propertyLabel || null,
    // specs/reservations/multi-property-stays.md — « Logement » holds a property or a composition; the options of a composed stay are sold property by property.
    propertyChoices,
    stayCompositionValue: stayComposition ? `${stayComposition.plugin}:${stayComposition.mode || 'privatization'}` : null,
    chooseStayComposition,
    departureNote,
    composedLeadId,
    optionPropertyGroups: stayComposed
      ? composedGroups.map((g) => ({
        propertyId: Number(g.propertyId),
        name: g.name,
        adults: Number(g.adults || 0),
        children: Number(g.children || 0),
        babies: Number(g.babies || 0),
        persons: Number(g.persons || 0),
        defaults: g.defaults || [],
        // Rule 16 — the « Lits bébé » counter lives with the beds; the note of a lowered number rides the property's draft row.
        beds: g.beds ? { ...g.beds, cotsNote: ((stayComposition?.properties || []).find((r) => Number(r.propertyId) === Number(g.propertyId)) || {}).babyBedsNote || null } : null,
        catalogue: groupCatalogues[Number(g.propertyId)] || null,
      }))
      : null,
    composedStayCatalogue,
    setPropertyBeds,
    // The forfait is the stay's; the cleaning and the bed linen of a property are mandatory lines of that property (named by `propertyId`).
    mandatoryOptionLines: stayComposed ? ((pricingQuote || heldQuote)?.optionLines || []).filter((line) => line.mandatory && line.propertyId == null) : [],
    propertyMandatoryLines: stayComposed ? ((pricingQuote || heldQuote)?.optionLines || []).filter((line) => line.mandatory && line.propertyId != null) : [],
    pluginLineContext: {
      reservationId: editingReservationId,
      locked: Boolean(isReservationLocked),
      guestName: `${selectedClient?.firstName || ''} ${selectedClient?.lastName || ''}`.trim(),
    },
  };

  // « Prénom Nom · N° 6600000002 · 07/08 → 13/08 » — the bar's identity line below lg (rule 12).
  const stayIdentity = [
    `${selectedClient?.firstName || ''} ${selectedClient?.lastName || ''}`.trim(),
    form.reservationNumber ? `N° ${form.reservationNumber}` : '',
    form.startDate && form.endDate ? `${displayDate(form.startDate).slice(0, 5)} → ${displayDate(form.endDate).slice(0, 5)}` : '',
  ].filter(Boolean).join(' · ') || null;

  // Rule 50 — the stored amounts go through the very component the live quote does; the stored mode
  // leaves out the per-line controls (rule 52). The form carries the stored deposit and balance then.
  const pricingSummary = (
    <PricingSummary
      mode={showStoredSummary ? 'stored' : 'live'}
      showCoverage={!showLiveMoney && !isDirty}
      ledgerRows={storedLedger ? storedLedger.rows : null}
      topNotice={(
        <>
          <PricingNotices notices={shownQuote?.notices} actionDisabled={saveBlocked} onAction={(action) => { if (action === 'refreshTouristTax') setTouristTaxRefreshRequested(true); }} />
          <PlatformPriceAlert check={shownQuote?.platformPriceCheck} />
        </>
      )}
      quote={showStoredSummary ? storedSummary : shownQuote}
      form={showStoredSummary ? {
        ...form,
        depositAmount: storedSummary.depositAmount,
        balanceAmount: storedSummary.balanceAmount,
        depositDueDate: storedSummary.depositDueDate,
        balanceDueDate: storedSummary.balanceDueDate,
      } : form}
      nightlyBreakdown={showStoredSummary ? storedSummary.nightlyBreakdown : nightlyBreakdown}
      offeredOptionIds={offeredOptionIds}
      propertyOptions={propertyOptions}
      availableResources={[...availableResources, ...frozenResources]}
      isIcalSource={isIcalSource}
      selectedProperty={selectedProperty}
      parsedTotalPrice={showStoredSummary ? null : parsedTotalPrice}
      accommodationDiscountedPriceDisplay={showStoredSummary ? storedSummary.accommodation : accommodationDiscountedPriceDisplay}
      onToggleExtraGuestOffered={(next) => updateForm({ extraGuestSurchargeOffered: next })}
      onToggleCompositionSurchargeOffered={setPropertySurchargeOffered}
      onToggleOptionOffered={(optionId, next, propertyId) => {
        // Rule 17 — on a composed stay « offered » is the line's (property, article): only that line moves.
        // The stay's early arrival / late departure (`autoExtraHours` echoed by the engine) is no line of the fiche's own: it is offered through the page-wide set, as on a one-property fiche.
        if (propertyId != null && !(form.selectedOptions || []).some((so) => lineIs(so, optionId, propertyId) && so.autoExtraHours !== undefined)) {
          setForm((prev) => ({
            ...prev,
            selectedOptions: (prev.selectedOptions || []).map((so) => (lineIs(so, optionId, propertyId) ? { ...so, offered: Boolean(next) } : so)),
          }));
          return;
        }
        const updated = new Set(offeredOptionIds);
        if (next) updated.add(optionId);
        else updated.delete(optionId);
        setOfferedOptionIds(updated);
      }}
      onToggleCustomOptionOffered={(customKey, next) => updateCustomOption(customKey, { offered: next })}
      onToggleResourceOffered={(resourceId, next) => setResourceOffered(resourceId, next)}
      onToggleOptionInComplement={setOptionInComplementFromSummary}
      onToggleCustomOptionInComplement={setCustomOptionInComplementFromSummary}
      onToggleResourceInComplement={setResourceInComplement}
      onToggleTouristTaxInComplement={(next) => setForm((prev) => ({ ...prev, touristTaxInComplement: Boolean(next) }))}
      touristTaxInComplementLocked={Boolean(taxInComplementLockedReason) && !form.touristTaxInComplement}
      routingLocked={extrasWindowOpen}
      isFrozenLine={isFrozenArrivalLine}
      isRefundedLine={isRefundedOfferedLine}
      isTouristTaxFrozen={isTouristTaxFrozen}
      onRefreshTouristTax={() => setTouristTaxRefreshRequested(true)}
      heldReason={saveBlocked && !showStoredSummary ? SAVE_BLOCKED_REASON : null}
    />
  );

  return (
    // Below lg the sticky total bar closes the page, flush with the bottom of the screen.
    <Box sx={{ pb: { xs: 0, lg: 4 } }}>
      <PageActionBar
        title={computedTitle}
        onBack={goBackToOrigin}
        subtitle={(useCurrentPricing || form.bookingConflictAt || devisValidityChip || isCancelledReservation || datesTaken)
          ? (
            <>
              {isCancelledReservation && (
                <Chip size="small" color="error" label={`Annulée le ${displayDate(form.cancelledAt)}`} />
              )}
              {useCurrentPricing && <Chip size="small" color="warning" variant="outlined" label="Tarifs actuels appliqués (non sauvegardé)" />}
              {devisValidityChip}
              <DatesTakenBadge datesTaken={datesTaken} />
              <ReservationConflictBadge conflictAt={form.bookingConflictAt} />
            </>
          )
          : null}
        // specs/design-system/review-2026-10-18-reservations.md rule 6 — at tablet width the centred client name
        // overlapped the title: it shows from lg only.
        centerFrom="lg"
        // specs/design-system/ui-review-2026-10-19-operations.md rule 12 — below lg, whose reservation is open.
        identity={stayIdentity}
        identityBelow="lg"
        center={(selectedClient || form.reservationNumber) ? (
          <>
            <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.2, maxWidth: 340, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {`${selectedClient?.firstName || ''} ${selectedClient?.lastName || ''}`.trim() || 'Client'}
            </Typography>
            {form.reservationNumber && (
              <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.2, whiteSpace: 'nowrap' }}>
                N° {form.reservationNumber}
              </Typography>
            )}
          </>
        ) : null}
        actionsBefore={actionBarBefore}
        onSave={isClosedFiche ? undefined : handleSaveClick}
        saveTooltip={isDevisMode ? 'Enregistrer le devis' : 'Enregistrer'}
        saveDisabled={saving || saveBlocked || !(isDirty || touristTaxRefreshRequested)}
        saveBusy={saving || rereading || switchingProperty || panelWriting || manualPriceReviewAwaited}
        onCancel={goBackToOrigin}
        actionsAfter={actionBarAfter}
      />
      {barActions.filter((c) => c.key === barDialogKey).map((c) => (
        <Contribution key={c.key} pluginId={c.pluginId}>
          <c.Dialog open reservationId={reservationId} onClose={() => setBarDialogKey(null)} />
        </Contribution>
      ))}

      {/* specs/reservations/domain-privatization.md rule 24 — a thin strip stuck under the page bar, drawn by the plugin that
          composes the stay (the sleeping counter); nothing is drawn, nor reserved, without one. */}
      <Box sx={{ position: 'sticky', top: 'var(--gf-page-bar-bottom, 64px)', zIndex: (t) => t.zIndex.appBar - 2 }}>
        <Slot
          name="reservation.stickyStrip"
          pluginDrafts={pluginDrafts}
          quote={shownQuote}
          form={form}
          refusal={stayRefusal}
          placementAnchorId={STAY_PLACEMENT_ANCHOR_ID}
        />
      </Box>

      <FicheLayout
        summary={pricingSummary}
        headline={headline}
        history={editingReservationId ? (
          <HistoryPanel
            entries={historyEntries}
            loading={historyLoading}
            open={historyOpen}
            onToggle={toggleHistory}
          />
        ) : null}
      >
        {/* Colonne gauche : Formulaire */}
        <Box>
        {/* Banners of plugin modules, above everything the operator reads first
            (specs/platforms/gites-de-france-mail-intake.md §4.1). A plugin that changed the reservation asks
            for a reload through `onReservationChanged`. */}
        {editingReservationId && (
          <Slot
            name="reservation.banners"
            reservationId={editingReservationId}
            onReservationChanged={() => setReloadToken((token) => token + 1)}
          />
        )}
        {isSupersededReservation && (
          <Alert
            severity="warning"
            sx={{ mb: 1.5 }}
            action={isAdmin ? (
              <Button color="inherit" size="small" disabled={restoring} onClick={handleRestoreSuperseded}>Rétablir</Button>
            ) : undefined}
          >
            Doublon de la réservation{' '}
            {form.supersededByReservationId ? (
              <Link component="button" type="button" onClick={() => navigate(`/reservations/${form.supersededByReservationId}`)} sx={{ verticalAlign: 'baseline' }}>
                {form.supersededByReservationNumber ? `n° ${form.supersededByReservationNumber}` : `#${form.supersededByReservationId}`}
              </Link>
            ) : 'écartée'}
            .
          </Alert>
        )}
        {isAdmin && !isDevisMode && editingReservationId && form.bookingConflictAt && !isClosedFiche && (
          <Alert
            severity="warning"
            sx={{ mb: 1.5 }}
            action={<Button color="inherit" size="small" disabled={settingAside || saveBlocked} onClick={() => setConfirmSetAside(true)}>Écarter comme doublon</Button>}
          >
            Ces dates chevauchent une autre réservation.
          </Alert>
        )}
        <ConfirmDialog
          open={confirmSetAside}
          onClose={() => setConfirmSetAside(false)}
          onConfirm={handleSetAsideAsDuplicate}
          title="Écarter comme doublon"
          message="Ce séjour devient la copie de la réservation qui occupe les mêmes nuits. Il sort du planning, des finances et de la comptabilité, avec les paiements qui y sont enregistrés. « Rétablir » le remet."
          confirmLabel="Écarter"
          confirmColor="warning"
        />
        {isReservationLocked && !isSupersededReservation && (
          <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, gap: 1, mb: 1, flexDirection: { xs: 'column', sm: 'row' } }}>
            <Typography variant="body2" color="warning.main" sx={{ flex: 1 }}>
              {extrasWindowOpen ? MID_STAY_EXTRAS_BANNER : LOCKED_FICHE_BANNER}
            </Typography>
            {isAdmin && (
              <Button size="small" variant="outlined" color="warning" onClick={unlockFiche}>
                Déverrouiller cette fiche
              </Button>
            )}
          </Box>
        )}
        {rereadFailed && (
          <ErrorAlert message={REREAD_FAILED_MESSAGE} onRetry={rereadFiche} sx={{ mb: 1 }} />
        )}
        {pastUnlocked && (
          <Alert severity="warning" sx={{ mb: 1 }}>
            {reservationId ? UNLOCKED_FICHE_BANNER : UNLOCKED_NEW_FICHE_BANNER}
          </Alert>
        )}
        {pastNewReservation && isAdmin && !pastUnlocked && (
          <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, gap: 1, mb: 1, flexDirection: { xs: 'column', sm: 'row' } }}>
            <Typography variant="body2" color="warning.main" sx={{ flex: 1 }}>
              L&apos;arrivée est dans le passé : pour enregistrer une réservation passée, déverrouillez la fiche.
            </Typography>
            <Button size="small" variant="outlined" color="warning" onClick={unlockFiche}>
              Déverrouiller cette fiche
            </Button>
          </Box>
        )}

        {/* A closed fiche is shown, not edited: a disabled fieldset makes every field really read-only
            (keyboard included), not just unclickable. The same holds a fiche being re-read after a sale (rule 101);
            `inert` also covers the clickable non-control boxes (mini-planning days) while re-reading or after a failed re-read. */}
        <Box
          component="fieldset"
          disabled={formReadOnly}
          inert={saveBlocked || undefined}
          aria-busy={rereading || switchingProperty || panelWriting || saving || undefined}
          sx={{
            position: 'relative', border: 0, p: 0, m: 0, minWidth: 0,
          }}
        >

        <ReservationFormProvider value={formContextValue}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <StaySection />

          {/* specs/reservations/multi-property-stays.md rule 2 — the composition of the stay (party, properties, placement) right after « Séjour », in the
              place of « Voyageurs »; the plugin that composes the stay draws it. */}
          <Slot
            name="reservation.compositionCard"
            cardSx={formSectionCardSx}
            contentSx={formSectionContentSx}
            form={form}
            updateForm={updateForm}
            pluginDrafts={pluginDrafts}
            setPluginDraft={setPluginDraft}
            quote={shownQuote}
            refusal={stayRefusal}
            readOnly={Boolean(formReadOnly)}
            properties={properties}
            compositionRequest={compositionRequest}
            placementAnchorId={STAY_PLACEMENT_ANCHOR_ID}
            bookingId={editingReservationId || editingDevisId || null}
          />

          <ClientSectionCard
            client={selectedClient}
            clients={clients}
            clientId={form.clientId}
            searchOpen={clientSearchOpen}
            onSearchOpenChange={setClientSearchOpen}
            onSearchInput={setClientSearch}
            onPick={(val) => { setPendingClient(null); updateForm({ clientId: val.id }); setSelectedClient(val); }}
            onEdit={openEditClient}
            onCreate={openCreateClient}
            badges={(
              <>
                {/* What this guest is written to in, and where the booking came from
                    (specs/site/site-english-version.md §6). Both answer the same question at the
                    moment it is asked: before writing to them. */}
                <LanguageBadge
                  lang={selectedClient?.emailLanguage}
                  origin="fiche client — tous les e-mails partent dans cette langue"
                />
                {form.requestOrigin === 'public' && (
                  <Tooltip title="Demande de réservation reçue depuis le site internet">
                    <span>
                      <StatusBadge status="info" label="Site internet" icon={<LanguageIcon sx={{ fontSize: 14 }} />} />
                    </span>
                  </Tooltip>
                )}
                {/* specs/site/public-request-abuse-and-grouping.md rules 14, 21 — the guest wrote again after it was sent. */}
                {form.publicUpdatedAfterSendAt && (
                  <Tooltip title="Le client a écrit depuis le site après l’envoi du devis : son message est dans les notes">
                    <span><StatusBadge status="warning" label="Message du client après envoi" /></span>
                  </Tooltip>
                )}
                <OriginBadge label={form.originLabel} detail={form.originDetail} />
              </>
            )}
            footer={(
              <>
                <PluginGate id={WEBSITE_BOOKING}><TermsAcceptanceLine block={cgvBlock} /></PluginGate>
                <ActivityTermsAcceptanceLines block={cgvBlock} />
              </>
            )}
            cardSx={formSectionCardSx}
            contentSx={formSectionContentSx}
          />

          {!stayComposed && <GuestsBedsSection />}

          {/* multi-property-stays rule 4 — a composed fiche is a direct stay; devis-extras-parity-and-price-lock rule 23 — so is a devis: no channel to choose. */}
          {!stayComposed && !isDevisMode && (
          <FicheSectionCard title="Plateforme">
              <FormControl fullWidth disabled={formReadOnly}>
                <InputLabel id="reservation-platform-label">Plateforme</InputLabel>
                <Select labelId="reservation-platform-label" value={form.platform} label="Plateforme" onChange={(e) => updateForm({ platform: e.target.value })}>
                  {platformOptions.map(p => <MenuItem key={p} value={p}>{formatPlatformLabel(p)}</MenuItem>)}
                </Select>
              </FormControl>
          </FicheSectionCard>
          )}

          {hasExtrasSection && <ExtrasSection />}

          {editingReservationId && (
            <ExtraSalesPanel
              reservationId={editingReservationId}
              locked={salesPanelLocked}
              heldReason={isDirty ? SAVE_FIRST_REASON : null}
              initialDetail={storedSaleDetail}
              onChanged={rereadFiche}
              onWriting={setPanelWriting}
              articles={propertyOptions
                .filter((option) => Number(option.autoEnabled || 0) !== 1)
                .map((option) => ({ articleRef: `option:${option.id}`, label: option.title }))}
            />
          )}

          <FocusKeeper>
            {quoteFailed && (
              <ErrorAlert
                message={quoteFailure.error && quoteFailure.error.message ? `${QUOTE_FAILED_MESSAGE} ${quoteFailure.error.message}` : QUOTE_FAILED_MESSAGE}
                onRetry={quoteFailure.refused ? undefined : () => setQuoteRetry((n) => n + 1)}
                sx={{ mb: 1 }}
              />
            )}
            <Box data-testid="finance-figures" data-stale={quoteFailed ? "true" : undefined} sx={quoteFailed ? { opacity: 0.55, transition: 'opacity 150ms ease-out' } : { transition: 'opacity 150ms ease-out' }}>
              <FinanceSection />
            </Box>
          </FocusKeeper>

          {/* Cards of plugin modules (specs/plugins/plugins-phase-1-sdk.md rule 13) — e.g. the key Sowel
              reported for this stay (specs/guest-app/gate-access-sowel-connector.md §3.5 rule 26). */}
          <Slot
            name="reservation.cards"
            reservationId={editingReservationId}
            cardSx={formSectionCardSx}
            contentSx={formSectionContentSx}
            pluginBlocks={pluginBlocks}
            reloadFinance={reloadReservationFinance}
            formDirty={isDirty}
            form={form}
            updateForm={updateForm}
            quote={shownQuote}
            readOnly={Boolean(formReadOnly)}
            properties={properties}
          />

          <FicheSectionCard title="Notes" cardSx={lockedSectionSx}>
              <TextField
                label="Notes"
                multiline
                rows={3}
                value={form.notes}
                onChange={(e) => updateForm({ notes: e.target.value })}
                fullWidth
              />
          </FicheSectionCard>
        </Box>
        </ReservationFormProvider>
        </Box>
        {/* Outside the disabled fieldset of a closed fiche: its refunds (cancelled) and rule 56's « Marquer remboursé ». */}
        {isClosedFiche && <Box ref={setRefundHost} sx={{ mt: 1 }} />}
        </Box>

      </FicheLayout>

      {/* Client create / edit dialog (shared fields, mode-driven) */}
      <ClientDialog
        open={createClientOpen}
        mode={clientDialogMode}
        form={newClient}
        setForm={setNewClient}
        onClose={closeCreateClient}
        onSubmit={handleSaveClient}
      />

      <ChoiceDialog
        open={Boolean(manualPriceReview) && !miniSelectionAnchor}
        title={MANUAL_PRICE_REVIEW_TEXT.title}
        ariaLabel={MANUAL_PRICE_REVIEW_TEXT.ariaLabel}
        intro={<ManualPriceReviewContent review={manualPriceReview} />}
        choices={manualPriceChoices(manualPriceReview)}
        defaultValue="keepGap"
        confirmLabel={MANUAL_PRICE_REVIEW_TEXT.confirm}
        cancelLabel={MANUAL_PRICE_REVIEW_TEXT.cancel}
        onConfirm={handleManualPriceReviewConfirm}
        onCancel={handleManualPriceReviewCancel}
      />

      {unsavedDialog}

      <EmailManualSendDialog
        open={emailSendOpen}
        reservationId={editingReservationId || null}
        reservationStartDate={form.startDate || null}
        onClose={() => setEmailSendOpen(false)}
        onMoneyChanged={reloadReservationFinance}
      />

      <ReservationCancelDialog
        open={cancelDialogOpen}
        busy={cancelBusy}
        row={{
          reservationId: editingReservationId || null,
          reservationNumber: form.reservationNumber || '',
          clientName: `${selectedClient?.firstName || ''} ${selectedClient?.lastName || ''}`.trim(),
          clientEmail: selectedClient?.email || '',
          propertyName: pricingQuote?.composition?.display?.propertyLabel || heldQuote?.composition?.display?.propertyLabel || properties.find((p) => p.id === Number(form.propertyId))?.name || '',
          startDate: form.startDate,
          endDate: form.endDate,
        }}
        onClose={() => setCancelDialogOpen(false)}
        onConfirm={handleCancelReservation}
      />
    </Box>
  );
}
