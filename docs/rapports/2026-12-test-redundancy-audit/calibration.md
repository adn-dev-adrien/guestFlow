# Calibration of the per-file coverage (rule 2)

Method: for each sampled file, the coverage the batch run attributes to it (node:test: one runner invocation over the sample, every process tagged with its owner file; Vitest: the per-file processes run four at a time) is compared with the coverage of that file run alone, nothing else running. « Identical » means the same sets of statement lines and branch arms of production code.

| Package | Runner | Files | Identical | Different | Different and explained by the code | Unmeasured |
|---|---|---|---|---|---|---|
| server | node:test | 20 | 17 | 3 | 3 | 0 |
| client | Vitest | 20 | 20 | 0 | 0 | 0 |
| guest | Vitest | 20 | 16 | 4 | 4 | 0 |
| studio | Vitest | 20 | 20 | 0 | 0 | 0 |
| control-plane-server | node:test | 20 | 20 | 0 | 0 | 1 |
| control-plane-client | Vitest | 20 | 20 | 0 | 0 | 0 |

## What the calibration taught

- Branch arms are keyed by their position in the source (`type@line:column#arm`), never by the converter's running index: that index depends on which V8 blocks a given process reported and gave the same arm another number from one run to the next.
- The converter annotates the AST it is given: a tree reused for a second dump gave other arms than a fresh one. The audit parses the script again for every conversion.
- A file can differ between two runs alone when the code it runs has a timing-dependent path (a race between a callback and a commit, an effect that may or may not fire). The columns « Alone, rerun » show that such a difference is the code's, not the attribution. A redundancy verdict that leans on such an arm is one more reason for the reviewer of rule 6 to look at the file.

## server

17 of 20 files identical (149305 covered elements compared).

| File | In batch only | Alone only | Alone, rerun | Examples |
|---|---|---|---|---|
| server/src/tests/devis-delete-promise-holder.unit.test.js | 0 | 4 | 4 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/domains/reservations/utils/stayWriteTrail.js:L38` `server/src/domains/reservations/utils/stayWriteTrail.js:L39` `server/src/domains/reservations/utils/stayWriteTrail.js:L40` |
| server/src/tests/plugin-intake-client-in-update-transaction.unit.test.js | 0 | 4 | 4 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/domains/reservations/utils/stayWriteTrail.js:L38` `server/src/domains/reservations/utils/stayWriteTrail.js:L39` `server/src/domains/reservations/utils/stayWriteTrail.js:L40` |
| server/src/tests/sas-departure-charge-lines.unit.test.js | 0 | 4 | 4 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/domains/reservations/utils/stayWriteTrail.js:L38` `server/src/domains/reservations/utils/stayWriteTrail.js:L39` `server/src/domains/reservations/utils/stayWriteTrail.js:L40` |

## client

20 of 20 files identical (16412 covered elements compared).

## guest

16 of 20 files identical (15585 covered elements compared).

| File | In batch only | Alone only | Alone, rerun | Examples |
|---|---|---|---|---|
| server/src/plugins/guest-app/apps/guest/src/__tests__/BathPlanPage.slot-refusal.test.jsx | 12 | 0 | 12 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/plugins/guest-app/apps/guest/src/components/ErrorAlert.jsx:L10` `server/src/plugins/guest-app/apps/guest/src/components/ErrorAlert.jsx:L11` `server/src/plugins/guest-app/apps/guest/src/components/ErrorAlert.jsx:L12` |
| server/src/plugins/guest-app/apps/guest/src/__tests__/CartPage.session-empty.test.jsx | 0 | 1 | 1 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/plugins/guest-app/apps/guest/src/components/CartBody.jsx:Bbinary-expr@77:30#1` |
| server/src/plugins/guest-app/apps/guest/src/__tests__/HeatingRoomPage.render.test.jsx | 145 | 0 | 145 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/plugins/guest-app/apps/guest/src/components/EnergyCurve.jsx:L9` `server/src/plugins/guest-app/apps/guest/src/components/EnergyCurve.jsx:L10` `server/src/plugins/guest-app/apps/guest/src/components/EnergyCurve.jsx:L11` |
| server/src/plugins/guest-app/apps/guest/src/__tests__/session.reexchange.test.jsx | 0 | 3 | 3 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/plugins/guest-app/apps/guest/src/components/QuickTile.jsx:Bcond-expr@34:76#0` `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx:Bbinary-expr@140:32#1` `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx:Bbinary-expr@178:56#2` |

## studio

20 of 20 files identical (4054 covered elements compared).

## control-plane-server

20 of 20 files identical (32468 covered elements compared).

## control-plane-client

20 of 20 files identical (2439 covered elements compared).

