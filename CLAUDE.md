# CLAUDE.md - MPNext Development Guide

This guide provides essential information for AI assistants (like Claude) working on the MPNext project. Detailed rules are in `.claude/rules/` — this file is the quick-reference overview.

## Rules (detailed docs)

| Rule file | What it covers |
|-----------|---------------|
| [`.claude/rules/git-workflow.md`](.claude/rules/git-workflow.md) | PR creation (`--repo` flag!), branching, merge strategy, pre-PR security review, pre-PR documentation update, upstream sync, `.env.example` sync |
| [`.claude/rules/security.md`](.claude/rules/security.md) | Filter injection (`sanitizeIds`/`sanitizeFilterValue`/`sanitizeGuid`), file uploads, redirects, PII logging, auth, rate limiting, CI security lint |
| [`.claude/rules/caching.md`](.claude/rules/caching.md) | Custom cache handler, service-layer cache, `'use cache'` directive, cache warming, Suspense/PPR patterns |
| [`.claude/rules/context-management.md`](.claude/rules/context-management.md) | Session summaries, status.md, pre-commit checklist, ideas.md sync |
| [`.claude/rules/ui-standards.md`](.claude/rules/ui-standards.md) | Chart formatting, mobile/responsive, contact action links, admin tool editor patterns |
| [`.claude/rules/testing.md`](.claude/rules/testing.md) | When to write tests, test file conventions, mocking patterns, coverage expectations |

**Read the relevant rule file before working in that area.** The pre-commit checklist is in `context-management.md` — run it before every commit.

## Node Runtime

**Node 24 LTS** ("Krypton", security-supported through 2028-04-30). The version is declared in
exactly **three** places, and they must move together:

- **`.nvmrc`** (`24`) — read by CI via `node-version-file` in `docker-build-push.yml`, and by any local
  version manager
- **`node-version: 24` in `.github/workflows/audit-nightly.yml`** — a literal since Stage 1 batch 3
  (2026-12-28): that workflow is the same bytes in all three repos of the shared-file guard, and it cannot
  read a file that not every one of them has
- **the four `FROM node:24.x.y-alpine` lines** — `Dockerfile` (deps/builder/runner) + `Dockerfile.dev`.
  Pinned to a Node patch release (`node:24.24.0-alpine`), not the floating `node:24-alpine`, since
  2026-11-09 (#217): the floating tag left the shipped Node patch level to whatever Docker Hub served at
  build time, and gave Dependabot nothing to propose. Dependabot's `docker` updates now open a PR for each
  Node 24 patch release (about two a month). Not digest-pinned on purpose: the runner stage's
  `apk upgrade` patches Alpine on every build anyway, and a digest would add a PR per Alpine rebuild.
  `scripts/node-base-image.test.ts` checks the four lines agree, stay pinned, and match the major in `.nvmrc`
  and in every literal `node-version` of a workflow

`engines.node` in `package.json` is a **floor** (`>=24.0.0`), not a pin — local dev may legitimately
run newer. The precise guardrail is `@types/node`, deliberately held to the **same major as the
container** (`^24`): a newer-Node-only API then fails `tsc` instead of surfacing at runtime on TMC1.

Node 24 leaves *active* LTS on 2026-10-20 (Node 26 takes over) but stays security-supported to
2028-04-30. **When bumping the major**, change all of these in one commit: `.nvmrc`, the literal
`node-version` in `audit-nightly.yml` (a shared file: the same change in all three repos, see "Shared-file guard"), the four `FROM`
tags (to that major's newest `X.Y.Z-alpine`), `@types/node`, `engines.node`, and `REQUIRED_NODE_VERSION` in `scripts/setup.ts`.

Note the runner stage runs `npm uninstall -g npm`, so **the production image ships no npm** — the
npm version that matters is CI's (whatever Node 24 bundles: 11.21.3 as of 24.24.0), which runs the npm audit
deploy gate (`node scripts/audit-gate.mjs`: any HIGH/CRITICAL fails except advisories in
`scripts/audit-allowlist.json` — see `.claude/rules/security.md`, "npm audit gate and its allow-list").
The allow-list is empty since 2026-11-18: GitHub withdrew the picomatch advisory (GHSA-fc5q-39xc-vjpf) that
needed the one entry. The gate keeps its `production_via_optional_peer` support (an entry may be proven to reach
`npm audit --omit=dev` only through an optional peer such as better-auth 1.7's vitest), and
`npm run check:standalone` (`scripts/check-standalone.mjs`, after the build in CI `verify` and in the Dockerfile)
still fails if the server build ships any npm file outside the production graph without optional peers.

## Shared-file guard

mp-charts, mp-senior-care and event-manager carry copies of one stack and are being converged so that every shared
file is byte-identical in all three, ahead of a move into one repository. `shared-manifest.json` pins the sha256 of
each shared path (raw bytes: a CRLF or a trailing newline is a difference). `scripts/shared-manifest-lib.test.ts` runs
in `npm run test:run`, so in CI's `verify` job before any image build, and fails when a listed file here is missing or
has other bytes. **mp-charts is the source**: the manifest is generated here and the siblings commit the same file.
Rule and reasons: the header of `scripts/shared-manifest-lib.mjs`.

- **A listed file changes in all three repos or not at all.** Commit the same change in all three (branches are
  fine), run `--write` here against those checkouts, commit the manifest, and copy it to the siblings. `--write` needs
  clean trees, so the commit that changes the file comes first and fails `verify` on its own (its hash is stale); the
  manifest commit after it turns the branch green. That one red run is expected. **A hash is never edited by hand.**
  `node scripts/shared-manifest.mjs --check` is what the test does.
- **Dependabot rewrites listed files**: `Dockerfile.dev` (the Node patch tag) and
  `.github/workflows/sync-issues-to-ideas.yml` (action versions) today, and `Dockerfile` and
  `.github/workflows/audit-nightly.yml` once they converge. Such a bot PR fails `verify` in each repo, and that is the
  guard working: the bump goes into all three together, as Node patch bumps already do. Take the same bump in all
  three (one hand-made branch each, or a commit on each bot branch), run `--write` here with the three clones on those
  commits, push the manifest commit to the mp-charts branch and copy the manifest onto the two sibling branches. A bot
  cannot run `--write`; do not waive a bot bump and do not edit the hash to get it green.
- **What CI here cannot see.** The test needs no sibling clone, so it cannot tell a regenerated manifest from a
  hand-edited one. It has a floor: an empty `files` fails, and so does a `files` without one of the `REQUIRED_LISTED`
  paths (in the lib), so a bad conflict resolution cannot turn the guard off. Past that floor, a `files` line that was
  removed or rehashed by hand passes CI here. So: **a diff to `files` or `source` must be the output of `--write`, and
  `--compare` runs before merging any PR that touches `shared-manifest.json` or a listed file**, and before each
  convergence merge.
- **`--compare <mp-senior-care clone> <event-manager clone>`** (read-only) reports (a) listed paths that differ or are
  missing in a clone, or whose file mode differs (the hash covers bytes only), (b) same-path tracked files in two or
  more clones that are on no list, (c) a sibling whose own manifest differs from this one, or that has the manifest
  without the guard's three files (its CI then checks nothing), (w) waivers that are expired or dated too far ahead,
  and (v) the waivers in force. **Exit 1 means drift. Exit 3 means no drift, and the only findings are same-path files
  that the siblings have and mp-charts does not**: they cannot be named in this public repo, so until they have a list
  of their own, 3 is the normal result and a wrapper gates on 1. Its first line says which commit and branch each
  clone is on and how far it is from its upstream as last fetched; a detached or behind clone is noted, and judged as
  checked out.
- **`--write <mp-senior-care clone> <event-manager clone>`** regenerates `files` and `source` (the commit of each
  clone it hashed). Only tracked files are read, from the working tree. It refuses outside mp-charts; on a tree with
  uncommitted changes to tracked files (a hand-edited manifest included: commit it first) or with skip-worktree or
  assume-unchanged files; when a listed path has drifted or become a symlink (it never drops a listed path on its
  own); and when `shared-manifest.json` is itself a symlink.
- **`exempt` and `pending`** are edited by hand, and every entry needs a reason. `exempt` is for files that are
  per-app by design or generated. `pending` is for same-path files that still differ; its reason starts with the
  family that will converge it (`comments`, `tests`, `tooling`, `authorization`, `services and shell`,
  `auth and proxy`), and a test file belongs to the family of the code it tests unless that code is shared or differs
  only in comments. Neither is hash-checked. A pending path named without a wildcard is listed by the next `--write`
  once it is identical in all three. The generated `models/` directory was one pending glob until Stage 1 batch 4
  (2026-12-29); its files are now listed like any other, because the generator writes a timestamp and the three only
  match by copying one snapshot. A path that is listed and also matches an exempt or pending
  entry fails the test, so **to move a listed path to `pending` or `exempt`, add the entry and delete the path's
  `files` line in the same commit**; `--write` must then say "already up to date".
- **Hotfix in one repo**: add `{ path, sha256, reason, pr, expires }` to that repo's `shared-drift.json` (normally
  `[]`). The file passes while its bytes hash to the waiver's value. `expires` is a UTC date at most 14 days ahead. An
  expired waiver, or one dated further ahead than that, is a warning in the test output and a finding in `--compare`,
  never a test failure: a date must not block an urgent deploy. To close it, port the change to the other two, run
  `--write`, and delete the waiver.
- **The guard hashes the working tree, so it needs the committed bytes on disk.** None of the three repos has a
  `.gitattributes`; a checkout with `core.autocrlf=true` (the Git for Windows default) turns LF into CRLF and fails
  every text file, and the error says so. Check out with `core.autocrlf` off.
- **This repo is public and the siblings are private.** The manifest may name only paths that exist in mp-charts: in
  mp-charts the test fails on an exempt or pending entry that matches no tracked file here. **What may come here from
  the siblings** (owner's decision, 2026-12-28): code, tests and comments for a file that all three repos share,
  because converging a shared file means taking the best version of it, whichever repo wrote it. **What may not**,
  in a tracked file, a commit message or a PR: a path that only the siblings have, a hostname, IP address, server
  path or registry detail, a person's name or data, or an account of something that happened in a sibling app.
  Fixtures in a shared test use made-up data. `--compare` prints sibling-only paths to the terminal only.
- **What is one app's own goes in a per-app data file, never in the shared file** (Stage 1 batch 3, 2026-12-28; two
  more with the authorization family). Four exist, at the same path in all three repos, each with that app's own
  content:
  - **`tooling.app.json`** (repo root), read by `eslint.config.mjs` and `vitest.config.ts`: whether a leading `_`
    marks an unused name (`eslint.underscoreMarksUnused`), extra files that may call `console.info`
    (`eslint.infoLogFiles`, whole `src/` files, no wildcards), and the coverage floors
    (`vitest.coverageThresholds`, or `null`). Every key is required: a missing one fails the tool that reads it (lint;
    vitest and `tsc`).
  - **`src/__tests__/per-app-test-data.ts`**, read by shared tests: `SESSION_GUARD_IGNORE_MARKS` (for
    `src/lib/session-guard-ignore-marks.test.ts`) and `ROOT_BUILD_ONLY_EXTRA` (for
    `src/test-only-imports.test.ts`). It is test-only: runtime code may not import it, and it must not spell out the
    ignore attribute's name. A later family's per-app test values are added here as exports, not in a new file.
  - **`src/app.server.ts`**, SERVER-ONLY, read by `src/lib/authorization.ts`: `FEATURES`, the feature registry (key,
    label, description, in display order, declared `as const satisfies FeatureRegistry`), the `DynamicFeature` type
    and `getDynamicFeatures()` (here: the enabled journey and compliance tools). **A new gated feature is one entry
    in `FEATURES`**; the `Feature` union is derived from its keys, so a misspelt feature name at any call site still
    fails `tsc`. A feature has no default groups (grants come only from `data/feature-access.json`), and `admin` is
    not declared there. The labels and descriptions say what each role may do, so nothing but the shared server
    modules listed in `src/app-files.test.ts` may import this file. Its first import is `import "fs"`, which nothing
    uses: a client bundle cannot resolve it, so `next build` itself refuses a client component that imports the
    file (the same test requires the line; do not tidy it away). **Keep its own imports light**: whatever it
    imports is loaded by `authorization.ts` and by everything that imports that, and it must never lead back to
    `authorization.ts` (a load-time cycle; the same test fails on one). A later export that needs a service is a
    function that imports the service when it is called.
  - **`src/app.config.ts`**, CLIENT-SAFE plain data, read by `src/contexts/user-context.tsx`:
    `EMPTY_USER_AUTHORIZATION_EXTRAS`, the empty value of each field `getUserAuthorization()` returns beyond
    `accessibleFeatures` and `isSuperAdmin` (here `journeyTools` and `complianceTools`). The context takes the field
    types from that action, so `useUser()` consumers keep exact types with no cast. It ships in client chunks:
    no imports except `import type` (erased, so a value there can be checked against a type that lives elsewhere),
    no environment reads, no JSX, and never the feature registry.

  A key is added to `app.config.ts` or `app.server.ts` only when a shared file reads it. `src/app.config.test.ts`
  and `src/app.server.test.ts` (per-app) pin this app's exact keys and values; `src/app-files.test.ts` (shared)
  pins the rules both files obey in every app. Nothing security-relevant becomes data: the profile cache TTL, the
  rate-limit tiers, the auth settings, the proxy matcher, the stored-procedure allowlists and the handling of
  `ADMIN_USER_GROUP_IDS` stay code.

  To change a value, edit this repo's per-app file only. To change a rule, a test or what a key means, change the
  shared file in all three. All four are per-app by design. `tooling.app.json` and
  `src/__tests__/per-app-test-data.ts` have `exempt` entries in the manifest. The two from the authorization family,
  their two tests and the new shared tests are on no manifest list yet: their entries are added when the manifest is
  regenerated after that batch, and until then `--compare` reports them as same-path files on no list. This copy of
  each is public like everything else here.

## Architecture

- **Auth**: Better Auth (`better-auth@~1.7`, range `>=1.7.18 <1.8.0`) with Ministry Platform OAuth via the `genericOAuth` plugin (`src/lib/auth.ts`), which 1.7 registers as a first-class social provider. Sign-in is `authClient.signIn.social({ provider: MP_PROVIDER_ID })`; the callback is `/api/auth/callback/ministryplatform` — **our providerId has no hyphen**, upstream MPNext's `ministry-platform` is not ours. The sign-in OIDC client is **`TM.Widgets`** (`OIDC_CLIENT_ID`); `MPNext` (`MINISTRY_PLATFORM_CLIENT_ID`) is only the server-to-server data client
  - **Load-bearing 1.7 settings — each pinned by `src/lib/auth.test.ts` (and end to end by `src/app/api/auth/[...all]/route.flow.test.ts`), do not "tidy" them away**: `pkce: false` (1.7 **defaults PKCE on**; TM.Widgets rejects it at token exchange, breaking every app); **no `discoveryUrl`** — explicit `authorizationUrl`/`tokenUrl`/`userInfoUrl` instead, because 1.7 fetches discovery once, when the auth module is first evaluated — under `next start` or the standalone `server.js` that is the first request that loads it, not container start — with no timeout, retry or re-fetch, so one MP hiccup at that moment disables sign-in until restart; `getMpUserInfo` returns `sub` **and** `id` plus an explicit `accountSubject` (1.7 derives the account key from the raw profile's `sub`; tsc cannot catch its absence); `disableIdTokenNonceBinding: true` (MP never echoes the nonce — inert without discovery, kept as a guard); `disableProviderLogout: true` (sign-out stays hand-built via `id-token-store.ts`)
  - **`/sign-in/social` carries a direct ID-token sign-in branch in 1.7** that we never use. It is refused three ways: the route body filter (`allowedSignInSocialKeys`, with Content-Type pinned to exactly `application/json` so better-auth cannot parse the body differently — an anchored match, not `trim()`, which would also strip U+00A0), a `hooks.before` guard in `auth.ts` (also covers in-process `auth.api.signInSocial`), and an id_token/userinfo `sub` cross-check in `getUserInfo`. The same filter caps the body at **4096 bytes** (declared Content-Length and bytes actually read) and `callbackURL` at **2048 characters** — an unbounded relative `callbackURL` was copied into the OAuth state cookie and came back ~2x its size. The 2048 is `MAX_CALLBACK_URL_LENGTH` (`src/lib/auth-callback-url.ts`). The sign-in page's own limit sits below that server cap: `getSafeCallbackUrl` sends `/` for a callback over `MAX_SIGN_IN_CALLBACK_URL_LENGTH` (**1536**), so an overlong deep link still signs in (landing on home). It must stay at or below 1754, not merely under 2048 — the `oauth_state` cookie value is about 556 + 2 × length bytes, and past 4096 bytes with the `__Secure-` name the browser silently drops it and the MP callback ends on `/auth-error?error=state_mismatch` (`route.test.ts` measures the real cookie). The cap is also the first read of the body: **`src/proxy.ts` does not match `/api/auth`** (since 2026-11-09). On a matched path Next copies the body, up to its 10 MB `proxyClientMaxBodySize`, and waits for the whole body to end before anything answers, even when the proxy has already returned. Before this change that applied to every anonymous auth request, ahead of the filter and the rate limiter. A measured 9 MB body now gets its 404 in under 40 ms. The proxy did nothing on `/api` anyway (a public early return, and a CSP nonce is meaningless on JSON and redirects); `src/proxy.test.ts` pins the exclusion against the real `config` through Next's own matcher. **Do not add `/api/auth` back to the matcher.** **Server Action requests skip the proxy too** (a `missing` `next-action` header condition, since 2026-11-09, #252): matched, an action got only the proxy's 10 MB copy, so every upload over 10 MB failed with "Unexpected end of form" despite the 20 MB limits; unmatched, it reads up to `serverActions.bodySizeLimit` (20 MB). Every action calls `requireSession()` itself, so the proxy's presence-only cookie check guarded nothing there. Page paths still get the 10 MB copy, accepted 2026-11-18 (#297): skipping the proxy for bodied requests only moves the cost to Next's no-JS form-action decode (up to 20 MB, measured), and the 20 MB action path accepted under #252 is the larger exposure anyway.
  - **One `auth` instance per process** — `auth = sharedInstance(Symbol.for("tmc.auth"), createAuth)` caches it on `globalThis`. Next loads `auth.ts` once per bundle layer (route handler vs server components/actions); with a copy each, sign-out deleted the session from the wrong in-memory store and a copied `session_token` survived until restart. Pinned by `src/lib/auth.shared-instance.test.ts`. **Auth option edits need a `next dev` restart** — hot reload keeps the old instance on `globalThis`
  - **Session lifetime — `expiresIn` 12h, `disableSessionRefresh: true`, `cookieCache` { 1h, `jwe`, `refreshCache: false` }**, exported as `SESSION_EXPIRES_IN_SECONDS` / `SESSION_COOKIE_CACHE_MAX_AGE_SECONDS`. **`jwe` since batch 7** (audit N16, upstream f2af96d): `session_data` is encrypted (`dir` + `A256CBC-HS512`, keyed from `BETTER_AUTH_SECRET`), not a readable signed JWT that carried the real MP email, name, userGuid, IP, user agent and session token in base64. A strategy change makes every existing `session_data` undecodable, so that deploy (and a rollback across it) signs everyone out once, at their next request, silently while their MP session is alive. **`customSession` withholds `token`, `ipAddress` and `userAgent`** (`WITHHELD_SESSION_FIELDS` / `withholdSessionFields`) from `/get-session` on every path and from in-process `auth.api.getSession`; nothing in `src/` reads them, and the unused `firstName`/`lastName` split is gone. `refreshCache: false` MUST stay explicit: with no database better-auth merges `true` under our config and re-signs `session_data` from the cookie alone. Effect: nothing outlives sign-in + 12h; a cookie pair with no live row (copied before sign-out, or from before a restart) dies within 1h; users go back through sign-in at least every 12h, and within 1h of every deploy or restart (a silent redirect while their MP session is alive). Pinned by `src/lib/auth.session-lifetime.test.ts`
  - **The user's MP tokens are not kept**: `account.storeAccountCookie: false` (no `account_data` cookie) and `databaseHooks.account` strip access/refresh tokens + expiries before the row is stored. The **idToken is kept** — sign-out's account-row fallback sends it. Nothing uses the user's MP token after sign-in; all MP data access is the client-credentials account
  - **User Fields**: `additionalFields` on user model (exported as `userAdditionalFields`): `userGuid` (required), `mpUserId`, `mpContactId`, `mpEmail` — populated server-side at login via `getUserInfo`/`mapProfileToUser`
    - **MANDATORY `input: true`**: All four fields MUST keep `input: true`. Since better-auth 1.6 (unchanged in 1.7), `parseAdditionalUserInputFromProviderProfile` strips any additional field declared `input: false` before the user record is created — silently dropping our server-populated fields (breaks avatar/user menu, `getUserGuid()`, and `$userId` audit attribution). Guarded by `src/lib/auth.test.ts`. Do NOT flip these back to `input: false`.
  - **Session recovery**: If a session somehow lacks `userGuid`, `AuthWrapper` redirects to `/session-error` (a minimal recovery page with a sign-out button that lives outside the `(web)` route group so it can't redirect-loop) instead of rendering a dead app with no sign-out control.
  - **Sign-out is always available** (batch 6, upstream f3cb739 adapted): once `UserProvider` stops loading, the header mounts `UserMenu` whether or not a profile arrived (no dp_Users row, or MP failing); without one its label reads "Your profile couldn't be loaded" and Sign out stays. The `(web)` error boundary also offers Sign out (`handleSignOut`). The root boundary does not: it covers only `/signin`, `/auth-error` and `/session-error`
  - **SessionGuard** (`src/components/layout/session-guard.tsx`, batch 6, upstream 02731d4 adapted): wraps the `(web)` shell inside `Providers`. It acts only when `authClient.useSession()` goes from a seen session to a settled null (`data: null`, not pending, not refetching, **no error**); better-auth 1.7.18 reports an ended session as 200 `null`, keeps `data` through a refetch or a network failure, and sets `error` on a 401 (citations in the component). With nothing unsaved it `location.replace`s to `/signin?callbackUrl=<path+search>` and stops rendering the page, so the silent re-sign-in through `/signin` stays the behaviour at the 12h cap and after a deploy (the owner kept it over upstream's `/signed-out` page). **With unsaved edits it warns and waits** (owner's decision): the page stays, dimmed under a **Radix `AlertDialog` that is always open while holding**, with "Sign in again in a new tab" (`window.open('/signin?callbackUrl=%2F', '_blank', 'noopener')`), "check again" (`refetch()`) and "Discard changes and sign in"; when the session comes back (the tab's visibility refetch) the warning clears, focus returns to the field, and the edits can be saved. It is an AlertDialog because the edit is usually inside a modal Radix Dialog (the contact-log note, the detail modals): as the newest dismissable layer it gets pointer events and focus above that Dialog, and the Dialog underneath is **not** dismissed (react-dismissable-layer citations in the component; `session-guard.test.tsx` opens a real Dialog to pin it). Escape is prevented and focus goes to the warning's **title, never a button** (someone mid-sentence must not press "Discard"). **The hold is re-checked** every 2 s and on every refetch that settles null again; once nothing unsaved is left it leaves for `/signin` like the no-edits case. **A live session for a different user** (MP `userGuid`; better-auth's `user.id` changes on every sign-in after a restart, so it is only a fallback) **reloads the page** instead of keeping the previous user's page or edits, after a hold or not. **Re-checking a visible tab:** the client polls `/get-session` every 300 s (`sessionOptions.refetchInterval` in `src/lib/auth-client.ts`; better-auth polls only while it holds a session and is online, hidden tabs included), and the guard sets a timer for the session's `expiresAt` + 5 s that calls `refetch()`, so the 12h cap ends a visible page on time. **What a refetch can see:** `/get-session` answers from the 1h `session_data` cookie cache (`refreshCache: false`), so a sign-out in this browser (cookies deleted) and the 12h cap show promptly, but a **container restart shows only once that cache lapses, within 1h**, not at the next poll. **Hidden tabs remove the page but start sign-in only when shown**: on "leave" the children stop rendering in every tab, while `location.replace` waits for the first `visibilitychange` to visible (tabs ending together would otherwise race one `oauth_state` cookie; two windows both on screen still can, and an unattended tab would park an OAuth flow for the next person at a shared PC). Unsaved = a text field the user typed into that is still on the page and not blank (`@/lib/unsaved-changes`, one capture-phase `input` listener), or a component calling `useUnsavedChanges(true)`. **Checkbox-, select- and file-only edits are protected only where a form declares `useUnsavedChanges`**, and so is typed text that comes back in a **new** field (a remount pre-filled from state is not a field the user typed into). Five declare today. Three for text that leaves the page, or returns untracked, while still unsaved: `QuickActionsPanel` (`expanded && availableItems.length > 0 && notes.trim() !== ""`: choosing "Select...", or a compliance form item, unmounts the notes textarea) and both detail modals' pause reason (`open && showPauseConfirm && pauseNotes.trim() !== ""`: Cancel then "Pause Process" brings the reason back pre-filled in a new textarea, and in compliance confirming "Remove from Tracking Group" hides it). Two for a whole form: the **journey and compliance tool editors** (`loadedEditState !== null && editState(…) !== loadedEditState`), because "Refresh from MP", and in compliance every group-role toggle, swap a picker for a loading line and back, so a typed label returns in an untracked input, and their checkbox, select and reorder edits are not typed at all. `editState` is every field the save sends plus the pickers' `milestoneEditState` / `requirementEditState` (order-insensitive: a refresh rebuilds the lists in MP's order); the baseline is taken when the reference-data load ends (after the journey editor's milestone reconcile), so an untouched editor holds nothing, also across a refresh, and an undone edit stops holding. A declaration must end with the edit (cleared on save, cancel and close; the detail modals stay mounted while closed, hence `open`; the editors end when the admin page unmounts them on Cancel or a successful save), or one edit keeps member data on screen indefinitely; `src/lib/session-guard-unsaved-wiring.test.ts` pins each call, its condition and its place before the early return, and fails on a new one until listed. Every other typed form unmounts or clears its fields after a successful save (milestone edit, contact-log dialogs, transition dialog, quick action), and a failed journey/compliance pause keeps its reason step open (2026-11-20 audit). Permissions' checkbox edits still hold nothing. **Mark live search boxes `data-session-guard-ignore`** so a typed search never holds member data on screen; `src/lib/session-guard-ignore-marks.test.ts` pins the count per file (the list is `SESSION_GUARD_IGNORE_MARKS` in `src/__tests__/per-app-test-data.ts`: a new marked file is added there, not in the test), and `src/app/(web)/layout-session-guard.test.ts` pins where the guard sits in the layout. No sign-out broadcast to other tabs: our sign-out is a server action that redirects off-origin (no reliable moment to post), and waking every tab at once would start parallel OAuth flows that share one `oauth_state` cookie (`state_mismatch`); a background tab removes its page at its next poll or expiry, and goes to `/signin` when it is next shown
  - **Sign-in loop cap** (`src/lib/sign-in-loop.ts`, batch 6, upstream 595ecab adapted): `/signin` records each automatic navigation (the OAuth start and the already-signed-in bounce) in sessionStorage; the third within 2 minutes is refused and the page shows a stop state linking to `/auth-error?error=sign_in_loop`, plus a "Try again" button that clears the cap. Storage that throws allows (fails open). SessionGuard clears the counter whenever it sees a live session. **It caps only `/signin`'s own automatic navigations**, not a guard → `/signin` → callback → guard cycle: the guard's clear on every live session resets the count on each such lap (and that cycle cannot start on its own, since the guard and `/signin` read the same `/get-session`)
  - **The browser gets a `CurrentUserProfile` DTO** (`src/lib/dto/user-profile.ts`, batch 6, upstream 0670531 adapted): `getCurrentUserProfile` returns exactly `First_Name`, `Nickname`, `Last_Name`, `Email_Address`, `Image_GUID`, built field by field. IDs, GUID, mobile phone and `userGroupIds` stay server-side (`getUserAuthorization` reads the group IDs). `UserService.getUserProfile` no longer reads `dp_User_Roles`; `MPUserProfile` has no `roles`
  - **Endpoint exposure — two layers, both load-bearing**: `src/app/api/auth/[...all]/route.ts` exports `allowedAuthRoutes`, a **deny-by-default allowlist** — better-auth 1.7.31 mounts 30 endpoints (the same 30 as 1.7.5, 1.7.18 and 1.7.29; endpoint paths re-diffed 2026-12-21), our browser calls three (`GET /get-session`, `POST /sign-in/social` with its body restricted to `provider` + `callbackURL`, `GET /callback/ministryplatform`). Everything else 404s before reaching better-auth, including anything a future version adds. `disabledAuthPaths` in `src/lib/auth.ts` closes `/update-user`, its account-management siblings and `/link-social` via `disabledPaths` as defense in depth. **Do not relax either to make an unrelated failure go away**: `/update-user` let any authenticated user POST themselves another user's MP identity (GHSA-pqxp-c5mr-5398). Any future better-auth minor that renames routes must update the allowlist in the same commit, or sign-in 404s.
  - **Email is never an identity key**: better-auth's `email` column is required + unique, but **Ministry Platform enforces no uniqueness on email** — households share addresses. `mapMpProfileToUser` therefore stores a synthetic `<sub>@mp.invalid` value and puts the real address on the `mpEmail` field. **Never read `session.user.email` for display or mail — use `mpEmail` and handle `null`.** Implicit account linking is disabled and `emailVerified` reflects MP's own claim; together these stop a second MP user with a shared email inheriting the first user's identity.
  - **OIDC Logout**: Implements RP-initiated logout flow to properly end Ministry Platform OAuth sessions. The end-session URL carries `post_logout_redirect_uri`, `client_id` (`OIDC_CLIENT_ID`) and, whenever it can be found, `id_token_hint` — the hint is what makes MP honour the redirect (client_id alone did not, 2026-09-22). The hint comes from `id-token-store.ts` first and the shared account row second
    - **`refreshSessionCookie()` before `handleSignOut` is no longer required** (since 2026-09-29): with one shared instance the server action reads the same store as `/get-session`, so it finds the session after the one-hour cookie cache lapses. The user menu keeps the refresh as a cheap backup; a new sign-out caller does not need it. `/session-error` signs out without the hint (see `docs/OAUTH_LOGOUT_SETUP.md`)
  - **Required Environment Variables**: `MINISTRY_PLATFORM_BASE_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`. `assertAuthEnvironment` refuses a missing/empty secret, better-auth's public default, one shorter than 32 characters, any `BETTER_AUTH_SECRETS`, and a truthy `TEST` when `NODE_ENV=production` — better-auth's reading, so anything but unset, empty or exactly `TEST=false`, **`TEST=0` included** (no `NEXTAUTH_SECRET` fallback). It runs when `auth.ts` loads, except during `next build`; Next loads route modules lazily, so a bad config shows as a 500 plus a logged `[auth] …` reason on the **first auth request**, not a process exit. `advanced.disableOriginCheck: false` is pinned so `TEST` cannot switch the Origin check off. **The two URLs go through the same guard and exemption** (`src/lib/env.ts`, audit N19, since 2026-11-18): `getAuthBaseUrl` requires `BETTER_AUTH_URL` (no `NEXTAUTH_URL` and no localhost fallback), an origin only (trailing slash stripped, any path refused), https except loopback http (`localhost`/`127.0.0.1`/`[::1]`, allowed even in production); `getMpBaseUrl` requires https (loopback http only outside production) and keeps the `/ministryplatformapi` path. Both refuse credentials, a query or a fragment and never echo the value; the failure logs `[env] …`. `auth.ts`, `handleSignOut` (no localhost `post_logout_redirect_uri`), `client.ts` and `client-credentials.ts` all read them. During `next build` `auth.ts` uses `BUILD_PHASE_PLACEHOLDER_ORIGIN`, never served. `advanced.useSecureCookies: true` is set for an https origin in production: a pure restatement of better-auth's own scheme derivation, pinned by `auth.secret-guard.test.ts`
  - **Every `/api/auth` response is `Cache-Control: no-store`** (`withNoStore` in `route.ts`, our 404s included; better-auth sets it on `/get-session` only). `route.code-flow.test.ts` pins better-auth's own behaviour behind our config: callbackURL and cross-site Origin refusals (403), callback state tampering/expiry/missing cookie with no token call, and the session cookie attributes (`HttpOnly`, `SameSite=Lax`, `Path=/`, `__Secure-` + `Secure` over https)
  - **Rate limiting (better-auth's own, production only)**: `/sign-in/social` is 10 per 10 s per client IP (`authRateLimitCustomRules`; the built-in `/sign-in*` rule is 3). The client IP source is `AUTH_IP_ADDRESS_HEADERS` / `AUTH_TRUSTED_PROXIES` (`parseIpAddressOptions`; blank = better-auth's default single-value `x-forwarded-for`). A request whose IP cannot be resolved is **not** skipped — it shares one bucket per path, with a one-time warning. An invalid value (including a proxy entry better-auth's own parser would drop) makes every auth request 500 with a logged `[auth] …` reason, without stopping the container. See `.env.example`
  - **MP OAuth Setup**: Requires Post-Logout Redirect URIs configured in Ministry Platform OAuth client (see README.md)
- **Validation**: Zod v4 (`zod@^4.5` — better-auth 1.7 requires `^4.5.4`) — note: different API from Zod v3 (e.g., `z.guid()` instead of `z.string().uuid()`, type imports via `z.ZodObject<z.ZodRawShape>`)

## Next.js 16 Notes

- **Proxy (formerly Middleware)**: Route protection lives in `src/proxy.ts` with an exported `proxy()` function (not `middleware.ts`/`middleware()`)
- **Async Dynamic APIs**: `params`, `searchParams`, `cookies()`, `headers()` must always be awaited — synchronous access is removed
- **Server Actions encryption key (`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`)**: Next derives every Server Action ID from it at build time. Without it each build renames all actions (measured: 0 of 89 IDs survive a clean rebuild), and a tab opened before a deploy fails its next action, **sign-out included**, with "Failed to find Server Action". One value, generated once (`openssl rand -base64 32`), lives **only** in the GitHub Actions secret of that name. It is **not** set in the container's runtime env: Next writes the build's key into `server-reference-manifest.json`, runtime looks action IDs up in that manifest without the key, and the one runtime reader (`getActionEncryptionKey`, closure encryption only; the app has no closures) falls back to the manifest copy, so a runtime copy could only drift. The Dockerfile reads it as an **optional** BuildKit secret, and only `build-scan-and-push` passes it, after its fail-closed "Require NEXT_SERVER_ACTIONS_ENCRYPTION_KEY" step (tests the value, never prints it). Keep `verify` secret-free: it runs for Dependabot, and without the secret Next just uses a throwaway key. **BuildKit's layer cache ignores secret changes**: an unchanged Docker context (e.g. a commit touching only `.github/`, `.claude/` or a root-level `*.md` other than README.md; `docs/**` and README.md are in the context) reuses the cached `npm run build` layer with its old key, or none. That is why the Require step exists, and why a rotation needs a commit that changes the Docker context. Same Dockerfile step as event-manager and mp-senior-care (their "AND on the runtime host" is harmless but unnecessary), fail-closed like music-tools; details and a check that never prints the key are in `DOCKER.md` § Server Actions encryption key

## Code Style

- **Imports**: Use `@/` alias for all internal imports
- **Components**: React Server Components by default, "use client" only when needed for interactivity
- **Types**: TypeScript interfaces exported from models, Zod schemas for validation
- **Naming**:
  - PascalCase for components/types
  - camelCase for functions/variables
  - kebab-case for all component files and folders
  - snake_case for Ministry Platform API fields
- **Exports**: Use named exports for all components (no default exports)
- **UI Components**: Keep in `src/components/ui/` following shadcn conventions
- **Feature Components**: Organize in kebab-case folders with index.ts barrel exports
- **Actions**:
  - Feature-specific actions: co-locate in component folder as `actions.ts`
  - Shared actions: place in `src/components/shared-actions/`
  - Every export of a file-level `'use server'` module is a POST endpoint: `src/server-action-exports.test.ts` fails if one has no non-test importer (N11). Delete unused actions; DTOs a browser receives are built field by field, never a spread MP row behind a cast (see `.claude/rules/security.md`)
- **Ministry Platform Structure**:
  - Database models (generated): `src/lib/providers/ministry-platform/models/` - auto-generated from DBMS
  - Zod schemas (generated): `src/lib/providers/ministry-platform/models/*Schema.ts` - for optional runtime validation
  - DTOs/ViewModels (hand-written): `src/lib/dto/` - application-level data transfer objects
  - Services (hand-written): `src/services/` - singleton classes wrapping MPHelper for domain operations
- **Validation**:
  - Use optional `schema` parameter in `createTableRecords()` and `updateTableRecords()` for runtime validation before API calls
  - For updates, set `partial: false` to require all fields (default is `partial: true` for partial updates)
  - Validation errors provide detailed feedback with record index and field-level issues

## Data Flow

Server actions in `actions.ts` should call **service classes** (not MPHelper directly).

**When writing MP queries**: Any code that builds `filter:` parameters MUST use sanitization functions. See [`.claude/rules/security.md`](.claude/rules/security.md) for the required patterns — CI will fail if `.join()` appears in filter contexts without `sanitizeIds()`.

### Ministry Platform API Concurrency

The MP API (`moody.ministryplatform.com`) has limited connection capacity. **Never fire unbounded parallel requests** — use the `mapWithConcurrency` utility in `dashboardService.ts` to limit concurrent API calls (currently capped at 6). This is especially important for methods that iterate over many months or records. Both per-month fan-outs use it: `getMonthlyAttendanceTrends` and, since #304, `getEngagementRawData`'s Activity_Log months (~51 for the full range, which used to go out at once). The cap is per method: a full dashboard load still runs the core, extended and engagement fetches side by side (~31 calls at peak).

Without concurrency control, bursts of 50+ simultaneous connections cause `ConnectTimeoutError` (TCP timeout), which can cascade into token refresh failures and silent data loss. This was the root cause of intermittent 0-attendance on the dashboard (fixed 2026-03-15).

### Ministry Platform REST API Notes

- **POST-based reads for long queries**: MP supports `POST tables/{table}/get` with a JSON body (`{ "Select": "...", "Filter": "...", "OrderBy": "...", "Top": N, ... }`). This avoids URL length limits when filters or select clauses are very long. We don't currently use this — our `$filter` strings fit in query parameters — but it's available if needed.
- **Audit log joins**: You can join audit creation/update data in any `$Select` via `dp_Created.*` (who created, when) and `dp_Updated.*` (who last updated, when). Useful for "created by" or "last modified" info without a separate query.
- **The provider layer guards its own paths** (batch 3, 2026-11-19; details in `security.md`, "MP Client Guards"): table and procedure names must be plain identifiers (`services/guards.ts` `sanitizeIdentifier`), file IDs/GUIDs are validated, `HttpClient` refuses unsafe endpoints and every MP fetch refuses redirects. **Stored procedures are deny-all**: enable one with `new MPHelper({ allowedProcedures: [...] })` next to its caller. Token refresh is single-flight, `expires_in` clamped to [30 s, 3600 s]; timeouts in `utils/timeouts.ts` (API 30 s, upload 60 s, token 10 s).
- **MP enum fields mirror MP, never our guess**: a hand-written union standing in for an MP enum must list the enum's real members (verify against the lookup table, not the Swagger). MP rejects an unknown member with an opaque **HTTP 500**, not a 400, so a wrong value reads as a server fault. Where a field is *conditionally* required, model it as a **discriminated union** so the compiler demands it, and re-check it in the service **above** `ensureValidToken()` so a doomed payload costs neither a token refresh nor a round trip. `CommunicationInfo` / `COMMUNICATION_TYPES` + `assertSendable` in `communication.service.ts` are the reference (#220).

## Feature Visibility & Access Control

Feature visibility in the home page and sidebar is controlled by RBAC (feature-to-User-Group mappings), not environment variables. Users only see features their User Groups grant access to. Admin users (in `ADMIN_USER_GROUP_IDS` groups) see all features plus the admin settings page.

The features are declared in `src/app.server.ts` (`FEATURES`, plus the enabled journey and compliance tools through `getDynamicFeatures()`); `src/lib/authorization.ts` holds every access decision and is a shared file (see "Shared-file guard"). Grants live in `data/feature-access.json`, written by the admin page. `loadFeatureAccess()` builds a fresh config on every call, so changing what it returns changes nothing until it is saved, and **a file that cannot be read or parsed is ignored whole**: the built-in defaults apply, which grant nothing, and the log says `[authorization] feature-access.json could not be used; …`. An empty or missing file is a normal state and logs nothing.

## Key Development Practices

1. **Never manually edit generated files** - regenerate types using `npm run mp:generate:models`. The models directory is a listed shared snapshot (see "Shared-file guard"): a regeneration here alone fails the guard test, so take the same generated files in all three repositories and regenerate the manifest
2. **Report file changes** - after completing work, always report in chat which files were **created**, **modified**, or **removed**

## Timezone Handling — Ministry Platform Dates

MP stores and returns datetimes as **wall-clock values in US Central Time** with no zone marker. `new Date("2026-03-12")` parses as UTC, showing the wrong day in Central; `getHours()`/`getMinutes()` use server-local time, which is UTC in Docker. Full pattern reference: `.claude/references/ministryplatform.datetimehandling.md`.

**Use the shared utility** `src/lib/providers/ministry-platform/utils/mp-datetime.ts`:
- **Sending to MP**: `toMpSqlDatetime(value)` in the **service layer**, converting **after** Zod validation, not before. Accepts ISO instants (converted to Central), bare `YYYY-MM-DD` (Central midnight), zone-less datetime-local strings (treated as Central wall-clock), already-SQL strings (idempotent passthrough), and `Date` instances; throws on garbage instead of emitting `NaN`.
- **Reading from MP (arithmetic)**: `parseMpDatetime(value)` builds the true UTC instant for an MP wall-clock string — use for date diffs, age calcs, range checks. Do NOT use raw `new Date(mpString)`.
- **Reading from MP (display)**: format with `timeZone: getMpTimezone()` in `toLocaleDateString`/`Intl.DateTimeFormat` options (see `formatDateTime` in `contact-logs.tsx`), or for date-only fields in client components, `parseLocalDate()` (in `contact-lookup-details.tsx`) which builds browser-local midnight from the `YYYY-MM-DD` prefix.

**Date ranges in `$filter` are half-open on MP wall-clock day strings**: `col >= '<startDay> 00:00:00' AND col < '<dayAfter(endDay)> 00:00:00'`, built with `toMpDateRange` / `monthWindows` from `src/lib/providers/ministry-platform/utils/mp-date-range.ts`. Never `<= '<endDay> 00:00:00'` (midnight at the *start* of the last day), never `toISOString()` in a filter, and never `toMpSqlDatetime(callerDate)` on a `new Date(y, m, d)` (it treats the day as a UTC instant and lands on the previous day). In JS (server or browser), compare and bucket MP values as day strings (`value.slice(0, 10)` / `slice(0, 7)`), not `new Date(value)` against a midnight or `.toISOString()`. Details: datetimehandling.md, "Date ranges in `$filter`".

**Date-only values — two live conventions, don't mix them per field**: the contact-log form sends noon UTC (`${date}T12:00:00.000Z`, see `contact-logs.tsx`), which converts to 06:00/07:00 Central same-day regardless of DST; a bare `YYYY-MM-DD` through `toMpSqlDatetime` becomes Central **midnight**. Both keep the calendar day correct — but pick one per field and stay consistent, since the stored times differ.

## Reference Documents

- **[Project Status](docs/status.md)** - Quick-reference snapshot of current state (read first at session start)
- **[Components Reference](.claude/references/components.md)** - Detailed inventory of all components, their purposes, server actions, and compliance status
- **[Ministry Platform Schema](.claude/references/ministryplatform.schema.md)** - Auto-generated summary of Ministry Platform database tables, primary keys, and foreign key relationships
- **[MP Datetime Handling](.claude/references/ministryplatform.datetimehandling.md)** - Wall-clock semantics, the `mp-datetime.ts` utility, read/write patterns per field type
- **[MP Query Syntax](.claude/references/ministryplatform.query-syntax.md)** - `$filter`/`$select` SQL-dialect rules, `_TABLE` FK traversal, groupBy/having, common error fixes
- **[Security Audits](.claude/notes/security-audit-2026-06-23.md)** - Newest full audit (2026-06-23); prior reports: [2026-05-21](.claude/notes/security-audit-2026-05-21.md) (superseded), [2026-02-24](.claude/notes/security-audit-2026-02-24.md)
