export const meta = {
  name: 'loop-fix-slice',
  description: 'One slice of the December loop: Sonnet fixer on its branch, fresh Opus verifier, at most one refix pass',
  phases: [{ title: 'Fix' }, { title: 'Verify' }],
}
const { slice, round, ids, decisions = '', port, loopDir, worktrees } = args
const L = loopDir // the loop folder: briefs, reports, INVARIANTS.md
const WT = worktrees // the folder holding gf-loop-fix-<slice> worktrees
const VERDICT = { type: 'object', properties: { ok: { type: 'boolean' }, issues: { type: 'string' }, summary: { type: 'string' } }, required: ['ok', 'issues', 'summary'] }
const fixPrompt = (extra) =>
  `You are the Sonnet fixer of slice \`${slice}\`, round ${round}, of the GuestFlow December verification loop. Read ${L}/FIX-BRIEF.md and follow it exactly. ` +
  `FIX EVERY FINDING LISTED, TO THE END, and keep going after the first one. Findings to fix: ${ids} — full text with repros in ${L}/r${round}-${slice}.md (fix ONLY these ids; the others were triaged out). ` +
  `Worktree ${WT}/gf-loop-fix-${slice}, branch fix/loop-${slice} (already created). Your port for a live server: ${port} (client ${port + 1}). ` +
  (decisions ? `Owner decisions for this slice (Adrien) — apply them, never re-ask: ${decisions} ` : '') +
  (extra || '') +
  ` Hand back (dense, English): commits, per finding FIXED/how/test/blast radius or NOT FIXED/why or UNVERIFIED, invariants lines, tests run with counts.`
const verifyPrompt = (fixReport, pass) =>
  `You are a FRESH Opus verifier (pass ${pass}) for slice \`${slice}\`, round ${round}, of the GuestFlow December verification loop. You are not anchored on the implementation: judge the diff against the findings. ` +
  `Read ${L}/FIX-BRIEF.md (section « Verifier ») and ${L}/INVARIANTS.md plus ${L}/fix-${slice}/invariants-add.md if present. Findings: ${ids}, full text in ${L}/r${round}-${slice}.md. ` +
  (decisions ? `Owner decisions: ${decisions} ` : '') +
  `Diff: \`git -C ${WT}/gf-loop-fix-${slice} diff origin/loop/integration...HEAD\` (read-only there; experiments in ${L}/verify-${slice}/; your port ${port + 5}). ` +
  `The fixer's hand-back: ${String(fixReport).slice(0, 7000)}\n` +
  `Return ok=true only if every finding is FIXED (or validly unverified / not fixable with a precise reason) and no regression; else ok=false and issues = the precise, complete list to correct.`
phase('Fix')
const fixReport = await agent(fixPrompt(), { label: `fix:${slice}`, phase: 'Fix', model: 'sonnet' })
phase('Verify')
const v = await agent(verifyPrompt(fixReport, 1), { label: `verify:${slice}`, phase: 'Verify', model: 'opus', schema: VERDICT })
if (!v || v.ok) return { slice, ok: !!v, fixReport, verdict: v }
const refix = await agent(fixPrompt(` SECOND PASS: your branch and worktree already exist with your first commits: do not recreate them. The independent verifier found these problems — correct ALL of them, then push again: ${v.issues}`), { label: `refix:${slice}`, phase: 'Fix', model: 'sonnet' })
const v2 = await agent(verifyPrompt(refix, 2), { label: `verify2:${slice}`, phase: 'Verify', model: 'opus', schema: VERDICT })
return { slice, ok: !!(v2 && v2.ok), fixReport: refix, verdict: v2, firstIssues: v.issues }
