# SAS — « CB » opens Qonto's Tap to Pay on the right account

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/sas-tap-to-pay` |
| **Created** | 2026-12-30 |
| **Author** | Adrien |
| **Related PR** | #1507, then the slot `sas.card` (`feature/sas-card-payment-slot`) |

---

## 1. Context

When a guest pays a complement by card in the SAS, the operator leaves GuestFlow, finds Qonto, checks which organization is open (the operator has
several), opens Tap to Pay, types the amount, then comes back. « CB » in the SAS only records the method.

Measured by the operator on an iPhone, 2026-12-30:

- `qonto://deeplinks?action=charge.payments&organization_slug=<slug>` opens Tap to Pay on the named organization, even when another one was open.
- No amount can be passed: about 25 parameter names tried (decimal point, cents, decimal comma), all ignored. The field accepts no paste.
- The plain address opens the Tap to Pay help first; with `&amount=12.50` appended it opens the entry screen directly (seen on every try with that exact
  value, cause unknown). The value itself is ignored.
- A catalogue article cannot be preselected (`product_id` and nine other names ignored, although `catalog-items.edit` reads `product_id`).
- iOS asks to confirm the opening of the app.

The address is **not documented by Qonto**: its format was read in the public code of their web app. It may change without notice.

Considered and set aside: the Qonto terminal (99 € excl. VAT, amount sent by API), the QR code of a payment link (no physical card tap),
an article created through the API for the amount and picked by hand in Tap to Pay (operator, 2026-12-30: the amount is typed first; can be added later).

## 2. Goal

From the SAS, reach Tap to Pay on the right Qonto organization in one tap, with the exact amount in sight just before typing it.

## 3. Functional rules

1. With « CB » selected and an amount to collect, a block under the buttons shows the exact amount, the Qonto organization, and « Ouvrir Tap to Pay ».
2. The amount is the one the server computed for that settlement (the same figure as the recap), never a client-side sum. A settlement the SAS had
   already recorded when it was opened again (stay paid, end-of-stay complement collected, where the recap itself reads « rien à percevoir ») shows no block.
   > **Sans test** — the figure of each settlement is tested in the `sas` plugin's repository (`ReservationSasDialog.card-slot`).
3. The button opens the address of §1 for the organization connected to GuestFlow. The address is built by the server and
   carries `&amount=12.50`, a constant whose only use is to skip the help screen; it is never the amount to collect.
4. Opening Qonto records nothing. GuestFlow gets no answer from Tap to Pay.
5. On return, the block asks « Paiement accepté ? »: « Oui » keeps « CB » and lets the operator validate; « Non » clears the choice (back to the
   default of the screen). Until it is answered, « Valider et terminer » is disabled.
   Each settlement keeps its own answer: with two « CB » on screen, both questions must be answered.
   > **Sans test** — tested in the plugins' repositories: the block in `online-payment` (`TapToPayBlock`), the held commit in `sas` (`ReservationSasDialog.card-slot`).
6. « Valider et terminer » stays the only commit, with today's payload. The operator can validate « CB » without ever opening Qonto (another terminal).
   > **Sans test** — the commit and its payload are tested in the `sas` plugin's repository (`ReservationSasDialog.card-slot`, `ReservationSasDialog.recap-payment`).
7. The button is shown on an iPhone only (the only device measured). Elsewhere « CB » behaves as today.
8. No Qonto connection, or an organization not known yet: no block, « CB » behaves as today. The SAS read never waits for Qonto: an unknown
   organization is read in the background and serves the next opening.
   > **Sans test** — tested in the `online-payment` plugin's repository (`sas-card-opens-tap-to-pay.unit.test.js`).
9. While the recap recomputes or after a failed recompute, the button is disabled: an outdated amount is never shown for collection.
   > **Sans test** — tested in the plugins' repositories (`TapToPayBlock`, `ReservationSasDialog.card-slot`).
10. **The slot `sas.card`** (operator, 2026-12-30: a change to Tap to Pay must not need several releases). The `sas` plugin knows nothing of Qonto or Tap to Pay:
    under a chosen « CB » with an amount to collect, it draws the first `sas.card` contribution whose plugin puts a `card` in its SAS data (`ctx.sasData`).

    | Prop | Meaning |
    |---|---|
    | `data` | the plugin's own `card`, handed as it is |
    | `amount` | euros still to collect for this settlement, as the server computed them |
    | `disabled` | the amount is outdated or could not be computed: collect nothing |
    | `status` | `null`, `'pending'` (holds the commit) or `'accepted'`; the SAS keeps it across its steps and drops it when the amount or the method changes |
    | `onStatus(status)` | the contribution moves to that status |
    | `onRefuse()` | the payment failed: the method goes back to the screen's default |

    `online-payment` is the only contributor. A change to Tap to Pay (address, wording, a device) is a version of `online-payment` alone; another card reader is another
    plugin filling the slot. The core has no part in it: the slot mechanism and `ctx.sasData` already existed.
    > **Sans test** — tested in the `sas` plugin's repository (`ReservationSasDialog.card-slot`, with a fictional contributor).

**Edge cases:**
- A new Qonto authorisation → the kept organization is forgotten before it and again once it is over, and an answer still in flight for the previous one is dropped.
- A sale line is moved or offered from the recap → the button is disabled from the tap until the new amount is read, even when the SAS read after it fails.
- The recompute failed or is running → the block shows « — » and no address.
- The amount rises after « Oui » → the whole new amount is asked, not the difference: the operator already charged the first one.
- The amount changes after Qonto was opened → the answer is dropped and the block returns to its first state with the new amount.
- Qonto is not installed, or the address no longer works → nothing opens; amount and organization stay in sight and the operator opens Qonto by hand.
- iOS reloads GuestFlow while Qonto is in front → to be measured on the device before release; the wizard must not lose its answers.

---

## 4. Architecture

> `online-payment` owns everything about Qonto and Tap to Pay, server and client; `sas` owns the slot, the amounts and the commit it holds.

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `online-payment` | new server module « organization », in the plugin's repository | C | Reads and keeps the connected organization (shared with « Ouvrir dans Qonto »); gives the SAS `card: { url, accountName }`; forgets the organization after a new authorisation |
| plugin `online-payment` | `server/src/plugins/online-payment/index.js`, `server/src/plugins/online-payment/settingsStore.js`, `server/src/plugins/online-payment/invoiceIssuer.js` | T | `ctx.sasData` wiring; the name kept and forgotten with the slug |
| core | `server/src/domains/payments/utils/qonto/qontoClient.js`, `server/src/domains/payments/utils/qonto/qontoService.js` | T | `getOrganization` also returns the organization's name; a failed read is named. On a core without it the block shows the slug |

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `online-payment` | new component `TapToPayBlock`, in the plugin's repository, and `client/src/plugins/online-payment/index.js` | C / T | The `sas.card` contribution: amount, organization, open button, answer on return |
| plugin `sas` | `client/src/plugins/sas/ReservationSasDialog.jsx`, `client/src/plugins/sas/renderSasActions.jsx` | T | The slot: the amount and the status of each settlement, the commit held while one is pending |
| plugin `sas` | `client/src/plugins/sas/renderSasStepContent.jsx`, `client/src/plugins/sas/renderSasDepartureRecap.jsx` | T | Place it under each group of settlement buttons |

**Component reuse declaration:** consumed: `SasSettlementButtons` (its `children`), `Contribution`, MUI `Button`. Specific: `TapToPayBlock`, in its plugin.

### 4.3 API contract

SAS read payload: `pluginData['online-payment'].card` (`{ url, accountName }` or `null`), through the existing `ctx.sasData`. Commit endpoints unchanged.

Release order: none. Either plugin alone changes nothing on screen; both work on GuestFlow 5.1.0.

---

## 5. Data model

No schema change. The organization name joins the slug already kept in the settings of `online-payment`, and is cleared with it.

## 6. UI / UX

Interactive rendering: `docs/specs/sas-card-opens-tap-to-pay.html`. Phone only. Amount in tabular figures, button full width, ≥ 44 px, « Ouvrir Tap to Pay »
outlined so that « Valider et terminer » stays the only filled action.

## 7. Test plan

- `online-payment`: `sas-card-opens-tap-to-pay.unit.test.js` (address for an encoded slug, no connection, unreadable organization, reconnection, token refresh) and
  `TapToPayBlock.test.jsx` (iPhone only, amount, question, refusal, disabled).
- `sas`: `ReservationSasDialog.card-slot.test.jsx` (amount of each settlement, held commit, refusal, new amount, recompute, no contributor).
- Core: `qonto-organization-name.unit.test.js`.
- Manual, on the operator's iPhone with the installed GuestFlow app: opening, organization, return with the wizard intact. Stop before charging.

## 8. Out of scope

- Prefilling the amount in Qonto, or creating an article for it.
- The bath session SAS (`hourly-resources`).
- Detecting the payment automatically; the bank reconciliation is unchanged.
- Android, not measured.
- « Régler en plusieurs moyens »: its CB line does not get the button in this version.

## 9. Open questions

None.

**Resolved (operator, 2026-12-30):**
- Amount typed by hand, no article created.
- Scope: every card payment of the stay SAS (arrival and departure complements, stay balance). Bath sessions keep today's « CB ».
- « Paiement accepté ? » is asked on return.
- One plugin per concern (rule 10): the block, first written in the core, moved to `online-payment` before any release.
