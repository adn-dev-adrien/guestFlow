# Gift voucher « Une nuit au domaine » — explained free amount, lodging thumbnails, no session link

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/gift-voucher-night-at-the-domain` |
| **Created** | 2026-12-14 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mock-up** | `docs/specs/2026-12-13-gift-voucher-night-at-the-domain.html` |

---

## 1. Context

On the website's gift voucher page, the free-amount voucher (the `lodging` campaign, slug `sejour`) reads
« Bon cadeau » in the chooser and as its title, with « Montant au choix » under it. A visitor cannot tell
what the amount is for, or how much a stay costs. The form ends with « Vous avez reçu un bon cadeau ?
Réserver votre séance », a link to the nordic bath booking page. A lodging voucher is never spent there.

The campaign has no price idea configured in production, so the « Pour se repérer » list of
`specs/gift-vouchers/gift-vouchers.md` rule 14 shows nothing. When it is configured, it shows text chips
priced per tariff season, with no picture of the lodging.

Measured on the site on 2026-12-13, for 2 adults: L'Estiva from 185 € a night. La Granja requires
2 nights all year: one night there is never bookable, and 2 nights cost from 643 €.

## 2. Goal

The free-amount voucher says what it buys: a night at the domain, for an amount the giver chooses. It
gives a sense of the price with a small photo of each lodging and « à partir de … € » under it, and it
stops pointing to the bath booking page.

## 3. Functional rules

Decisions taken by Adrien on 2026-12-14 from the mock-up.

1. **Title.** The `lodging` campaign is renamed « Une nuit au domaine » in the campaign editor (data, no
   code). Its English title comes from the translation catalogue (`gift-voucher-titles-translated`).

    > **Sans test** — operator data in production, no code.
2. **Explanation.** The intro under the title of a `lodging` campaign reads « Un montant libre, à valoir
   sur une nuit ou plus, dans le logement et aux dates de son choix. Valable %d mois, en une ou plusieurs
   fois. » It replaces « Un montant au choix, valable %d mois, à utiliser en une ou plusieurs fois. ». The
   site translates it in English like every other string of the plugin.
3. **One « from » price per idea.** Amends `specs/gift-vouchers/gift-vouchers.md` rule 14. Each priced
   idea also carries `propertyId`, `nights` and `fromCents`. `fromCents` is the lowest amount among the
   seasons kept for that idea: the lowest total of a stay of `nights` nights for `guests` adults, over
   the next 12 months, inside the campaign's bounds. The per-season `amounts` stay in the payload for an
   older site plugin. All of it is computed by the server; the site does no price arithmetic.
4. **Each lodging with its real minimum.** The operator configures one idea per lodging with the
   number of nights that lodging accepts: L'Estiva 1 night, La Granja 2 nights. An idea whose stay cannot
   be priced on any date (minimum stay breached, closed, no tariff) is left out of the payload, as today.
   Nothing in the server rounds `nights` up to the property's minimum.
5. **Thumbnails on the site.** When the `lodging` form has priced ideas, « Pour se repérer » shows one
   small card per idea, in the configured order: the photo, the idea's label, the length (« la nuit »
   for 1 night, « N nuits » otherwise), then « à partir de <fromCents> ». Below the cards, the existing
   sentence « Prix indicatifs, susceptibles d'évoluer. » stays. The per-season chips are no longer shown.
6. **Photos chosen in WordPress.** The `guestflow/gift-voucher` block gains an attribute: one photo from
   the media library per GuestFlow property, keyed by `propertyId`. GuestFlow stores no photo. An idea
   whose property has no photo in the block is drawn without a picture, the text alone.
7. **A click fills the amount.** A click on a card puts its `fromCents` in the amount field, which stays
   editable; the card is marked as pressed until the amount is edited by hand (same behaviour as the
   chips of rule 14).
8. **Chooser and switcher.** In the chooser and the switcher, the `lodging` campaign reads « Montant
   libre · à partir de <X> » where X is the minimum the amount field accepts: the campaign's
   `minAmountCents` (20 € by default). _(Amended 2026-12-26, owner decision ux-5 of the December loop: the card used to
   print the campaign's `fromCents`, the cheapest priced idea stay — 184,94 € — which no field refuses or asks for.)_
   Without a served minimum it reads « Montant au choix ». `fromCents` still prices the idea cards (rule 5).
9. **No session link on a lodging voucher.** Amends `specs/site/site-outside-resource-booking.md`
   rule 19: « Vous avez reçu un bon cadeau ? Réserver votre séance » is shown only under a `resource`
   campaign. A `lodging` campaign, and the legacy tunnel with no campaign, show no link.
10. **GuestFlow back-office.** No visual change: the ideas editor keeps its fields
    (label, property, nights, guests).

    > **Sans test** — rule of absence: no back-office file changes.

## 4. Architecture

### 4.1 Server (`server/src/plugins/gift-vouchers/`)

| File | Change |
|---|---|
| `server/src/plugins/gift-vouchers/ideas.js` | `priceIdea` returns `{ label, propertyId, nights, amounts, fromCents }`. |
| `server/src/plugins/gift-vouchers/offerService.js` | `describeLodging` adds the campaign's `fromCents` (lowest of its ideas, or null). |
| `server/src/plugins/gift-vouchers/manifest.json` | Version bump (minor, 1.26.0) + French changelog. |
| `server/src/plugins/gift-vouchers/tests/gift-voucher-night-at-the-domain.unit.test.js` | Rules 3, 4 and 8. |

### 4.2 WordPress plugin (`integrations/wordpress/guestflow-booking/`)

| File | Change |
|---|---|
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/block.json` | New attribute `ideaImages`: object `{ "<propertyId>": { id, url } }`. The photo is decorative (the lodging name follows it): drawn with an empty `alt`. |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/editor.js` | Inspector panel « Photos des logements »: GuestFlow properties (from the existing `guestflow/v1/properties` proxy route), one media picker each. |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/render.php` | Passes `ideaImages` to the view as a `data-` attribute, URLs escaped. |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | Rules 5, 7, 8, 9: thumbnail cards, from-price in the chooser and switcher, session link only on `resource`. |
| `integrations/wordpress/guestflow-booking/assets/style.css` | Thumbnail card styles (2 columns, small, also on a phone). |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | New strings (`gvIntroLodging`, `gvNight`, `gvNights`, `gvFromPrice`, `gvFreeFrom`). |
| `languages/guestflow-booking-en_GB.po` / `.mo` | English for the new strings. |
| `integrations/wordpress/guestflow-booking/guestflow-booking.php`, `integrations/wordpress/guestflow-booking/readme.txt` | Version bump (1.36.0) + French changelog entry. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` (script deps) | The editor script depends on `wp-api-fetch`. |

### 4.3 Client (`client/src/`)

No change (rule 10).

### 4.4 API contract

`GET /public/v1/gift-vouchers/offer`. These are additions only, so an older site plugin keeps working:

```json
{ "campaigns": [ { "kind": "lodging", "slug": "sejour", "fromCents": 18494,
    "ideas": [ { "label": "L'Estiva", "propertyId": 2, "nights": 1, "fromCents": 18494,
                 "amounts": [ { "label": "À partir de", "amountCents": 18494 } ] } ] } ] }
```

## 5. Data model

No schema change. The block attribute lives in the WordPress page content.

## 6. UI / UX

See the mock-up. Thumbnails: 2 columns up to about 148 px wide each, photo 4:3 with rounded corners,
on desktop and on a phone. The card is a `<button>` of at least 44 px height with a visible focus ring
and `aria-pressed`. No other part of the form moves.

## 7. Test plan

- Server unit tests (`gift-voucher-night-at-the-domain.unit.test.js`, 6 tests; the two existing suites that deep-compare the offer follow the new fields): `fromCents` is the lowest
  season amount; an idea with only out-of-bounds amounts is dropped; a 1-night idea on a 2-night-minimum
  property is dropped; the campaign's `fromCents` is the lowest of its ideas, null with none.
- WordPress: `client/src/__tests__/wordpress-connector/wordpress-gift-voucher-night.test.js` (9 tests: intro, cards, photos, click, legacy chips, chooser/switcher from-price, session link only for `resource`, block attribute, styles); the rule 19 test of `wordpress-session-booking.site.test.js` now asserts no link under a lodging voucher.
- Manual check on the local site: desktop and 390 px; amount 10 or « abc » still refused; English page.

## 8. Out of scope

- A fixed-price « 1 nuit » voucher.
- Photos stored in GuestFlow.
- Any change to the nordic bath vouchers.
- Changing the ideas in production: Adrien sets them (Estiva 1 night × 2, Granja 2 nights × 2) and the
  title after installation.

## 9. Open questions

None.
