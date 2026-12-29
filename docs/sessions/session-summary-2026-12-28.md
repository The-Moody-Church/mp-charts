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

## Stage 1 soak 1: authorization settlement — PR OPEN (#361), NOT merged

Branch `feat/stage1-authorization-settlement`, PR #361. **Open, NOT merged, not deployed: it waits for the owner and a sign-in soak on `:dev`.** It is the first Stage 1 batch that changes behaviour. The same batch is a PR in the other two repositories, and the three merge together after the soak.

### What changed

Five files now have one set of bytes meant for all three apps: `src/lib/authorization.ts`, `src/lib/authorization.test.ts`, `src/contexts/user-context.tsx`, `src/contexts/user-context.test.tsx`, `src/services/userService.ts`.

What is this app's own moved out of them into two per-app files, at the same path in every app:

- `src/app.server.ts` (server-only): `FEATURES`, the four declared features with their labels and descriptions, in the order they had; the `DynamicFeature` type; `getDynamicFeatures()`, which returns the enabled journey tools and then the enabled compliance tools.
- `src/app.config.ts` (client-safe plain data): `EMPTY_USER_AUTHORIZATION_EXTRAS`, the empty `journeyTools` and `complianceTools` the user context serves before a load.

`src/lib/authorization.ts` reads the registry and holds every decision. `Feature` is `keyof typeof FEATURES | "admin" | DynamicFeature`, so it is the same literal union as before and a misspelt feature name still fails `tsc`. `src/contexts/user-context.tsx` takes its field types from `getUserAuthorization()`, so `journeyTools` and `complianceTools` keep their exact types with no cast.

New tests: `src/app.config.test.ts` and `src/app.server.test.ts` (per-app: this app's exact keys, values, order and tool hook, and the journey and compliance cases that used to sit in the authorization test), `src/app-files.test.ts` (shared: `app.config.ts` loads no other module; only the listed shared server modules import `app.server.ts`, and it imports nothing that leads back to them) and `src/services/userService.ttl.test.ts` (shared: the profile cache is 2 minutes and does not slide). `shared-manifest.json` is untouched; the new paths are added when it is regenerated after the batch.

Outside the family: `src/components/shared-actions/user.ts` drops the ignored `_requestedId` parameter from both actions (#214) and `user.test.ts` keeps the foreign-GUID case by calling the action the way a hostile client could.

### Behaviour changes in this app

1. **The read path never hands out its defaults.** `loadFeatureAccess()` used to start from a shallow copy of a module-level default config, so the entry of a feature the file did not hold was the default object itself. `updateFeatureAccess` assigns into the loaded config, so the first grant to such a feature also changed the default in memory: the grant kept applying after the file was removed, emptied or made unreadable, until the process restarted. Now every call builds new objects.
2. **Log wording for an unusable file.** One line, `[authorization] feature-access.json could not be used; falling back to the built-in defaults, which grant no feature access:`, followed by `SyntaxError: not valid JSON`, `TypeError: top level is not a JSON object` or the read error as one line of text. It replaces `Failed to read feature access config; using defaults:` followed by the raw error object, whose message could quote the file. An empty file no longer logs, and neither does one that holds only white space or a byte-order mark. A top level that is an array, a string, a number or a boolean now logs (it was silently treated as no grants).
3. **The bootstrap actions take no argument**, and the user context sends none.

### What did not change

Every access decision. A harness loaded `main`'s module and the new one side by side, with the file system, the session and the profile lookup mocked identically, and compared every exported function over generated feature-access files (absent, empty, every combination of grants, unknown keys, malformed in 28 ways per entry, not JSON, wrong top level, unreadable), 38 kinds of user, 7 tool states and, after review, 12 states of the real tool files with the real tool-config modules reading them: 5,776,015 comparisons, no difference in any answer or in the number of reads. A second harness rendered `main`'s user context and the new one side by side over 41 scripted scenarios: same value served at every step, apart from the two actions' arguments (item 3) and the error text described under "After review". The only differences are the log lines above and, in the write-then-read sequences, the reads taken from the defaults after an admin write (item 1).

Totals on `main` (`3969eff`) and on the branch, same machine: lint and `tsc` exit 0 both times; tests 116 files / 2598 on `main`, 120 files / 2697 on the branch; build, `check:standalone` and the shared-file check pass.

### After review (same day, before any commit)

An adversarial review of the batch found no access-decision difference and asked for the following, all done:

- **Tests of the two shared modules that a deliberate break now fails.** No case pinned that a group id is matched exactly and as a number, so comparing ids as strings, or as substrings of a joined list, passed every test (the same gap was in `main`'s test). The shared authorization test now has that case for a declared and for a dynamic feature, and its fixture registry declares one feature with a group list of its own, which must be ignored: only a label and a description are read from a declaration or from the tool hook. The shared context test now covers a load whose result arrives after another user's, and an authorization action that returns nothing. 29 deliberate breaks of the two modules were run against the shared tests; each one fails at least one case.
- **`user-context.tsx` treats no authorization result as a failed load.** The context serves the action's result as returned, so `undefined` or `null` would have been served as a load that succeeded with no fields. It is a failed load, as it was on `main`; the error text is now fixed (`Failed to load user authorization`) where it used to be the JavaScript engine's own. Nothing reads that text, and the framework refuses such a response before it gets here.
- **`src/app-files.test.ts`**: `app.config.ts` may use `import type` (it is erased, so a value there can be checked against a type that lives elsewhere) and nothing else; `.mts` and `.cts` files are walked too; and `app.server.ts` may not import anything that leads back to a module that reads it.
- **`src/components/admin/actions.ts`**: a comment said `loadFeatureAccess()` returns a copy of a default config object that no longer exists. Comment only.

### Applied and re-checked (2026-12-29, before the PR)

- The branch holds the batch and nothing else: 19 changed paths, every shared and per-app file compared byte for byte with its source.
- On `main` (`3969eff`): `npm run test:run` 116 files / 2598 tests passed. On the branch: `npm run lint` and `npx tsc --noEmit` exit 0; `npm run test:run` 120 files / 2697 tests passed; `npm run build` (same route table), `npm run check:shells`, `npm run check:standalone` (101 lockfile nodes) and `node scripts/shared-manifest.mjs --check` (196 listed files match) exit 0.
- Both comparison harnesses were run again on the committed tree with the same results: 5,776,015 comparisons with no answer or read-count difference outside the write-then-read sequences, and 183 context comparisons whose differences are the actions' arguments (54), the fixed error text (4) and a served extra key no action returns (2).
- One fix in `docs/ideas.md`: the #214 entry is marked `✅ COMPLETED`, the form the issue sync reads, and sits with the completed entries. The issue closes when this PR reaches `main`.
- Docs updated with the change: CLAUDE.md ("Shared-file guard", "Feature Visibility & Access Control"), `.claude/rules/security.md` and `.claude/rules/testing.md` (new entries at the end of their sections), README.md (the two per-app files).
- For the next manifest regeneration, after the three PRs merge: the five family paths move from `pending` to `files`; `src/app-files.test.ts` and `src/services/userService.ttl.test.ts` are new shared files for `files`; `src/app.config.ts`, `src/app.config.test.ts`, `src/app.server.ts` and `src/app.server.test.ts` need `exempt` entries. Until then `--compare` reports those six as same-path files on no list. Once `src/app-files.test.ts` is listed, a new shared reader of `@/app.server` means editing its `SERVER_READERS` in all three repositories in one change.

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
| 9 | A or B | Optional, in the browser's developer tools, Network tab, on a full page load | The two bootstrap Server Action POSTs (request header `next-action`) carry the body `[]`; on the old build the body held the user's GUID (change 3) |
| 10 | A and B | Sign out | Each lands where sign-out landed before |

Container log, from the restart to the end of the soak:

- **Must not appear:** a line starting `[authorization] feature-access.json could not be used`. It means the file is being ignored and no non-admin has any feature: stop, roll back, then look at the file.
- **Must not appear:** `Failed to read feature access config; using defaults:`. It is the old wording, which this build cannot print, so the wrong image is running.
- **Nothing to look for when all is well:** a well-formed file logs nothing, and neither does an empty or missing one. Do not corrupt or empty the file to see the new line; the unit tests and the comparison harness cover it (change 2).

Not visible in a soak: that an admin write no longer changes the built-in defaults in memory (it shows only once the file is removed after a write, which a soak must not do), and the fixed error text the user context holds when the authorization action returns nothing (no component reads it, and the action's type rules the case out).

Unchanged here, so not a soak item for this app: the profile cache is still 2 minutes, so a user removed from a group in Ministry Platform loses the feature within 2 minutes, as today.

### Rollback

Redeploy the image that ran before the soak. There is nothing to migrate or undo: no environment variable, cookie or session setting, Ministry Platform data or file format changes. This build writes `data/feature-access.json` in the form the old build writes and reads, so grants saved during the soak stay in force after a rollback: undo the test grant (step 5) first, or afterwards on the admin page. Users sign in again as after any restart.
