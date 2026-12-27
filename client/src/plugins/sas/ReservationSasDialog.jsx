/**
 * ReservationSasDialog — guided check-in / check-out wizard (specs/sas/arrival-departure-sas.md).
 *
 * Launched from the Planning (arrival card → mode 'arrival', departure row → mode 'departure').
 * A forward-only sequence of single-purpose pages; every page has « Quitter » (closes, writes
 * NOTHING). All decisions are accumulated in memory and committed in ONE call at the final recap.
 *
 * Props: { open, reservationId, mode: 'arrival'|'departure', onClose, onDone, canOpenReservation }
 *
 * Contributed by the `sas` plugin to the `sas.dialog` slot (specs/plugins/plugins-phase-2-hosts.md rule 9).
 * Other plugins add read-only pages through `sas.arrival.steps` / `sas.departure.steps` (rule 10).
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Typography, Stack } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import FreeBreakfastIcon from '@mui/icons-material/FreeBreakfast';
import MeetingRoomIcon from '@mui/icons-material/MeetingRoom';
import LogoutIcon from '@mui/icons-material/Logout';
import DialpadIcon from '@mui/icons-material/Dialpad';
import SavingsIcon from '@mui/icons-material/Savings';
import RoomServiceIcon from '@mui/icons-material/RoomService';
import KingBedIcon from '@mui/icons-material/KingBed';
import CleaningServicesIcon from '@mui/icons-material/CleaningServices';
import DryCleaningIcon from '@mui/icons-material/DryCleaning';
import VpnKeyIcon from '@mui/icons-material/VpnKey';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import FireExtinguisherIcon from '@mui/icons-material/FireExtinguisher';
import LockIcon from '@mui/icons-material/Lock';
import { useNavigate } from 'react-router';
import { api, ConfirmDialog, LoadingState, ErrorAlert, useToast, useAppDialogs, formatCurrency, displayDate, sasLockTitle, sasLockMessage, useSlot, tendersForDue, useSaleComponentsReady, SasQtyRow, SasWizardShell, SasStepBody, chequeDateOf, isChequeDateRefusal, isChequeNumberRefusal } from '../sdk';
import buildArrivalDraft from './arrivalDraft';
import buildDepartureDraft from './departureDraft';
import useSasRecapPreview from './useSasRecapPreview';
import placePluginSteps from './placePluginSteps';
import stepNumbering from './sasStepNumbering';
import renderSasDepartureRecap from './renderSasDepartureRecap';
import renderSasStayLink from './renderSasStayLink';
import renderSasStepContent from './renderSasStepContent';
import renderSasActions from './renderSasActions';

const REFRESH_FAILED = 'Données du sas non rechargées : les montants affichés peuvent être périmés.';

// Mode accent colours for the header band + the big step icon (specs/sas/arrival-departure-sas.md §6
// refonte) — from the « Maison » palette: warm ochre arrival / slate-blue departure.
const modeColorFor = (theme, mode) => (mode === 'arrival' ? theme.palette.warning.main : theme.palette.info.main);

// Short band title + the meaningful icon for each step.
function stepMeta(key, mode, data) {
  switch (key) {
    case 'intro': return { title: mode === 'arrival' ? 'Arrivée' : 'Départ', Icon: mode === 'arrival' ? MeetingRoomIcon : LogoutIcon };
    case 'portal': return { title: 'Portail', Icon: DialpadIcon };
    case 'caution': return { title: 'Caution', Icon: SavingsIcon };
    case 'options': return { title: 'Prestations', Icon: RoomServiceIcon };
    case 'breakfast': return { title: 'Petit déjeuner', Icon: FreeBreakfastIcon };
    case 'linen':
    case 'linenItems': return { title: 'Linge de lit', Icon: KingBedIcon };
    case 'cleaning': return { title: 'Ménage', Icon: CleaningServicesIcon };
    // specs/linen/bathrobe-stay-option.md rule 8 — one page for the towels and the bathrobes, named after what it offers.
    case 'linenOffers': {
      const both = Boolean(data?.bathLinen?.available) && Boolean(data?.bathrobe?.available);
      let title = 'Linge de toilette';
      if (both) title = 'Linge de toilette et peignoirs';
      else if (data?.bathrobe?.available) title = 'Peignoirs';
      return { title, Icon: DryCleaningIcon };
    }
    case 'missingAsk':
    case 'missingItems': return { title: 'Serviettes, peignoirs et draps', Icon: DryCleaningIcon };
    case 'keys': return { title: 'Clés', Icon: VpnKeyIcon };
    case 'cautionReturn': return { title: 'Retour caution', Icon: SavingsIcon };
    case 'extinguisher':
    case 'extinguisherItems': return { title: 'Extincteur', Icon: FireExtinguisherIcon };
    case 'recap': return { title: 'Récapitulatif', Icon: FactCheckIcon };
    default: return { title: '', Icon: null };
  }
}

// specs/sas/sas-departure-recap-server-side.md rule 29 — the server's ceiling, mirrored on the steppers as a hint.
const MAX_SAS_COUNT = 999;

export default function ReservationSasDialog({ open, reservationId, mode = 'arrival', onClose, onDone, canOpenReservation = true }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const { showError } = useToast();
  const { confirm } = useAppDialogs();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  // « Déjà payé » / « Ventes du séjour » code is fetched with the SAS; the wizard shows once both are there, so the recap
  // never grows under the operator's thumb (plugins-phase-1-sdk rule 54, loop t20 UI20-1).
  const salesReady = useSaleComponentsReady(open);
  const sasWaiting = loading || !salesReady;
  const [error, setError] = useState('');
  const [committing, setCommitting] = useState(false);
  const [stepKey, setStepKey] = useState(null);

  // Decisions (in memory until commit)
  const [caution, setCaution] = useState(null);           // arrival: 'fait' | 'reporte' | 'aucune'
  const [linenOk, setLinenOk] = useState(null);           // arrival linen verify: true | false
  const [missingBed, setMissingBed] = useState({});       // arrival: { itemId: qty }
  const [cleaningAdded, setCleaningAdded] = useState(false);
  // Hours the operator placed on real slots during this run. In-memory only until the single commit
  // at the recap (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.4 rule 24).
  // specs/linen/sas-bath-linen-upsell.md — arrival bath-linen upsell: add it or not. Settlement (incl. « en
  // fin de séjour ») is chosen once, for the whole complement, on the recap — never at option selection.
  const [bathLinenAdded, setBathLinenAdded] = useState(false);
  const [bathrobeAdded, setBathrobeAdded] = useState(false);
  // The counts the operator typed on that page; null = the server's own (its default, or what a previous run stored).
  const [bathLinenPersons, setBathLinenPersons] = useState(null);
  const [bathrobeCount, setBathrobeCount] = useState(null);
  const [cleaningOk, setCleaningOk] = useState(null);     // departure: true | false
  const [missingAsk, setMissingAsk] = useState(null);     // departure: true | false
  const [missingDep, setMissingDep] = useState({});       // departure: { itemId: qty }
  const [keysReceived, setKeysReceived] = useState(null); // departure
  const [cautionReturned, setCautionReturned] = useState(null); // departure
  const [extinguisherOk, setExtinguisherOk] = useState(true);   // fire-extinguisher — default GOOD CONDITION
  const [extinguisherQty, setExtinguisherQty] = useState({});   // departure: { repairKey: qty } when not OK
  // arrival breakfast page (specs/sas/sas-breakfast-and-handover-note.md + sas-breakfast-milk-and-food.md
  // + sas-breakfast-bread-and-push.md — bread in half-baguette steps; the server pre-fills the
  // defaults while the SAS was never committed)
  const [breakfast, setBreakfast] = useState({ coffee: 0, tea: 0, chocolate: 0, milk: 0 });
  const [breakfastFood, setBreakfastFood] = useState({ pastries: 0, cereals: 0, bread: 0 });
  const [breakfastTime, setBreakfastTime] = useState('');
  const [breakfastNote, setBreakfastNote] = useState('');
  const [handoverNote, setHandoverNote] = useState(''); // arrival recap → shown at departure
  const [breakfastWarnOpen, setBreakfastWarnOpen] = useState(false);
  // Re-edit (specs/sas/reopen-completed-sas.md): complement lines from a PRIOR commit whose label no
  // longer maps to a priced item (renamed / deleted since) — kept by their row (`customOptionId`),
  // whose stored amount the server reads (specs/sas/sas-arrival-total-server-side.md rule 7), so they're
  // never lost or duplicated.
  const [preservedArrival, setPreservedArrival] = useState([]);
  // specs/sas/sas-departure-recap-server-side.md rule 9 — the keys the server issued for the stored lines
  // the check-out carries; the dialog only echoes them back with the operator's decision.
  const [storedKeys, setStoredKeys] = useState([]);
  // specs/sas/recall-unpaid-arrival-complement-at-checkout.md — explicit « encaissé » confirmations on the
  // recaps (+ caisse-interne flag). Arrival: settles the arrival complement. Departure: settles every
  // positive complement (end-of-stay + recalled arrival).
  // specs/sas/sas-recap-payment-buttons.md — settlement mode on the recap page (single-select buttons).
  // Arrival: 'card' | 'cheque' | 'cash' | 'defer', pre-selected on 'defer' (« En fin de séjour ») so not choosing
  // anything reads as « encaissé au check-out », which is what the commit already does.
  // Departure: null | 'card' | 'cheque' | 'cash' (no defer at check-out).
  const [arrivalPayMode, setArrivalPayMode] = useState('defer');
  // specs/payments/single-payment-at-check-in.md §3.1 rule 4 — « Régler séparément ». Local to this check-in:
  // nothing is persisted about the choice, only about what was actually collected.
  const [splitSettlement, setSplitSettlement] = useState(false);
  const [departurePayMode, setDeparturePayMode] = useState(null);
  // specs/payments/mixed-method-payments.md rules 1, 32 — « Plusieurs moyens » under the payment buttons, closed by
  // default: the lines of the check-out settlement and of the single arrival payment.
  const [departureTenderOpen, setDepartureTenderOpen] = useState(false);
  const [departureTenders, setDepartureTenders] = useState(null);
  const [arrivalTenderOpen, setArrivalTenderOpen] = useState(false);
  const [arrivalTenders, setArrivalTenders] = useState(null);
  // specs/sas/collect-stay-payment-at-check-in.md §3.3 — how the SÉJOUR itself was settled at the door:
  // 'card' | 'cheque' | 'cash' | 'defer' (« Pas maintenant »). One state, rendered twice (the dedicated step and
  // the recap block), committed once. 'defer' is the default AND the fallback, so validating without
  // touching anything writes nothing on the acompte / solde.
  const [stayPayMode, setStayPayMode] = useState('defer');
  // specs/payments/cheque-planned-bank-date.md rules 3-4 — the planned bank date typed under each « Chèque »; null while untouched (today, the
  // day the cheque is received). `chequeRefusal` is the server's refusal of one of them.
  const [arrivalChequeDate, setArrivalChequeDate] = useState(null);
  const [stayChequeDate, setStayChequeDate] = useState(null);
  const [departureChequeDate, setDepartureChequeDate] = useState(null);
  // specs/reservations/reservation-fiche-declutter.md rule 14 — the cheque number typed beside each of them (optional).
  const [arrivalChequeNumber, setArrivalChequeNumber] = useState('');
  const [stayChequeNumber, setStayChequeNumber] = useState('');
  const [departureChequeNumber, setDepartureChequeNumber] = useState('');
  // The server's refusal of a planned date and the block it names (`null`: none).
  const [chequeRefusal, setChequeRefusal] = useState(null);
  // specs/sas/sas-offer-complement-lines.md — the lines the operator offers on the recap (geste
  // commercial), as a set of line keys: `option:<id>` / `resource:<id>` / `custom:<id>` for the rows of
  // the complement, `bed:<itemId>` / `cleaning` / `bathLinen` for what the arrival SAS adds,
  // `dep:<itemId>` / `depCleaning` / `ext:<repairKey>` / `carried:<i>` for the check-out lines. In
  // memory until the single commit, like every other SAS decision.
  const [offered, setOffered] = useState(() => new Set());
  const toggleOffered = useCallback((key) => {
    setOffered((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  // specs/sas/offer-whole-complement.md rule 3 — « Tout offrir »: every offerable key on, or off again.
  const setOfferedKeys = useCallback((keys, on) => {
    setOffered((prev) => {
      const next = new Set(prev);
      keys.forEach((key) => (on ? next.add(key) : next.delete(key)));
      return next;
    });
  }, []);
  // specs/plugins/plugins-phase-0-foundation.md rule 16 — the hourly-resource step keeps its switch until
  // phase 3. The linen and towel steps follow the payload instead: the server sends their data only
  // while `linen` is live (specs/plugins/plugins-phase-2-hosts.md rule 11).
  // Steps of plugin modules (specs/plugins/plugins-phase-1-sdk.md rule 13, specs/plugins/plugins-phase-2-hosts.md
  // rule 10), e.g. the weather alert: each loads its data in the background when the SAS opens and
  // shows only when `isShown(data)`, after the page its `after` names or just before the recap.
  // Their key doubles as the step key.
  const arrivalPluginSteps = useSlot('sas.arrival.steps');
  const departurePluginSteps = useSlot('sas.departure.steps');
  const pluginSteps = mode === 'arrival' ? arrivalPluginSteps : departurePluginSteps;
  // specs/guest-app/guest-app.md rule 9bis (a) — a `sas.portal` contribution marked `leadsStep` takes the « Portail » step
  // over (title included) while its plugin's SAS data says it is available; the other contributions (the gate
  // key) are handed to it as `gateStep`, its fallback.
  const portalContributions = useSlot('sas.portal');
  const [pluginStepData, setPluginStepData] = useState({});
  // A plugin step that changed what the server holds (an order amended at the SAS) asks for the SAS data again: the payload is
  // replaced in place, the wizard keeps its page, and the recap's last answer is forgotten so its figures are read afresh.
  const [dataRevision, setDataRevision] = useState(0);
  // Rule 117 (loop t9 UI9-1) — whether the plan asks a stay amount, from the latest preview; `null` until one answered in this run.
  const [planAsksStay, setPlanAsksStay] = useState(null);
  const refreshSasData = useCallback(async () => {
    try {
      setData(await api.getReservationSas(reservationId, mode));
      setError('');
    } catch {
      setError(REFRESH_FAILED);
    }
    setDataRevision((n) => n + 1);
  }, [reservationId, mode]);
  const pluginStepFor = (key) => pluginSteps.find((c) => c.key === key) || null;
  // specs/plugins/plugins-phase-3c-hourly-resources.md rule 6 — a step without `load` reads what its plugin
  // put in the SAS payload (`pluginData[pluginId]`). A step that collects keeps a value: `initialValue`
  // seeds it, `payloadOf` is what the commit sends under `pluginSteps[key]` when the step ran, and
  // `recapNotes` is what the recap recalls of it, step run or not. What a step BILLS is the server's:
  // its `sasCommit` hook prices it in the preview (SDK 2.0.0 removed the client `recapLines` —
  // specs/sas/sas-arrival-total-server-side.md rules 10, 13).
  const stepDataFor = (step) => (step.load ? pluginStepData[step.key] : data?.pluginData?.[step.pluginId]);
  const [pluginStepValues, setPluginStepValues] = useState({});
  // specs/sas/sas-arrival-total-server-side.md rule 22 — the commit went through on a total other than the
  // one the recap showed: say so before closing.
  const [commitWarning, setCommitWarning] = useState(null);
  const setPluginStepValue = (key) => (update) => setPluginStepValues((prev) => ({
    ...prev, [key]: typeof update === 'function' ? update(prev[key]) : update,
  }));
  const portalLead = portalContributions.find((c) => c.leadsStep && data?.pluginData?.[c.pluginId]?.available) || null;
  const metaFor = (key) => {
    const step = pluginStepFor(key);
    if (step) return { title: step.title, Icon: step.Icon };
    if (key === 'portal' && portalLead) return { title: portalLead.leadsStep.title, Icon: DialpadIcon };
    return stepMeta(key, mode, data);
  };

  useEffect(() => {
    if (!open || !reservationId) return undefined;
    let cancelled = false;
    setLoading(true); setError(''); setData(null); setStepKey(null);
    setCaution(null); setLinenOk(null); setMissingBed({}); setCleaningAdded(false); setBathLinenAdded(false);
    setBathrobeAdded(false); setBathLinenPersons(null); setBathrobeCount(null);
    setCleaningOk(null); setMissingAsk(null); setMissingDep({}); setKeysReceived(null); setCautionReturned(null); setExtinguisherOk(true); setExtinguisherQty({});
    setBreakfast({ coffee: 0, tea: 0, chocolate: 0, milk: 0 }); setBreakfastFood({ pastries: 0, cereals: 0, bread: 0 }); setBreakfastTime(''); setBreakfastNote(''); setHandoverNote(''); setBreakfastWarnOpen(false);
    setPreservedArrival([]); setStoredKeys([]);
    setArrivalPayMode('defer'); setDeparturePayMode(null); setSplitSettlement(false); setStayPayMode('defer');
    setArrivalChequeDate(null); setStayChequeDate(null); setDepartureChequeDate(null); setArrivalChequeNumber(''); setStayChequeNumber(''); setDepartureChequeNumber(''); setChequeRefusal(null);
    // specs/payments/mixed-method-payments.md rule 32 (audit R34-C-M1) — the dialog stays mounted between stays: each opening starts
    // with one method, never the previous stay's lines.
    setDepartureTenderOpen(false); setDepartureTenders(null); setArrivalTenderOpen(false); setArrivalTenders(null);
    setPluginStepData({}); setPluginStepValues({}); setCommitWarning(null); setOffered(new Set());
    // The mode is part of the QUESTION, not just of the rendering (specs/sas/sas-departure-mode-param.md):
    // the server resolves « le ménage est-il déjà vendu ? » differently at check-in (where the SAS may
    // still undo its own upsell) and at check-out (where it can never be billed twice).
    api.getReservationSas(reservationId, mode)
      .then((d) => {
        if (cancelled) return;
        setData(d); setStepKey('intro');
        setPluginStepValues(Object.fromEntries(pluginSteps
          .filter((step) => !step.load && step.initialValue)
          .map((step) => [step.key, step.initialValue(d?.pluginData?.[step.pluginId])])));
        const res = d?.reservation || {};
        const b = d?.breakfast;
        if (b?.applicable) {
          setBreakfast({ coffee: Number(b.coffee) || 0, tea: Number(b.tea) || 0, chocolate: Number(b.chocolate) || 0, milk: Number(b.milk) || 0 });
          setBreakfastFood({ pastries: Number(b.pastries) || 0, cereals: Number(b.cereals) || 0, bread: Number(b.bread) || 0 });
          setBreakfastTime(b.time || '');
          setBreakfastNote(b.note || '');
        }
        // specs/sas/sas-offer-complement-lines.md §3.4 rule 13 — the gestes commerciaux already recorded on
        // the reservation reopen as « ✓ Offert », so they stay visible and undoable. Seeded whether or
        // not the SAS was committed: an offered extra may come from the fiche, or from the other SAS.
        const seed = new Set();
        if (mode === 'arrival') {
          // Loop t6 S6-3 — the server names each offered line by the recap's own key (a later line of an article carries its lineId),
          // so the commit offers exactly that line, never the article's first one.
          (d.arrivalSeed?.offeredKeys || []).forEach((key) => seed.add(key));
        } else {
          // specs/sas/sas-departure-recap-server-side.md rule 12 — the server says which stored lines the
          // check-out carries and which lines (carried, recalled, and the SAS's own once committed) are
          // already offered.
          const departureSeed = d.departureSeed || {};
          setStoredKeys(departureSeed.storedKeys || []);
          (departureSeed.offeredKeys || []).forEach((key) => seed.add(key));
          // Lines stored before the SAS marker existed (or written outside it) come back too: the
          // commit rebuilds the end-of-stay lines from intent, so they would otherwise be dropped.
          const seededMissing = departureSeed.missingItems || {};
          setMissingDep(seededMissing); setExtinguisherQty(departureSeed.extinguisherQty || {});
          if (Object.keys(seededMissing).length > 0) setMissingAsk(true);
        }

        // Re-edit pre-fill (specs/sas/reopen-completed-sas.md §2): a SAS already committed reopens with
        // every decision seeded from the persisted reservation. A fresh SAS keeps the blank defaults.
        const editing = mode === 'arrival' ? !!res.arrivalSasDoneAt : !!res.departureSasDoneAt;
        // specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — le mode de règlement du
        // départ se reconstitue TOUJOURS depuis les drapeaux stockés, même au premier passage : le
        // complément de fin de séjour a pu être encaissé ailleurs (le paiement unique de l'arrivée le
        // couvre depuis la v2.10.1). Enfermée dans le `editing` ci-dessous, la reconstitution laissait
        // le récap sans mode sélectionné, et « Valider » envoyait « pas encaissé » — ce qui effaçait
        // l'argent déjà rentré.
        if (mode === 'departure' && Number(res.endOfStayComplementPaid) === 1) {
          setDeparturePayMode(Number(res.endOfStayComplementPaidCash) === 1 ? 'cash' : 'card');
        }
        // Same reading for the arrival complement (specs/sas/defer-arrival-complement-to-checkout.md rule 21): one paid before
        // check-in hides the buttons, so the mode comes from the stored flags on the first run too — paid + cash → 'cash',
        // paid → 'card', unpaid → 'defer' (recalled at check-out, the fresh default).
        if (mode === 'arrival') {
          // specs/sas/arrival-sas-rework.md rule 6 — an unpaid complement of a SAS already done and not deferred is « En attente ».
          let stored = 'defer';
          if (Number(res.complementPaid) === 1) stored = Number(res.complementPaidCash) === 1 ? 'cash' : 'card';
          else if (res.arrivalSasDoneAt && Number(res.complementDeferredToCheckout || 0) !== 1) stored = 'pending';
          setArrivalPayMode(stored);
        }
        // cheque-planned-bank-date rule 10 — a block a cheque paid is shown, not asked: no mode is preset on it, and the answer only
        // concerns what was added since.
        const cheques = d.cheques || {};
        if (mode === 'departure' && cheques.departure) setDeparturePayMode(null);
        if (mode === 'arrival' && cheques.arrival) setArrivalPayMode('defer');
        // A stay collected while the complement is still open was settled on its own: one gesture over both would take it back.
        if (mode === 'arrival' && d.stayPayment?.paid && Number(res.complementPaid) !== 1) setSplitSettlement(true);
        if (!editing) { setOffered(seed); return; }
        const sealToBool = (v) => (v == null ? true : Number(v) === 1);
        if (mode === 'arrival') {
          setCaution(res.cautionReceived ? 'fait' : (Number(res.cautionWaived) === 1 ? 'aucune' : null));
          // Same reconstruction for the stay, but from what THIS SAS recorded (`stayPayment.paid`),
          // never from a payment made elsewhere — specs/sas/collect-stay-payment-at-check-in.md rule 14.
          const stay = d.stayPayment || {};
          if (cheques.stay) setStayPayMode('defer');
          else setStayPayMode(stay.paid ? (stay.paidCash ? 'cash' : 'card') : 'defer');
          setHandoverNote(res.departureHandoverNote || '');
          // Reconstruct the bed-linen complement + cleaning charge from the SAS-origin lines (§5).
          const bedByLabel = new Map((d.linenItems || []).filter((i) => i.category === 'bed').map((i) => [String(i.label), i]));
          const nextBed = {}; const keep = [];
          // specs/sas/sas-upsells-activate-catalogue-option.md §3.2 rule 7 — the ménage and the linge de
          // toilette are now CATALOGUE options; the server says whether the row is the SAS's own, so
          // the step reopens pre-selected « ajouté » (and « Non merci » removes it).
          let nextCleaning = Boolean(d.cleaning?.sasOrigin);
          let nextBathLinen = Boolean(d.bathLinen?.sasOrigin);
          const nextBathrobe = Boolean(d.bathrobe?.sasOrigin);
          // An upsell the SAS sold and the operator offered reopens « ✓ Offert » on the recap.
          const sasUpsellRow = (type) => (res.options || []).find((o) => !o.isCustom
            && String(o.autoOptionType || '') === type && Number(o.sasArrivalOrigin || 0) === 1);
          if (Number(sasUpsellRow('cleaning')?.offered || 0) === 1) seed.add('cleaning');
          if (Number(sasUpsellRow('bathroom_linen')?.offered || 0) === 1) seed.add('bathLinen');
          if (Number(sasUpsellRow('bathrobe')?.offered || 0) === 1) seed.add('bathrobe');
          // A line a plugin bills (`sasLineKey`) is the plugin's, recomputed by the server at every
          // preview and commit (specs/plugins/plugins-phase-3c-hourly-resources.md rule 7): it is never kept
          // here.
          (res.options || []).filter((o) => o.isCustom && Number(o.sasArrivalOrigin) === 1 && !o.sasLineKey).forEach((o) => {
            const label = String(o.description || o.title || '');
            const lineOffered = Number(o.offered || 0) === 1;
            const item = bedByLabel.get(label);
            if (item && Number(item.price) > 0) {
              // The count the line stored (specs/sas/arrival-departure-sas.md rule 29) — no division of an
              // amount by a price that may have changed since.
              nextBed[item.id] = Math.max(1, Number(o.quantity) || 1);
              if (lineOffered) seed.add(`bed:${item.id}`);
            } else {
              if (lineOffered) seed.add(`kept:${Number(o.customOptionId)}`);
              keep.push({ customOptionId: Number(o.customOptionId), label });
            }
          });
          setMissingBed(nextBed); setCleaningAdded(nextCleaning); setBathLinenAdded(nextBathLinen); setBathrobeAdded(nextBathrobe); setPreservedArrival(keep);
          if (res.bedLinenAlert) setLinenOk(Object.keys(nextBed).length === 0);
        } else {
          setCautionReturned(res.cautionReturned ? true : false);
          setDeparturePayMode(!cheques.departure && Number(res.endOfStayComplementPaid) === 1 ? (Number(res.endOfStayComplementPaidCash) === 1 ? 'cash' : 'card') : null);
          setExtinguisherOk(sealToBool(res.extinguisherSealOkAtDeparture));
          // The decisions the stored detail records, read by the server (rule 12) — no amount divided by
          // a price here. A stored ménage line billed before the cleaning was sold is not re-sent: with
          // the page hidden the answer is forced back to « fait » (specs/defer-arrival-complement-to-
          // checkout.md §3.1 rule 4 — re-running the SAS is how an over-billed stay is corrected).
          setCleaningOk(d.cleaning?.included ? true : !(d.departureSeed || {}).cleaningCharged);
        }
        setOffered(seed);
      })
      .catch((e) => { if (!cancelled) setError(e?.message || 'Erreur de chargement.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, reservationId, mode]);

  // Plugin steps — background load on open, for the steps of the SAS being run. Non-blocking: the
  // wizard renders normally and a step appears once/if its data says so; a failed load shows nothing.
  const pluginStepKeys = pluginSteps.map((c) => `${c.pluginId}:${c.key}`).join(',');
  useEffect(() => {
    if (!open || !reservationId || pluginSteps.length === 0) return undefined;
    let cancelled = false;
    setPluginStepData({});
    pluginSteps.filter((c) => c.load).forEach((c) => {
      Promise.resolve(c.load({ reservationId }))
        .then((stepData) => { if (!cancelled) setPluginStepData((prev) => ({ ...prev, [c.key]: stepData })); })
        .catch(() => {});
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reservationId, mode, pluginStepKeys]);

  const r = data?.reservation;
  const modeColor = modeColorFor(theme, mode);
  // specs/sas/reception-sas-today-only.md §3.3 rule 13 — the reception role reaches this dialog on a locked
  // SAS only through a deep-link (Dashboard row / push notification), since the planning ✓ is disabled
  // for them. The server resolves the reason and ships it in `receptionLock` (null for an admin); the
  // wizard then renders a short locked panel instead of the steps. The commit is refused server-side
  // regardless (403 SAS_LOCKED).
  const sasLock = data?.receptionLock ? data.receptionLock[mode] || null : null;
  // The date the sentence refers to: when the SAS was committed for 'done', the SAS day otherwise.
  const lockDateSource = (() => {
    if (!r) return null;
    if (sasLock === 'done') return mode === 'arrival' ? r.arrivalSasDoneAt : r.departureSasDoneAt;
    return mode === 'arrival' ? r.startDate : r.endDate;
  })();
  const lockDateLabel = (() => {
    const label = displayDate(String(lockDateSource || '').slice(0, 10));
    return label === '—' ? '' : label;
  })();
  const lockedTitle = sasLockTitle(mode, sasLock);
  const lockedMessage = sasLockMessage(mode, sasLock, lockDateLabel);
  const bedItems = useMemo(() => (data?.linenItems || []).filter((i) => i.category === 'bed'), [data]);
  const allItems = useMemo(() => (data?.linenItems || []), [data]);

  // specs/sas/collect-stay-payment-at-check-in.md §3.2 (amended 2026-12-01) — the stay owed at the door is settled in the recap's
  // « Règlement du séjour » block, never on a page of its own. Served `applicable: false` when there is nothing to collect (the prepaid stay)
  // and for a reception-only user. pricing-components rule 117: once a preview answered, the PLAN decides; the served block stands in before.
  const stayApplies = mode === 'arrival' && Boolean(data) && Boolean(planAsksStay ?? data.stayPayment?.applicable);

  // Ordered list of active page keys, given the data + current decisions.
  const activeKeys = useMemo(() => {
    if (!data) return [];
    // Locked (reception on a committed SAS): no page at all — the body renders the locked panel and
    // the header drops its progress bar / « Précédent ».
    if (sasLock) return [];
    // On departure, the caution-RETURN step stays reachable when re-editing a completed SAS
    // (specs/sas/reopen-completed-sas.md §3 rule 3), so a mis-marked return can be corrected.
    const isEditing = mode === 'arrival' ? !!r.arrivalSasDoneAt : !!r.departureSasDoneAt;
    // Plugin steps (e.g. the weather alert), each only when its data calls for it.
    // `isShown(data, value)`: a step that collected something keeps its page for the rest of the dialog session (EV charging: the stopped charge stays shown as done).
    const shownPluginSteps = pluginSteps.filter((c) => c.isShown(stepDataFor(c), pluginStepValues[c.key]));
    if (mode === 'arrival') {
      // Arrival caution is hidden as soon as it's received, even in re-edit (specs/sas/sas-hide-settled-steps.md §3).
      // A caution answered « Non » stays reachable, so the answer can be changed on a re-edit (rule 31).
      const cautionStep = (Number(r.cautionAmount || 0) > 0 || Number(r.cautionWaived) === 1) && !r.cautionReceived;
      const hasOptions = (r.options || []).length > 0 || (r.resources || []).length > 0;
      return placePluginSteps([
        'intro',
        // The keypad code of the property, and/or the key a plugin holds for the stay (rule 17).
        (data.portalCode || data.pluginData?.['gate-access']?.available || portalLead) ? 'portal' : null,
        cautionStep ? 'caution' : null,
        hasOptions ? 'options' : null,
        data.breakfast?.applicable ? 'breakfast' : null,
        r.bedLinenAlert ? 'linen' : null,
        (r.bedLinenAlert && linenOk === false) ? 'linenItems' : null,
        // Ménage step is hidden when the cleaning is already included (specs/sas/sas-hide-settled-steps.md §3);
        // the vaisselle/poubelles reminder then moves to the recap.
        data.cleaning?.included ? null : 'cleaning',
        // specs/linen/sas-bath-linen-upsell.md §3.1 — offer bath linen when the guest didn't take it.
        (data.bathLinen?.available || data.bathrobe?.available) ? 'linenOffers' : null,
        'recap',
      ].filter(Boolean), shownPluginSteps);
    }
    const cautionReturnStep = Number(r.cautionAmount || 0) > 0 && r.cautionReceived && (!r.cautionReturned || isEditing);
    return placePluginSteps([
      'intro',
      // specs/sas/defer-arrival-complement-to-checkout.md §3.1 rule 1 — the end-of-stay ménage page is
      // dropped when the cleaning is already sold (booked option, « Ménage » added at check-in, or
      // property default), exactly like the arrival one: the host does it, so there is nothing to
      // assess and nothing to bill. Otherwise a « Non » would charge the cleaning a second time. Never
      // on a channel that forbids billing a chore (specs/platforms/airbnb-no-checkout-chores.md rules 7–8).
      (data.cleaning?.included || data.cleaning?.billableAtDeparture === false) ? null : 'cleaning',
      'missingAsk',
      missingAsk === true ? 'missingItems' : null,
      'keys',
      cautionReturnStep ? 'cautionReturn' : null,
      // specs/plugins/plugins-phase-p-productisation.md rule 16 — only while the SAS checks the extinguisher.
      data.extinguisherCheck ? 'extinguisher' : null,
      data.extinguisherCheck && extinguisherOk === false ? 'extinguisherItems' : null,
      'recap',
    ].filter(Boolean), shownPluginSteps);
  }, [data, mode, r, linenOk, missingAsk, extinguisherOk, pluginSteps, pluginStepData, pluginStepValues, sasLock,
    portalLead]);

  const goNext = useCallback(() => {
    const i = activeKeys.indexOf(stepKey);
    if (i >= 0 && i < activeKeys.length - 1) setStepKey(activeKeys[i + 1]);
  }, [activeKeys, stepKey]);
  // Same forward move, but SKIPPING the pages the answer just closed. `activeKeys` is memoised on the
  // decisions, so it still lists them when the handler runs (the setState has not landed yet) and a
  // plain `goNext()` would land on a page about to disappear — a dead end, since the next `Suivant`
  // reads an index of -1. Used by the « Non merci » of the sale steps, which is the only case where
  // re-opening a committed SAS starts with those sub-pages already active.
  const goPast = useCallback((from, skipped) => {
    const i = activeKeys.indexOf(from);
    const next = activeKeys.slice(i + 1).find((key) => !skipped.includes(key));
    setStepKey(next || 'recap');
  }, [activeKeys]);
  // « Précédent » — go back one active page (specs/sas/arrival-departure-sas.md §3.0; in-memory
  // decisions persist, so revisiting a page shows the prior answer).
  const goBack = useCallback(() => {
    const i = activeKeys.indexOf(stepKey);
    if (i > 0) setStepKey(activeKeys[i - 1]);
  }, [activeKeys, stepKey]);

  // Loop t22 (owner decision 2026-11-18: lost focus is a defect on every path) — a step change replaces the page and the footer: the
  // control that moved the wizard (« Suivant », an answer, « Précédent ») is often gone and the focus fell on the page, or React kept
  // the same button for the next page's answer (« Non » of the keys became « Non » of the extinguisher, « Suivant » became « Valider et
  // terminer »), so a second Enter answered a question never read. After every transition, forward or back, the focus goes to the new
  // step's title in the band when it was lost or sat on the band or the footer; a focus inside the page itself stays.
  const stepTitleRef = useRef(null);
  const bandRef = useRef(null);
  const footerRef = useRef(null);
  const shownStepRef = useRef(null);
  useLayoutEffect(() => {
    const shown = `${stepKey}:${commitWarning ? 1 : 0}`;
    const previous = shownStepRef.current;
    shownStepRef.current = shown;
    if (previous === null || previous === shown || !stepTitleRef.current) return;
    const active = document.activeElement;
    const lost = !active || active === document.body || !active.isConnected || active.disabled === true;
    const onChrome = [bandRef.current, footerRef.current].some((zone) => zone && zone.contains(active));
    if (lost || onChrome) stepTitleRef.current.focus({ preventScroll: true });
  }, [stepKey, commitWarning]);
  useEffect(() => { if (!open) shownStepRef.current = null; }, [open]);

  // A plugin page whose data just emptied (its last order removed from the page itself) is no longer an active page: hand over to
  // the recap rather than leave « Suivant » reading an index of -1.
  useEffect(() => {
    if (!stepKey || activeKeys.length === 0 || activeKeys.includes(stepKey) || !pluginSteps.some((c) => c.key === stepKey)) return;
    setStepKey(activeKeys.includes('recap') ? 'recap' : activeKeys[activeKeys.length - 1]);
  }, [activeKeys, stepKey, pluginSteps]);

  // ---- totals ----
  // specs/sas/sas-offer-complement-lines.md §3.1 — every billable line carries `offerKey` (its identity in
  // the `offered` set) and `real` (the price it would be billed at). `amount` is what the total counts:
  // 0 € as soon as the line is offered. `isOffered` reads the live in-memory decision. Neither recap
  // prices anything here (specs/sas/sas-arrival-total-server-side.md rule 15, specs/sas-departure-recap-
  // server-side.md rule 13): the lines and the totals come from the server's preview.
  const isOffered = useCallback((key) => Boolean(key) && offered.has(key), [offered]);
  // specs/sas/sas-arrival-total-server-side.md rule 4 — the arrival decisions as ONE draft, the very body
  // the preview prices and the commit sends. Intent only: no amount leaves the dialog.
  const pluginStepsPayload = useMemo(() => Object.fromEntries(pluginSteps
    .filter((step) => step.payloadOf && activeKeys.includes(step.key))
    .map((step) => [step.key, step.payloadOf(pluginStepValues[step.key], stepDataFor(step))])),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [pluginSteps, activeKeys, pluginStepValues, pluginStepData, data]);
  const arrivalDraft = useMemo(() => (mode === 'arrival' && data ? buildArrivalDraft({
    activeKeys,
    missingBed,
    keptLines: preservedArrival,
    cleaningAdded,
    bathLinenAdded,
    bathrobeAdded,
    linenShown: [data.bathLinen?.available ? 'bathLinen' : null, data.bathrobe?.available ? 'bathrobe' : null].filter(Boolean),
    bathLinenPersons,
    bathrobeCount,
    offered,
    pluginSteps: pluginStepsPayload,
  }) : null), [mode, data, activeKeys, missingBed, preservedArrival, cleaningAdded, bathLinenAdded,
    bathrobeAdded, bathLinenPersons, bathrobeCount, offered, pluginStepsPayload]);
  // specs/sas/sas-departure-recap-server-side.md rule 4 — the check-out decisions as ONE draft too.
  const extinguisherTariffs = useMemo(
    () => (data?.repairAmounts || []).filter((x) => String(x.repairKey || '').startsWith('extinguisher')),
    [data],
  );
  const departureDraft = useMemo(() => (mode === 'departure' && data ? buildDepartureDraft({
    cleaningOk,
    missingDep,
    extinguisherCheck: Boolean(data.extinguisherCheck),
    extinguisherOk,
    extinguisherQty,
    extinguisherKeys: extinguisherTariffs.map((t) => t.repairKey),
    storedKeys,
    offered,
  }) : null), [mode, data, cleaningOk, missingDep, extinguisherOk, extinguisherQty, extinguisherTariffs, storedKeys, offered]);
  // Rule 17 / rule 16 — the pages that show money ask the server; the others leave it alone.
  const previewShown = mode === 'arrival'
    ? ['recap', 'linenOffers'].includes(stepKey)
    : ['recap', 'extinguisherItems'].includes(stepKey);
  const draft = mode === 'arrival' ? arrivalDraft : departureDraft;
  const preview = useSasRecapPreview({
    request: (...args) => (mode === 'arrival' ? api.previewArrivalSas : api.previewDepartureSas)(...args),
    reservationId,
    draft,
    enabled: previewShown && Boolean(draft) && !sasLock,
    resetKey: `${open ? 1 : 0}:${reservationId}:${mode}:${dataRevision}`,
  });
  const recap = preview.recap;
  useEffect(() => { setPlanAsksStay(null); }, [open, reservationId, mode, dataRevision]);
  // Before paint: the steps and the recap's headings follow the plan in the frame the recap lands in (loop t21 UI21-1).
  useLayoutEffect(() => {
    if (mode === 'arrival' && recap) setPlanAsksStay(Boolean(recap.stayPayment?.applicable));
  }, [mode, recap]);
  // Mock M3 — « Percevoir maintenant »: the lines the stay sold for its departure join what is collected at the door. The line API moves
  // them (the server refuses a moment that is no longer possible); the SAS payload and the recap are read again, the wizard stays where it is.
  const collectSalesNow = async (refs) => {
    let refused = null;
    for (const ref of refs) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await api.patchExtraLine(reservationId, ref, { collectAt: 'arrival' });
      } catch (err) {
        refused = err;
        break;
      }
    }
    try {
      const fresh = await api.getReservationSas(reservationId, mode);
      setData((held) => ({ ...held, staySales: fresh?.staySales ?? null }));
      preview.retry();
    } catch (err) {
      showError(err?.message || 'Lecture du sas impossible.');
    }
    if (refused) showError(refused.message || 'Cette vente ne peut pas être perçue maintenant.');
  };
  // Mock M3 — « Offrir » on a line already paid: the line API judges it (409 OVERPAID until confirmed, the excess is then owed back from the fiche). The
  // refusal goes back to the section, which asks; once offered the SAS payload and the recap are read again.
  const offerPaidSale = async (ref, force) => {
    await api.patchExtraLine(reservationId, ref, { offered: true, forceOverpayment: Boolean(force) });
    try {
      const fresh = await api.getReservationSas(reservationId, mode);
      setData((held) => ({ ...held, staySales: fresh?.staySales ?? null }));
      preview.retry();
    } catch (err) {
      showError(err?.message || 'Lecture du sas impossible.');
    }
  };
  // specs/payments/mixed-method-payments.md rule 45 — reception never splits; the departure lines only count where the recap has
  // something to collect (audit R34-C-M1).
  const canSplitPayment = data ? data.canSplitPayment !== false : false;
  const departureSplitActive = mode === 'departure' && canSplitPayment && departureTenderOpen && Boolean(recap && recap.settleable);
  // specs/payments/mixed-method-payments.md rule 32 — the arrival lines only stand for the single payment (one amount asked).
  const arrivalSplitActive = mode === 'arrival' && arrivalTenderOpen && Boolean(recap && recap.unifiable)
    && stayApplies && !splitSettlement;
  // Loop t25 — the lines' report counts only for the due on screen (`tendersForDue`): right after the recap's due moved, the older report
  // (and its shortfall choice) is pending, for the button and for the commit.
  const arrivalTendersNow = tendersForDue(arrivalTenders, recap ? Math.round(Number(recap.totalAtArrival) * 100) : null);
  const departureTendersNow = tendersForDue(departureTenders, recap ? Math.round(Number(recap.grandTotal) * 100) : null);
  // specs/sas/sas-departure-recap-server-side.md rule 9 — a stored line's key is recomputed by the server at
  // every preview (a mid-stay sync can rewrite the detail between the load and the recap): the draft
  // follows the keys of the LAST answer, and a line the server reports offered under a key never seen
  // before keeps its « ✓ Offert ». A key already known is never re-seeded, so withdrawing a gesture holds.
  const storedKeysRef = useRef(storedKeys);
  storedKeysRef.current = storedKeys;
  useEffect(() => {
    if (mode !== 'departure' || !recap) return;
    const lines = recap.lines.filter((l) => l.group === 'stored' && l.key);
    const keys = lines.map((l) => l.key);
    const known = new Set(storedKeysRef.current);
    const fresh = lines.filter((l) => l.offered && !known.has(l.key)).map((l) => l.key);
    if (fresh.length > 0) setOffered((prev) => new Set([...prev, ...fresh]));
    setStoredKeys((prev) => (prev.length === keys.length && prev.every((k, i) => k === keys[i]) ? prev : keys));
  }, [mode, recap]);
  // Rule 21 — a plugin refused the draft: back to the first plugin page of this run, where the
  // operator fixes it (the scheduling step for a slot taken meanwhile).
  const backToRefusingStep = () => {
    const step = pluginSteps.find((s) => activeKeys.includes(s.key));
    if (step) setStepKey(step.key);
  };
  // Rule 19 — while a newer answer is on its way, the last server figures stay, dimmed; never an
  // estimate of ours. « — » until the server answered at all.
  const previewDim = preview.pending ? { opacity: 0.55, transition: 'opacity 150ms ease-out' } : { transition: 'opacity 150ms ease-out' };
  const money = (value) => (value == null ? '—' : formatCurrency(value));
  // What the steps of other plugins recall on the recap (the hours of a bath on no slot, rule 6).
  const pluginRecapNotes = pluginSteps
    .filter((step) => step.recapNotes && pluginStepValues[step.key] !== undefined)
    .flatMap((step) => step.recapNotes(pluginStepValues[step.key], stepDataFor(step)));

  // specs/payments/single-payment-at-check-in.md §3.1 — one gesture settles both sides: the recap then draws the arrival buttons only.
  const unifiedPayment = Boolean(recap && recap.unifiable && stayApplies && !splitSettlement);
  // cheque-planned-bank-date §4.3 — a block settled by cheque sends `{ plannedBankDate }` in place of its card / cash mode.
  const arrivalByCheque = mode === 'arrival' && !arrivalSplitActive && arrivalPayMode === 'cheque';
  const stayByCheque = mode === 'arrival' && stayApplies && !unifiedPayment && stayPayMode === 'cheque';
  const departureByCheque = mode === 'departure' && !departureSplitActive && departurePayMode === 'cheque';
  // cheque-planned-bank-date rule 10 — over a recorded cheque nothing is sent for what it paid: the fiche corrects it. What was added since
  // is settled like any money.
  const stored = data?.cheques || {};
  const stayKept = Boolean(stored.stay) && !(recap && recap.stayCheque?.remaining > 0);
  const addedCents = (block) => Math.round(Number((block && block.remaining) || 0) * 100);
  const arrivalKept = Boolean(stored.arrival) && !(addedCents(recap?.cheque) > 0 && (arrivalByCheque || arrivalPayMode === 'card' || arrivalPayMode === 'cash'));
  const departureKept = Boolean(stored.departure) && !(addedCents(recap?.cheque) > 0 && (departureByCheque || departurePayMode === 'card' || departurePayMode === 'cash'));
  const chequeMissing = (arrivalByCheque && !chequeDateOf(arrivalChequeDate))
    || (stayByCheque && !chequeDateOf(stayChequeDate))
    || (departureByCheque && !chequeDateOf(departureChequeDate));
  const chequeOf = (block, value, onChange, number, onNumberChange) => {
    const refusalHere = chequeRefusal && (!chequeRefusal.block || chequeRefusal.block === block) ? chequeRefusal : null;
    return {
      value,
      onChange,
      error: refusalHere && !isChequeNumberRefusal(refusalHere) ? refusalHere.message : '',
      number,
      onNumberChange,
      numberError: refusalHere && isChequeNumberRefusal(refusalHere) ? refusalHere.message : '',
    };
  };

  // Rules 23, 105 (loop t6 S6-4) — a commit that offers a line the guest already paid is judged like the fiche: the server answers 409
  // OVERPAID with what it would owe back; once the operator confirms, the same commit goes again with `forceOverpayment`. « Garder »
  // (loop t7 UI7-2) puts the paid lines the server names (`overpaymentKeys`) back to billed, so the recap and « Valider » agree with it.
  const withPaidLineConfirm = async (send, body) => {
    try {
      return await send(body);
    } catch (e) {
      // Reception is answered no amount (reception-role-checkin-only rule 18): there is nothing to confirm, the refusal is shown as is —
      // and the lines it names are put back to billed, as « Garder » does (loop t8 A8-2), so the next « Valider » goes through.
      if (e?.code === 'OVERPAID' && e.overpaymentTtc === undefined && Array.isArray(e.overpaymentKeys) && e.overpaymentKeys.length > 0) {
        const refused = e.overpaymentKeys;
        setOffered((prev) => new Set([...prev].filter((key) => !refused.includes(key))));
      }
      // Loop t9 A9-4 — a paid line whose money is owed back stays offered for reception: the lines the refusal names go back to offered.
      if (e?.code === 'LINE_OWED' && Array.isArray(e.owedKeys) && e.owedKeys.length > 0) {
        const owed = e.owedKeys;
        setOffered((prev) => new Set([...prev, ...owed]));
      }
      if (e?.code !== 'OVERPAID' || e.overpaymentTtc === undefined) throw e;
      const amount = formatCurrency(Number(e.overpaymentTtc) || 0);
      const ok = await confirm({
        title: 'Ligne déjà payée',
        message: `L’offrir rend ${amount} au client (à rembourser depuis la fiche).`,
        confirmLabel: `Offrir · ${amount} à rembourser`,
        cancelLabel: 'Garder',
        confirmColor: 'error',
      });
      if (!ok) {
        const kept = Array.isArray(e.overpaymentKeys) ? e.overpaymentKeys : [];
        if (kept.length > 0) setOffered((prev) => new Set([...prev].filter((key) => !kept.includes(key))));
        return { cancelled: true };
      }
      return send({ ...body, forceOverpayment: true });
    }
  };
  const commit = async () => {
    // Loop t25 — never send lines (or a shortfall choice) answering another due than the one on screen: the button is disabled then too.
    const splitNow = mode === 'departure' ? (departureSplitActive ? departureTendersNow : undefined) : (arrivalSplitActive ? arrivalTendersNow : undefined);
    if (splitNow !== undefined && !(splitNow && splitNow.canSubmit && splitNow.live())) return;
    if (chequeMissing) return;
    setCommitting(true); setError(''); setChequeRefusal(null);
    try {
      if (mode === 'arrival') {
        const payload = {
          // undefined when the caution step isn't shown → server leaves the marker untouched
          // (specs/sas/reopen-completed-sas.md §6); otherwise faithful set/clear from the answer.
          cautionReceived: activeKeys.includes('caution') ? (caution === 'fait') : undefined,
          cautionWaived: activeKeys.includes('caution') ? (caution === 'aucune') : undefined,
          // specs/sas/sas-arrival-total-server-side.md rules 4-7 — the draft the preview priced: linen
          // elements by item, kept lines by row, upsells and sales as intent, the offered set. The
          // server prices all of it again; nothing priced here is ever sent.
          ...arrivalDraft,
          departureHandoverNote: handoverNote,
          // specs/sas/sas-recap-payment-buttons.md — settlement mode → paid flags. 'card'/'cash' settle the
          // arrival complement now ('cash' = caisse interne); 'defer'/null leave it unpaid → recalled at
          // check-out (specs/sas/recall-unpaid-arrival-complement-at-checkout.md).
          // specs/payments/single-payment-at-check-in.md §3.1 — one gesture, one mode. Whether one gesture is
          // possible is the server's call on its own plan (specs/sas/sas-arrival-total-server-side.md
          // rule 8): the dialog only says whether the operator chose « Régler séparément ».
          ...(arrivalKept ? {} : arrivalByCheque
            ? { arrivalPaymentCheque: { plannedBankDate: chequeDateOf(arrivalChequeDate), ...(arrivalChequeNumber ? { chequeNumber: arrivalChequeNumber } : {}) } }
            : {
              arrivalPaymentMode: arrivalSplitActive ? 'split' : arrivalPayMode,
              complementSettled: arrivalPayMode === 'card' || arrivalPayMode === 'cash',
              complementPaidCash: arrivalPayMode === 'cash',
              complementPending: arrivalPayMode === 'pending',
            }),
          arrivalPaymentSplit: splitSettlement,
          ...(arrivalSplitActive ? {
            arrivalPaymentTenders: arrivalTendersNow ? arrivalTendersNow.tenders : [],
            ...(arrivalTendersNow && arrivalTendersNow.shortfall ? { arrivalPaymentShortfall: arrivalTendersNow.shortfall } : {}),
          } : {}),
          // specs/sas/collect-stay-payment-at-check-in.md §3.3 rule 13 — the séjour settled at the door.
          // Tri-state: `undefined` when the step never ran, so a prepaid stay's acompte / solde are
          // left strictly untouched. « Pas maintenant » sends `false`, which also UNDOES a settlement
          // this SAS made on an earlier run.
          ...(stayKept ? {} : stayByCheque
            ? { stayPaymentCheque: { plannedBankDate: chequeDateOf(stayChequeDate), ...(stayChequeNumber ? { chequeNumber: stayChequeNumber } : {}) } }
            : {
              // One cheque for both sides: the stay follows the arrival block, its own tri-state stays silent.
              stayPaid: stayApplies && !(unifiedPayment && arrivalByCheque) ? (stayPayMode === 'card' || stayPayMode === 'cash') : undefined,
              stayPaidCash: stayPayMode === 'cash',
            }),
          // Rule 22 — what the recap showed, compared by the server and never used as an amount.
          displayedArrivalTotal: recap ? recap.arrivalComplementTotal : undefined,
          // Pricing-components rule 117 (loop t8 S8-1) — the « Séjour » the recap showed: the server marks paid that, or refuses and the
          // recap is read again.
          displayedStayDue: recap && stayApplies ? recap.stayDue : undefined,
        };
        // The composition page ran — either for a booked breakfast or for one just sold (its counts
        // would otherwise be written back as zeros).
        if (activeKeys.includes('breakfast')) {
          payload.breakfastTime = breakfastTime;
          payload.breakfastCoffee = breakfast.coffee;
          payload.breakfastTea = breakfast.tea;
          payload.breakfastChocolate = breakfast.chocolate;
          payload.breakfastMilk = breakfast.milk;
          payload.breakfastPastries = breakfastFood.pastries;
          payload.breakfastCereals = breakfastFood.cereals;
          payload.breakfastBread = breakfastFood.bread;
          payload.breakfastNote = breakfastNote;
        }
        const result = await withPaidLineConfirm((body) => api.commitArrivalSas(reservationId, body), payload);
        if (result && result.cancelled) return;
        // Rule 22 — recorded on another total than the one shown: the dialog stays open on the warning,
        // and « Fermer » hands over to the page (`onDone` closes the dialog and reloads the planning).
        if (result && result.warning) {
          setCommitWarning(result.warning);
          return;
        }
      } else {
        // specs/sas/sas-departure-recap-server-side.md rules 4, 22 — the draft the preview priced (intent only:
        // the server prices it again and keeps the stored lines), the settlement, and the total the
        // recap showed, compared by the server and never used as an amount.
        const result = await withPaidLineConfirm((body) => api.commitDepartureSas(reservationId, body), {
          cautionReturned: activeKeys.includes('cautionReturn') ? (cautionReturned === true) : undefined,
          ...departureDraft,
          // specs/sas/sas-recap-payment-buttons.md — settlement mode → mark every positive complement paid
          // (end-of-stay + recalled arrival); 'cash' = caisse interne. No « defer » at check-out.
          ...(departureKept ? {} : departureByCheque
            ? { complementsCheque: { plannedBankDate: chequeDateOf(departureChequeDate), ...(departureChequeNumber ? { chequeNumber: departureChequeNumber } : {}) } }
            : {
              complementsSettled: departureSplitActive || departurePayMode === 'card' || departurePayMode === 'cash',
              complementsPaidCash: !departureSplitActive && departurePayMode === 'cash',
            }),
          displayedDepartureTotal: recap ? recap.grandTotal : undefined,
          ...(departureSplitActive ? {
            complementsTenders: departureTendersNow ? departureTendersNow.tenders : [],
            ...(departureTendersNow && departureTendersNow.shortfall ? { complementsShortfall: departureTendersNow.shortfall } : {}),
          } : {}),
        });
        if (result && result.cancelled) return;
        if (result && result.warning) {
          setCommitWarning(result.warning);
          return;
        }
      }
      if (onDone) onDone();
      if (onClose) onClose();
    } catch (e) {
      // specs/sas/reception-sas-today-only.md §3.3 rule 14 — the SAS left the reception edit window while
      // this wizard was open (committed elsewhere, or the 04:00 boundary crossed): the server refuses
      // with a reason and the raw code would otherwise surface as-is.
      const message = e?.error === 'SAS_LOCKED'
        ? sasLockMessage(mode, e.reason)
        : e?.message;
      // Inline (visible in the fullscreen dialog) + toast (app-wide feedback channel).
      setError(message || "Échec de l'enregistrement.");
      showError(message || "Échec de l'enregistrement du SAS.");
      if (isChequeDateRefusal(e) || isChequeNumberRefusal(e)) setChequeRefusal({ block: e.block, message: e.message, field: e.field });
      if (e?.code === 'STAY_DUE_CHANGED') preview.retry();
    } finally {
      setCommitting(false);
    }
  };

  // ---- quantity stepper for a linen item row ----
  const QtyRow = ({ item, qtyMap, setQtyMap }) => (
    <SasQtyRow
      label={item.label}
      caption={`${formatCurrency(item.price)} / unité`}
      value={qtyMap[item.id]}
      max={MAX_SAS_COUNT}
      onChange={(count) => setQtyMap({ ...qtyMap, [item.id]: count })}
    />
  );

  // Breakfast coherence: drink and food totals vs the server-resolved morning person count
  // (soft warnings — specs/sas/sas-breakfast-milk-and-food.md rule 3).
  const breakfastTotal = Number(breakfast.coffee) + Number(breakfast.tea) + Number(breakfast.chocolate) + Number(breakfast.milk);
  const breakfastFoodTotal = Number(breakfastFood.pastries) + Number(breakfastFood.cereals);
  // The morning head count: the server-resolved one for the booked breakfast.
  const breakfastPersons = Number(data?.breakfast?.persons) || 0;
  const breakfastMismatch = breakfastTotal !== breakfastPersons;
  const breakfastFoodMismatch = breakfastFoodTotal !== breakfastPersons;
  const breakfastAnyMismatch = breakfastMismatch || breakfastFoodMismatch;
  // Confirm-dialog message names only the mismatching category(ies).
  const breakfastWarnMessage = [
    breakfastMismatch ? `le nombre de boissons (${breakfastTotal})` : null,
    breakfastFoodMismatch ? `le nombre d'aliments (${breakfastFoodTotal})` : null,
  ].filter(Boolean).join(' et ')
    .replace(/^le/, 'Le')
    + ` ne correspond${breakfastMismatch && breakfastFoodMismatch ? 'ent' : ''} pas au nombre de personnes (${breakfastPersons}). Continuer quand même ?`;

  function renderDepartureRecap() {
    return renderSasDepartureRecap({
      recap, preview, backToRefusingStep, isOffered, toggleOffered, setOfferedKeys, data,
      sasLock, offerPaidSale, previewDim, departureSplitActive, departurePayMode, setDeparturePayMode,
      setDepartureTenders, departureTenders, canSplitPayment, setDepartureTenderOpen, departureTenderOpen, cautionReturned,
      keysReceived, departureCheque: chequeOf('complementsCheque', departureChequeDate, setDepartureChequeDate, departureChequeNumber, setDepartureChequeNumber),
    });
  }

  function stayLinkBlock() {
    return renderSasStayLink({
      data, recap, preview, sasLock, r, setStayPayMode,
    });
  }

  function renderStepContent() {
    return renderSasStepContent({
      sasWaiting, error, data, stepKey, r, mode,
      portalContributions, portalLead, caution, breakfastTime, setBreakfastTime, breakfast,
      setBreakfast, breakfastMismatch, breakfastTotal, breakfastPersons, breakfastFood, setBreakfastFood,
      breakfastFoodMismatch, breakfastFoodTotal, breakfastNote, setBreakfastNote, bedItems, QtyRow,
      missingBed, setMissingBed, cleaningOk, cleaningAdded, recap, preview,
      previewDim, bathLinenAdded, setBathLinenAdded, bathLinenPersons, setBathLinenPersons, bathrobeAdded,
      setBathrobeAdded, bathrobeCount, setBathrobeCount, backToRefusingStep, allItems, missingDep,
      setMissingDep, keysReceived, cautionReturned, extinguisherTariffs, extinguisherQty, setExtinguisherQty,
      stayApplies, splitSettlement, handoverNote, setHandoverNote, sasLock, collectSalesNow,
      offerPaidSale, stayPayMode, setStayPayMode, stayLinkBlock, isOffered, toggleOffered, setOfferedKeys,
      pluginRecapNotes, arrivalTenderOpen, arrivalPayMode, setArrivalPayMode, setArrivalTenders, arrivalTenders,
      setArrivalTenderOpen, setSplitSettlement, renderDepartureRecap, pluginStepFor, stepDataFor, pluginStepValues,
      setPluginStepValue, refreshSasData,
      arrivalCheque: chequeOf('arrivalPaymentCheque', arrivalChequeDate, setArrivalChequeDate, arrivalChequeNumber, setArrivalChequeNumber),
      stored,
      stayCheque: chequeOf('stayPaymentCheque', stayChequeDate, setStayChequeDate, stayChequeNumber, setStayChequeNumber),
    });
  }

  function renderActions() {
    return renderSasActions({
      sasWaiting, data, sasLock, onClose, goNext, stepKey,
      setCaution, breakfastAnyMismatch, setBreakfastWarnOpen, setLinenOk, setMissingBed, setStepKey,
      mode, setCleaningOk, setCleaningAdded, setMissingAsk, setMissingDep, setKeysReceived,
      setCautionReturned, setExtinguisherOk, setExtinguisherQty, commitWarning, onDone, preview,
      departureSplitActive, departureTendersNow, arrivalSplitActive, arrivalTendersNow, recap, commit,
      committing, pluginStepFor, chequeMissing,
    });
  }

  function renderBody() {
    if (sasWaiting) return <LoadingState />;
    if (error && !data) return <ErrorAlert message={error} />;
    if (!data) return null;
    if (sasLock) {
      return (
        <Stack spacing={2} sx={{ alignItems: 'center', textAlign: 'center', py: 2 }}>
          <LockIcon sx={{ fontSize: 56, color: 'text.disabled' }} />
          <Typography variant="body1">{lockedMessage}</Typography>
        </Stack>
      );
    }
    // specs/sas/sas-arrival-total-server-side.md rule 22 — the check-in is recorded; the total differs
    // from the one the recap showed, and the fiche's history keeps both.
    if (commitWarning) {
      return (
        <SasStepBody Icon={FactCheckIcon} color={modeColor}>
          <Stack spacing={1.5} role="status">
            <Typography variant="body1" sx={{ fontWeight: 700, color: 'warning.dark', fontVariantNumeric: 'tabular-nums' }}>
              Enregistré à {formatCurrency(commitWarning.stored)} — le récap affichait {formatCurrency(commitWarning.displayed)}.
            </Typography>
            <Typography variant="body2" color="text.secondary">L’écart est noté dans l’historique de la fiche.</Typography>
          </Stack>
        </SasStepBody>
      );
    }
    // Intro leads with the property photo, so suppress the big centred step icon there.
    const bodyIcon = stepKey === 'intro' ? null : metaFor(stepKey).Icon;
    return <SasStepBody Icon={bodyIcon} color={modeColor}>{renderStepContent()}</SasStepBody>;
  }

  const meta = metaFor(stepKey);
  const StepIcon = sasLock ? LockIcon : meta.Icon;
  const stepIdx = activeKeys.indexOf(stepKey);
  const stepNumber = stepNumbering(activeKeys, stepKey);
  const bandTitle = sasLock ? lockedTitle : (meta.title || (mode === 'arrival' ? 'Arrivée' : 'Départ'));
  return (
    <SasWizardShell
      open={open}
      onClose={onClose}
      closing={committing}
      color={modeColor}
      Icon={StepIcon}
      title={bandTitle}
      stepKey={stepKey}
      subtitle={r ? `${r.firstName} ${r.lastName} · ${r.propertyName}` : null}
      // specs/sas/reception-role-checkin-only.md §3.4 — hidden for the reception role (no reservation sheet access); the SAS itself stays fully usable.
      onFiche={r && canOpenReservation ? () => navigate(`/reservations/${reservationId}`) : null}
      onBack={stepIdx > 0 ? goBack : null}
      showProgress={stepIdx >= 0}
      progress={stepNumber}
      titleRef={stepTitleRef}
      bandRef={bandRef}
      footerRef={footerRef}
      actions={renderActions()}
      error={data ? error : null}
      extras={(
        <ConfirmDialog
          open={breakfastWarnOpen}
          onClose={() => setBreakfastWarnOpen(false)}
          onConfirm={() => { setBreakfastWarnOpen(false); goNext(); }}
          title="Quantités ≠ personnes"
          message={breakfastWarnMessage}
          confirmLabel="Continuer"
          cancelLabel="Modifier"
          confirmColor="warning"
          onExited={() => { if (stepTitleRef.current) stepTitleRef.current.focus({ preventScroll: true }); }}
        />
      )}
    >
      {renderBody()}
    </SasWizardShell>
  );
}
