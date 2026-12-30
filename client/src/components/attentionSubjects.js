// The core subjects of the home's attention (specs/planning/shell-and-home-day-first.md rule 6), by the key
// the server gives them. Plugin subjects come from their `dashboard.alerts(.urgent)` contributions.
import PaymentDeadlinesAlert from './PaymentDeadlinesAlert';
import IcalDateDriftAlert from './IcalDateDriftAlert';
import AmountsToUpdateAlert from './AmountsToUpdateAlert';
import UnfilledStaysAlert from './UnfilledStaysAlert';
import IcalCancellationAlert from './IcalCancellationAlert';
import CancellationCompensationsPendingAlert from './CancellationCompensationsPendingAlert';
import RepairedReservationNumbersAlert from './RepairedReservationNumbersAlert';
import DatesTakenAlert from './DatesTakenAlert';
import EmailReadinessAlert from './EmailReadinessAlert';
import NewReservationsAlert from './NewReservationsAlert';
import PaymentsReceivedAlert from './PaymentsReceivedAlert';
import DevisConfirmedAlert from './DevisConfirmedAlert';
import DevisTransferToLinkAlert from './DevisTransferToLinkAlert';
import ChequesToDepositAlert from './ChequesToDepositAlert';
import EmailPendingAlert from './EmailPendingAlert';
import UpdateAvailableAlert from './UpdateAvailableAlert';
import PluginUpdatesAlert from './PluginUpdatesAlert';
import UpdateFailedAlert from './UpdateFailedAlert';
import VatFranchiseAlert from './VatFranchiseAlert';
import PluginsSwitchedOffAlert from './PluginsSwitchedOffAlert';
import PaymentDeactivationsAlert from './PaymentDeactivationsAlert';
import TouristTaxDeclarationAlert from './TouristTaxDeclarationAlert';
import TwoFactorNudgeCard from './TwoFactorNudgeCard';

export const CORE_ATTENTION_SUBJECTS = Object.freeze({
  'payment-deadlines': PaymentDeadlinesAlert,
  'cheques-to-deposit': ChequesToDepositAlert,
  'ical-date-drift': IcalDateDriftAlert,
  'amounts-to-update': AmountsToUpdateAlert,
  'unfilled-stays': UnfilledStaysAlert,
  'ical-cancellation': IcalCancellationAlert,
  'cancellation-compensations': CancellationCompensationsPendingAlert,
  'repaired-reservation-numbers': RepairedReservationNumbersAlert,
  'dates-taken': DatesTakenAlert,
  'email-readiness': EmailReadinessAlert,
  'new-reservations': NewReservationsAlert,
  'payments-received': PaymentsReceivedAlert,
  'devis-confirmed': DevisConfirmedAlert,
  'devis-transfer-to-link': DevisTransferToLinkAlert,
  'email-pending': EmailPendingAlert,
  'update-failed': UpdateFailedAlert,
  'update-available': UpdateAvailableAlert,
  'plugin-updates': PluginUpdatesAlert,
  'vat-franchise': VatFranchiseAlert,
  'plugins-switched-off': PluginsSwitchedOffAlert,
  'payment-deactivations': PaymentDeactivationsAlert,
  'tourist-tax-declaration': TouristTaxDeclarationAlert,
  'two-factor': TwoFactorNudgeCard,
});
