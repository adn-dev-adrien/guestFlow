# A composed stay through its life as a reservation: e-mails, caution and the guest app

| Field | Value |
|---|---|
| **Status** | Approved (2026-12-09) |
| **Branch** | `fix/privatization-stay-lifecycle` |
| **Created** | 2026-12-09 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Follows [composed-stay-solo-parity](composed-stay-solo-parity.md); amends nothing of [domain-privatization](domain-privatization.md)
or [multi-property-stays](multi-property-stays.md) except where a rule below says so.

## 1. Context

Adrien, 2026-12-09: « corrige tous les problèmes qu'il pourrait y avoir si le devis de privatisation se transforme en résa,
avec tous les mails et aussi l'application séjour ». An audit (a privatization devis converted on a copy, every sequence
template sent to a mail outbox, the guest app code read end to end) found:

- **Guest app**: the stay already resolves to the lead property (`reservations.propertyId`, the largest one) for the house,
  wifi, booklet, heating, gate and catalogue. What breaks is the order path: a breakfast order is merged into the *first*
  breakfast line of the stay, which may belong to another property, and capped at that line's persons
  (`ORDER_PERSONS_EXCEEDED` for a whole party); lines the app sells carry neither `propertyId` nor `stayWide`, so a
  stay-wide article is sold at the lead's price outside the shared rules; the « N offerts avec votre séjour » labels read the
  free units under a key a composed stay never writes (`grantedFreeUnitsByOption["<optionId>"]` instead of
  `"<propertyId>:<optionId>"` / `"stay:<optionId>"`).
- **Caution**: the e-mails announce the lead property's caution (Granja's 500 € instead of the stay's 900 €), and marking
  the caution received (home « Reçue », arrival SAS commit) freezes the lead's amount; the fiche already uses the sum.
- **E-mails**: « Option(s) réservée(s) » lists « Ménage, Ménage » (one per property) and « Forfait privatisation » (the price
  of the privatization, French in an English mail); a multi stay is named « au La Granja et Estiva ».

## 2. Goal

A converted privatization or multi stay is lived like a reservation of its lead property in the guest app, named as the
stay everywhere, with its own caution and a clean option list in every e-mail.

## 3. Functional rules

### Guest app — the lead property's app, the stay's name

1. A composed stay's guest app is **the lead property's**: house facts, wifi, booklet, heating / home automation, gate,
   catalogue, prices and service hours are the lead's (today's behaviour, kept and now tested).
2. **Its name is the stay's** (Adrien, 2026-12-09: « le domaine » partout): wherever the app or a staff notification names
   the place (app header / lodging name, order notifications and labels, the arrival-time notification), a composed stay
   reads the composer's display name — « Le domaine » for a privatization (capitalised where it opens a line or a title),
   « La Granja et Estiva » for a multi stay. One-property stays are unchanged.
3. **Breakfast ordered in the app** is one line for the whole party (Adrien: « une seule ligne Granja »): the order merges
   into the stay-wide breakfast line when the stay has one, else into the lead property's line, else creates a line on the
   lead property; its persons are capped at the party (adults + children + teens), never at one line's persons; the mornings
   the shop shows are read from every breakfast line of the stay.
4. **Every line the app sells on a composed stay is scoped**: `stayWide = 1` when the article is stay-wide
   (composed-stay-shared-options rule 3), else `propertyId` = the lead property — so the engine prices it like the fiche does
   (stay-wide: highest price and pooled free units; otherwise the lead's own price and free units).
5. **Free units shown by the app** read the composed snapshot keys: the lead's `"<leadId>:<optionId>"` and the stay's
   `"stay:<optionId>"`; only the lead's and the stay-wide lines count as consumed. A privatization grants no catalogue free
   unit (domain-privatization rule 6) and the app never shows one.

### Caution

6. **Every e-mail announces the stay's caution**: on a composed stay, the caution not yet received is the sum the composer
   gives (`stayComposers.cautionDefaultOf`, multi-property-stays rule 19), not the lead property's default.
7. **Marking the caution received** (home « Reçue », arrival SAS commit) stores that same sum on a composed stay.

### E-mail option lists

8. « Option(s) réservée(s) » and the other option lists of an e-mail name **each article once**, whatever the number of
   properties holding it (« Ménage », not « Ménage, Ménage »). The complement detail keeps its per-line amounts.
9. The privatization fee (`autoOptionType = 'privatization_fee'`) is **never listed** as an option in an e-mail: it is the
   price of the stay; it stays in the amounts and in the devis PDF.

### Naming

10. A multi stay's `propertyWithArticle` is « à » followed by its names as they are: « à La Granja et Estiva », never
    « au La Granja et Estiva ». A privatization keeps « au domaine » / « the estate ».

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `utils/` | `emailContextBuilder.js` | T | Rule 6: caution sum on a composed stay; rules 8-9: option lists de-duplicated by title, privatization fee left out |
| `utils/` | `propertyArticle.js` or the multi display in `plugins/domain-privatization/display.js` / `pricing.js` | T | Rule 10: the article of a multi stay |
| `models/` | `reservationsModel.js` | T | Rule 7: caution received stores the composed sum (home « Reçue », SAS commit) |
| plugin guest-app | `controllers/sessionController.js`, `ordersController.js`, `ordersAdminController.js`, `arrivalTimeController.js` | T | Rule 2: the stay's name |
| plugin guest-app | `utils/stayOrderLines.js`, `sellable.js`, `models/stayLinesModel.js`, `shopController.js` | T | Rules 3-5: breakfast line, scoped lines, free-unit keys |
| `utils/` | `stayComposers.js`, `models/staysModel.js` | T | Comment fix: the event clock is the LATEST default check-in |

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| guest app | `apps/guest/src/…` | T/— | Only if the name or the breakfast sheet needs a client change; the server shapes the name and the party cap |

Components: none created.

### 4.3 API contract

No new endpoint. `/me` and `/lodging` of a composed stay carry the stay's name (rule 2).

## 5. Data model

None.

## 6. UI / UX

Guest app of a privatization: the header reads « Le domaine »; everything else is the Granja's. Breakfast sheet unchanged
for the guest, it simply accepts the whole party. Mobile only (the guest app).

## 7. Test plan

- Server: a converted privatization (lead Granja + Estiva, stay-wide and per-property breakfast lines): a breakfast order for
  the whole party lands on one line (stay-wide, else lead) and is not refused; an article sold by the app is scoped
  (stay-wide / lead); free-unit labels read the composed keys, none on a privatization; `/me` and order notifications carry
  « Le domaine »; one-property stay unchanged.
- E-mails: J-7 / J-2 caution = sum; « Option(s) réservée(s) » without duplicate and without the fee (FR/EN); multi naming
  « à La Granja et Estiva »; caution received stores the sum (home and SAS).
- Manual: on a copy, the guest app of a converted privatization (header, shop, breakfast for 16), every sequence e-mail to
  the outbox.

## 8. Out of scope

- A per-property breakfast split (Adrien chose one line).
- The house facts of non-lead properties in the app (wifi, devices): the app is the lead's.
- The J-7 subject wording (template text, editable by Adrien).

## 9. Open questions

None. Resolved 2026-12-09 (Adrien): breakfast on one lead / stay-wide line; « le domaine » as the name everywhere in the
app and notifications; the fee out of e-mail option lists; each article once.
