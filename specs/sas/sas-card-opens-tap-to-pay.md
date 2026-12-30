# SAS — « CB » opens Qonto's Tap to Pay on the right account

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/sas-tap-to-pay` |
| **Created** | 2026-12-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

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
   already recorded when it was opened again (stay paid, end-of-stay complement collected) shows no block.
   > **Sans test** — the figure of each settlement is tested in the `sas` plugin's repository (`ReservationSasDialog.tap-to-pay`).
3. The button opens the address of §1 for the organization connected to GuestFlow. The address is built by the server and
   carries `&amount=12.50`, a constant whose only use is to skip the help screen; it is never the amount to collect.
4. Opening Qonto records nothing. GuestFlow gets no answer from Tap to Pay.
5. On return, the block asks « Paiement accepté ? »: « Oui » keeps « CB » and lets the operator validate; « Non » clears the choice (back to the
   default of the screen). Until it is answered, « Valider et terminer »
   is disabled.
   Each settlement keeps its own answer: with two « CB » on screen, both questions must be answered.
6. « Valider et terminer » stays the only commit, with today's payload. The operator can validate « CB » without ever opening Qonto (another terminal).
   > **Sans test** — the commit and its payload are tested in the `sas` plugin's repository (`ReservationSasDialog.tap-to-pay`, `ReservationSasDialog.recap-payment`).
7. The button is shown on an iPhone only (the only device measured). Elsewhere « CB » behaves as today.
8. No Qonto connection, or an organization that cannot be read: no block, « CB » behaves as today, the SAS is never blocked.
   > **Sans test** — tested in the `online-payment` and `sas` plugins' repositories (`sas-card-opens-tap-to-pay.unit.test.js` in each).
9. While the recap recomputes or after a failed recompute, the button is disabled: an outdated amount is never shown for collection.

**Edge cases:**
- A new Qonto authorisation → the kept organization is forgotten before the new tokens are stored, and an answer still in flight for the previous one is dropped.
- The recompute failed or is running → the block shows « — » and no address.
- The amount rises after « Oui » → the whole new amount is asked, not the difference: the operator already charged the first one.
- The amount changes after Qonto was opened → the answer is dropped and the block returns to its first state with the new amount.
- Qonto is not installed, or the address no longer works → nothing opens; amount and organization stay in sight and the operator opens Qonto by hand.
- iOS reloads GuestFlow while Qonto is in front → to be measured on the device before release; the wizard must not lose its answers.

---

## 4. Architecture

> The server builds the address and names the organization; the client opens it and holds the local answer to « Paiement accepté ? ».

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| core | `server/src/domains/payments/utils/qonto/qontoClient.js` | T | `getOrganization` also returns the organization's name |
| core | `server/src/domains/payments/utils/qonto/qontoService.js` | T | Names the `card-app` origin of a failed read |
| core | `server/src/domains/payments/utils/paymentProviders.js` | T | Documents the optional `onSiteCardApp()` of the provider contract |
| plugin `online-payment` | `server/src/plugins/online-payment/provider.js`, `server/src/plugins/online-payment/settingsStore.js`, `server/src/plugins/online-payment/invoiceIssuer.js` | T | Provider method giving `{ url, accountName }`; the slug reading is shared with « Ouvrir dans Qonto » |
| plugin `sas` | `server/src/plugins/sas/controller.js` | T | Adds `onSiteCardApp` (`{ url, accountName }` or `null`) to the SAS payload |

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `components/` | `client/src/components/sas/SasSettlementButtons.jsx` | T | Optional `cardApp` prop: draws the block under the buttons when « CB » is selected |
| `components/` | `client/src/components/sas/TapToPayBlock.jsx` | C | Amount, organization, open button, answer on return |
| plugin `sas` | `client/src/plugins/sas/ReservationSasDialog.jsx`, `client/src/plugins/sas/renderSasActions.jsx` | T | Hold the answer to « Paiement accepté ? » across the wizard's steps and disable the commit while it is pending |
| plugin `sas` | `client/src/plugins/sas/renderSasStepContent.jsx`, `client/src/plugins/sas/renderSasDepartureRecap.jsx` | T | Pass the payload and the amount of each settlement |

`docs/architecture/model.mjs` is updated for the new component.

**Component reuse declaration:** consumed: `SasSettlementButtons`, MUI `Button`. Created: `TapToPayBlock`, generic (an amount and an app address), reusable by the
bath session SAS. Specific: none.

### 4.3 API contract

SAS read payload: new nullable `onSiteCardApp: { url, accountName }`. Commit endpoints unchanged.

Release order: core first, then the plugins `online-payment` and `sas`.

---

## 5. Data model

No schema change. The organization name joins the slug already kept in the settings of `online-payment`, and is cleared with it.

## 6. UI / UX

Interactive rendering: `docs/specs/sas-card-opens-tap-to-pay.html`. Phone only. Amount in tabular figures, button full width, ≥ 44 px, « Ouvrir Tap to Pay »
outlined so that « Valider et terminer » stays the only filled action.

## 7. Test plan

- Server (`sas-card-opens-tap-to-pay.unit.test.js` in both plugins, `qonto-organization-name.unit.test.js` in the core): address for a slug (encoded), no connection → `null`, unreadable organization → `null` and the SAS payload still answers.
- Client (`SasSettlementButtons.tap-to-pay.test.jsx`, `ReservationSasDialog.tap-to-pay.test.jsx`): block only with « CB » on an iPhone with a payload; amount shown for each settlement; opening commits nothing; « Non » clears the choice; a new amount
  resets the answer; disabled while recomputing.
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
