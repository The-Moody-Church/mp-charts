# Session summary — 2026-12-22

## @testing-library/jest-dom 7.0.1 → 8.0.0 — COMPLETED (#349)

Branch `deps/jest-dom-8`, the same change in mp-charts, event-manager, mp-senior-care and music-tools. Replaces Dependabot
#339, left out of the 2026-12-21 dependency update because it is a major version.

8.0.0 (released 2026-11-19) has one breaking change: vitest below 5 is no longer supported. We run vitest 5.1.2. The
`@testing-library/jest-dom/vitest` entry that `src/test-setup.ts` imports still exists, its runtime dependencies are
identical to 7.0.1's, and the lockfile change is that one package. tsc (which pins the matcher types), lint, the full test
suite and the audit gate pass. It is a devDependency, so the production image is unchanged and no `:dev` soak is needed.

Merged after CI; no redeploy needed (the production image is unchanged).
