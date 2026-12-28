# Project Status

Quick-reference snapshot of current project state. Read this first at session start. For full details on any item, see the relevant session summary in `docs/sessions/`.

**Last updated**: 2026-12-24

## Recently Completed

> Retention note: rows older than 7 days are pruned per `.claude/rules/context-management.md`, except the
> 2026-06-2x rows, which are kept deliberately — no session summaries exist for 2026-06-23/24 or 2026-07-10,
> so these are the only in-repo record that #190/#191/#192 shipped.

| Date | Work | Issues | PR |
|------|------|--------|---|
| 2026-12-24 | **Stage 1 batch 1: comment convergence in 16 shared files** — COMPLETED (#354, merged 2026-12-24); `shared-manifest.json` regenerated afterwards: 173 listed, 22 exempt entries, 64 pending entries. Comment text only, no behaviour change: `Dockerfile`, `cache-handler.js` and 14 files under `src/` already had the same code in mp-charts, mp-senior-care and event-manager and differed in comment wording, wrapping and provenance notes; each now has one set of bytes meant for all three (repo-specific PR numbers, pointers to files only one repo has and statements true of one app only are gone or reworded). 15 more shared files of this family are unchanged here: the other two repositories take this repository's bytes. After review the branch keeps this repository's own wording throughout: no sentence from another repository's copy is taken in (the public-repo rule in CLAUDE.md, read strictly; decided in review, the owner can overrule), and one comment that was stale here (`CODE_SHAPE above` in `auth-error/page.tsx`) is corrected in new words. Proven per file against `main`: the TypeScript printer output with `removeComments: true` and every parse-tree token are identical, directive comments and the `'use server'` / `'use client'` prologues are untouched, and in the Dockerfile only full-line comments changed. `shared-manifest.json` is not regenerated here: the paths stay `pending` until the same bytes are on all three `main` branches, then one `--write` lists them (follow-up). `src/lib/rate-limit.ts` is taken here although the manifest files it under `authorization`: its code is the same in all three today. `src/lib/auth.ts` and `src/proxy.ts` are not in this batch. No `:dev` soak needed for the change itself | — | #354 |
| 2026-12-23 | **Shared-file guard, first version** — COMPLETED (#353, merged 2026-12-24). `shared-manifest.json` pins the sha256 (raw bytes) of every file that mp-charts, mp-senior-care and event-manager share: 139 listed, 22 exempt entries, 98 pending entries (each with a reason; pending by family: comments 32, tests 14, tooling 10, authorization 7, services and shell 27, auth and proxy 8). A test in `npm run test:run` fails when a listed file here is missing or has other bytes, when `files` is empty, or when it has lost a `REQUIRED_LISTED` path. `node scripts/shared-manifest.mjs --compare <S> <E>` reports what one repo's CI cannot see (exit 1 = drift, exit 3 = only the sibling-only paths that cannot be named here); `--write` regenerates the hashes (mp-charts only, clean trees). Hotfix waivers in `shared-drift.json`, at most 14 days; an expired or longer one warns, never fails. Review fixes on 2026-12-24 (two reviewers, 20 findings; see the session summary). No runtime code changes, so no `:dev` soak. The siblings take the guard in their own Stage 1 batch 1 PRs (open on 2026-12-24). See CLAUDE.md, "Shared-file guard" | — | #353 |
| 2026-12-22 | **@testing-library/jest-dom 7.0.1 → 8.0.0 (replaces Dependabot #339)** — COMPLETED (#349). Tests only (devDependency, not in the image). 8.0.0's one breaking change drops vitest < 5 (we run 5.1.2); the `./vitest` entry `src/test-setup.ts` imports is unchanged, and so are its dependencies (lockfile +5/−5). tsc, lint, full tests and the audit gate pass. No `:dev` soak: nothing in the image changes | — | #349 |
| 2026-12-21 | **Dependencies + Next security batch + Node 24.24.0 (replaces Dependabot #347, #346, #345, #341, #340, #336)** — COMPLETED (#348). next 16.4.6 → 16.5.3 (Next's 2026-12-15 security batch, 5 high + 3 medium, fixed in 16.5.2; none reaches our config: image optimizer off, no streaming route handler, default `distDir`, self-hosted, no query matchers, no `next/font/google`; the `<Link>` XSS not ruled out), vite 8.3.6 → 8.4.4 (via vitest; GHSA-p4f5-76q4-ffq7, critical dev-server RCE, not in the image but it failed the audit gate and every nightly since 12-17), better-auth 1.7.29 → 1.7.31 (lockfile only, range kept; same endpoint paths; cookie-cache and online-manager changes checked), Node base image 24.22.3 → 24.24.0 (security release of 2026-12-07), minimatch 11.0.18, and the open minor/patch groups (Radix, lucide-react, react-hook-form, @hookform/resolvers, jsdom, eslint-config-next, geist, …). Only versions published by 2026-12-18 (`npm --before`). @testing-library/jest-dom 8 (major) left out. `check:standalone` failed closed on Next 16.5's new IIFE form of client-reference manifests (no source map); `isDataManifest` now accepts that exact shape when its code names nothing that loads anything, with tests (lib byte-identical in all four). tsc, lint, tests, audit gate, build + `check:standalone` pass. Soaked on `:dev` in all four together 2026-12-21 (`node -v` v24.24.0, warm-up on attempt 1, no `[auth]`/`[env]`/error lines); owner approved, merged and deployed | — | #348 |
| 2026-06-24 | **Security review + top-3 fixes**: 15-dimension adversarial audit (report: `.claude/notes/security-audit-2026-06-23.md`; 23 confirmed / 27 refuted). Fixed: new `sanitizeId()` routed through every single-value numeric `$filter` sink (contact-log/journey/compliance/summer-blast) closing OData filter injection (F1) + added missing `top` cap; `deleteContactLog` ownership check (F3); user-profile actions bound to session GUID (F4); open-redirect backslash bypass in `signin` + `security.md` snippet (F5); F2 (cross-participant scope) since completed — the per-record scope check shipped and now runs in `enforce` mode in production (`F2_SCOPE_ENFORCEMENT=enforce`). 517 tests pass, lint clean. | — | #190, #191, #192 |
| 2026-06-23 | **@babel/core bump + lint cleanup**: Bumped @babel/core 7.29.0→7.29.7 (LOW sourceMappingURL file-read) — Dependabot board now fully clear. Resolved all pre-existing eslint errors/warnings: render-time pagination reset in `contact-lookup-results` (was setState-in-effect), consolidated client-only platform detection in `install-prompt`, `let`→`const`, removed dead imports, and eslint config (ignore `coverage/`, honor `_`-prefix, allow `require()` in `cache-handler.js`). `npm run lint` now 0 problems; build + 509 tests pass. | — | #184 |
| 2026-06-23 | **Dependabot security cleanup**: Cleared all open security alerts. Bumped undici 7.24.4→7.28.0 + vite 8.0.5→8.1.0 (3 HIGH: SOCKS5 cross-origin routing, TLS-bypass, `server.fs.deny` Windows bypass), esbuild 0.27.3→0.28.1 (low), js-yaml 4.1.1→4.2.0 (MEDIUM YAML-merge DoS), and added a `postcss: "$postcss"` override to dedupe Next 16's exact-pinned 8.4.31 nested copy to the patched 8.5.15 (MEDIUM CSS-stringify XSS). 0 high / 0 critical remaining; `next build` + 509 tests pass. | — | #181, #180, #183 |

## Open Security Findings

- The 2026-10-10 audit (`.claude/notes/security-audit-2026-10-10.md`): **N1** and **N23** fixed in #251; **N5** and **N6** closed and **N2–N4, N7** fixed 2026-10-27. The audit's MEDIUM and HIGH findings are all closed. N15 confirmed fixed and N8 reviewed 2026-11-18; LOW items N9, N13, N14 (batch 1) and N19 (batch 2) are fixed, N12 and N21 fixed in batch 3 (#323), N11 fixed in batch 4 (#324), N10 fixed in batch 5 (#326), N16 fixed in batch 7 in all four (mp-charts #330, event-manager #100, mp-senior-care #263, music-tools #216); N17–N18 are planned as PR batches in `.claude/plans/open-items-2026-11-18.md`.
- The better-auth 1.6 redirect URIs were removed from TM.Widgets on 2026-10-27 (probe: old five refused, new five accepted). The obsolete `docker-compose.rollback-1.6.yml` pins were deleted the same day.
- The audit allow-list is empty again since 2026-11-18: GitHub withdrew GHSA-fc5q-39xc-vjpf (picomatch), so its entry (#309, added 2026-11-17) was removed in all four repos (#321; event-manager #91, mp-senior-care #252, music-tools #208).
- Batch 1 ported, soaked and deployed 2026-11-18 in event-manager #92, mp-senior-care #253, music-tools #209. Batch 2 (auth core, N19 fixed) merged, soaked and deployed 2026-11-19 in all four: mp-charts #322, event-manager #93, mp-senior-care #254, music-tools #210.
- **Audit gate blocked deploys 2026-11-17, resolved the same day** (all four repos): GHSA-fc5q-39xc-vjpf, picomatch <=4.0.7
  ReDoS, HIGH, no patched release (GitHub-reviewed 15:56 UTC that day). Dev tooling only (vitest, vite, eslint); the
  image ships no npm picomatch. A plain allow-list entry is refused: better-auth's optional peer `vitest` puts it in
  `npm audit --omit=dev`. **Fixed** by a gate change, `production_via_optional_peer`, proves from the
  lockfile that picomatch reaches production only through better-auth > vitest, plus the typescript-eslint 8.73.0
  bump, and a post-build check (`npm run check:standalone`, CI `verify` + Dockerfile) that no npm file outside that
  graph ships. mp-charts first, then the other three. See `docs/sessions/session-summary-2026-11-17.md`.

## Planned

- Nothing scheduled.

## Open Issues

- [**#110** — Serving metrics: reconcile adult-only vs all-ages counts](ideas.md#serving-metrics-reconcile-adult-only-vs-all-ages-counts-110)
- [**#72** — Dashboard subpages per journey step](ideas.md#and-more-specific-dashboard-subpages-72)
- [**#161** — student leaders](https://github.com/The-Moody-Church/mp-charts/issues/161)

## Key Architecture Notes

- Next.js 16 with PPR/Cache Components, Better Auth, Zod v4
- Upstream sync: reviewed through `aa1bc64` (#98–#107) 2026-11-18, ports in progress as batches; see `.claude/notes/upstream-sync-log.md`
- Docker CI/CD via GitHub Actions → GitLab Container Registry
- All processing features (volunteer, baptism, membership) use shared components in `src/components/processing/`
- RBAC: Admin-managed feature-to-User-Group mapping via `data/feature-access.json` + `ADMIN_USER_GROUP_IDS` env var; server actions enforce via `requireFeatureAccess()`; admin page at `/admin`
- PR merge strategy: always use merge commits (`--merge`), never squash
- Shared-file guard: `shared-manifest.json` + `scripts/shared-manifest.mjs`; a listed file changes in all three repos (mp-charts, mp-senior-care, event-manager) or not at all, Dependabot bumps to a listed file included; a hash is never edited by hand
