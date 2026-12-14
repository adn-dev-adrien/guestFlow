# « Offres » — a side-menu group for gift vouchers and promo codes

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/offers-menu` |
| **Created** | 2026-12-13 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Promo codes went live in 4.29.0 (specs/site/promo-codes.md). Each of the two commercial plugins adds a top-level
entry of the side menu through the slot `nav.items` (specs/plugins/plugins-phase-1-sdk.md rule 49): « Bons cadeaux »
after « Planning », « Codes promo » after « Bons cadeaux ». The top level now mixes the day-to-day pages (Tableau
de bord, Planning, Commandes clients) with two commercial tools, and every further commercial plugin would add one
more top-level row.

## 2. Goal

The operator finds the commercial tools — gift vouchers, promo codes, and any later one — under one side-menu
group, « Offres », which appears as soon as the first of these plugins is active and disappears with the last.

## 3. Functional rules

1. **One group.** The side menu has a top-level group « Offres » (icon `LocalOfferOutlined`), drawn right after
   « Devis ». Its entries are those plugin modules contribute to a new client slot `offers.menu`.
2. **The group is born with its first entry.** It is shown iff at least one of its entries is visible to the
   user (`canSeeRoute`: plugin active, role allowed). No active commercial plugin, or a role that sees none of
   them (reception, accountant) → no « Offres » row. With a single plugin active the group holds that one entry;
   it is not flattened back to a top-level row.
3. **Entries.** `offers.menu` entries are `{ key, path, label, order }`, ranked by `order`. Gift vouchers:
   « Bons cadeaux » → `/bons-cadeaux`, order 10. Promo codes: « Codes promo » → `/codes-promo`, order 20. A plugin
   installed later contributes here the same way; the core holds no entry of its own.
4. **No duplicate.** Both plugins drop their `nav.items` contribution: a page appears once in the menu.
5. **Gift-voucher views stay tabs.** « Bons », « Campagnes », « Visuels » remain the tabs of the gift-voucher pages;
   the menu shows one entry per plugin. `/bons-cadeaux/nouveau`, `/bons-cadeaux/campagnes[/:id]` and
   `/bons-cadeaux/visuels` highlight « Bons cadeaux » (an entry is selected on its path and every path below it).
6. **The parent has no page.** « Offres » only folds and unfolds its entries; on a phone the drawer stays open
   so the operator picks an entry. Like the other groups, a chevron beside the row toggles it
   (specs/planning/shell-and-home-day-first.md rule 18).
7. **Opening rules follow the other groups.** On a page of the group, « Offres » is unfolded and highlighted and
   the other groups (Calendrier, Emails, Suivi financier, Paramètres) fold; opening another group folds « Offres ».
8. **Settings stay in Paramètres.** « Paramètres › Bons cadeaux » (`settings.menu`) does not move.
9. **Generic slot.** `offers.menu` is a documented SDK slot (plugins-phase-1-sdk rule 13 table); a runtime plugin
   can contribute to it like a built-in one.

**Edge cases:**
- Plugin deactivated while its page is open → its entry disappears; if it was the last one, the group too.
- An entry pointing at an unknown route (plugin bug) → hidden by `canSeeRoute`, the group follows rule 2.

---

## 4. Architecture

Pure client navigation: no server, API or data change.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| — | — | — | (none) |

Plugin versions: `gift-vouchers` 1.25.0 and `promo-codes` 1.1.0 (their client module changes), each with its French
changelog line. The SDK goes to **2.79.0** and both plugins ask for `^2.79.0`: their entries move from `nav.items` to
`offers.menu`, a slot no core before 2.79.0 reads, so an older core must refuse the update rather than load a plugin
that would vanish from its menu (review of 2026-12-13).

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/constants/` | `client/src/constants/offersMenu.js` | C | `offersMenu(modules)` (entries of `offers.menu`, ranked), `OFFERS_MENU`, `OFFERS_PATH`, `isOffersPath(pathname)` |
| `client/src/App.jsx` | `client/src/App.jsx` | T | Core item « Offres » after « Devis », its visibility (rule 2), its `Collapse` and open/fold state (rules 6-7) |
| `client/src/plugins/gift-vouchers/` | `client/src/plugins/gift-vouchers/index.js` | T | `nav.items` → `offers.menu` (order 10) |
| `client/src/plugins/promo-codes/` | `client/src/plugins/promo-codes/index.js` | T | `nav.items` → `offers.menu` (order 20) |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/version.js` | T | SDK 2.79.0 — the core that reads `offers.menu`; the slot is documented in the slot table of plugins-phase-1-sdk.md rule 13 |
| `client/src/constants/` | `client/src/constants/navMenu.js` | — | Unchanged (guest-app keeps « Commandes clients » at the top level) |

**Component reuse declaration:** the group reuses the side menu's existing pieces (`NavChevron`, `Collapse`,
`ListItemButton` child rows styled like « Suivi financier »). No new component.

### 4.3 API contract

None.

## 5. Data model

None.

## 6. UI / UX

```
Tableau de bord
Planning
Commandes clients        (guest-app)
Calendrier             ⌄
Suivi financier        ⌄
Devis
Offres                 ⌃
    Bons cadeaux
    Codes promo
Emails                 ⌄
Clients
Paramètres             ⌄
```

- Child rows: same indent, typography and highlight as « Suivi financier »'s entries, no icon.
- **Mobile:** same order in the drawer; tapping « Offres » unfolds it without closing the drawer, tapping an entry
  navigates and closes it. Labels wrap (rule 17 of shell-and-home-day-first).

## 7. Test plan

- **Unit (Vitest, 7 tests)** — `constants/__tests__/offersMenu.test.js`: contributions merged and ranked by `order`;
  `isOffersPath` true on `/bons-cadeaux/campagnes/3`, false on `/bons-cadeaux-x` and `/settings`.
- **Unit (Vitest, 7 tests)** — `__tests__/App.offersMenu.test.jsx`: group hidden with neither plugin, shown with one entry
  when only promo codes is active, two entries with both (right after « Devis »), hidden for the reception role;
  no « Bons cadeaux » top-level row any more; the opening rules (rule 7).
- **E2E** — unchanged: the gift-voucher specs reach their pages by URL, none clicks the menu.
- **Manual** — desktop and phone (≤ 600 px): fold/unfold, highlight on `/bons-cadeaux/visuels`, drawer stays open
  on « Offres », closes on an entry.

## 8. Out of scope

- Moving « Devis » or « Commandes clients » into the group.
- An « Offres » overview page.
- Gift-voucher sub-views as menu entries.

## 9. Open questions

None.

**Resolved (2026-12-13, Adrien):**
- Label of the group → « Offres ».
- Position → right after « Devis ».
- Gift-voucher sub-views → stay tabs; one menu entry per plugin.
- Click on « Offres » → unfolds only, no page of its own.
