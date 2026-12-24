# Session summary — 2026-12-23

## Shared-file guard, first version — PR OPEN (#353)

Branch `chore/shared-file-manifest`. mp-charts only; the siblings are not touched by this PR. Not merged in this session.

### Why

mp-charts, mp-senior-care and event-manager carry copies of one stack. The copies are being converged so that every
shared file is byte-identical in all three, ahead of a move into one repository. Nothing kept a converged file
converged: a fix in one repo left the other two behind without any signal. This adds the signal.

### What was built

- `scripts/shared-manifest-lib.mjs`: the rule, pure and unit-tested (`scripts/shared-manifest-lib.test.ts`).
- `scripts/shared-manifest.mjs`: the CLI (`--check`, `--compare`, `--write`). Plain node and git, no new dependency.
- `shared-manifest.json`: sha256 of the raw bytes of each shared path, plus the hand-edited `exempt` and `pending`
  lists. The first commit carries the two lists and an empty `files`; the second seeds `files` with `--write`,
  because `--write` requires clean trees and records the commits it hashed.
- `shared-drift.json`: hotfix waivers, `[]`.
- `vitest.config.ts`: the new lib joins `coverage.include`.
- `CLAUDE.md`: a "Shared-file guard" section.

### Seeded state

`node scripts/shared-manifest.mjs --write <mp-senior-care clone> <event-manager clone>`, all three clones clean:

- **139 listed**: every path that is tracked and byte-identical in all three, minus exemptions.
- **22 exempt entries**: `package.json`, the lockfile, `docker-compose*.yml`, `public/manifest.json`, `next-env.d.ts`,
  `.env.example`, `.gitignore`, `scripts/audit-allowlist.json`, the build and CodeQL workflows, `dependabot.yml`, the
  landing and admin pages, the two per-app `'use server'` files with their tests, the guard's own two data files, and
  markdown, `.claude/` and `docs/`.
- **98 pending entries** (97 paths and the `models/` glob), by family: comments 32, tests 14, tooling 10,
  authorization 7, services and shell 27, auth and proxy 8 (after the review fix below: `src/lib/rate-limit.test.ts`
  was first filed under tests). "comments" was measured, not assumed: those files print
  the same code in all three once comments are stripped (TypeScript printer), and the Dockerfile matches once comment
  lines are removed. Two of the 32 also differ in the layout of one statement.
- `--compare` after seeding: (a) 0, (c) 0, no waivers, and (b) 17: same-path files that exist in both siblings and
  not here. They cannot be named in this public repository, so `--compare` cannot exit 0 until a sibling-only list
  exists. Since the review fixes it exits 3 for that state and 1 only for drift.
  Of the 571 paths under the `models/` glob, 544 are identical in all three.

### Checks

After the review fixes: `npm run lint` (exit 0), `npx tsc --noEmit` (exit 0), `npm run test:run` (116 files, 2578
tests; 113 in the guard's file), `npm run test:coverage` (thresholds pass), `node scripts/audit-gate.mjs` (0 violations)
and `--check` (139 listed files match).

### CodeQL finding on the first push, fixed

CodeQL flagged two high alerts on the PR, both "Potential file system race condition": the CLI and the test read a
listed file with `lstatSync(path).isFile()` followed by `readFileSync(path)`. Both now open the path once
(`O_RDONLY | O_NOFOLLOW`), then `fstat` and read that descriptor, so there is no gap between the check and the read and
a symlink is still refused.

### Review fixes (2026-12-24)

Two reviewers reproduced 20 findings on the first version (2 serious, 18 minor, several of them the same gap seen
twice). Each was reproduced again on scratch clones of the three repositories before it was touched, and each code
fix has a test that fails on the code before it (26 unit tests against the old lib's behaviour, all 10 end-to-end
tests against the old CLI, and one against the old manifest). The test file now also runs the CLI end to end on three throwaway git repositories under the system's
temporary directory: real commits, exit codes, symlinks, a file mode, skip-worktree, an inherited `GIT_DIR`.

Fixed in code:

- **The check passed with nothing listed** (serious). `--check` and the test now fail on an empty `files` and on a
  `files` without one of four `REQUIRED_LISTED` paths, so a bad conflict resolution or a hand edit cannot turn the
  guard off. Where git can list tracked files, a listed path must be tracked. What is left (a single line removed or
  rehashed by hand, floor intact) cannot be seen from one repository; CLAUDE.md says so and gives `--compare` its
  place before merge.
- **`--compare` could not tell drift from the 17 sibling-only paths**: exit 1 is drift, exit 3 is "no drift, only
  paths the siblings have and mp-charts does not", and the last line counts the two apart.
- **Waivers**: one dated more than 14 days ahead warns in the test and is a `--compare` finding; every waiver in force
  is listed in its own counted section. Expiry dates are UTC, now documented.
- **`--compare` also reports** a listed path whose file mode differs between clones, a tracked symlink at a shared
  path, and a sibling that has the manifest without the guard's files. Its first line gives each clone's branch and
  distance from its upstream; a detached or behind clone is noted (also by `--write`).
- **`--write` also refuses** skip-worktree or assume-unchanged files, a listed path that became a symlink (it was
  dropped as "gone"), a shared file whose name cannot be written (it was skipped without a word), two clones
  reporting one HEAD, and a symlinked `shared-manifest.json` (it wrote through the link; it now writes a new file and
  renames it into place).
- **git is run without the `GIT_*` location variables**, so a hook or `git rebase --exec` no longer makes every clone
  read as mp-charts.
- **Reading files**: a path that reaches its file through a symlinked directory is refused, `.git` is refused in any
  capitalisation, and the test reads files with the CLI's own function, so `--check` and the test cannot part. In
  mp-charts `--check` now fails, as the test did, when git cannot list tracked files.
- **A CRLF checkout** gets an error that names line endings instead of 133 bare hash mismatches.
- **Two pending reasons** were wrong: `src/lib/rate-limit.test.ts` tests code that converges in the authorization
  settlement, so it moved there (a new test keeps a `tests` entry from sitting beside heavier pending code), and the
  `audit-nightly.yml` reason now says the differing copy is this repo's.

Decided and documented, not coded:

- **Dependabot** (serious). It rewrites two listed files, and two more once they converge. They stay listed: the
  rule is that a listed file changes in all three or not at all, Node patch bumps already go into all the apps
  together by hand, and an exemption would have to grow with every converged workflow. The procedure for a bot PR is
  in CLAUDE.md, and the test's error message points to it.
- **`--write` still refuses a hand-edited manifest** in a dirty tree. The brief asks for clean trees without
  exception. CLAUDE.md now gives the two sequences: a list edit deletes the `files` line in the same commit, and a
  converged change to a listed file is one red commit followed by the manifest commit.
- **No `.gitattributes`**. `* -text` would settle line endings for good, but it changes checkout behaviour for the
  whole repository and would have to land in all three. Left for the owner; the guard documents and detects it.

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
  it as a finding. The test writes the warning straight to stderr with a `::warning::` prefix: Vitest's `agent`
  reporter, which turns itself on for AI coding agents, hides `console.warn` from passing tests.
- **Public repository.** The manifest names only paths that exist in mp-charts. In mp-charts the test fails on an
  exempt or pending entry that matches no tracked file here.
- **Globs are a small grammar of our own** (`*` inside a segment, `**` as a whole segment, everything else literal),
  so `(web)` and `[...all]` name themselves and no matcher package is needed.

### Follow-ups

- Copy the manifest, the three guard files and an empty `shared-drift.json` to mp-senior-care and event-manager.
  Until then their CI checks nothing. The three guard files are pending entries, so the next `--write` lists them.
- A sibling-only list for the same-path files that exist in the two siblings but not here.
- This package is still named `mp-next`. If it is renamed, `mp-charts` is already accepted.
