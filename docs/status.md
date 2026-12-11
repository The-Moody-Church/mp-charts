# Project Status

Quick-reference snapshot of current project state. Read this first at session start. For full details on any item, see the relevant session summary in `docs/sessions/`.

**Last updated**: 2026-11-30

## Recently Completed

> Retention note: rows older than 7 days are pruned per `.claude/rules/context-management.md`, except the
> 2026-06-2x rows, which are kept deliberately — no session summaries exist for 2026-06-23/24 or 2026-07-10,
> so these are the only in-repo record that #190/#191/#192 shipped.

| Date | Work | Issues | PR |
|------|------|--------|---|
| 2026-11-30 | **Dependency groups, one PR (replaces Dependabot #329, #328, #316, #313)** — COMPLETED (#335). next 16.4.6 (not a security release; Next's November advisories were fixed in 16.4.5), lucide-react, react-hook-form/@hookform/resolvers, tailwind-merge, vitest 5.1.2, jsdom 31 (tests only), eslint-config-next, postcss, cross-spawn 7.1.2 (dev, Windows-only advisory) and the rest of the open groups. tsc, lint, tests, audit gate, build + `check:standalone` pass. Soaked on `:dev` in all four together 2026-12-01 to 2026-12-11; owner approved, merged and deployed | — | #335 |
| 2026-11-30 | **Node base image 24.22.2 → 24.22.3** (security release of 2026-11-10) — COMPLETED (#333). Every `FROM` line; `node-base-image.test.ts` passes. Replaces Dependabot #311 (a bot PR builds no `:dev`). 24.23.0 (a minor released 2026-11-30) left for its own Dependabot PR. Soaked on `:dev` in all four together 2026-11-30 (`node -v` v24.22.3, warm-up fine, owner signed in silently to each); merged and deployed | — | #333 |
| 2026-11-30 | **better-auth 1.7.18 → 1.7.29 (lockfile only, range unchanged)** — COMPLETED (#331), soaked on `:dev` 2026-11-30 with the other three (owner signed in; no `[auth]`/`[env]` lines, no `id_token_hint omitted`). Replaces Dependabot #312 (1.7.27, opened before batch 7). No new advisories since the 11-03 batch; the dist diff leaves the cookie cache, `customSession`, rate limiter, origin check and endpoint list alone (same 30 endpoints, re-listed). On our paths: `getSession` clears its request-scoped session on null, `/get-session` sets `disableBody`, a `getAccountFields` hook we do not set; genericOAuth changes are discovery-only (no `discoveryUrl` here) and default email-verified parsing (our `getUserInfo` replaces it). tsc, lint, 2463 tests, audit gate, build + `check:standalone` pass. Merged and deployed 2026-11-30 | — | #331 |
| 2026-11-30 | **Batch 7: session cookie (audit N16, upstream f2af96d) — COMPLETED (#330), soaked on `:dev` 2026-11-30.** `cookieCache.strategy` `jwt` → `jwe`: `session_data` is now encrypted (`dir` + `A256CBC-HS512`, keyed from `BETTER_AUTH_SECRET`) instead of readable base64 carrying the real MP email, name, userGuid, IP, user agent and session token. `customSession` withholds `token`/`ipAddress`/`userAgent` (`withholdSessionFields`) on every `/get-session` path and from `auth.api.getSession`; the unused `firstName`/`lastName` split is gone. The deploy signs everyone out once (silent while their MP session is alive). Tests: jwe shape and no plaintext identity, an old jwt-build cookie ends at once, withheld fields on cache/store/in-process paths; mutants (strategy back to jwt: 3 fail; strip removed: 2 fail). Soak: owner signed out and in (no `id_token_hint omitted`), cookie seen as `dir`/`A256CBC-HS512` JWE, `/get-session` without the three fields, dashboard/contact/journey pages fine. Ported to event-manager #100, mp-senior-care #263, music-tools #216: soaked together on `:dev` and deployed 2026-11-30 | N16 | #330 |
| 2026-11-20 | **Batch 6: auth UI (#327)** — SessionGuard (warn and wait), sign-out always available, `CurrentUserProfile` DTO, `/signin` loop cap. Soaked, merged and deployed in all four (mp-charts #327, event-manager #98, mp-senior-care #260, music-tools #214). Batches 1–5 (2026-11-18/19/20) are in the session summaries | — | #327 |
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
