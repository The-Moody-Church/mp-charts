# Session summary — 2026-12-23

## Docker images move from GitLab to GitHub Container Registry — BLOCKED (PR open, do not merge)

Branch `ci/move-to-ghcr`. CI now pushes `ghcr.io/the-moody-church/mp-charts`, the way event-manager's workflow already
does. The reason is the GitLab deploy token: such tokens expire after at most a year, and an expired one silently
breaks every `main` build. The workflow's own `GITHUB_TOKEN` cannot expire.

### What changed

- `.github/workflows/docker-build-push.yml`: a workflow-level `IMAGE`, login to `ghcr.io` with `github.actor` and the
  workflow's own `GITHUB_TOKEN`, `permissions: { contents: read, packages: write }` on `build-scan-and-push` only, Trivy
  given the same login (the package has to be private), and every `registry.gitlab.com` reference replaced. Pinned action
  versions, the concurrency block, the image labels, amd64-only, the Dependabot gate and the step names are unchanged.
  `verify` still contains no `secrets.` expression.
- New step **"Refuse a publicly pullable package"**, between the login and the build. This was not in the plan. The
  image carries the Server Actions key, this repository is public, and GitHub's Actions documentation says a package
  first created by a workflow inherits the visibility of the repository the workflow runs in. Checking after the first
  push would have been too late, so the step pushes an empty image as `:visibility-probe`, asks for it with no
  credentials, and stops the job if the pull succeeds or if it cannot tell. The same anonymous request for a known
  public image must succeed first, so a broken check cannot pass silently. It runs on every build.
- `src/server-actions-key-wiring.test.ts`: four new tests pin the `push`-only trigger, `packages: write` on the push job
  alone, the `ghcr.io` login and the two secrets the workflow may read, and the new step (present, before the build,
  anonymous, fail-closed). Each was checked by breaking the workflow and watching it fail.
- Docs: `docker-compose.yml` image line, `DOCKER.md` (CI section rewritten; it also still claimed a `pull_request`
  trigger and an arm64 build, neither of which exists), `CLAUDE.md`, `.claude/rules/security.md`, `docs/status.md`.

### Fork pull requests

The workflow starts on `push` only. A pull request from someone else's fork does not start it here, so their code never
runs with the write token or the secret. A push inside their fork runs there with the fork's token and without this
repository's secrets. The trigger is now pinned by a test, because adding `pull_request_target` would undo this.

### First run, and the review that followed

- **The first run created the package public.** Run 51408669596 (commit `6d3f506`) passed `security-lint`, `verify` and
  CodeQL, then `build-scan-and-push` stopped at "Refuse a publicly pullable package", as designed. Checked with no
  credentials afterwards: GHCR issues an anonymous token, the tag list is `["visibility-probe"]`, and `:dev`, `:latest`,
  `:buildcache` and the SHA tag do not exist. **No image holding the Server Actions key has been pushed, so the key is
  not exposed and needs no rotation.** (An anonymous request for `:visibility-probe` answers 200 only when it accepts
  `application/vnd.oci.image.manifest.v1+json`: the probe is a single-platform OCI manifest, and without that type GHCR
  answers 404, which reads like "private". The token endpoint is the reliable signal: 401 for a private package.)
- **The remediation text was wrong.** It said to set the package to private in its settings. GitHub's packages
  documentation says "Once you make a package public, you cannot make it private again." The workflow's error message
  and DOCKER.md now say so and give the other way: delete the package and create it by hand, not through the workflow,
  which would create it public again. Not tried here. The docs no longer say the package "is" private.
- **A fork's pull request may be able to pull the private package.** The first version looked only at who can start
  the push job. GitHub's packages documentation says: "If you grant a public repository access to private packages,
  forks of the repository may be able to access the private packages." A fork's pull request runs here with a read-only
  token and a workflow file the fork chose (`codeql.yml` already runs on `pull_request`; the approval policy is
  first-time contributors only). Pulling the image is reading the key. Nobody has tested it: that takes a pull request
  from a second account. New step **"Require the fork pull test"** stops the job before the build until
  `FORK_PULL_TEST` in the workflow says `denied`. It says `not-run`. The test and both outcomes are in DOCKER.md,
  "The fork pull test".
- **The other jobs' token could read packages.** With no workflow-level `permissions:` block, `security-lint` and
  `verify` got the repository default, and their run logs show `Packages: read`. `verify` runs `npm ci`, the tests and
  `next build` for Dependabot too, so an install script could have pulled the private image. Now: workflow-level
  `permissions: contents: read` in `docker-build-push.yml` and `audit-nightly.yml`, and `persist-credentials: false` on
  every checkout in both.
- Tests: the permissions test now expects two blocks and pins the workflow-level one as `contents: read` only; new
  tests pin the checkouts, the nightly audit's block and the fork-pull step (present, before the build, no `if:` or
  `continue-on-error`, only `denied` goes on). Each was checked by breaking the workflow and watching it fail.

### Owner decisions needed before this can merge

1. Get the package private (DOCKER.md, "If the package is public"). Do **not** re-run run 51408669596: a re-run uses
   the workflow from `6d3f506`, which has no fork-pull step.
2. Run the fork pull test while the package holds only the empty probe image (DOCKER.md, "The fork pull test").
3. If the fork's pull is refused, record `denied` in the workflow. If it succeeds, the image cannot live in a package
   this repository's token can read: choose between a stored credential, staying on GitLab with a renewed token, or a
   private repository.

### Not done here (separate, owner-approved step)

- The production host still pulls `registry.gitlab.com/moodychurch/mp-charts`. The cutover is: the `image:` line in the
  host's compose file, the host's dev override file, the local `/deploy*` command files, and deleting the
  `GITLAB_DEPLOY_USERNAME` / `GITLAB_DEPLOY_TOKEN` repository secrets.
- **Do not run `/deploy` between merging this PR and that cutover.** After the merge `main` builds go to GHCR only, so
  GitLab's `:latest` stays on the previous commit. The old `/deploy` refuses on its revision check; new command files
  over the old host compose would pass the check on GHCR and then pull the stale GitLab image.
- The same move in mp-senior-care and music-tools.
