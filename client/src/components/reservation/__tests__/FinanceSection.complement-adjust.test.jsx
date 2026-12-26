import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { reservationsApi } from '../../../services/reservationsApi';
import { renderFinance as renderLedger, dueRow, paidRow, editable, ledgerOf } from './ledgerFixtures';

// specs/sas/adjustable-complement-amounts.md §3.1/§3.6 (montant ajusté + ventilation) et
// specs/sas/defer-arrival-complement-to-checkout.md §3.3 (bascule depuis la fiche). Since
// specs/payments/reservation-payment-ledger.md rule 22 (§9 Q5), a complement is a ledger row and its adjustment
// folds under « Détail ».

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

const complementRow = (key, label, amount, { paid = false } = {}) => (paid ? paidRow : dueRow)(key, label, amount, {
  amountEdit: editable('complement'), detail: { slot: key },
});
const ARRIVAL = ledgerOf([complementRow('complement', "Complément d'arrivée", 24)]);
const ARRIVAL_PAID = ledgerOf([complementRow('complement', "Complément d'arrivée", 24, { paid: true })]);

// Renders the fiche and opens the « Détail » of every complement row.
async function renderFinance(overrides) {
  const { ctx } = renderLedger({ ledger: ARRIVAL, ...overrides });
  for (const button of screen.queryAllByRole('button', { name: 'Détail' })) await userEvent.click(button);
  return ctx;
}

const FUTURE = { startDate: '2099-06-01', endDate: '2099-06-05' };

beforeEach(() => { vi.clearAllMocks(); });

// specs/sas/adjustable-complement-amounts.md rule 1
test('le champ « Montant ajusté » affiche le calcul auto tant qu\'il est vide', async () => {
  await renderFinance({
    editingReservationId: 7, reservationId: 7,
    pricingQuote: { complementAmount: 93.6, complementAmountAuto: 93.6 },
    form: { ...FUTURE },
  });
  expect(screen.getByLabelText(/Montant ajusté/i)).toHaveValue('');
  expect(screen.getByText(/Calcul auto \(93,60 €\)/)).toBeInTheDocument();
});

test('saisir un montant remonte l\'ajustement au formulaire', async () => {
  const user = userEvent.setup();
  const ctx = await renderFinance({
    editingReservationId: 7, reservationId: 7,
    pricingQuote: { complementAmount: 93.6, complementAmountAuto: 93.6 },
    form: { ...FUTURE, complementAdjustment: { floor: 9.6, tax: 9.6, accommodation: 0, allocation: null } },
  });
  const field = screen.getByLabelText(/Montant ajusté/i);
  await user.type(field, '85');
  await user.tab();
  expect(ctx.updateForm).toHaveBeenCalledWith({ complementTypedAmount: 85, complementOfferedGaps: [], removeAddedGuests: false });
});

test('règle 33 — le champ remonte la valeur saisie, le serveur la ramène au plancher', async () => {
  const user = userEvent.setup();
  const ctx = await renderFinance({
    editingReservationId: 7, reservationId: 7,
    pricingQuote: { complementAmount: 93.6, complementAmountAuto: 93.6 },
    form: { ...FUTURE, complementAdjustment: { floor: 9.6, tax: 9.6, accommodation: 0, allocation: null } },
  });
  await user.type(screen.getByLabelText(/Montant ajusté/i), '2');
  await user.tab();
  expect(ctx.updateForm).toHaveBeenCalledWith({ complementTypedAmount: 2, complementOfferedGaps: [], removeAddedGuests: false });
});

test('§3.6 — la ventilation comptable est affichée quand un ajustement est posé', async () => {
  await renderFinance({
    editingReservationId: 7, reservationId: 7,
    pricingQuote: { complementAmount: 85, complementAmountAuto: 93.6 },
    form: {
      ...FUTURE,
      complementAmountOverride: 85,
      complementAdjustment: {
        floor: 9.6, tax: 9.6, accommodation: 0,
        allocation: [
          { label: 'Prestations', amount: 21.54 },
          { label: 'Activités', amount: 53.86 },
          { label: 'Taxe de séjour', amount: 9.6, locked: true },
        ],
      },
    },
  });
  expect(screen.getByText('Ventilation comptable')).toBeInTheDocument();
  expect(screen.getByText(/Prestations : 21,54 €/)).toBeInTheDocument();
  expect(screen.getByText(/Taxe de séjour : 9,60 € \(inchangé\)/)).toBeInTheDocument();
  expect(screen.getByText(/Montant figé/)).toBeInTheDocument();
});

test('§3.3 — « Percevoir en fin de séjour » pose le marqueur et recharge', async () => {
  const user = userEvent.setup();
  const ctx = await renderFinance({
    editingReservationId: 7, reservationId: 7,
    pricingQuote: { complementAmount: 24, complementAmountAuto: 24 },
    form: { ...FUTURE },
  });
  await user.click(screen.getByRole('button', { name: /^Percevoir en fin de séjour$/i }));
  expect(ctx.updateForm).toHaveBeenCalledWith({ complementDeferredToCheckout: true });
  await waitFor(() => expect(reservationsApi.markPayment).toHaveBeenCalledWith(7, { complementDeferredToCheckout: true }));
  expect(ctx.reloadReservationFinance).toHaveBeenCalled();
});

test('§3.3 règle 15 — le séjour commencé ne verrouille plus le report', async () => {
  await renderFinance({
    editingReservationId: 7, reservationId: 7,
    pricingQuote: { complementAmount: 24, complementAmountAuto: 24 },
    form: { startDate: '2020-01-01', endDate: '2020-01-05' },
  });
  expect(screen.getByRole('button', { name: /^Percevoir en fin de séjour$/i })).toBeEnabled();
});

test('§3.3 règle 15 — un complément encaissé reste reportable, après confirmation', async () => {
  const user = userEvent.setup();
  const ctx = await renderFinance({
    editingReservationId: 7, reservationId: 7,
    pricingQuote: { complementAmount: 24, complementAmountAuto: 24 },
    form: { ...FUTURE, complementPaid: true, complementPaidDate: '2099-06-01' },
    ledger: ARRIVAL_PAID,
  });
  await user.click(screen.getByRole('button', { name: /^Percevoir en fin de séjour$/i }));
  expect(await screen.findByText(/Il est marqué encaissé/i)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /^Confirmer$|^Oui$/i }));
  await waitFor(() => expect(reservationsApi.markPayment).toHaveBeenCalledWith(7, {
    complementDeferredToCheckout: true, complementPaid: false, complementPaidCash: false,
  }));
  expect(ctx.reloadReservationFinance).toHaveBeenCalled();
});

// specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.1 rule 3 — une prestation vendue sur un
// complément d'arrivée encaissé part au complément de fin de séjour, et la carte doit le montrer
// AVANT l'enregistrement : sinon l'opérateur voit son option disparaître de l'écran.
test('la carte de fin de séjour rend le devis live, pas seulement le montant stocké', async () => {
  await renderFinance({
    ledger: ledgerOf([complementRow('endOfStayComplement', 'Complément de fin de séjour', 30)]),
    editingReservationId: 7, reservationId: 7,
    pricingQuote: {
      complementAmount: 24, complementAmountAuto: 24,
      endOfStayComplementTotal: 30, endOfStayComplementAutoTotal: 30,
      endOfStayComplementLines: [{ label: 'Petit déjeuner', qty: 3, unitPrice: 10, amount: 30, source: 'midStayExtra', key: 'opt:6' }],
    },
    form: { ...FUTURE, complementPaid: true, endOfStayComplementAmount: 0, endOfStayComplementAmountAuto: 0 },
  });
  expect(screen.getByText(/Petit déjeuner/).parentElement).toHaveTextContent(/30,00 €/);
  expect(screen.getByText(/Calcul auto \(30,00 €\)/)).toBeInTheDocument();
});

// §3.2 (7bis) — la carte fusionnée suit le devis LIVE : le bloc stocké date du dernier
// enregistrement et gardait les anciennes lignes pendant que le résumé suivait déjà le moteur.
test('la carte fusionnée préfère le bloc live du devis au bloc stocké', async () => {
  await renderFinance({
    ledger: ledgerOf([complementRow('checkoutComplement', 'Complément de fin de séjour', 158.05)]),
    editingReservationId: 7, reservationId: 7,
    pricingQuote: {
      complementAmount: 128.05, complementAmountAuto: 128.05,
      endOfStayComplementTotal: 30, endOfStayComplementAutoTotal: 30,
      checkoutComplement: {
        deferred: true, amount: 158.05, arrivalAmount: 128.05, endOfStayAmount: 30,
        autoAmount: 158.05, floor: 39.6, overrideTotal: '',
        paid: false, paidCash: false, paidDate: null,
        lines: [
          { label: 'Le repas des trappeurs', amount: 75, origin: 'arrival' },
          { label: 'Bain nordique', amount: 30, origin: 'endOfStay' },
        ],
      },
    },
    form: {
      ...FUTURE,
      complementDeferredToCheckout: true,
      // Bloc stocké périmé : l'ancien total et l'ancien repas à 100 €.
      checkoutComplement: {
        deferred: true, amount: 183.05, arrivalAmount: 153.05, endOfStayAmount: 30,
        paid: false, paidCash: false, paidDate: null,
        lines: [{ label: 'Le repas des trappeurs', amount: 100, origin: 'arrival' }],
      },
    },
  });
  expect(screen.getByText(/Le repas des trappeurs/).parentElement).toHaveTextContent(/75,00 €/);
  expect(screen.getByText(/Le repas des trappeurs/).parentElement).not.toHaveTextContent(/100,00/);
});

// specs/sas/adjustable-complement-amounts.md rule 29 — complément d'arrivée reporté au check-out : la
// fiche n'affiche qu'UNE carte, et ajuster son total écrit l'ajustement du complément d'ARRIVÉE à
// « cible − montant de fin de séjour ». Le total saisi est celui que l'opérateur a annoncé au client ;
// c'est au code de retrouver quel bucket doit bouger pour l'obtenir.
const MERGED = {
  ledger: ledgerOf([complementRow('checkoutComplement', 'Complément de fin de séjour', 158.05)]),
  editingReservationId: 7,
  reservationId: 7,
  pricingQuote: {
    complementAmount: 128.05, complementAmountAuto: 128.05,
    endOfStayComplementTotal: 30, endOfStayComplementAutoTotal: 30,
    checkoutComplement: {
      deferred: true, amount: 158.05, arrivalAmount: 128.05, endOfStayAmount: 30,
      autoAmount: 158.05, floor: 39.6, overrideTotal: '',
      paid: false, paidCash: false, paidDate: null,
      lines: [{ label: 'Le repas des trappeurs', amount: 128.05, origin: 'arrival' }],
    },
  },
  form: {
    ...FUTURE,
    complementDeferredToCheckout: true,
    complementAdjustment: { floor: 9.6, tax: 9.6, accommodation: 0, allocation: null },
  },
};

test('règle 29 — la carte fusionnée remonte le TOTAL saisi, le serveur le convertit en ajustement d’ARRIVÉE', async () => {
  const user = userEvent.setup();
  const ctx = await renderFinance(MERGED);

  await user.type(screen.getByLabelText(/Montant ajusté/i), '150');
  await user.tab();

  expect(ctx.updateForm).toHaveBeenCalledWith({ complementTypedAmount: 150, complementOfferedGaps: [], removeAddedGuests: false });
});

// specs/sas/adjustable-complement-amounts.md rule 30 — sous le montant de fin de séjour, l'ajustement
// d'arrivée tombe à 0 : descendre plus bas demanderait de corriger les lignes de fin de séjour, qui
// ont leur propre vérité (celles du SAS départ).
test('règle 30 — une cible sous la fin de séjour est remontée telle quelle, le serveur la ramène au plancher', async () => {
  const user = userEvent.setup();
  // Sans taxe de séjour dans le complément, le seul plancher qui reste est celui de la règle 30 :
  // la part de fin de séjour, que la carte fusionnée ne peut pas négocier.
  const ctx = await renderFinance({
    ...MERGED,
    form: { ...MERGED.form, complementAdjustment: { floor: 0, tax: 0, accommodation: 0, allocation: null } },
  });

  await user.type(screen.getByLabelText(/Montant ajusté/i), '20');
  await user.tab();

  expect(ctx.updateForm).toHaveBeenCalledWith({ complementTypedAmount: 20, complementOfferedGaps: [], removeAddedGuests: false });
});

// specs/sas/adjustable-complement-amounts.md rule 19 — la ligne « Ajustement » du complément de fin de
// séjour est VISIBLE dans les lignes de la carte, négative comprise : aucune écriture séparée n'est
// produite, donc c'est la seule façon pour l'opérateur de voir de combien il a corrigé.
test('règle 19 — la ligne d’ajustement se lit dans les lignes de la carte, même négative', async () => {
  await renderFinance({
    ledger: ledgerOf([complementRow('endOfStayComplement', 'Complément de fin de séjour', 70)]),
    editingReservationId: 7, reservationId: 7,
    form: {
      ...FUTURE,
      endOfStayComplementAmount: 70,
      endOfStayComplementAmountOverride: 70,
      endOfStayComplementLines: [
        { label: 'Ménage de fin de séjour', amount: 80 },
        { label: 'Ajustement', amount: -10 },
      ],
    },
  });

  expect(screen.getByText(/Ménage de fin de séjour/).parentElement).toHaveTextContent(/80,00 €/);
  expect(screen.getByText('Ajustement').parentElement).toHaveTextContent(/-10,00 €/);
});
