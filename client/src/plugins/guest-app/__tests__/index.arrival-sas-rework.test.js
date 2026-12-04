// specs/sas/arrival-sas-rework.md rules 19-20 — the fiche loses the « Lien Mon séjour » card and the gate card; the Mon séjour QR is one icon of its page bar.
import guestApp from '../index';
import gateAccess from '../../gate-access/index';

test('rule 19 — the QR is a page-bar action of the reservation page, no more a card of it', () => {
  const { contributes } = guestApp;
  expect(contributes['reservation.cards']).toBeUndefined();
  const [action] = contributes['reservation.barActions'];
  expect(action.key).toBe('stay-app-qr');
  expect(action.tooltip).toBe('QR Mon séjour');
  expect(action.Icon).toBeTruthy();
  expect(action.Dialog).toBeTruthy();
});

test('rule 20 — the gate card leaves the fiche; the gate keys and the SAS step stay', () => {
  const { contributes } = gateAccess;
  expect(contributes['reservation.cards']).toBeUndefined();
  expect(contributes['sas.portal']).toHaveLength(1);
  expect(contributes['dashboard.alerts.urgent']).toHaveLength(1);
});
