# Session summary — 2026-12-28

## Stage 1 batch 2 merged; public-repo rule reworded — COMPLETED (#356)

- The owner decided that code, tests and comments for a file all three repositories share may come here from the other two. CLAUDE.md ("Shared-file guard") now says so, and says what still may not: a path only another repository has, a hostname, IP address, server path or registry detail, a person's name or data, or an account of something that happened in another app.
- #356 (test convergence, 9 files changed here, 12 in the family) merged with that rewording. The same bytes merged in the other two repositories the same day.
- Before the merge an independent check ran the hand-added `user-menu.test.tsx` case ("refreshes before the server action when no onClose is supplied") against 19 single-edit mutants of `user-menu.tsx`: four are caught by that case alone. The file passed 25 of 25 runs and 30 of 30 shuffled orders. The same check scanned everything the branch added under the new wording and found nothing it forbids.
- The manifest for batch 1 (#355) merged first: 173 listed.

## Shared-file manifest regenerated after batch 2 — COMPLETED (#357)

Branch `chore/shared-manifest-batch2`. With batch 2 on all three `main` branches, `node scripts/shared-manifest.mjs --compare` reported no drift, and `--write` moved the 12 test files of the family from `pending` to `files`: 185 listed, 22 exempt entries, 52 pending entries. `--check` passes on the 185. Only `shared-manifest.json` and these notes change. The same manifest bytes go to the other two repositories next.

### Follow-ups

- Two mutants of `user-menu.tsx` pass every case (`handleSignOut` not awaited; its errors swallowed). The gap is older than batch 2; it joins the follow-up test gaps.
- Next families: tooling, then authorization, services and shell, auth and proxy.

## Stage 1 batch 3: tooling, and the leftover comment and test files — COMPLETED (#358)

Branch `chore/stage1-tooling-convergence`. The `tooling` family of the shared-file convergence plus the `comments` and `tests` entries batches 1 and 2 left over. Nothing that ships changes behaviour; no `:dev` soak is needed for that reason.

Shared files (one set of bytes meant for all three repositories; the other two take the same bytes in their own PRs):

- `next.config.ts`: comments only. Compared with the TypeScript compiler API, the tokens and the tree are the same as on `main`, and the exported config and the result of `headers()` are deeply equal under `NODE_ENV` production, development and test. One comment says "free-text notes" where it said "pastoral notes", so that it is true in every app.
- `src/lib/providers/ministry-platform/services/communication.service.ts`: unchanged here; these bytes are the common ones.
- `src/lib/next-config.test.ts`: the headers case also pins `Permissions-Policy` and `X-DNS-Prefetch-Control`.
- `src/lib/providers/ministry-platform/services/communication.service.test.ts`: two describe titles lose their issue number, and the two "no TextPhoneNumberId" cases build their payload from a fixture and no longer destructure a key into an unused binding. Same 14 cases and assertions.
- `src/lib/auth.secret-guard.test.ts`: one example host is now `app.example.org`, the host the rest of the file uses.
- `src/test-only-imports.test.ts`: the root build-only list is the five files every app has plus `ROOT_BUILD_ONLY_EXTRA`; the example imports are ones every app has; one assertion is new (runtime code may not import the per-app test data).
- `src/lib/session-guard-ignore-marks.test.ts`: the expected list is `SESSION_GUARD_IGNORE_MARKS`; one title reworded.
- `eslint.config.mjs`: reads two per-app values; `react-hooks/purity` is spelt out as "error" (the preset already had it there); nested `.next/` directories are ignored. The resolved rules, severities and options are the same for all 926 tracked lintable files.
- `vitest.config.ts`: the coverage floors come from `tooling.app.json`. The loaded config is the same object as on `main`, floors included.
- `scripts/setup.ts`: one comment.
- `.github/workflows/audit-nightly.yml`: gains `permissions: contents: read` (it had no block; the repository default is read) and sets up Node with the literal `node-version: 24`, where it read `.nvmrc`, which holds 24. Same trigger, job, steps and gate command. `scripts/node-base-image.test.ts` already checks a literal against the base image.

Per-app files (new, same path in all three, each app's own content):

- `tooling.app.json`: `eslint.underscoreMarksUnused` true, `eslint.infoLogFiles` empty, `vitest.coverageThresholds` 59 / 50 / 50 / 60.
- `src/__tests__/per-app-test-data.ts`: the six ignore-mark files and their counts (10 marks), moved as they were; `ROOT_BUILD_ONLY_EXTRA` is empty.

Measured on `main` (`0f8aa04`) and on the branch, same machine: `npm run lint` exit 0 with no output both times; `npx tsc --noEmit` exit 0; `npm run test:run` 116 files / 2598 tests passed both times, with the same case list apart from eight reworded titles; `npm run test:coverage` passes both times (66.13 / 57.64 / 58.62 / 67.11, then 66.14 / 57.64 / 58.62 / 67.12: the new test-data file is counted as source); `node scripts/shared-manifest.mjs --check` passes on the 185; `npm run build`, `check:shells` and `check:standalone` pass with the same route table, and neither per-app file is in the standalone output or in a trace. Five controls each failed as they should: a floor raised to 99, a deleted ESLint key, a deleted floors key (vitest and `tsc`), a changed mark count, an unknown root file.

Docs updated with the change: CLAUDE.md ("Node Runtime", "Shared-file guard", the SessionGuard note), `.claude/rules/testing.md` and README.md (where the floors live).

Not in this PR: `shared-manifest.json` (the ten paths are still `pending`; after the three PRs merge, `--write` lists them and the two per-app files get `exempt` entries), `src/components/ui/dialog.tsx` and the generated models (handled separately), and the two comments in `.github/dependabot.yml` that list what moves with a Node major (they do not name the workflow literal; CLAUDE.md does).

## Shared-file manifest regenerated after batch 3 — PR OPEN

Branch `chore/stage1-manifest-batch3`. Batch 3 (#358) merged on 2026-12-28 after an independent final check passed, and the same batch merged in the other two repositories. Two commits here:

1. `exempt` gains two entries, added by hand as the rule allows: `tooling.app.json` and `src/__tests__/per-app-test-data.ts`. Each exists at the same path in every app with that app's own content, by design, so neither is ever hash-checked.
2. `node scripts/shared-manifest.mjs --write` against the other two repositories' `main`: the 11 paths batch 3 converged move from `pending` to `files`. 196 listed, 24 exempt entries, 41 pending entries. `--check` passes on the 196.

Before the write, `--compare` reported the two per-app files as same-path files on no list (the expected finding, closed by commit 1) and no listed path differing. The same manifest bytes go to the other two repositories.

### Still pending in the tooling family

- `src/components/ui/dialog.tsx`: one class list differs in one app; a visible change there, so it is a PR of its own.
- `src/lib/providers/ministry-platform/models/**`: generated; 544 of 571 paths are already identical.
