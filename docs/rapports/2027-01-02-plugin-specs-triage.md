# Sort of the specs between GuestFlow and the plugins — 2027-01-02

Input of `specs/plugins/plugin-specs-in-their-repositories.md`. Computed, not read: « core », « plugin » and « both » count the numbered rules
cited only by GuestFlow's code, only by plugins' code, and by both; « none » are cited nowhere. The owner is the repository citing the most rules.

## Moves whole to one repository (97)

| Spec | Likely owner | core | plugin | both | none |
|---|---|---|---|---|---|
| `platforms/abritel-mail-intake` | abritel-intake | 0 | 10 | 1 | 2 |
| `accounting/accountant-accounting-export` | accounting-export | 1 | 30 | 11 | 4 |
| `accounting/accounting-synthesis` | accounting-export (also online-payment) | 1 | 35 | 18 | 1 |
| `platforms/airbnb-contact-userscript` | airbnb-intake (also booking-intake) | 0 | 20 | 1 | 0 |
| `platforms/airbnb-scheduled-messages` | airbnb-intake (also guest-app) | 0 | 10 | 3 | 0 |
| `platforms/booking-extranet-intake` | booking-intake | 1 | 35 | 4 | 0 |
| `reservations/composed-stay-guest-lifecycle` | domain-privatization (also guest-app) | 0 | 2 | 8 | 0 |
| `reservations/composed-stay-party-per-property` | domain-privatization | 0 | 19 | 0 | 0 |
| `reservations/domain-privatization` | domain-privatization (also hourly-resources) | 1 | 11 | 32 | 1 |
| `guest-app/gate-access-sowel-connector` | gate-access (also sas) | 0 | 32 | 4 | 1 |
| `accounting/online-sale-invoices` | gift-vouchers (also hourly-resources, online-payment) | 0 | 12 | 16 | 1 |
| `accounting/sale-invoice-billing-address` | gift-vouchers (also hourly-resources, wordpress) | 0 | 8 | 7 | 0 |
| `gift-vouchers/gift-voucher-campaigns` | gift-vouchers (also hourly-resources, wordpress) | 1 | 56 | 12 | 0 |
| `gift-vouchers/gift-voucher-delete-and-hide-finished` | gift-vouchers | 0 | 17 | 0 | 0 |
| `gift-vouchers/gift-vouchers` | gift-vouchers (also wordpress, website-booking) | 0 | 32 | 14 | 0 |
| `gift-vouchers/unpaid-quote-releases-voucher-and-code` | gift-vouchers (also promo-codes, online-payment) | 1 | 4 | 1 | 2 |
| `settings/google-calendar-oauth-rework` | google-calendar | 0 | 24 | 4 | 3 |
| `site/google-vacation-rentals-feed` | google-vacation-rentals (also wordpress, website-booking) | 0 | 13 | 7 | 1 |
| `guest-app/guest-app` | guest-app (also hourly-resources, website-booking) | 1 | 99 | 36 | 1 |
| `guest-app/guest-app-arrival-signal` | guest-app (also hourly-resources) | 0 | 15 | 2 | 0 |
| `guest-app/guest-app-baby-bed-offer` | guest-app (also airbnb-intake, booking-intake) | 0 | 4 | 5 | 0 |
| `guest-app/guest-app-bath-home-scheduling` | guest-app | 0 | 26 | 0 | 0 |
| `guest-app/guest-app-bath-session-access` | guest-app (also hourly-resources, gate-access) | 0 | 25 | 3 | 1 |
| `guest-app/guest-app-come-to-estate` | guest-app | 0 | 15 | 2 | 3 |
| `guest-app/guest-app-demo-mode` | guest-app (also hourly-resources) | 0 | 30 | 3 | 0 |
| `guest-app/guest-app-early-late-booking` | guest-app | 1 | 9 | 11 | 2 |
| `guest-app/guest-app-establishment-contacts-and-directions` | guest-app (also hourly-resources) | 0 | 14 | 5 | 3 |
| `guest-app/guest-app-estate-map` | guest-app | 0 | 32 | 1 | 2 |
| `guest-app/guest-app-ev-charge-request` | guest-app | 0 | 22 | 0 | 0 |
| `guest-app/guest-app-ev-charging` | guest-app (also gate-access) | 0 | 22 | 3 | 0 |
| `guest-app/guest-app-feedback-4-14` | guest-app (also gate-access) | 0 | 19 | 0 | 0 |
| `guest-app/guest-app-game-library` | guest-app | 0 | 39 | 0 | 1 |
| `guest-app/guest-app-heating-control` | guest-app (also gate-access) | 0 | 21 | 0 | 1 |
| `guest-app/guest-app-home-automation` | guest-app (also gate-access) | 0 | 28 | 1 | 2 |
| `guest-app/guest-app-local-amenities` | guest-app | 0 | 26 | 0 | 2 |
| `guest-app/guest-app-party-and-beds` | guest-app | 0 | 26 | 20 | 0 |
| `guest-app/guest-app-prepare-stay` | guest-app | 0 | 16 | 0 | 2 |
| `guest-app/guest-app-studio-bath-as-lodging` | guest-app | 0 | 4 | 0 | 4 |
| `guest-app/guest-app-studio-subject-interface` | guest-app (also hourly-resources) | 0 | 27 | 7 | 0 |
| `guest-app/guest-app-usage` | guest-app | 0 | 14 | 0 | 1 |
| `guest-app/guest-bath-session-move` | guest-app (also hourly-resources) | 1 | 6 | 8 | 0 |
| `sas/arrival-sas-rework` | guest-app (also sas, hourly-resources) | 1 | 24 | 22 | 1 |
| `planning/dashboard-events-fiche-and-sas` | hourly-resources | 0 | 3 | 6 | 0 |
| `resources/per-person-equipment` | hourly-resources (also gift-vouchers, guest-app) | 0 | 25 | 10 | 2 |
| `resources/resource-advised-ignition` | hourly-resources | 0 | 4 | 5 | 0 |
| `resources/resource-hourly-scheduling` | hourly-resources | 0 | 2 | 4 | 15 |
| `resources/resource-ignition-and-session-push` | hourly-resources | 0 | 10 | 5 | 0 |
| `resources/resource-ignition-task` | hourly-resources (also guest-app) | 0 | 6 | 2 | 1 |
| `resources/resource-supplements-total-server-side` | hourly-resources | 0 | 15 | 6 | 3 |
| `linen/laundry-counts-explicit-option-only` | linen | 0 | 11 | 0 | 1 |
| `linen/laundry-extra-trip` | linen | 0 | 11 | 1 | 9 |
| `linen/laundry-inline-quantities` | linen | 0 | 10 | 0 | 0 |
| `linen/laundry-manual-removals` | linen | 0 | 6 | 0 | 3 |
| `linen/linen-inventory-shortage-tracking` | linen | 0 | 3 | 0 | 15 |
| `linen/linen-laundry-days` | linen | 1 | 26 | 1 | 0 |
| `linen/manual-laundry-additions` | linen | 0 | 4 | 0 | 4 |
| `linen/skip-laundry-trip` | linen | 0 | 8 | 0 | 7 |
| `linen/weekly-bed-linen-tracking` | linen | 1 | 8 | 1 | 27 |
| `plugins/meetch-cancellation-insurance` | meetch (also website-booking, wordpress) | 0 | 32 | 4 | 3 |
| `plugins/neat-cancellation-insurance-subscription` | neat (also website-booking) | 0 | 17 | 1 | 0 |
| `accounting/mollie-settlement-receipts` | online-payment | 0 | 12 | 1 | 0 |
| `accounting/qonto-bank-reconciliation` | online-payment | 0 | 47 | 5 | 0 |
| `accounting/qonto-online-payouts` | online-payment (also hourly-resources) | 1 | 13 | 5 | 0 |
| `accounting/reconciliation-link-any-fiche` | online-payment | 0 | 18 | 0 | 0 |
| `accounting/reconciliation-row-opens-fiche` | online-payment | 0 | 12 | 0 | 0 |
| `sas/sas-card-opens-tap-to-pay` | online-payment (also sas) | 0 | 9 | 0 | 1 |
| `settings/qonto-settings-in-app` | online-payment | 0 | 5 | 16 | 0 |
| `settings/settings-one-save-and-automatic-webhook` | online-payment (also neat, google-calendar) | 1 | 6 | 10 | 0 |
| `site/promo-codes` | promo-codes (also website-booking, wordpress) | 0 | 12 | 8 | 0 |
| `sas/reception-sas-today-only` | sas | 1 | 4 | 2 | 10 |
| `sas/sas-breakfast-milk-and-food` | sas | 0 | 2 | 0 | 5 |
| `sas/sas-hide-settled-steps` | sas | 0 | 1 | 0 | 4 |
| `sas/sas-recap-payment-buttons` | sas | 0 | 1 | 0 | 3 |
| `sas/sas-upsells-activate-catalogue-option` | sas | 1 | 1 | 1 | 11 |
| `pricing/school-holidays` | school-holidays | 0 | 3 | 0 | 24 |
| `accounting/platform-stay-direct-payment-invoices` | stay-invoices | 1 | 6 | 1 | 3 |
| `accounting/stay-invoices` | stay-invoices (also online-payment, accounting-export) | 1 | 11 | 9 | 0 |
| `pricing/tariff-recipe-gite` | tariff-recipes | 0 | 4 | 0 | 36 |
| `pricing/tariff-recipe-platform-cleaning-fee` | tariff-recipes (also google-vacation-rentals) | 1 | 10 | 4 | 0 |
| `guest-app/checkin-weather-alerts` | weather-alerts | 0 | 4 | 0 | 7 |
| `options/property-default-option-applicability` | website-booking | 0 | 1 | 0 | 4 |
| `plugins/roostview-api-key` | website-booking | 0 | 6 | 1 | 0 |
| `site/public-api` | website-booking (also booking-intake) | 1 | 12 | 12 | 0 |
| `site/site-extra-guest-line` | website-booking (also wordpress) | 0 | 6 | 1 | 2 |
| `site/suspicious-site-requests` | website-booking (also wordpress) | 0 | 13 | 0 | 1 |
| `gift-vouchers/gift-voucher-night-at-the-domain` | wordpress (also gift-vouchers) | 0 | 8 | 0 | 2 |
| `resources/session-booking-billing-address` | wordpress (also gift-vouchers, hourly-resources) | 1 | 5 | 4 | 0 |
| `site/booking-drawer-friction` | wordpress (also website-booking) | 0 | 14 | 1 | 9 |
| `site/payment-failure-fallback` | wordpress (also gift-vouchers, hourly-resources) | 0 | 12 | 4 | 0 |
| `site/site-analytics-finer-measurement` | wordpress | 0 | 2 | 4 | 14 |
| `site/site-booking-drawer` | wordpress | 0 | 1 | 0 | 16 |
| `site/site-outside-resource-booking` | wordpress (also hourly-resources, gift-vouchers) | 0 | 34 | 13 | 3 |
| `site/site-welcome-badges-groups-contact` | wordpress (also website-booking) | 0 | 12 | 4 | 19 |
| `site/wordpress-connector-lean-pass` | wordpress | 1 | 6 | 0 | 3 |
| `site/wordpress-plugin` | wordpress (also website-booking) | 0 | 23 | 3 | 13 |
| `site/wordpress-plugin-self-update` | wordpress (also website-booking) | 0 | 9 | 0 | 2 |
| `site/wp-booking-widget-redesign` | wordpress (also website-booking) | 0 | 24 | 1 | 10 |

## Mixed: core and plugin rules (52)

| Spec | Likely owner | core | plugin | both | none |
|---|---|---|---|---|---|
| `accounting/accounting-books-the-money-collected` | accounting-export | 2 | 7 | 18 | 3 |
| `accounting/accounting-platform-commission-and-no-deposit` | accounting-export | 6 | 6 | 3 | 11 |
| `payments/cancellation-compensation` | accounting-export | 17 | 6 | 1 | 8 |
| `payments/reservation-refunds` | accounting-export (also online-payment, sas) | 41 | 4 | 12 | 0 |
| `sas/adjustable-complement-amounts` | accounting-export (also sas) | 33 | 3 | 3 | 1 |
| `sas/force-item-to-complement` | accounting-export | 12 | 6 | 1 | 1 |
| `tourist-tax/platform-added-guests-tourist-tax` | accounting-export | 22 | 6 | 10 | 0 |
| `platforms/airbnb-mail-intake` | airbnb-intake | 5 | 24 | 11 | 0 |
| `reservations/composed-stay-shared-options` | domain-privatization | 4 | 6 | 13 | 0 |
| `reservations/composed-stay-solo-parity` | domain-privatization | 3 | 3 | 10 | 0 |
| `reservations/multi-property-stays` | domain-privatization | 5 | 16 | 17 | 0 |
| `emails/outside-stay-email-log` | gift-vouchers (also hourly-resources) | 13 | 3 | 10 | 0 |
| `gift-vouchers/gift-voucher-week-weekend-and-print` | gift-vouchers (also hourly-resources, wordpress) | 3 | 13 | 17 | 0 |
| `platforms/gites-de-france-mail-intake` | gites-de-france-intake | 3 | 26 | 10 | 0 |
| `settings/settings-fewer-fields` | google-vacation-rentals (also guest-app, hourly-resources) | 14 | 4 | 4 | 5 |
| `emails/stay-app-from-booking` | guest-app (also airbnb-intake) | 5 | 8 | 0 | 4 |
| `guest-app/guest-app-arrival-time` | guest-app (also domain-privatization, gate-access) | 8 | 22 | 17 | 1 |
| `pricing/hourly-absences` | guest-app (also hourly-resources) | 5 | 9 | 5 | 0 |
| `sas/sas-cleaning-platform-price` | guest-app | 3 | 3 | 2 | 0 |
| `accounting/finance-internal-cash-and-plugin-activity` | hourly-resources (also gift-vouchers) | 14 | 11 | 1 | 0 |
| `emails/stay-confirmation-calendar-invitation` | hourly-resources (also gift-vouchers) | 8 | 3 | 2 | 0 |
| `payments/cheque-planned-bank-date` | hourly-resources (also online-payment, sas) | 11 | 5 | 15 | 0 |
| `payments/fiche-payment-coverage` | hourly-resources (also domain-privatization) | 3 | 4 | 9 | 0 |
| `payments/payment-row-status` | hourly-resources (also online-payment) | 3 | 6 | 9 | 0 |
| `resources/hourly-resource-quantity-and-sas-scheduling` | hourly-resources (also guest-app, sas) | 10 | 19 | 7 | 8 |
| `resources/outside-booking-client-record` | hourly-resources (also gift-vouchers, website-booking) | 2 | 17 | 10 | 2 |
| `resources/outside-booking-fiche-page` | hourly-resources (also accounting-export, online-payment) | 4 | 23 | 20 | 0 |
| `resources/resource-booking-pricing-and-invoicing` | hourly-resources (also online-payment, accounting-export) | 2 | 34 | 13 | 3 |
| `sas/outside-booking-sas` | hourly-resources (also online-payment, accounting-export) | 4 | 12 | 41 | 0 |
| `linen/bathrobe-stay-option` | linen (also sas, hourly-resources) | 4 | 10 | 8 | 0 |
| `linen/laundry-bath-mat` | linen (also website-booking) | 2 | 5 | 1 | 5 |
| `accounting/reconciliation-assisted-matching` | online-payment (also accounting-export) | 3 | 34 | 11 | 0 |
| `payments/mollie-rolling-reserve-and-incoming-payments` | online-payment (also accounting-export) | 3 | 10 | 21 | 0 |
| `linen/sas-bath-linen-upsell` | sas | 2 | 3 | 4 | 1 |
| `options/breakfast-offer-price-server-side` | sas | 4 | 3 | 0 | 6 |
| `payments/single-payment-at-check-in` | sas (also accounting-export, guest-app) | 7 | 7 | 6 | 0 |
| `platforms/airbnb-no-checkout-chores` | sas | 3 | 3 | 3 | 1 |
| `sas/arrival-departure-sas` | sas | 2 | 20 | 8 | 5 |
| `sas/collect-stay-payment-at-check-in` | sas (also accounting-export) | 8 | 8 | 6 | 4 |
| `sas/reception-role-checkin-only` | sas (also hourly-resources, guest-app) | 7 | 3 | 4 | 6 |
| `sas/reopen-completed-sas` | sas | 4 | 4 | 0 | 0 |
| `sas/sas-arrival-total-server-side` | sas (also hourly-resources) | 4 | 6 | 17 | 0 |
| `sas/sas-departure-recap-server-side` | sas | 3 | 15 | 12 | 0 |
| `sas/sas-offer-complement-lines` | sas | 3 | 3 | 3 | 6 |
| `pricing/tariff-events-and-extra-guest-tiers` | tariff-recipes | 7 | 8 | 2 | 8 |
| `pricing/tariff-recipes` | tariff-recipes (also website-booking) | 26 | 33 | 6 | 28 |
| `emails/site-quote-email` | website-booking | 2 | 7 | 21 | 2 |
| `payments/cancellation-insurance` | website-booking (also wordpress, meetch) | 16 | 4 | 5 | 12 |
| `reservations/terms-acceptance-record` | website-booking (also wordpress) | 12 | 10 | 4 | 4 |
| `site/public-request-abuse-and-grouping` | website-booking (also wordpress) | 4 | 15 | 18 | 0 |
| `site/site-english-version` | wordpress (also website-booking, guest-app) | 4 | 13 | 14 | 29 |
| `site/site-traffic-analytics` | wordpress (also website-booking) | 4 | 5 | 3 | 16 |

## To read before deciding (12)

| Spec | Likely owner | core | plugin | both | none |
|---|---|---|---|---|---|
| `tourist-tax/per-platform-tourist-tax-three-way` | accounting-export (also sas) | 2 | 1 | 2 | 4 |
| `tourist-tax/platform-brut-excludes-offered-tourist-tax` | accounting-export | 2 | 2 | 0 | 6 |
| `gift-vouchers/gift-voucher-titles-translated` | gift-vouchers | 4 | 2 | 2 | 1 |
| `gift-vouchers/voucher-paid-badge` | hourly-resources | 2 | 2 | 2 | 0 |
| `sas/sas-breakfast-and-catering-upsell` | sas | 2 | 1 | 1 | 14 |
| `pricing/tariff-change-journal` | tariff-recipes | 3 | 1 | 0 | 8 |
| `options/baby-bed-count-independent` | website-booking (also wordpress, domain-privatization) | 3 | 2 | 4 | 1 |
| `reservations/property-capacity-single-total` | website-booking (also wordpress) | 3 | 2 | 2 | 6 |
| `accounting/accounting-encaissement-effective-percent` | ? | 0 | 0 | 0 | 12 |
| `sas/sas-departure-mode-param` | ? | 0 | 0 | 0 | 5 |
| `site/site-seo-nordic-bath-gift-vouchers` | ? | 0 | 0 | 0 | 28 |
| `site/site-seo-trial-2026-12` | ? | 0 | 0 | 0 | 20 |

## Stays in GuestFlow (277)

`accounting/accounting-receipts-connector`, `accounting/accounting-sales-connector`, `accounting/finance-channels-and-stays`, `accounting/finance-dashboard-redesign`, `accounting/finance-data-checks`, `accounting/finance-ht-collection-and-last-year-line`, `accounting/finance-insurance-commission`, `accounting/finance-last-year-whole-exercise`, `accounting/finance-operational-remaining-to-pay`, `accounting/finance-overview-rework`, `accounting/finance-pending-global-remaining`, `accounting/finance-per-property-revenue-chart`, `accounting/finance-revenue-by-stay-night`, `accounting/finance-revpar-year-over-year`, `accounting/fiscal-year-and-nights-sold`, `accounting/journal-on-bank-credit-day`, `accounting/legacy-net-solde-schedule-repair`, `accounting/platform-monthly-nights-and-revenue`, `accounting/single-vat-rate`, `accounting/stay-profile`, `accounting/vat-optional-mode`, `clients/client-contact-smart-input`, `clients/client-purchases-and-merge`, `clients/clients-upcoming-past-directory`, `clients/clients`, `design-system/design-system-reference`, `design-system/design-system`, `design-system/ds-components`, `design-system/ds-sweep-finance`, `design-system/ds-sweep-planning`, `design-system/ds-sweep-reservations`, `design-system/ds-sweep-settings`, `design-system/ds-tabs`, `design-system/field-labels-and-notes`, `design-system/report-grammar`, `design-system/review-2026-10-18-reservations`, `design-system/ui-review-2026-10-19-operations`, `devis/devis-accept-to-reservation`, `devis/devis-created-date-and-home-rows`, `devis/devis-discount-line`, `devis/devis-english-language`, `devis/devis-extras-parity-and-price-lock`, `devis/devis-offered-resource-parity`, `devis/devis-pdf-and-tourist-tax-fixes`, `devis/devis-pdf-row-layout`, `devis/devis-pdf-total-parity`, `devis/devis-reservation-fusion`, `devis/devis-send-by-email`, `emails/email-automation`, `emails/email-client-language-and-fiche-polish`, `emails/email-history-rolling-window`, `emails/email-language-fr-en`, `emails/guest-email-branding`, `emails/guest-email-sequence`, `emails/guest-email-texts-made-simple`, `emails/j1-arrival-reminder-email`, `emails/j1-linen-default-message`, `emails/j2-email-coffee-and-sas-complement`, `emails/j7-email-baby-beds`, `emails/manual-email-from-template`, `emails/mark-email-sent-manually`, `emails/no-automatic-email-without-approval`, `emails/pre-arrival-app-entries`, `emails/session-confirmation-warm-and-calendar`, `guest-app/guest-app-link-email`, `guest-app/pwa-push-notifications`, `hosting/admin-account-management`, `hosting/backup-restore`, `hosting/control-plane-plans-and-access`, `hosting/hosting-h1-fleet-runtime`, `hosting/hosting-h2-account-security`, `hosting/public-demo-mode`, `hosting/security-auth-encryption`, `hosting/security-hardening`, `hosting/self-update-and-releases`, `hosting/server-timezone`, `linen/bed-config-in-linen-card`, `linen/sas-bath-linen-ghost-line`, `options/baby-bed-supplement`, `options/breakfast-option-and-planning-card`, `options/breakfast-option-planning-card`, `options/breakfast-time`, `options/card-option-served-persons`, `options/custom-option-amount-comma`, `options/extinguisher-seal-and-repair-amounts`, `options/import-price-default-options`, `options/non-card-option-served-persons`, `options/option-categories`, `options/option-day-evening-prices`, `options/option-pin-per-property`, `options/option-planning-card`, `options/option-property-scope`, `options/option-purchase-reminder`, `options/option-soft-delete`, `options/options-resources-ux`, `options/per-property-default-options`, `options/per-property-option-prices`, `options/unscheduled-card-option`, `options/welcome-pack-auto-options`, `payments/caution-live-from-property`, `payments/complement-payment-request`, `payments/deposit-blocks-the-dates`, `payments/direct-installments`, `payments/disable-deposit-per-reservation`, `payments/editable-deposit-amount`, `payments/mixed-method-payments`, `payments/online-payment-notices`, `payments/online-payments-qonto`, `payments/payment-link-lifecycle`, `payments/payment-link-quote-parity`, `payments/payment-links-vat`, `payments/payment-polling-fair-use`, `payments/payment-schedule-and-cancellation`, `payments/property-deposit-switch`, `payments/qonto-payment-link-reference`, `payments/quote-full-or-installments`, `payments/quote-installments-switch`, `payments/refund-and-complement-math-on-the-server`, `payments/reservation-payment-ledger`, `payments/single-payment-from-the-fiche`, `planning/calendar-bath-sessions`, `planning/calendar-property-parity`, `planning/cumulative-month-calendar`, `planning/dashboard-collection-alert`, `planning/dashboard-day-strip-and-key-figures`, `planning/dashboard-ical-new-reservations`, `planning/dashboard-on-site-list-and-phone-scroll`, `planning/dashboard-planning-scroll`, `planning/dashboard-upcoming-events`, `planning/datepicker-close-on-select`, `planning/mobile-dashboard-exercise-cash`, `planning/planning-arrival-alerts`, `planning/planning-breakfast-prep-popup`, `planning/planning-chronological-day-ordering`, `planning/planning-day-task-count`, `planning/planning-two-views`, `planning/shell-and-home-day-first`, `planning/upcoming-reservations-cards`, `platforms/fiche-total-sejour-net-of-commission`, `platforms/grouped-listing-price-grid`, `platforms/grouped-platform-listings`, `platforms/ical-cancellation-approval`, `platforms/ical-date-change-auto-approval`, `platforms/ical-export-closures`, `platforms/ical-export-guest-privacy`, `platforms/ical-import-empty-notes`, `platforms/ical-import-hardening`, `platforms/ical-platforms-in-dropdowns`, `platforms/ical-summary-fallback-cross-uid`, `platforms/ical-sync-mapping-resilience`, `platforms/ical-sync-override-locked-dates`, `platforms/lodgify-decommission`, `platforms/mail-intake-on-ical-arrival`, `platforms/normalize-platform-names`, `platforms/platform-commission-line`, `platforms/platform-deposit-toggle`, `platforms/platform-extra-guest-complement`, `platforms/platform-host-statement-and-commission-vat`, `platforms/platform-payment-calculer-button`, `platforms/platform-payment-entry`, `platforms/platform-payout-due-date`, `platforms/platform-per-echeance-commission`, `platforms/platform-price-from-commission`, `platforms/platform-settings-relay-and-review`, `platforms/platform-statement-after-payout`, `platforms/platforms-and-ical-rework`, `plugins/offers-menu`, `plugins/plugin-core-kit`, `plugins/plugin-dependencies`, `plugins/plugin-operator-provisioning`, `plugins/plugin-removal-resilience`, `plugins/plugin-repositories`, `plugins/plugin-updates-signalled`, `plugins/plugins-list-detail`, `plugins/plugins-phase-0-foundation`, `plugins/plugins-phase-1-sdk`, `plugins/plugins-phase-2-hosts`, `plugins/plugins-phase-3a-online-payment`, `plugins/plugins-phase-3b-neat`, `plugins/plugins-phase-3c-hourly-resources`, `plugins/plugins-phase-4-registry`, `plugins/plugins-phase-p-productisation`, `plugins/release-versions-from-fragments`, `plugins/sdk-mail-intake-base`, `pricing/booking-pace-readability`, `pricing/booking-pace`, `pricing/closures-absences-split`, `pricing/establishment-closures`, `pricing/pricing-components`, `pricing/pricing-engine-thin-client`, `pricing/pricing-min-nights-per-range`, `pricing/timed-options-proportional-pricing`, `reservations/admin-public-request-visibility`, `reservations/admin-unlock-past-reservations`, `reservations/edit-reservation-blocked-by-overlap`, `reservations/free-text-keeps-case`, `reservations/manual-price-on-placement-change`, `reservations/platform-stays-always-saveable`, `reservations/reservation-client-inline-edit`, `reservations/reservation-fiche-concurrency`, `reservations/reservation-fiche-declutter`, `reservations/reservation-form-sections`, `reservations/reservation-history-granular-diff`, `reservations/reservation-number-and-search`, `reservations/reservation-option-immutability`, `reservations/reservation-page-action-bar`, `reservations/reservation-price-arithmetic`, `reservations/reservation-quantity-stepper`, `reservations/reservation-save-keeps-pricing`, `resources/hourly-extra-hour-rates`, `resources/hourly-resource-booking-notice`, `resources/hourly-weekend-window`, `resources/resource-booking-client-picker`, `resources/resources`, `resources/session-start-after-reset`, `sas/arrival-complement-gap-lines`, `sas/arrival-moment-is-the-check-in`, `sas/arrival-payment-detail-and-adjustment`, `sas/cash-complement-and-endofstay-finance`, `sas/complement-buckets-by-moment`, `sas/defer-arrival-complement-to-checkout`, `sas/force-extras-complement-on-platform`, `sas/frozen-complement-trusts-client`, `sas/lock-at-arrival-time-and-arrival-complement-lines`, `sas/mid-stay-extras-on-locked-fiche`, `sas/mid-stay-extras-to-end-of-stay-complement`, `sas/mid-stay-notes`, `sas/offer-whole-complement`, `sas/recall-unpaid-arrival-complement-at-checkout`, `sas/sas-breakfast-and-handover-note`, `sas/sas-breakfast-bread-and-push`, `sas/sas-breakfast-time-applies`, `settings/property-display-order`, `settings/settings-input-guards`, `settings/settings-rationalization`, `settings/settings`, `site/public-online-deposit`, `site/public-online-payment`, `site/public-planning-options`, `site/site-booking-notifications`, `site/site-meal-portions`, `site/translation-catalogue`, `site/wordpress-connector-repository`, `tech/architecture-boundaries`, `tech/architecture-docs-site`, `tech/calendar-page-decomposition`, `tech/ci-lite-local-proof`, `tech/db-hygiene-quick-wins`, `tech/e2e-playwright-smoke-suite`, `tech/e2e-repository`, `tech/express-5-upgrade`, `tech/inte-performance`, `tech/migrations-baseline`, `tech/owner-read-views`, `tech/pricing-summary-extraction`, `tech/prune-run-migrations`, `tech/reservations-backend-mvc`, `tech/server-test-isolation`, `tech/spec-rule-coverage`, `tech/test-redundancy-audit`, `tech/test-suite-diet`, `tech/test-suite-overhaul`, `tech/tests-on-the-full-schema`, `tech/vite-8-oxc-migration`, `tourist-tax/platform-offered-tax-passthrough-and-cascade`, `tourist-tax/platform-payment-tourist-tax-as-option`, `tourist-tax/platform-tourist-tax-out-of-the-commission`, `tourist-tax/tourist-tax-base-accommodation-only`, `tourist-tax/tourist-tax-declaration-due-alert`, `tourist-tax/tourist-tax-declaration-month-stay-end`, `tourist-tax/tourist-tax-declared-checkbox`, `tourist-tax/tourist-tax-freeze-past-with-refresh`, `tourist-tax/tourist-tax-included-services-deduction`, `tourist-tax/tourist-tax-list-readable-columns`, `tourist-tax/tourist-tax-matches-the-office-calculation`, `tourist-tax/tourist-tax-on-solde`, `tourist-tax/tourist-tax-report-v2`
