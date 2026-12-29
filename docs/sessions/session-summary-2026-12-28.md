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

## Stage 1 soak 1: authorization settlement — PR OPEN (#361), NOT merged

Branch `feat/stage1-authorization-settlement`, PR #361. **Open, NOT merged, not deployed: it waits for the owner and a sign-in soak on `:dev`.** It is the first Stage 1 batch that changes behaviour. The same batch is a PR in the other two repositories. Each app is soaked on its own `:dev` image; the three PRs then merge together, and the manifest is regenerated after the third merge.

### What changed

Five files now have one set of bytes meant for all three apps: `src/lib/authorization.ts`, `src/lib/authorization.test.ts`, `src/contexts/user-context.tsx`, `src/contexts/user-context.test.tsx`, `src/services/userService.ts`.

What is this app's own moved out of them into two per-app files, at the same path in every app:

- `src/app.server.ts` (server-only): `FEATURES`, the four declared features with their labels and descriptions, in the order they had; the `DynamicFeature` type; `getDynamicFeatures()`, which returns the enabled journey tools and then the enabled compliance tools.
- `src/app.config.ts` (client-safe plain data): `EMPTY_USER_AUTHORIZATION_EXTRAS`, the empty `journeyTools` and `complianceTools` the user context serves before a load.

`src/lib/authorization.ts` reads the registry and holds every decision. `Feature` is `keyof typeof FEATURES | "admin" | DynamicFeature`, so it is the same literal union as before and a misspelt feature name still fails `tsc`. `src/contexts/user-context.tsx` takes its field types from `getUserAuthorization()`, so `journeyTools` and `complianceTools` keep their exact types with no cast.

New tests: `src/app.config.test.ts` and `src/app.server.test.ts` (per-app: this app's exact keys, values, order and tool hook, and the journey and compliance cases that used to sit in the authorization test), `src/app-files.test.ts` (shared: `app.config.ts` loads no other module; only the listed shared server modules import `app.server.ts`, and it imports nothing that leads back to them) and `src/services/userService.ttl.test.ts` (shared: the profile cache is 2 minutes and does not slide). `shared-manifest.json` is untouched; the new paths are added when it is regenerated after the batch.

Outside the family: `src/components/shared-actions/user.ts` drops the ignored `_requestedId` parameter from both actions (#214) and `user.test.ts` keeps the foreign-GUID case by calling the action the way a hostile client could.

### Behaviour changes in this app

1. **The read path never hands out its defaults.** `loadFeatureAccess()` used to start from a shallow copy of a module-level default config, so the entry of a feature the file did not hold was the default object itself. `updateFeatureAccess` assigns into the loaded config, so the first grant to such a feature also changed the default in memory. From then until the process restarted, the grant applied whenever the file held no usable entry for that feature: after the file was removed, emptied, corrupted or made unreadable, and also after it was replaced by a well-formed file that leaves the feature out or holds a malformed entry for it. A later revoke on the admin page did not undo it. Now every call builds new objects, and such reads grant nothing. On a process whose defaults were not changed by an earlier admin write, old and new give the same answers for every file.
2. **Log wording for an unusable file.** One line, `[authorization] feature-access.json could not be used; falling back to the built-in defaults, which grant no feature access:`, followed by `SyntaxError: not valid JSON`, `TypeError: top level is not a JSON object` or the read error as one line of text. It replaces `Failed to read feature access config; using defaults:` followed by the raw error object, whose message could quote the file. An empty file no longer logs, and neither does one that holds only white space or a byte-order mark. A top level that is an array, a string, a number or a boolean now logs (it was silently treated as no grants).
3. **The bootstrap actions take no argument**, and the user context sends none. **The IDs of these two Server Actions change with it** (found in the second review, below): the first byte of an action ID records which arguments the function uses, so `getCurrentUserProfile` and `getUserAuthorization` each get a new ID and the other 78 keep theirs.

### What did not change

Every access decision. A harness loaded `main`'s module and the new one side by side, with the file system, the session and the profile lookup mocked identically, and compared every exported function over generated feature-access files (absent, empty, every combination of grants, unknown keys, malformed in 28 ways per entry, not JSON, wrong top level, unreadable), 38 kinds of user, 7 tool states and, after review, 12 states of the real tool files with the real tool-config modules reading them: 5,776,015 comparisons, no difference in any answer or in the number of reads. A second harness rendered `main`'s user context and the new one side by side over 41 scripted scenarios: same value served at every step, apart from the two actions' arguments (item 3) and the error text described under "After review". The only differences are the log lines above and, in the write-then-read sequences, the reads that `main` answered from defaults an earlier admin write had changed (item 1).

Totals on `main` (`3969eff`) and on the branch, same machine: lint and `tsc` exit 0 both times; tests 116 files / 2598 on `main`, 120 files / 2697 on the branch; build, `check:standalone` and the shared-file check pass.

### After review (same day, before any commit)

An adversarial review of the batch found no access-decision difference and asked for the following, all done:

- **Tests of the two shared modules that a deliberate break now fails.** No case pinned that a group id is matched exactly and as a number, so comparing ids as strings, or as substrings of a joined list, passed every test (the same gap was in `main`'s test). The shared authorization test now has that case for a declared and for a dynamic feature, and its fixture registry declares one feature with a group list of its own, which must be ignored: only a label and a description are read from a declaration or from the tool hook. The shared context test now covers a load whose result arrives after another user's, and an authorization action that returns nothing. 29 deliberate breaks of the two modules were run against the shared tests; each one fails at least one case.
- **`user-context.tsx` treats no authorization result as a failed load.** The context serves the action's result as returned, so `undefined` or `null` would have been served as a load that succeeded with no fields. It is a failed load, as it was on `main`; the error text is now fixed (`Failed to load user authorization`) where it used to be the JavaScript engine's own. Nothing reads that text, and the framework refuses such a response before it gets here.
- **`src/app-files.test.ts`**: `app.config.ts` may use `import type` (it is erased, so a value there can be checked against a type that lives elsewhere) and nothing else; `.mts` and `.cts` files are walked too; and `app.server.ts` may not import anything that leads back to a module that reads it.
- **`src/components/admin/actions.ts`**: a comment said `loadFeatureAccess()` returns a copy of a default config object that no longer exists. Comment only.

### Applied and re-checked (2026-12-29, before the PR)

- The branch holds the batch and nothing else: 19 changed paths before the docs step below (21 on the branch after it, with `README.md` and `.claude/rules/testing.md`), every shared and per-app file compared byte for byte with its source.
- On `main` (`3969eff`): `npm run test:run` 116 files / 2598 tests passed. On the branch: `npm run lint` and `npx tsc --noEmit` exit 0; `npm run test:run` 120 files / 2697 tests passed; `npm run build` (same route table), `npm run check:shells`, `npm run check:standalone` (101 lockfile nodes) and `node scripts/shared-manifest.mjs --check` (196 listed files match) exit 0.
- Both comparison harnesses were run again on the committed tree with the same results: 5,776,015 comparisons with no answer or read-count difference outside the write-then-read sequences, and 183 context comparisons whose differences are the actions' arguments (54), the fixed error text (4) and a served extra key no action returns (2).
- One fix in `docs/ideas.md`: the #214 entry is marked `✅ COMPLETED`, the form the issue sync reads, and sits with the completed entries. The issue closes when this PR reaches `main`.
- Docs updated with the change: CLAUDE.md ("Shared-file guard", "Feature Visibility & Access Control"), `.claude/rules/security.md` and `.claude/rules/testing.md` (new entries at the end of their sections), README.md (the two per-app files).
- For the next manifest regeneration, after the three PRs merge: the five family paths move from `pending` to `files`; `src/app-files.test.ts` and `src/services/userService.ttl.test.ts` are new shared files for `files`; `src/app.config.ts`, `src/app.config.test.ts`, `src/app.server.ts` and `src/app.server.test.ts` need `exempt` entries. Until then `--compare` reports those six as same-path files on no list. Once `src/app-files.test.ts` is listed, a new shared reader of `@/app.server` means editing its `SERVER_READERS` in all three repositories in one change.

### After the second review (2026-12-29, PR open)

Three independent checks of the open PR found no access-decision difference. What they found, and what was done about each:

- **`main` moved under the PR.** Batch 4 (#360) merged while the checks ran. Both branches append to this file, and both edit one paragraph of CLAUDE.md ("Shared-file guard"), so the PR no longer merged. `main` was merged into the branch with a merge commit (`ab96ee5`): both sections of this file kept, the CLAUDE.md paragraph merged by hand, no source file in conflict. `shared-manifest.json` lists 767 files now (196 when the PR was opened), and `--check` passes on them. The image to soak is the one built from the head after this merge.
- **Change 1 was described too narrowly.** After an admin write to a feature the file did not hold, `main` kept granting whenever the file had no usable entry for that feature, which includes a well-formed file that leaves the feature out, not only a removed, emptied, corrupted or unreadable one. Item 1 above and the PR say so now. "Same answers for every file" holds for a process whose defaults were not changed by an earlier write, which is what the comparison matrix measures.
- **The two bootstrap Server Actions get new IDs** (change 3). Nothing in the code changes for it; it is in item 3, the soak plan and the PR now. Rebuilt on the merged head with the made-up key the check used: `getCurrentUserProfile` and `getUserAuthorization` change in their first byte (`40…` to `00…`), 78 of 80 IDs are the same as on `main`.
- **Thirteen cases added to the shared tests.** Twelve are for eight deliberate breaks of the shared modules that passed every test before: the seven the review reported, which also pass `main`'s tests on `main`'s code, and one found while fixing them (a cache lifetime read from a per-app file). The thirteenth is the `app-files` case of the next item.
  - `src/contexts/user-context.test.tsx`, 25 → 31: a refresh in flight reads as loading and serves nothing; no load starts while the session is pending, even with a user in hand; a failed load's error is not served once the session changes to another user or goes away; a refresh with no session, or with no user GUID, calls no action.
  - `src/services/userService.ttl.test.ts`, 3 → 7: one cache entry per user, so a second user inside the window gets their own profile; and the lifetime is not configurable: it is the literal in the source, the file reads no environment variable and imports neither per-app file.
  - `src/lib/authorization.test.ts`, 93 → 95: `admin` stays super-admin only even when a registry, or the tool hook, declares it and the file grants it. This pins the check in `hasFeatureAccess` on its own; until now only the dropped file key was pinned.
  - `src/app-files.test.ts`, 14 → 15: see the next item.
- **A client import of `src/app.server.ts` now fails the build, in every app.** The importer list in `src/app-files.test.ts` was the only rule against it. Here the build happened to refuse such an import as well, because this app's tool-config modules read files; that is a property of what the file imports today, not a guard. The file now starts with `import "fs"`, which nothing uses: a client bundle cannot resolve it, so `next build` stops and names the component. The shared test requires the line. The `server-only` package would say the same thing more plainly, but it needs a dependency and an alias in the shared vitest config; it is left for a batch that may change those.
- **`userService.ttl.test.ts` says why it disables one lint rule** (it resets the private singleton between cases, as `userService.test.ts` does).
- **Soak plan.** Step 9 (the bootstrap POSTs on the wire) is a step now, not an option, and the plan says what a tab left open across the swap does. The three PRs now say the same thing about order: soak each app on its own image, merge the three together, then regenerate the manifest.

Re-checked on the merged tree with these changes (local Node 26; `main` is `10f01d1`, 116 files / 2643 tests): `npm run lint` and `npx tsc --noEmit` exit 0; `npm run test:run` 120 files / 2755 tests passed (2643 + 99 from the batch + 13 from this pass); `npm run build`, `npm run check:shells` (18 shells), `npm run check:standalone` (101 lockfile nodes) and `node scripts/shared-manifest.mjs --check` (767 listed files) exit 0. The client chunks were searched again after the build: no registry description, authorization log text or `getDynamicFeatures` in `.next/static`. 37 deliberate breaks of the shared modules (the 29 from the first review and 8 from this one) each fail at least one shared case. Both comparison harnesses were run again on this tree against the new `main`: the same comparison counts and the same difference groups as before the PR was opened, so no answer or read-count difference outside the ones listed above.

For the next manifest regeneration nothing changes: the same five paths move to `files`, the same two new shared tests are added, and the same four per-app paths need `exempt` entries.

### Soak plan

Soak, in the `:dev` slot, the image CI built for the PR's head commit. The `:dev` tag moves with every branch push, so first check that the running image's `org.opencontainers.image.revision` label is the PR's head commit. The container must keep reading the `data/feature-access.json` it read before the swap; do not edit that file by hand during the soak.

Two accounts: **A**, a super-admin (in a group named in `ADMIN_USER_GROUP_IDS`), and **B**, a non-admin in at least one group the file grants a feature to. Before the swap, note what B sees on the current build (home cards, sidebar entries). After the swap both sign in fresh: a cookie from before the restart still works for up to an hour, and it is not a fresh sign-in.

| # | Who | Do | Expect |
|---|---|---|---|
| 1 | A | Sign in, open the home page | Header name and avatar, user menu, sidebar and home cards as before: every feature, every enabled journey and compliance tool, and the admin entry (change 3: these come from the two bootstrap actions) |
| 2 | A | Open `/admin/permissions` | The four features, then the enabled journey tools, then the enabled compliance tools, each with the label, description and groups it had before the swap |
| 3 | A | On a feature B lacks, select one of B's groups and press Save. Use a feature that has never been granted, if there is one: it is the case the old read aliased (change 1). Reload the page | The button reads "Saved", and after the reload the group is still selected |
| 4 | B | Reload the home page, open that feature | Its card and sidebar entry are there, and the page loads |
| 5 | A | Unselect the group again, press Save, reload | The group is no longer selected |
| 6 | B | Reload the home page, then open the feature's URL | The card and sidebar entry are gone. `/summer-blast-volunteers` and a journey or compliance tool page redirect to `/`; the dashboard, contact lookup and manage-members pages have no page gate (as on `main`) and their actions refuse, so they show no data |
| 7 | B | Sign in fresh, look at the home page and sidebar | Exactly the cards and entries noted before the swap; no admin entry |
| 8 | B | Open a feature B has; then `/admin`, and `/summer-blast-volunteers` or a journey or compliance tool page B lacks | The first loads with its data; the others redirect to `/` |
| 9 | A or B | In the browser's developer tools, Network tab, on a full page load | The two bootstrap Server Action POSTs (request header `next-action`) answer 200 and carry the body `[]`; on the old build the body held the user's GUID. This is the only place change 3 is seen on the wire, so it is a step, not an option |
| 10 | A and B | Sign out | Each lands where sign-out landed before |

Container log, from the restart to the end of the soak:

- **Must not appear:** a line starting `[authorization] feature-access.json could not be used`. It means the file is being ignored and no non-admin has any feature: stop, roll back, then look at the file.
- **Must not appear:** `Failed to read feature access config; using defaults:`. It is the old wording, which this build cannot print, so the wrong image is running.
- **Nothing to look for when all is well:** a well-formed file logs nothing, and neither does an empty or missing one. Do not corrupt or empty the file to see the new line; the unit tests and the comparison harness cover it (change 2).

Not visible in a soak: that an admin write no longer changes the built-in defaults in memory (it shows only once the file stops holding a usable entry for that feature after a write, because it was removed, replaced or corrupted, which a soak must not arrange), and the fixed error text the user context holds when the authorization action returns nothing (no component reads it, and the action's type rules the case out). Both rest on the unit tests and the comparison harness; so does the new log line (change 2), which a healthy soak never prints.

**A tab left open across the swap** (and across the later production deploy). The two bootstrap actions have new IDs (change 3), and a page loaded from the old build still holds the old ones. Measured by the second review on a local build of this branch: a POST with either old ID is answered `409` with `x-nextjs-action-not-found: 1`, and the new IDs run the action. Such a tab only calls them again if its user context loads again without a page reload, which in this app is the unsaved-edits hold: the session ends within an hour of the restart, the tab waits under the warning, the user signs in again in another tab, and the held tab then reloads its profile and feature list with the old IDs. From the code, not seen in a browser: both calls fail, so that tab shows no sidebar entries or home cards and "Your profile couldn't be loaded" in the user menu; the edit can still be saved (every other action keeps its ID) and Sign out stays. A reload puts it right. One or two `409` answers to those two POSTs in the hour after a swap are therefore expected and are not a reason to roll back.

Unchanged here, so not a soak item for this app: the profile cache is still 2 minutes, so a user removed from a group in Ministry Platform loses the feature within 2 minutes, as today.

### Rollback

Redeploy the image that ran before the soak. There is nothing to migrate or undo: no environment variable, cookie or session setting, Ministry Platform data or file format changes. This build writes `data/feature-access.json` in the form the old build writes and reads, so grants saved during the soak stay in force after a rollback: undo the test grant (step 5) first, or afterwards on the admin page. Users sign in again as after any restart. A rollback changes the two bootstrap action IDs back, so the note on tabs left open applies in that direction too.
