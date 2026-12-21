# Session summary — 2026-12-21

## Dependencies + Next security batch + Node 24.24.0 — COMPLETED (#348)

Branch `deps/2026-12-21`, the same change in mp-charts, event-manager, mp-senior-care and music-tools, soaked together.
Replaces Dependabot #347, #346, #345, #341, #340, #336 (its group PR proposed next 16.5.1, which is not patched).

next 16.4.6 → 16.5.3 (Next's 2026-12-15 security batch, 5 high + 3 medium, fixed in 16.5.2; none reaches our config: image optimizer off, no streaming route handler, default `distDir`, self-hosted, no query matchers, no `next/font/google`; the `<Link>` XSS not ruled out), vite 8.3.6 → 8.4.4 (via vitest; GHSA-p4f5-76q4-ffq7, critical dev-server RCE, not in the image but it failed the audit gate and every nightly since 12-17), better-auth 1.7.29 → 1.7.31 (lockfile only, range kept; same endpoint paths; cookie-cache and online-manager changes checked), Node base image 24.22.3 → 24.24.0 (security release of 2026-12-07), minimatch 11.0.18, and the open minor/patch groups (Radix, lucide-react, react-hook-form, @hookform/resolvers, jsdom, eslint-config-next, geist, …). Only versions published by 2026-12-18 (`npm --before`). @testing-library/jest-dom 8 (major) left out. `check:standalone` failed closed on Next 16.5's new IIFE form of client-reference manifests (no source map); `isDataManifest` now accepts that exact shape when its code names nothing that loads anything, with tests (lib byte-identical in all four).

Why now: the nightly audit failed every night from 2026-12-17 on vite GHSA-p4f5-76q4-ffq7, which also blocks any `main`
deploy (the gate counts vite as production through better-auth's optional vitest peer). Production was unaffected: vite is
not in the image.

better-auth 1.7.29 → 1.7.31 review: no new advisories since 2026-12-01. The 126 endpoint paths in dist (core + plugins) are
identical, and `/get-session`, `/sign-in/social`, `/callback/:id` are unchanged. On our paths: `setSessionCookie` and
`setCookieCache` now skip sessions marked "outside the store", which only the separate api-key package marks (not
installed); compact cookie-cache parsing is stricter (we use `jwe`); the browser online manager re-reads `navigator.onLine`
on setup (SessionGuard's polling; exercised by the soak).

Checks: tsc, lint, full tests (incl. `node-base-image.test.ts`), audit gate (0 violations), build + `check:standalone` pass.
Soaked on `:dev` in all four together 2026-12-21 (`node -v` v24.24.0, warm-up on attempt 1, no `[auth]`/`[env]`/error lines); owner approved, merged and deployed.
