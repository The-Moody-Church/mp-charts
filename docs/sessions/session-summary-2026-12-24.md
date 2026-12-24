# Session summary — 2026-12-24

## Stage 1 batch 1: comment convergence in 20 shared files — PR OPEN (#354), not merged

Branch `chore/stage1-comment-convergence`. Comment text only; no behaviour change.

### Why

mp-charts, mp-senior-care and event-manager carry copies of one stack and are being converged so that every shared
file is byte-identical in all three (see CLAUDE.md, "Shared-file guard"). The guard's `pending` list groups the
same-path files that still differ by family. This is the first family, `comments`: files whose code is already the
same in all three and that differ only in comment wording, wrapping and provenance notes. The same change is made in
each of the three repositories, one PR each.

### What changed here

20 files, 65 insertions and 58 deletions, all of them comment lines:

- `Dockerfile`, `cache-handler.js`
- `src/app/(web)/error.tsx`, `src/app/(web)/layout-session-guard.test.ts`
- `src/app/api/auth/[...all]/route.ts`, `src/app/api/auth/[...all]/route.flow.test.ts`
- `src/app/auth-error/page.tsx`, `src/app/signin/page.tsx`
- `src/components/contact-logs/actions.ts`, `src/components/contact-lookup/cached-contacts.ts`
- `src/components/layout/auth-wrapper.tsx`, `src/components/layout/session-guard.tsx`
- `src/components/sign-in/sign-in.tsx`, `src/components/user-menu/actions.ts`
- `src/lib/cache-warm-retry.ts`, `src/lib/cache-warm-retry.test.ts`, `src/lib/household-sort.ts`
- `src/lib/providers/ministry-platform/services/procedure.service.ts`,
  `src/lib/providers/ministry-platform/utils/filter-sanitize.ts`
- `src/server-action-exports.test.ts`

Each comment now reads the same in any of the three apps: PR numbers that only mean something in one repository are
gone, pointers to a file that only one repository has are gone or point at a file all three have, and a statement
that was true of one app only ("mp-charts calls none", "a staff member") is reworded so it is true of all three. A few
comments gained a detail: the dated measurement behind the Content-Type rule in the auth route, where `CODE_SHAPE`
lives, the `(web)` error boundary as a caller of `handleSignOut`, and that `sanitizeLikeValue` needs no `ESCAPE` clause.

### Proof that no code changed

A script run against `origin/main` with this repository's own `typescript` (6.0.3), per changed file:

- `.ts` / `.tsx` / `.js`: both versions parsed with `createSourceFile` and printed with `removeComments: true`; the
  two outputs are the same string. As a second, stricter check, every leaf token of the two parse trees has the same
  kind and the same source text, and nothing but whitespace and comments sits between tokens. No parse diagnostics.
- Directive comments are the same text in front of the same token: the two `eslint-disable-next-line` comments in
  `sign-in.tsx` and `// @vitest-environment node` in the two test files. The `'use server'` and `'use client'`
  prologues are unchanged (they are code, so the token check covers them).
- `Dockerfile`: the 35 lines that are neither blank nor a full-line `#` comment are identical and in the same order,
  `# syntax=docker/dockerfile:1` included; every changed line is a full-line comment; the file has no heredoc.
- The changed set is exactly the 20 paths above, all modifications, no mode change.

The script was also run against five deliberate breaks (an added statement, a removed `eslint-disable-next-line`, a
changed Dockerfile instruction, a re-quoted `"use client"`, an extra changed file) and failed on each.

### Checks

`npm ci`, `npm run lint` (exit 0), `npx tsc --noEmit` (exit 0), `npm run test:run` (116 files, 2578 tests, all pass),
the workflow's `.join(` / `filter:` grep (no matches) and `node scripts/shared-manifest.mjs --check` (139 listed files
match).

### Decisions

- **`shared-manifest.json` is not regenerated in this PR.** `--write` needs the converged bytes on all three clones,
  and the 20 paths are `pending`, which is not hash-checked, so the guard test stays green. Once the three PRs are
  merged, one `--write` here lists the newly identical paths and the manifest is copied to the siblings.
- **`src/lib/auth.ts` and `src/proxy.ts` are left out** even where they differ only in comments: they converge last,
  with a soak.
- **No `:dev` soak for this change**: comments do not reach the build output. (A branch push still rebuilds `:dev`,
  as every branch push does; nothing is deployed.)

### Follow-ups

- Merge the three PRs together, then run `--compare` and `--write` and commit the manifest (mp-charts first, then the
  copies).
- The remaining families: tests, tooling, authorization, services and shell, auth and proxy.
