# Calibration of the per-file coverage (rule 2)

Method: for each sampled file, the coverage the batch run attributes to it (node:test: one runner invocation over the sample, every process tagged with its owner file; Vitest: the per-file processes run four at a time) is compared with the coverage of that file run alone, nothing else running. « Identical » means the same sets of statement lines and branch arms of production code.

| Package | Runner | Files | Identical | Different | Different and explained by the code | Unmeasured |
|---|---|---|---|---|---|---|
| server | node:test | 20 | 20 | 0 | 0 | 0 |
| client | Vitest | 20 | 20 | 0 | 0 | 0 |
| guest | Vitest | 20 | 17 | 3 | 3 | 1 |
| studio | Vitest | 20 | 20 | 0 | 0 | 0 |
| control-plane-server | node:test | 20 | 19 | 1 | 1 | 0 |
| control-plane-client | Vitest | 20 | 20 | 0 | 0 | 0 |

## What the calibration taught

- Branch arms are keyed by their position in the source (`type@line:column#arm`), never by the converter's running index: that index depends on which V8 blocks a given process reported and gave the same arm another number from one run to the next.
- The converter annotates the AST it is given: a tree reused for a second dump gave other arms than a fresh one. The audit parses the script again for every conversion.
- A file can differ between two runs alone when the code it runs has a timing-dependent path (a race between a callback and a commit, an effect that may or may not fire). The columns « Alone, rerun » show that such a difference is the code's, not the attribution. A redundancy verdict that leans on such an arm is one more reason for the reviewer of rule 6 to look at the file.

## server

20 of 20 files identical (79419 covered elements compared).

## client

20 of 20 files identical (16418 covered elements compared).

## guest

17 of 20 files identical (14584 covered elements compared).

| File | In batch only | Alone only | Alone, rerun | Examples |
|---|---|---|---|---|
| server/src/plugins/guest-app/apps/guest/src/__tests__/CartPage.session-empty.test.jsx | 0 | 1 | 1 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/plugins/guest-app/apps/guest/src/components/CartBody.jsx:Bbinary-expr@77:30#1` |
| server/src/plugins/guest-app/apps/guest/src/__tests__/OrderPage.unpaid.test.jsx | 0 | 12 | 12 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/plugins/guest-app/apps/guest/src/hooks/useInAppHistory.jsx:Bif@20:4#0` `server/src/plugins/guest-app/apps/guest/src/hooks/useLoad.js:L12` `server/src/plugins/guest-app/apps/guest/src/hooks/useLoad.js:L13` |
| server/src/plugins/guest-app/apps/guest/src/__tests__/session.reexchange.test.jsx | 0 | 3 | 3 element(s) vary between 6 alone runs, which accounts for the difference | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx:Bbinary-expr@142:34#1` `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx:Bbinary-expr@325:133#1` `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx:Bcond-expr@95:31#0` |

## studio

20 of 20 files identical (4142 covered elements compared).

## control-plane-server

19 of 20 files identical (32386 covered elements compared).

| File | In batch only | Alone only | Alone, rerun | Examples |
|---|---|---|---|---|
| control-plane/server/src/tests/hosting-lifecycle.integration.test.js | 2 | 0 | 2 element(s) vary between 6 alone runs, which accounts for the difference | `control-plane/server/src/utils/hostView.js:L25` `control-plane/server/src/utils/hostView.js:Bif@25:2#0` |

## control-plane-client

20 of 20 files identical (2439 covered elements compared).

