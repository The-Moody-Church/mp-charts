# Session summary — 2026-12-23

## Shared-file guard, first version — IN PROGRESS

Branch `chore/shared-file-manifest`. mp-charts only; the siblings are not touched by this PR.

### Why

mp-charts, mp-senior-care and event-manager carry copies of one stack. The copies are being converged so that every
shared file is byte-identical in all three, ahead of a move into one repository. Nothing kept a converged file
converged: a fix in one repo left the other two behind without any signal. This adds the signal.

### What was built

- `scripts/shared-manifest-lib.mjs`: the rule, pure and unit-tested (`scripts/shared-manifest-lib.test.ts`).
- `scripts/shared-manifest.mjs`: the CLI (`--check`, `--compare`, `--write`). Plain node and git, no new dependency.
- `shared-manifest.json`: sha256 of the raw bytes of each shared path, plus the hand-edited `exempt` and `pending`
  lists. This commit carries the two lists and an empty `files`; the next commit seeds `files` with `--write`,
  because `--write` requires clean trees and records the commits it hashed.
- `shared-drift.json`: hotfix waivers, `[]`.
- `vitest.config.ts`: the new lib joins `coverage.include`.
- `CLAUDE.md`: a "Shared-file guard" section.

### Decisions

- **Canonical repository by package name.** `--write` and `--compare` refuse unless `package.json`'s name is
  `mp-next` (this repo's name, inherited from the MPNext fork) or `mp-charts`. The siblings are identified the same
  way, so the two clone paths can be given in either order and no other repository can be hashed by mistake.
- **`--write` never drops a listed path because it drifted.** A listed path must stay identical in all three, be given
  an exempt or pending entry by hand, or be gone from all three. Otherwise a regeneration after a one-repo edit would
  quietly remove the file from the guard.
- **Pending graduates on its own.** A pending path named without a wildcard is listed by the next `--write` once the
  three copies match. A wildcard entry stays until someone removes it.
- **An expired waiver warns.** It never fails the test, so a date cannot block an urgent deploy. `--compare` reports
  it as a finding.
- **Public repository.** The manifest names only paths that exist in mp-charts. In mp-charts the test fails on an
  exempt or pending entry that matches no tracked file here.
- **Globs are a small grammar of our own** (`*` inside a segment, `**` as a whole segment, everything else literal),
  so `(web)` and `[...all]` name themselves and no matcher package is needed.

### Follow-ups

- Copy the manifest, the three guard files and an empty `shared-drift.json` to mp-senior-care and event-manager.
- A sibling-only list for the same-path files that exist in the two siblings but not here.
