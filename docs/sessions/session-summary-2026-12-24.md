# Session summary — 2026-12-24

## Stage 1 batch 1: comment convergence in 16 shared files — COMPLETED (#354, merged 2026-12-24)

Branch `chore/stage1-comment-convergence`. Comment text only; no behaviour change.

### Why

mp-charts, mp-senior-care and event-manager carry copies of one stack and are being converged so that every shared
file is byte-identical in all three (see CLAUDE.md, "Shared-file guard"). The guard's `pending` list groups the
same-path files that still differ by family. This is the first family, `comments`: files whose code is already the
same in all three and that differ only in comment wording, wrapping and provenance notes. The same change is made in
each of the three repositories, one PR each.

### What changed here

16 files, 56 insertions and 53 deletions, all of them comment lines:

- `Dockerfile`, `cache-handler.js`
- `src/app/(web)/error.tsx`, `src/app/(web)/layout-session-guard.test.ts`
- `src/app/api/auth/[...all]/route.flow.test.ts`
- `src/app/auth-error/page.tsx`
- `src/components/contact-lookup/cached-contacts.ts`
- `src/components/layout/auth-wrapper.tsx`, `src/components/layout/session-guard.tsx`
- `src/components/user-menu/actions.ts`
- `src/lib/cache-warm-retry.ts`, `src/lib/cache-warm-retry.test.ts`, `src/lib/household-sort.ts`
- `src/lib/providers/ministry-platform/services/procedure.service.ts`
- `src/lib/rate-limit.ts`
- `src/server-action-exports.test.ts`

Each of these comments now reads the same in any of the three apps: PR numbers that only mean something in one
repository are gone, pointers to a file that only one repository has are gone or point at a file all three have, and
a statement that was true of one app only ("mp-charts calls none", "a staff member", "Dashboard cache refresh", a CI
job that "refuses to build without" the build secret) is reworded so it is true of all three. One comment that was
stale here is corrected: `auth-error/page.tsx` said "CODE_SHAPE above" of a constant that is imported from
`./error-codes`. A further 15 shared files in this family need no change here: the other two repositories take this
repository's bytes.

### Proof that no code changed

A script run against `origin/main` with this repository's own `typescript` (6.0.3), per changed file:

- `.ts` / `.tsx` / `.js`: both versions parsed with `createSourceFile` and printed with `removeComments: true`; the
  two outputs are the same string. As a second, stricter check, every leaf token of the two parse trees has the same
  kind and the same source text, and nothing but whitespace and comments sits between tokens. No parse diagnostics.
- Directive comments are the same text in front of the same token (`// @vitest-environment node` in the two test
  files). The `'use server'` and `'use client'` prologues are unchanged (they are code, so the token check covers
  them).
- `Dockerfile`: the lines that are neither blank nor a full-line `#` comment are identical and in the same order,
  `# syntax=docker/dockerfile:1` included; every changed line is a full-line comment; the file has no heredoc.
- The changed set is exactly the 16 paths above, all modifications, no mode change.

The script was also run against five deliberate breaks (an added statement, a removed `eslint-disable-next-line`, a
changed Dockerfile instruction, a re-quoted `"use client"`, an extra changed file) and failed on each.

### Review fixes (same day, two rounds)

An independent review of the three PRs found that the first commit of this branch (`1376f6f`) had taken comment text
from the other two repositories into six files here, which the public-repo rule in CLAUDE.md ("Shared-file guard")
does not allow, and that a few comments were true of one app only.

- **This repository's own wording is kept.** `src/app/api/auth/[...all]/route.ts`, `src/app/signin/page.tsx`,
  `src/components/contact-logs/actions.ts`, `src/components/sign-in/sign-in.tsx` and
  `src/lib/providers/ministry-platform/utils/filter-sanitize.ts` are byte-identical to `main` again and are no longer
  part of this PR. `src/lib/cache-warm-retry.ts` and `procedure.service.ts` are `main`'s own sentences with the
  repository-specific parts taken out (a PR number, "staff request", "mp-charts calls none"). The other two
  repositories take these bytes, so the files still converge.
- **A comment that is stale here may still be corrected, in words written for the purpose** that describe only code
  this repository has. That is the `CODE_SHAPE` note in `auth-error/page.tsx`.
- `Dockerfile`: the note on the optional build secret no longer lists CI jobs by name, and the `feature-access.json`
  note no longer names an app page.
- `src/lib/rate-limit.ts`: the `cacheRefresh` tier is "Cache refresh actions"; it has two callers here, not only the
  dashboard. The manifest files this path under `authorization`, not `comments`. It is taken in this batch anyway
  because its code is the same in all three repositories today and only comments change.
- `docs/status.md`: the 2026-12-23 row said #353 was open; it merged on 2026-12-24.

### Checks

`npm ci`, `npm run lint` (exit 0), `npx tsc --noEmit` (exit 0), `npm run test:run` (116 files, 2578 tests, all pass),
the workflow's `.join(` / `filter:` grep (no matches) and `node scripts/shared-manifest.mjs --check` (139 listed files
match).

### Decisions

- **The strict reading of the public-repo rule stands for now**: no sentence that came from another repository's copy
  goes into a file here, comments on shared code included. This was decided during review, not by the owner, who can
  overrule it (the alternative is to reword the rule so that comments on shared code are allowed). The earlier
  wording is still in this branch's history (`1376f6f`); a merge commit keeps it there, and taking it out would need
  the branch rebuilt and force-pushed, which was not done.
- **`shared-manifest.json` is not regenerated in this PR.** `--write` needs the converged bytes on all three clones,
  and these paths are `pending`, which is not hash-checked, so the guard test stays green. Once the three PRs are
  merged, one `--write` here lists the newly identical paths and the manifest is copied to the siblings.
- **`src/lib/auth.ts` and `src/proxy.ts` are left out** even where they differ only in comments: they converge last,
  with a soak.
- **No `:dev` soak for this change**: comments do not reach the build output. (A branch push still rebuilds `:dev`,
  as every branch push does; nothing is deployed.)

### Follow-ups

- Merge the three PRs together, then run `--compare` and `--write` and commit the manifest (mp-charts first, then the
  copies).
- The remaining families: tests, tooling, authorization, services and shell, auth and proxy.

## Shared-file manifest regenerated after batch 1 — COMPLETED (#355, merged 2026-12-28)

With the batch's converged files on all three mains, `node scripts/shared-manifest.mjs --write` moved 34 paths from `pending` to `files`: 173 listed, 22 exempt entries, 64 pending entries. `--compare` reported no drift before the write and `--check` passes on the 173. The same manifest bytes go to mp-senior-care and event-manager next.

## Stage 1 batch 2: test convergence in 9 shared test files — PR OPEN (#356), not merged

Branch `chore/stage1-test-convergence`. Test files only; no behaviour change; no non-test file changed.

### Why

The second family of the shared-file convergence (see CLAUDE.md, "Shared-file guard"): `tests`. These are same-path
test files that differ between mp-charts, mp-senior-care and event-manager while the code they test is already
byte-identical in all three. Each gets one set of bytes for all three repositories, and no test is weakened: every
case that any of the three versions had is in the common file, unless it was an exact duplicate of another case.
The same bytes go into the other two repositories in their own PRs.

A test file is in the batch only when every non-test file it really loads (mocked modules left out) has the same
sha256 on the three `main` branches. Checked again here before the change, against mp-charts `f727984`.

**One file is in the batch on a looser reading**: `src/components/sign-in/sign-in.test.tsx`. It imports the real
auth route for one constant (`allowedSignInSocialKeys`), and loading the route also loads `src/lib/auth.ts`,
`src/lib/providers/ministry-platform/models/index.ts` and
`src/lib/providers/ministry-platform/services/communication.service.ts`, which still differ between the three
repositories. The test asserts on none of them. Every file it does assert on (`sign-in.tsx`, the route,
`auth-endsession.ts`, `sign-in-loop.ts`, `auth-callback-url.ts`) has the same sha256 in all three. Decided in
review: the file stays in the batch. Its bytes do not change here.

### What changed here

9 files, 298 insertions and 33 deletions, all in test files:

| File | Tests run before → after | What changed |
|---|---|---|
| `scripts/node-base-image.test.ts` | 7 → 7 | Two titles reworded. The CI Node major is read from `.nvmrc` when it exists and from any literal `node-version` in a workflow, and the case fails when it finds neither. Here `.nvmrc` is still the only source |
| `src/components/contact-logs/actions.test.ts` | 28 → 34 | New: `updateContactLog` refuses four type-erased IDs, a digits-only ID is passed on as a number, `createAutoContactLog` sends exactly four fields. Stronger: the smuggled `Made_By` is asserted by value, the ownership refusal also asserts no update call, the injection-string case also asserts that no row was read, one suite clears its mocks first |
| `src/components/user-menu/actions.test.ts` | 9 → 10 | New: the happy path never logs the token. Stronger: exactly one warning, and it must start with `[signout] id_token_hint omitted (<reason>)`; the lookup error logged as exactly `{ name, message }`; no `id_token_hint` anywhere in the redirect URL |
| `src/components/user-menu/user-menu.test.tsx` | 8 → 11 | New: two identity-header fallbacks and the ordering case without `onClose`. Stronger: the email address is asserted in the header |
| `src/lib/providers/ministry-platform/helper.test.ts` | 60 → 60 | Fixtures are annotated with their parameter types, so a misspelled or extra field fails `tsc`. Same calls, same assertions |
| `src/lib/providers/ministry-platform/services/procedure.service.test.ts` | 19 → 19 | One title reworded so that it no longer names one app |
| `src/lib/providers/ministry-platform/utils/filter-sanitize.test.ts` | 55 → 57 | New: two quote-break cases for `sanitizeLikeValue` |
| `src/lib/providers/ministry-platform/utils/http-client.test.ts` | 77 → 83 | New: the response body never reaches a thrown GET error, a newline in the endpoint is refused on POST, PUT and DELETE, and a four-case suite on error messages and logging |
| `src/lib/rate-limit.test.ts` | 14 → 16 | New: an undefined `userId` is denied on every tier, and a denied blank caller spends nobody else's budget |

Titles that no longer exist here, each carried by a reworded case with the same assertions:

- `Node base image pin > finds all four FROM lines` is now `finds all ${EXPECTED_FROM_LINES} FROM lines` (the
  constant is 4).
- `Node base image pin > matches the major in .nvmrc` is now `matches the Node major CI uses`. It still fails here
  when `.nvmrc` is removed or names another major (tried both).
- `ProcedureService > procedure allowlist > ships empty: mp-charts calls no procedures` is now
  `ships empty: callers pass their own names through allowedProcedures`.

No case was dropped outright. Three more files of this family are already the common bytes and are unchanged here:
`src/auth.test.ts`, `src/components/sign-in/sign-in.test.tsx` and
`src/lib/providers/ministry-platform/services/guards.test.ts`.

### Review fixes (same day)

Two independent reviews of the three PRs ran each shared test against deliberate breaks of the code it tests. Two
findings changed the common bytes, in all three repositories:

- `src/components/user-menu/actions.test.ts`: the two no-hint cases matched the warning with `stringContaining`, so
  a line with other text in front of `[signout]` passed. One of the other repositories had required the line to
  start with the tag. Both cases now use `stringMatching(/^\[signout\] id_token_hint omitted \(<reason>\)/)`.
  Tried: with `warning: ` put in front of the line in `actions.ts`, both cases fail (before the fix all 10 passed).
- `src/components/contact-logs/actions.test.ts`: "updateContactLog rejects an injection string without touching the
  service" passed with the `sanitizeId` line removed from `updateContactLog`, because the unmocked lookup returned
  nothing and the action threw "Contact log not found", which is wrapped into the same message. It now also asserts
  that `getContactLogById` was not called. Tried: with the `sanitizeId` line removed, six cases fail, this one
  included (before the fix, five).

The reviews also listed test gaps that are the same on `main` in all three repositories (breaks of the tested code
that no case catches). They are not fixed in this batch.

### Checks

Run on `main` (`f727984`) and again with the nine files in place, same machine (Node 26 locally; CI runs Node 24):

| | `main` | this branch |
|---|---|---|
| `npm run lint` | exit 0 | exit 0 |
| `npx tsc --noEmit` | exit 0 | exit 0 |
| `npm run test:run`, test files | 116 passed | 116 passed |
| `npm run test:run`, tests | 2578 passed | 2598 passed |

No test is skipped or todo in either run. Compared by full title, the only titles `main` has and this branch lacks
are the three listed above. Also `eslint --max-warnings 0` on the nine files (exit 0), the workflow's `.join(` /
`filter:` grep (no matches) and `node scripts/shared-manifest.mjs --check` (139 listed files match).

### Decisions

- **Test cases written in the other two repositories are taken into files here, and the PR waits on the owner's
  decision about that.** Batch 1 ended on the strict reading of the public-repo rule: no sentence from another
  repository's copy goes into a file here. A test family cannot converge without losing tests under that reading,
  so this batch does not follow it for test files. Counted mechanically: of the 187 lines this PR adds to the nine
  test files (blank and punctuation-only lines left out), 137 are byte for byte lines of the other two
  repositories' `main` versions of the same file that this repository's `main` did not have. They test code this
  repository already has, use made-up data, and name no path, host or app detail that only another repository
  has. This was set by the batch's rules, not by the owner, and the rule in CLAUDE.md is unchanged. **Do not merge
  before the owner has said yes.** If the answer is no, the alternatives are to rewrite those cases in new words in
  all three repositories, or to leave these nine files `pending`.
- **`shared-manifest.json` is not regenerated in this PR.** The nine paths are `pending`, which is not hash-checked.
  After the three PRs are merged, one `--write` here lists them. Two of them carry another family's label in the
  manifest (`contact-logs/actions.test.ts` under `services and shell`, `rate-limit.test.ts` under `authorization`);
  they are taken now because the files they test are identical in all three today.
- **Held back**, because the file under test still differs between the repositories or the test pins a per-app
  list: `src/lib/next-config.test.ts` and `services/communication.service.test.ts` (their code files are the
  leftovers of the `comments` family), `src/test-only-imports.test.ts` and
  `src/lib/session-guard-ignore-marks.test.ts` (`tooling`), and the tests of the `authorization`,
  `services and shell` and `auth and proxy` files, which converge with that code.
- **No `:dev` soak**: test files are not in the image. (A branch push still rebuilds `:dev`, as every branch push
  does; nothing is deployed.)

### Follow-ups

- Merge the three PRs together, then `--compare`, `--write` and the manifest commit (mp-charts first, then the
  copies).
- This PR and the open manifest PR (#355) both add to this file and to `docs/status.md`; whichever merges second
  needs both sets of lines kept.

### Follow-up after the final check (same PR)

- `src/components/user-menu/user-menu.test.tsx` gained one more case, "refreshes before the server action when no onClose is supplied" (11 tests in the file). The final check showed the merged file had kept only the ordering case that passes `onClose`, so making the refresh depend on `onClose` went unnoticed; the header mounts the menu without one. With `await refreshSessionCookie()` put behind `if (onClose)`, the file now fails that case.
- `scripts/node-base-image.test.ts` is in the batch on the same reading as `sign-in.test.tsx`: the two Dockerfiles it is about are identical in all three repos, and it also reads `.nvmrc` and the workflow files, which are per-app by design.
