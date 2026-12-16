# Development loop

The lead (orchestrator) runs cycles; specialists in `.claude/agents/` do the work.

1. **Playtest** the current build: `node tools/playtest.mjs --out <dir>` (screenshots + `report.json`).
2. **Judge** the pictures and the match log; pick the few changes with the most effect.
3. **Delegate** each to one specialist, in its own git worktree and branch, with an explicit list of files it may change.
4. **Integrate** one branch at a time: merge, `npm run typecheck`, `npm test`, playtest the scenes it touched.
5. **Compare** with the previous cycle: `node tools/playtest.mjs --compare <before> <after> --out <dir>`.
6. **Keep or revert** each change on the evidence. Tag the result `cycle-N`.

## Rules for specialists

- Read `CLAUDE.md` first; its rules hold. Work only in the worktree you were given and only in the files you were assigned. If you need a change elsewhere, make the smallest one possible and say so in your report.
- Reference pictures set the *level of detail and atmosphere* only. All art is original and drawn in code. Never trace, copy or import another game's assets, names or layouts.
- Look at what you made. Take screenshots with the playtest tool, open the PNGs, and iterate until they look right at zoom 0.5, 1 and 2. For behaviour, measure before and after with numbers.
- No new dependencies, no network services, no image or audio files.
- Keep it fast: sprites and terrain are cached; nothing complex per unit per frame. Compare `npm run bench` and the playtest draw times before and after.
- Simulation changes need tests, must stay deterministic (`g.rand()`), and must load old saves.
- This machine has 8 GB of memory and other agents are working: run one heavy command at a time, run only the test files you need while iterating (`npx vitest run tests/x.test.ts`), and the full suite once at the end.
- Commit to your own branch with clear messages. Never push, never deploy, never touch `main` or another worktree, never `git stash` (the stash is shared between worktrees).
- Do not edit `DEVELOPMENT_STATUS.md`, `README.md` or `CLAUDE.md`; put what they should say in your report.

## Report

Finish with: what changed and why, files touched, evidence (numbers before/after, screenshot paths), checks run with results, anything you tried and dropped, known problems left. State plainly what you did not verify.
