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

## Shared-file manifest regenerated after batch 3 — COMPLETED (#359)

Branch `chore/stage1-manifest-batch3`. Batch 3 (#358) merged on 2026-12-28 after an independent final check passed, and the same batch merged in the other two repositories. Two commits here:

1. `exempt` gains two entries, added by hand as the rule allows: `tooling.app.json` and `src/__tests__/per-app-test-data.ts`. Each exists at the same path in every app with that app's own content, by design, so neither is ever hash-checked.
2. `node scripts/shared-manifest.mjs --write` against the other two repositories' `main`: the 11 paths batch 3 converged move from `pending` to `files`. 196 listed, 24 exempt entries, 41 pending entries. `--check` passes on the 196.

Before the write, `--compare` reported the two per-app files as same-path files on no list (the expected finding, closed by commit 1) and no listed path differing. The same manifest bytes go to the other two repositories.

### Still pending in the tooling family

- `src/components/ui/dialog.tsx`: one class list differs in one app; a visible change there, so it is a PR of its own.
- `src/lib/providers/ministry-platform/models/**`: generated; 544 of 571 paths are already identical.

## Stage 1 batch 4: one generated-models snapshot, and tests for the gaps found by mutation — COMPLETED (#360, merged 2026-12-29)

Branch `chore/stage1-models-and-test-gaps`, two parts as separate commits, then review fixes as further commits. Nothing that ships changes behaviour. mp-senior-care and event-manager take the same bytes in their own PRs.

**Part M, generated models.** `src/lib/providers/ministry-platform/models/` held a different generator run in each repository; 544 of the 571 paths already matched. The directory now holds one snapshot for all three: the newest of the three runs (2026-07-02: 282 tables, 565 files), byte for byte, plus the six files of three tables that only this repository's older run (2026-01-27) has. 285 tables, 571 files. The generator was not run and no model or schema file was edited by hand.

- Here: 7 files modified (`BackgroundChecks`, `Pledges`, `ScheduleRoles` and their schemas gain optional nullable columns; `index.ts`), 14 added (`DeploymentLogs`, `DpCharts`, `PocketPlatformSocialMediaProviders`, `StatisticsLogs`, `WaitStatsBaseline`, `WaitStatsHistory`, `WaitTypes`, model and schema each), none deleted.
- Decision: the three `Z…Notifications` tables are kept. Neither later generator run returned them, and nothing imports them, but whether they still exist could not be checked: on 2026-12-28 the read-only schema lookup gave the same "no schema" answer for them as for a made-up table name, and its table index also lacks tables that do exist. The batch's rule for that case is to keep the file. The first version of this branch deleted the six files; a review fix restored them, with the bytes they have on `main`.
- `index.ts` is the newest run's file with the three `Z…Notifications` export lines added after its last line, where the older run has them. Every line is one a generator run wrote. Its header is the newest run's and still says "282 of 282 tables", while the file exports 285.
- Nothing this app uses changes: the only model files imported outside the directory are `ContactLog.ts`, `ContactLogSchema.ts` (the `.pick()` source in `src/services/contactLogService.ts`) and `ContactLogTypes.ts`, and none of them is among the 21 changed paths. The models barrel exports no `Schema` file. In the build made here after the review fixes, the only model module in the server source maps is `ContactLogSchema.ts`.
- `.claude/references/ministryplatform.schema.md` is not in this batch and now lags the models: it lacks the seven added tables (278 tables against 285).

**Part T, missing tests.** Eight shared test files gain 45 cases at run time (+454 lines, none removed): `src/lib/rate-limit.test.ts` (8), the MP provider's `utils/http-client.test.ts` (5), `utils/filter-sanitize.test.ts` (9), `helper.test.ts` (3) and `services/procedure.service.test.ts` (2), `src/components/contact-logs/actions.test.ts` (11), and the two user-menu tests (6 and 1). Each case fails on a mutant of shared code that every test passed on before. Run here on the committed bytes: 45 of 45 mutants caught. Test files only.

- Left open: the three mutants that belong to `src/auth.test.ts`. They need `src/lib/auth.ts`, which the three repositories do not share yet.
- Two rate-limit cases read the module's private request log through a short-lived spy on `Map.prototype.set`: the periodic cleanup changes nothing `checkRateLimit` returns, so nothing else can observe it without a source change.
- The existing case "retains entries still within window during cleanup" still asserts the opposite of its title; a new case asserts what the title says.
- `user-menu.test.tsx` gains one case, not two. The first version of the branch had a second case, "awaits the server action, so a failed sign-out rejects the click handler itself", and review found that it claimed more than it checked: it failed on the same mutants as the first case and at the same first assertion, and it passed on a handler that calls `handleSignOut().then(() => {})` without awaiting. It was removed. The remaining case, "does not swallow a failed sign-out", catches all three recorded mutants (not awaited, swallowed, fired and swallowed), and its comment says why it catches the first: `vi.fn` observes every promise it returns, so the failure is reported only when the click handler chained on the action's promise.

**Checks** (local Node 26; `main` is `3969eff`): lint and `tsc` exit 0; `npm run test:run` 116 files and 2598 tests on `main`, 116 files and 2643 tests here; `npm run build`, `check:standalone` and `check:shells` exit 0, same route table.

**The one expected red check.** The 8 test files are listed in `shared-manifest.json`, so on a commit that changes one of them the guard's two cases in `scripts/shared-manifest-lib.test.ts` fail (2 failed, the rest passed) and `--check` names exactly the changed paths. `--write` needs the changed files committed in all three repositories first; the manifest commit that follows turns the branch green. No waiver, no hand-edited hash. This happened twice on the branch: after the tests commit (8 paths), and after the review fix to `user-menu.test.tsx` (1 path), each followed by its own `--write` commit.

CI pushes the `dev` image tag from every branch commit whose `verify` passes. On this branch those are the models commit (`913a3b1`), the first manifest commit (`b7d3cdc`), the models review fix (`6193c9a`: it changes no listed file, so the first manifest still matched) and the second manifest commit, which is the branch head. Nothing in those images behaves differently from `main`'s.

### Follow-ups

- The models glob is still `pending`. `--compare` notes that all 571 paths are now identical; listing them means removing the entry by hand and running `--write`. A regeneration in one repository would then fail the guard until it is copied to the other two, which is the point, but it is a decision of its own. Until then a regeneration here alone goes unnoticed, and the entry's reason in `shared-manifest.json` ("they stay one pending glob until that copy is made") describes the state before this batch.
- One real `npm run mp:generate:models` run, copied to all three, would bring the models and the schema reference up to date together, and would settle the three `Z…Notifications` tables: the script cleans the directory first, so they go if Ministry Platform no longer returns them. The 2026-07-02 snapshot is already behind the live schema: on 2026-12-28 the read-only lookup showed a fifth column on `Statistics_Logs` (`Sample_Percent`) that the snapshot lacks.
- The JSDoc examples in `src/lib/providers/ministry-platform/helper.ts` import `ContactLogSchema` from the models barrel, which exports no `Schema` file. Comment only.
- A click handler that chains on the action without awaiting it (`handleSignOut().then(() => {})`) still passes `user-menu.test.tsx`. Nothing returns or consumes the handler's promise, so a test cannot tell the two apart without a source change, and in a browser they behave the same.
- Mutants near the new cases that still pass every test, on `main` as on this branch, for a later tests batch: `Math.ceil` to `Math.round` in the retry-after seconds (the new case uses 39.5 s, which rounds to 40 either way); the cleanup interval doubled; a refused request also recorded; `put` appending the response body only below status 500; `post` building its message from the raw endpoint; the first GUID group accepting more than 8 hex digits; `getProcedures` not awaiting `ensureValidToken`; and the wrong "omitted" reason for a session with no user id.
