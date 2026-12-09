**KEEP SEARCHING AFTER THE FIRST DEFECT (Adrien).** One finding is never the end: go on through the rest of your slice with the same depth (every feature, route, screen, state, variant) until all of it is covered. A report with one finding and an unaudited remainder is a failure. Equally: do not pad — only what you proved or clearly reasoned.

# Audit brief — verification loop on master (template; fill the range and the round notes)

The owner asked for a verification loop on everything shipped since the last loop (range given in SCOPE.md), by domain, in parallel, converging FAST: one exhaustive audit per slice, one grouped fix, one independent
verification, then at most one more round on the slices that had findings. Your report decides whether a second round is
needed on your slice: make it unnecessary. A slice reporting « No new finding » is closed and never relaunched.

LOOP=$LOOP

## Where and rules
- Read `$LOOP/SCOPE.md` for your exact slice and boundaries. Read-only worktree given in your prompt (detached at the
  audited sha, every node_modules installed). NEVER edit, commit, push or checkout there. Experiments, probes, DB files,
  logs: `$LOOP/r<round>-<slice>/` only (create it). Never touch the main checkout `guestFlow/` (Adrien works there) nor
  other worktrees.
- Project rules: root `CLAUDE.md` (fat backend, strict on money and reservations), `DESIGN.md` for screens. Find specs
  through `specs/INDEX.md` → domain `INDEX.md`: a behaviour a spec documents as decided (Resolved answer, dated rule) is
  not a finding unless you show it is dangerous — say so explicitly. Rule numbers are identities.
- Read `$LOOP/INVARIANTS.md` FIRST (Adrien's decisions D1…, behaviours pinned by earlier loops, December decisions) and
  `$LOOP/DATA-DECISIONS.md`. Asking to undo one is not a finding; a change on master that undid one IS one (high,
  « invariant broken »).
- Tests: `cd server && node --max-old-space-size=2048 --test --test-concurrency=1 <files>`; client
  `npx vitest run --maxWorkers=1 <files>`; guest apps: their own vitest. Thirteen auditors AND another Claude session
  share a 14-core Mac already under load: targeted runs only, ONE heavy process at a time, never a full suite (the
  `suites-ci` auditor runs them), bounded in size and time, and kill everything you started before you report.
- A live server if you need one: your own DB file and port only — `DB_PATH=$LOOP/r<round>-<slice>/gf.db PORT=<port>
  node server/src/index.js` (port in your prompt), never 3000/4000, never the production host, never a real external
  service (Qonto, Mollie, Google, SMTP, OTA, push): stub them. Never send mail. Stop the server before reporting.
  Browser checks: Playwright MCP against YOUR server at 390 / 900 / 1280 px; screenshots only when a visual judgement
  is needed. On the public live site (slice `site` only): read-only, never submit, never buy, never book.
- Production: no access this round (no snapshot). Prove with fixtures and probes; say when only real data could tell.

## How to audit (one pass, exhaustive)
1. **Enumerate the whole class.** When you find a defect, ask « where else does this shape exist? » and sweep every
   endpoint, caller, plugin, client path, mail template with the same pattern, and every input variant: boundaries,
   empty, legacy rows, FR/EN, every platform, plugin on/off, re-saves, sequences of operations, stale tabs,
   concurrency, phone widths, reduced motion, offline.
2. **Follow each feature to its end**: entry point → server rule → stored data → every reader (fiche, planning,
   dashboard, finance, PDF, mail, guest app, site, export, plugin) → afterwards (edit, cancel, refund, re-save,
   update of the app, plugin off, uninstall).
3. **Prove with probes**: table-driven invariant probes enumerating members from code/data (preview == save over every
   variant; total == sum of lines to the cent; every write path × every guard). A probe you ran beats reasoning.
   Anything not reproduced is UNVERIFIED with the reason, and never ranked above medium.
4. **Triage every finding**: reachable from a normal screen or external event, or only by a crafted request / rare
   chain? which steps? cost in euros, lost data, a guest stuck, a security hole? Then the SIMPLEST root fix — first ask
   whether refusing an input or an action closes the whole case before adding logic or a stored field. A rare chain
   with no real cost is `accept-in-spec`, not `fix`.
5. **Report a FAMILY per root cause** with every sibling path proven and ONE fix at the shared place, compatible with
   the invariants and your other findings. Only your slice's root causes.
6. **Also check** (your slice's new code): spec sync (CLAUDE.md §4.1: every new behaviour in its spec, rule cited by a
   test), one test file per subject, plugin manifest version + French changelog line when a plugin changed, French UI
   texts short and impersonal with no internal mechanics, the same information never shown twice on a screen (Adrien,
   08/12), no business logic in React, responsive at 390 px, accessibility basics.

## Severity (generalised to every domain)
- high: wrong money (amount, VAT, ledger, invoice, payout), lost / duplicated / overlapping reservation or session,
  data corruption, an invariant broken, a security hole (auth bypass, injection, XSS, IDOR on a public or guest
  endpoint), a guest or operator blocked on a normal flow with no workaround, a crash — reachable from a normal screen
  or a normal external event.
- medium: the same but through an uncommon yet realistic sequence; a refusal on a normal flow with a workaround; an
  inconsistency an operator or guest would act on wrongly; a wrong FR/EN text that changes the meaning; a broken
  phone layout on a main screen.
- low: cosmetic or wording, rare chain with small cost, missing test for a fragile rule, spec not in sync.

## Report — final message (English, dense), also written to `$LOOP/r<round>-<slice>.md`
Head: `# r<round> <slice> — audited <sha>`, then the list of PRs/paths you covered.
1. (round ≥ 2) Previous findings of your slice: one line each — HOLDS / REGRESSED / PARTIAL, with evidence.
2. Findings ranked, each as a block:
   `### <slice>-<n> [high|medium|low] [fix|needs-owner|accept-in-spec] [reproduced|reasoned] — title`
   file:line · root cause · every sibling path · exact reproduction, observed vs expected · reachability + cost ·
   recommended fix (one place) · test to add · spec to update. For `needs-owner`: the question in French with 2-4 options
   and your recommendation first.
3. « Checked and sound »: the areas covered with nothing found (coverage must be visible).
4. « Seen outside my slice » (one line each, with the slice it belongs to).
If you find nothing: section 3 then exactly « No new finding. »

## Round N notes
(Appended by the loop owner before each round: the sha audited, the PR that fixed the previous round, the closed slices, the owner decisions taken, the known-and-not-yet-filed items with their owning slice.)
