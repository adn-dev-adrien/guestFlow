import { useState } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router';
import { useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useAppDialogs, useToast } from '../../components/DialogProvider';
import { getFromParam } from '../../utils/navigation';
import useServerToday from '../../hooks/useServerToday';
import { localIsoToday } from '../../utils/isoDay';
import { useAuth } from '../../hooks/useAuth';
import { userHasRole, ADMIN } from '../../constants/roles';

// The route, the signed-in user and the devis/new-booking mode of the fiche.
export function useFicheRoute() {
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

  return {
    reservationId, editingDevisId, searchParams, editingReservationId, isBlankNewBooking, prefillDevis, downSm, downMd,
    downLg, setPastUnlocked, windowToday, isDevisMode, newDevisQuoteMarker, pastUnlocked, alert, confirm,
    unlockPayload, showSuccess, navigate, from, showWarning, showError, isAdmin,
  };
}
