# Session summary — 2026-12-23

## Docker images move from GitLab to GitHub Container Registry — IN PROGRESS (PR open)

Branch `ci/move-to-ghcr`. CI now pushes `ghcr.io/the-moody-church/mp-charts`, the way event-manager's workflow already
does. The reason is the GitLab deploy token: such tokens expire after at most a year, and an expired one silently
breaks every `main` build. The workflow's own `GITHUB_TOKEN` cannot expire.

### What changed

- `.github/workflows/docker-build-push.yml`: a workflow-level `IMAGE`, login to `ghcr.io` with `github.actor` and the
  workflow's own `GITHUB_TOKEN`, `permissions: { contents: read, packages: write }` on `build-scan-and-push` only, Trivy
  given the same login (the package is private), and every `registry.gitlab.com` reference replaced. Pinned action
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

### Not done here (separate, owner-approved step)

- The production host still pulls `registry.gitlab.com/moodychurch/mp-charts`. The cutover is: the `image:` line in the
  host's compose file, the host's dev override file, the local `/deploy*` command files, and deleting the
  `GITLAB_DEPLOY_USERNAME` / `GITLAB_DEPLOY_TOKEN` repository secrets.
- **Do not run `/deploy` between merging this PR and that cutover.** After the merge `main` builds go to GHCR only, so
  GitLab's `:latest` stays on the previous commit. The old `/deploy` refuses on its revision check; new command files
  over the old host compose would pass the check on GHCR and then pull the stale GitLab image.
- The same move in mp-senior-care and music-tools.
