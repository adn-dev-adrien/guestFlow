# Abritel — fill the reservation fiche from the booking e-mail

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/abritel-mail-intake` |
| **Plugin id** | `abritel-intake` |
| **Created** | 2026-12-29 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

An Abritel (Vrbo) booking reaches GuestFlow through the iCal feed, which carries only dates and one name: the fiche
opens with 1 adult, 0 € and no contact. Airbnb, Booking and Gîtes de France each have an intake plugin; Abritel has none.

Measured on 2026-12-29 on fiche 22372 (first Abritel booking since the 12 % plan): Abritel sends a mail to
`contact@domainesolio.com`, the mailbox the other intakes already read, **one minute before** the iCal import. Sender
`sender@messages.homeaway.com`, DKIM `pass` for `messages.homeaway.com`, subject « Réservation Immédiate de <guest>: <dates> -
Abritel.fr #<listing> ». The text part (condensed, guest replaced):

```
Votre réservation est confirmée
Propriété: #2577203            Logement: unit_2754136
Numéro de réservation: HA-ABC123
Dates de séjour: 3 janv. - 5 janv. 2027, 2 nuits
Nombre de vacanciers: 10 adultes, 0 enfant
Nom du vacancier: MARTIN Lucas
Numéro de téléphone du vacancier: +330600000001
Message du vacancier <free text, optional>
Paiement du voyageur
  2 nuits 656,00 €   [Offre réservée aux membres -108,00 €] [Frais de nettoyage 40,00 €] [Frais par vacanciers supplémentaires 210,00 €]
  Montant de la réservation 656,00 €
  Taxes de séjour que nous reversons 24,00 €
  Frais de service voyageur* 64,40 €
Paiement total
  Commission de base 78,72 €   Frais de transaction* À confirmer
  Paiement estimé** 577,28 €
```

The mail does not print the guest's e-mail, but its `Reply-To` is a relay address of that guest
(`<uuid>@messages.homeaway.com`). The real address only shows in the owner area, behind a login with a one-time code.

The same sender also sends message replies (« … a répondu à votre message ») and cancellations (« … a annulé sa réservation »).

**Money rule, checked against the owner area's payment detail of 22372:** payout = « Montant de la réservation » − commission
(656,00 − 78,72 = 577,28; commission = 12 %). Abritel collects and remits the tourist tax; its guest service fee is never ours.
The transfer itself has not been received yet.

## 2. Goal

An Abritel booking fills its own fiche, e-mail address included, with nothing for the operator to do.

## 3. Functional rules

1. Everything ships as the plugin `abritel-intake`, on the shared base `sdk.mailIntake` (read pass, sender check, statuses, banner,
   home line, single flight, « Relever maintenant »), like `gites-de-france-intake`. The mailbox is read when the calendar brings
   an Abritel booking, then every 5 minutes while its fiche awaits the mail (`specs/platforms/mail-intake-on-ical-arrival.md`).
2. A booking mail is one whose first line is « Votre réservation est confirmée », alone, and carries « Numéro de réservation » and
   « Paiement estimé ». Any other mail of the sender is ignored.
3. Parsed: listing number, booking number (`HA-…`), dates (the year may be printed on the end date only: the start takes it, or the
   year before when it would fall after the end), adults, children, guest name, phone, message, relay address, and the money lines.
4. **Name**: Abritel prints what the guest typed. One token entirely in capitals beside one that is not → the capitals are the last
   name. Otherwise « first last ».
5. **Phone**: spaces removed; a French number typed with its leading zero (`+330…`) loses that zero. A number
   the client record would refuse is left out.
6. **E-mail**: the `Reply-To` address, only when the mail is authenticated and the address is on `messages.homeaway.com`. The SDK
   mail reader hands over `replyTo` (new field, additive; `mailIntake` already gives the whole mail to the plugin; a
   Reply-To equal to From, which an IMAP server makes up when the mail has none, is null). A real address already typed on the client is never replaced.
   Applied without an address → the banner asks for it. (The DKIM signature does not cover `Reply-To`: hence the domain check.)
7. **Match**: the property tied to the listing number in its sheet (tab Plateformes), same dates, platform Abritel, not cancelled. No
   fiche yet → the mail waits and is tried again on each pass, one being made when the number is typed; the home page says so after a day.
   Of two verified mails waiting for the same listing and dates, only the latest counts: the older booking was cancelled.
8. **Untouched iCal fiche + authenticated sender → filled automatically**: client, party, beds, booking number, dated message, payment
   block. Fiche already edited, or its guest already has an e-mail or a phone → proposed in the banner (applying then
   keeps the client record of a guest who has an e-mail). Stay started → refused, by hand.
9. **Payment block**: gross = « Montant de la réservation »; options = « Frais de nettoyage » (0 today); tourist tax = the remitted
   line (informational); payout = « Paiement estimé »; commission = the core's `platformCommission`. The parts must add up to the
   reservation amount, and the commission must equal the printed « Commission de base » to the cent; otherwise nothing is written
   and the mail is reported. A tax line that cannot be read is an error, never 0.
10. A printed « Frais de transaction » amount (instead of « À confirmer ») is added to the commission, provided the payout agrees.
11. Children are entered as « Enfants »: the mail gives no ages.
12. The platform setting « relaie l'adresse du voyageur » is switched on for Abritel at release, like Booking.

    > **Sans test** — a release step done on the instance, no code.
13. At release, Claude types the two listing numbers (La Granja 2577203, L'Estiva 2622643): no operator step.

    > **Sans test** — a release step done on the instance, no code.

**Edge cases:**
- Second mail with the same booking number → ignored.
- Unknown listing → waits, reported on the home page with its number.
- Cancellation → unchanged, handled by the iCal cancellation flow.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/abritel-intake/index.js` | C | Settings, listing identifier, mount on the SDK base |
| plugin | `server/src/plugins/abritel-intake/mailParser.js` | C | Pure parser (rules 2-5) |
| plugin | `server/src/plugins/abritel-intake/paymentBlock.js` | C | Pure payment block (rules 9-10) |
| plugin | `server/src/plugins/abritel-intake/intakeService.js` | C | Match and apply (rules 6-8) |
| plugin | `server/src/plugins/abritel-intake/intakesModel.js` | C | `abritel_intakes` through `intakesTable` |
| plugin | `server/src/plugins/abritel-intake/attention.js` | C | Home line |
| plugin | `server/src/plugins/abritel-intake/manifest.json` | C | Manifest |
| SDK | `server/src/plugins/sdk/mailboxReader.js` | T | Hands over `replyTo` |
| catalogue | `server/src/domains/settings/utils/pluginCatalogue.js` | T | Declares the plugin |
| registry | `server/src/plugins/index.js` | T | Registers the plugin |
| support log | `server/src/domains/settings/utils/supportLogLabels.js` | T | Names the plugin's routes |

`docs/architecture/model.mjs` is updated with the new files.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `client/src/plugins/abritel-intake/index.js` | C | Contributions |
| plugin | `client/src/plugins/abritel-intake/IntakeBanner.jsx` | C | Banner wording |
| plugin | `client/src/plugins/abritel-intake/IntakeAlert.jsx` | C | Home line wording |
| plugin | `client/src/plugins/abritel-intake/PropertyIdentifierField.jsx` | C | Listing number in the property sheet |
| plugin | `client/src/plugins/abritel-intake/SettingsSection.jsx` | C | Shared `MailIntakeSettings` |
| registry | `client/src/plugins/index.js` | T | Registers the plugin |
| constants | `client/src/constants/plugins.js` | T | Plugin id |
| services | `client/src/services/pluginsApi.js` | T | The plugin's API calls |

**Component reuse:** consumed `MailIntakeSettings`, `PropertyIdentifierInput` and the SDK intake banner. No new generic component.

### 4.3 API contract

The SDK mount's routes under `/api/abritel-intake`, same shapes and rights as `/api/gdf-intake`.

## 5. Data model

One plugin table, `abritel_intakes`. No existing row changes.

## 6. UI / UX

Same banner, settings page and home line as Gîtes de France, on every width; only the wording says Abritel. No new page.

## 7. Test plan

- Parser: the 2026-12 mail, a discounted booking with cleaning and extra guests, a guest message, a stay across New Year, a reply and a
  cancellation (both ignored). Fixtures use fictitious guests.
- Payment block: 656 / 78,72 / 577,28; parts that do not add up are refused; a printed transaction fee.
- Service: applied, proposed, waiting, unverified sender, relay address refused on another domain, real address kept.
- Reader: `replyTo` present, absent, malformed.

## 8. Out of scope

- Logging in to the owner area from the server to read the real address: it needs a one-time code and breaks at any page change.
- Cancellation and message mails.
- Sending the price grid to Abritel.

## 9. Open questions

- Delivery through the relay is not tested yet: to check on the first real send.
- The payout is to be compared with the first bank transfer (fiche 22372, expected mid-January 2027).
