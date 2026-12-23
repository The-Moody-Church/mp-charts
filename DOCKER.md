# Docker Deployment Guide

This project supports both production deployment and local development using Docker.

## Files Overview

- **`Dockerfile`** - Production multi-stage build
- **`Dockerfile.dev`** - Development build for hot reload
- **`docker-compose.yml`** - Production configuration with Caddy network
- **`docker-compose.override.yml`** - Development overrides for Codespaces/local testing

## Development in VS Code Codespace

The override file automatically configures the environment for development with:
- Hot reload via volume mounts
- Dev server (`npm run dev`) instead of production build
- Direct port access without external network
- File watching enabled for containers

### Start development environment:

```bash
# Ensure .env file exists
cp .env.example .env
# Edit .env with your Ministry Platform credentials

# Start in development mode (override file is automatically used)
docker-compose up

# Or run in background
docker-compose up -d

# View logs
docker-compose logs -f mp-charts

# Stop
docker-compose down
```

### Access the application:

In Codespaces, VS Code will automatically forward port 3000. Look for the "Ports" tab in the terminal panel.

### Run commands inside the container:

```bash
# Generate Ministry Platform types
docker-compose exec mp-charts npm run mp:generate:models

# Run tests
docker-compose exec mp-charts npm test

# Install new packages
docker-compose exec mp-charts npm install <package-name>

# Access shell
docker-compose exec mp-charts sh
```

### Rebuild after dependency changes:

```bash
docker-compose down
docker-compose up --build
```

## Production Deployment

For production deployment with Cloudflare Tunnel (or other reverse proxy):

### 1. Remove or rename the override file:

```bash
# Option 1: Remove it
rm docker-compose.override.yml

# Option 2: Rename it to keep for later
mv docker-compose.override.yml docker-compose.override.yml.disabled
```

### 2. Ensure the network exists:

```bash
docker network create caddy_network
```

> **Note**: The network is named `caddy_network` for legacy/consistency reasons, but it works with any reverse proxy (Caddy, Cloudflare Tunnel, Nginx, etc.).

### 3. Pull the latest image:

```bash
docker-compose pull
```

### 4. Start production container:

```bash
docker-compose up -d
```

### 5. Configure your reverse proxy:

The container runs on port **3000** internally and is accessible by container name: `mp-charts`

**For Cloudflare Tunnel:**
```bash
# In your cloudflared tunnel configuration
cloudflared tunnel route dns <tunnel-name> your-domain.com

# Configure the tunnel to route to:
# Service: http://mp-charts:3000
```

**For Caddy (if still using):**
```caddyfile
your-domain.com {
    reverse_proxy mp-charts:3000
}
```

**For Nginx:**
```nginx
location / {
    proxy_pass http://mp-charts:3000;
}
```

## CI/CD with GitHub Actions

This project builds its Docker image in GitHub Actions and pushes it to GitHub Container Registry (GHCR): `ghcr.io/the-moody-church/mp-charts`. Deploys stay manual.

### Automated Workflow

The workflow (`.github/workflows/docker-build-push.yml`):

1. **Triggers on** every push to any branch, and on nothing else. There is no `pull_request` trigger: a pull request is checked by the push run of its head branch.

2. **Jobs**:
   - `security-lint` and `verify` use no secrets and no registry, and their token is `contents: read` only, so they also run for Dependabot. `verify` runs the npm audit gate, lint, tests and `next build`, then builds the image locally and scans it with Trivy.
   - `build-scan-and-push` runs only when `verify` passes, and not for Dependabot. Two steps can stop it before anything is built: "Refuse a publicly pullable package" and "Require the fork pull test" (see [Registry access](#registry-access)). It builds for `linux/amd64` only (both servers are Intel), pushes `ghcr.io/the-moody-church/mp-charts:<sha>`, and scans that image with Trivy (fails on CRITICAL or HIGH; unfixed vulnerabilities are ignored).

3. **Tags**:
   - Every build gets the full Git SHA as its tag.
   - `dev` is moved by every push to a branch other than `main` (the most recent branch push wins).
   - `latest` and `main` are moved only by pushes to `main`.
   - `buildcache` holds the build's layer cache, and `visibility-probe` is an empty image used by the check described under [Registry access](#registry-access). Neither is an app image.

### Required GitHub Secrets

Add this secret to the GitHub repository (Settings → Secrets and variables → Actions):

| Secret Name | Description | How to Generate |
|-------------|-------------|-----------------|
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | Stable Server Actions key, so open tabs survive a redeploy. Build time only: the container's runtime env does not need it | `openssl rand -base64 32`; see [Server Actions encryption key](#server-actions-encryption-key) |

The registry needs no secret: the workflow logs in to `ghcr.io` with its own `GITHUB_TOKEN`, so there is no deploy token to create, store or renew. Until December 2026 images went to GitLab Container Registry with a `GITLAB_DEPLOY_USERNAME` / `GITLAB_DEPLOY_TOKEN` pair; the workflow no longer reads those secrets.

### Registry access

The image carries the Server Actions key (see [Exposure](#server-actions-encryption-key)), and this repository is **public**. So whoever can pull the image can read the key, and three separate questions have to be answered.

**Who can start the push job.** Only a push to this repository. The workflow starts on `push` only, so a pull request from someone else's fork never runs it here. A push inside their fork runs in that fork, with that fork's token and without this repository's secrets. Do not add a `pull_request_target` or `workflow_run` trigger: both would run with this repository's write token and secrets.

**Which token can reach the registry.** Only the `build-scan-and-push` job's: it alone is granted `packages: write`. A workflow-level `permissions: contents: read` covers the other jobs, and `audit-nightly.yml` has the same block. Without it they got the repository default, which is read-only but includes `packages: read`, and `verify` and the nightly audit run `npm ci` (for Dependabot's bumps too), so an install script could have pulled the private image. Every checkout in those two workflows sets `persist-credentials: false`, so the token is not left in the working tree's git config either.

**Who can pull.** The package must be **private**. Two checks run before the build that holds the key, and either one stops the job:

1. **"Refuse a publicly pullable package"** (anonymous pulls). It pushes an image with nothing in it as `:visibility-probe` and asks for it with no credentials. If that pull succeeds the job stops, and so does it when the check cannot tell. As a control, the same request for a known public image must succeed first.
2. **"Require the fork pull test"** (pulls by a fork's pull request). It stops the job until `FORK_PULL_TEST` in the workflow file says `denied`. It says `not-run` today, so **no app image can be pushed to GHCR yet**. See [the fork pull test](#the-fork-pull-test) below.

`src/server-actions-key-wiring.test.ts` pins the trigger, the permissions, the checkouts, the login and both checks.

#### If the package is public

GitHub's Actions documentation says a package first created by a workflow "inherits the visibility and permissions model of the repository where the workflow is run". That is what happened here: on 2026-12-23 the first push from this workflow created the package **public**, and the check stopped the job. Only the empty `:visibility-probe` image was in it.

Getting back to a private package is an owner task in the package's settings, and nothing in the workflow can do it. The steps below come from GitHub's documentation and **have not been tried here**:

1. Package settings → Danger Zone → **Change visibility** → Private. GitHub's packages documentation says "Once you make a package public, you cannot make it private again", so this may be refused.
2. If it is refused, check that the package holds nothing but `:visibility-probe`, then delete the package.
3. Create it again **by hand, not by re-running the workflow** (the workflow would create it public again). Log in to `ghcr.io` with a personal access token that has `write:packages` and push an empty image as `ghcr.io/the-moody-church/mp-charts:visibility-probe`. The same documentation says a package you publish yourself starts private.
4. In the package's settings, under "Manage Actions access", add this repository with the **Write** role, or the push job's token is refused.
5. Confirm with no credentials: `curl -s -o /dev/null -w '%{http_code}' 'https://ghcr.io/token?scope=repository:the-moody-church/mp-charts:pull'` must print `401`. Then run the fork pull test before anything else.

If app images had already been pushed while the package was public, rotate the key too (see [Server Actions encryption key](#server-actions-encryption-key)).

#### The fork pull test

**Not run yet.** GitHub's packages documentation says: "If you grant a public repository access to private packages, forks of the repository may be able to access the private packages." This repository is public, and step 4 above grants it access. A pull request from a fork runs in this repository with a read-only token, and the fork chooses the workflow file: `codeql.yml` already runs on `pull_request`, and a fork can add or edit a workflow. If such a run can ask for `packages: read` and pull the package, then whoever can get a pull request's workflows to run here can read the key. Today that needs an approval only for a first-time contributor. The anonymous check cannot see any of this, because it sends no token.

The test is safe while the package holds only the empty `:visibility-probe` image:

1. The package is private and this repository has Actions access to it (the state it will be used in).
2. From a second GitHub account that is not a member of the organisation, fork this repository. On a branch, add a workflow that starts on `pull_request`, sets `permissions: { packages: read }`, logs in to `ghcr.io` with `GITHUB_TOKEN`, and runs `docker pull ghcr.io/the-moody-church/mp-charts:visibility-probe`.
3. Open a pull request from that branch to this repository and let its workflows run (approve the run if GitHub asks). Do not merge it.
4. **Pull refused:** set `FORK_PULL_TEST: denied` in the step "Require the fork pull test", write the date and the pull request number in the comment beside it, and record the result here.
5. **Pull succeeded:** leave `FORK_PULL_TEST` alone. The image cannot live in a package this repository's token can read. The choices are then: push to a package that does not grant this repository Actions access, which needs a stored credential again; keep this app on GitLab with a renewed deploy token; or make the repository private. Requiring approval for every outside contributor's pull request lowers the risk but does not close it.

### Server Actions encryption key

`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` keeps Server Actions working in a browser tab that was opened before a redeploy. The Dockerfile step is the same as event-manager's and mp-senior-care's; like music-tools, this repo sets it in CI only and refuses to build without it.

**What it fixes.** Next.js derives every Server Action's ID from this key at build time. Without a key, every build generates a random one, so every deploy renames every action. A tab that loaded the previous build still sends the old IDs, so its next action fails with `Failed to find Server Action` until the page is reloaded. Sign-out is a Server Action, so it fails too. With the same key on every build, an action keeps its ID for as long as its file and export name stay the same. Measured on Next 16.3.8 (89 actions): two clean builds without a key shared **0 of 89** IDs, and two with the same key shared **89 of 89**. A server started from the second build accepted the sign-out ID from the first. For the sign-out ID from a keyless build it answered with `x-nextjs-action-not-found: 1`. On Next 16.3.x that response was `404`. **Since Next 16.4 it is `409 Server Action unavailable.`, and `400` for an ID that is not well-formed**, set in `dist/server/app-render/action-handler.js`, `getUnrecognizedActionStatusCode`. The header, the client's `UnrecognizedActionError` and the logged `Failed to find Server Action` text are unchanged, so anything watching for this case should key on the header, not the status. The 89-of-89 result was measured within one Next version. Across 16.3.8 → 16.4.2, the ID derivation in `crates/next-custom-transforms/src/transforms/server_actions.rs` (`generate_server_reference_id`, sha1 of salt + file + export) is unchanged, so IDs should survive that upgrade too. That is read from source, not measured.

**Generate it once:** `openssl rand -base64 32` (32 random bytes, base64: an AES-256 key). Paste the output straight into the repository secret below. Never commit it, and never put it in an issue, PR or log.

**Where it is set: one place, at build time.**

1. **GitHub Actions repository secret** `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (Settings → Secrets and variables → Actions). Only the `build-scan-and-push` job passes it to the Docker build, as a BuildKit secret, so it never appears in build args, `ENV` or `docker history`.
2. **Not in the container's runtime environment.** Leave it out of the `.env` that `docker-compose.yml` loads.

Why the runtime env does not need it (read from Next 16.3.8's source; re-checked against 16.4.2 on 2026-10-21, unchanged apart from error-code wrappers):

- **Action IDs are fixed at build time.** `next build` takes the key from `process.env` or generates a random one (`dist/server/app-render/encryption-utils-server.js`, `generateEncryptionKeyBase64`, called from `dist/build/index.js`). `dist/build/turbopack-build/impl.js` hands it to Turbopack, which salts every action ID with it, and to the manifest loader, which writes it into `.next/server/server-reference-manifest.json` (`dist/shared/lib/turbopack/manifest-loader.js`). At runtime an incoming action ID is only looked up in that manifest (`dist/server/app-render/action-handler.js`); the key is not consulted. Measured too: a standalone server started with a different runtime key, or with none, still accepted the build's sign-out ID.
- **The only runtime reader** is `getActionEncryptionKey` in `dist/server/app-render/encryption-utils.js`: `process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY || serverActionsManifest.encryptionKey`. It encrypts the values an inline Server Action, or a `"use cache"` function, closes over (`encryptActionBoundArgs` / `decryptActionBoundArgs` in `dist/server/app-render/encryption.js`). With the runtime env unset it uses the manifest's copy, which is the build key, so even a closure would stay valid across deploys. This app has no such closures today: every `"use server"` is a file-level directive, and every `"use cache"` function is a module-level function, so none closes over anything.
- So a runtime copy can only add risk. If it ever differed from the build's key (a rotation applied to one place only), any closure value encrypted at build time would fail to decrypt.

event-manager's and mp-senior-care's `.env.example` say to set the key "AND on the runtime host". That is harmless while the two values match, but unnecessary.

**When the secret is absent.** In CI, `build-scan-and-push` stops at its "Require NEXT_SERVER_ACTIONS_ENCRYPTION_KEY" step, before the registry login, with an `::error::` line. The step tests the value and never prints it, and Dependabot runs never reach it, since the whole job is skipped for them. Without that step nothing would fail: build-push-action drops an empty secret with only the warning `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY= is not a valid secret`, and the keyless `npm run build` layer would be written to the registry `:buildcache`, where the main build of the same tree would reuse it (see below). Local builds, the `verify` job and Dependabot runs have no secret by design: the Dockerfile's mount is optional, so they still build, with a throwaway key: the old behaviour. A blank value is treated the same as unset. Leave it blank for local development.

**If the key changes** (deliberate rotation, or a different value by mistake), the first image built with the new key renames every action. Tabs that stay open across that one deploy fail their next action and work again after a reload, which is what used to happen on every deploy. Sessions are unaffected: they are signed with `BETTER_AUTH_SECRET`.

**The build cache does not notice a key change.** BuildKit leaves secrets out of the layer cache key. A build whose Docker context is unchanged therefore reuses the cached `npm run build` layer, along with whatever key, or none, that layer was built with. This was measured: a build with a new secret over an identical context came out `CACHED` and shipped the old key. Commits that touch only `.github/`, `.claude/` or a root-level `*.md` other than `README.md` produce such builds. `.dockerignore`'s `*.md` matches only the context root, so `README.md` (re-included by `!README.md`) and everything under `docs/` are in the Docker context, and a commit touching them re-runs `npm run build` with the current secret. In practice:

- After a rotation, the new key ships only with a build that actually re-runs the builder stage, i.e. a commit that changes something in the Docker context (an edit under `docs/` is enough). Re-running an old run does not.
- To check that the key is stable, without printing it, hash the action-ID set of two images built from commits that did not touch any Server Action. The same hash means the same key:

  ```bash
  docker run --rm --entrypoint node ghcr.io/the-moody-church/mp-charts:<sha> -e 'const m=require("/app/.next/server/server-reference-manifest.json");console.log(require("crypto").createHash("sha256").update(Object.keys(m.node).sort().join("\n")).digest("hex"))'
  ```

**Exposure.** Next writes the key into the image's build output, so anyone who can pull the image can read it. That is why the GHCR package must be private, why CI checks on every build that nobody can pull it anonymously, and why no image is pushed until a fork's pull has been tested (see [Registry access](#registry-access)). It is not in `.next/static`, so browsers never receive it. It is not an authentication secret: every Server Action still checks the session, and action IDs are visible in the client bundles anyway. What it protects is the encrypted values that inline Server Actions capture. Treat it as a secret all the same; if it leaks, rotate it, at the cost of one round of reloads.

### Pulling Images

After the workflow runs, pull images from GitHub Container Registry. The package must be private (see [Registry access](#registry-access)), so the host needs a one-time login with a GitHub personal access token that has the `read:packages` scope and access to the package:

```bash
# Login to GHCR (username: the GitHub account; password: the read:packages token)
docker login ghcr.io

# Pull latest image
docker pull ghcr.io/the-moody-church/mp-charts:latest

# Pull a specific build (tags are full 40-character commit SHAs)
docker pull ghcr.io/the-moody-church/mp-charts:<sha>
```

### Using Pre-built Images

The repository's `docker-compose.yml` uses the GHCR image:

```yaml
services:
  mp-charts:
    image: ghcr.io/the-moody-church/mp-charts:latest
    restart: unless-stopped
    env_file:
      - .env
    networks:
      - caddy_network
```

**To deploy or update:**

```bash
# Pull latest image from registry
docker-compose pull

# Restart with new image
docker-compose up -d

# View logs
docker-compose logs -f mp-charts
```

**To use a specific version:**

```yaml
services:
  mp-charts:
    image: ghcr.io/the-moody-church/mp-charts:<sha>  # Use a specific commit SHA
```

### Workflow Features

- **Build caching**: Uses registry cache for faster builds
- **One platform**: `linux/amd64` only
- **Security first**: Builds fail if critical or high vulnerabilities are detected
- **Dependabot coverage**: `verify` builds and scans every dependency PR without secrets and without pushing
- **Reproducible**: SHA tags allow exact version tracking

## Dependency Management with Dependabot

This project uses Dependabot to automatically keep dependencies up-to-date and secure.

### What Dependabot Monitors

The configuration (`.github/dependabot.yml`) monitors three areas:

1. **GitHub Actions** (weekly)
   - Updates workflow actions (e.g., `actions/checkout@v4` → `@v5`)
   - Ensures CI/CD pipeline uses latest secure versions

2. **Docker Base Images** (weekly)
   - Updates the pinned `node:24.x.y-alpine` tag in Dockerfiles, one PR per Node 24 patch release
   - Never proposes a new Node major (ignored in `dependabot.yml`; a major is a deliberate change)

3. **npm Dependencies** (weekly)
   - Updates packages in `package.json` and `package-lock.json`
   - Groups minor/patch updates to reduce PR noise
   - Major version updates get individual PRs

### How It Works

- **Automatic PRs**: Dependabot creates pull requests for updates
- **Security Priority**: Security updates are created immediately
- **Grouped Updates**: Minor and patch updates grouped together
- **Release Notes**: Each PR includes changelog and compatibility info
- **CI Testing**: All PRs run through the full CI pipeline (build, scan, test)

### Managing Dependabot PRs

```bash
# Review the PR on GitHub
# Check CI status (all checks must pass)
# Review changelog and breaking changes

# Merge via GitHub UI or:
gh pr merge <pr-number> --auto --squash
```

### Dependabot vs Trivy

Both tools work together for comprehensive security:

| Tool | What It Scans | When It Runs |
|------|---------------|--------------|
| **Dependabot** | Source code dependencies (npm, Docker base images, GitHub Actions) | Weekly + immediate for security |
| **Trivy** | Built Docker images (OS packages, runtime dependencies) | Every commit/PR to main |

**Example workflow:**
1. Dependabot detects vulnerable `next` package → Creates PR
2. PR triggers CI → Builds Docker image → Trivy scans image
3. Both checks pass → Merge PR → Auto-deploy with updated dependency

## Environment Variables

Required environment variables (see [.env.example](.env.example)):

```env
# Better Auth + MP sign-in (the TM.Widgets OIDC client)
OIDC_CLIENT_ID=TM.Widgets
OIDC_CLIENT_SECRET=your_client_secret
BETTER_AUTH_SECRET=your_generated_secret   # openssl rand -base64 32; at least 32 characters
BETTER_AUTH_URL=https://your-app.example.org  # origin only; https except http://localhost

# Ministry Platform API
MINISTRY_PLATFORM_CLIENT_ID=your_client_id
MINISTRY_PLATFORM_CLIENT_SECRET=your_client_secret
MINISTRY_PLATFORM_BASE_URL=https://your-mp-instance.com/ministryplatformapi

# Public URLs
NEXT_PUBLIC_MINISTRY_PLATFORM_FILE_URL=https://your-mp-instance.com/ministryplatformapi/files
NEXT_PUBLIC_APP_NAME=MP Tools
```

There is no `NEXTAUTH_*` or `OIDC_WELL_KNOWN_URL` variable: the app reads none of them (explicit OAuth
endpoints, no discovery). `BETTER_AUTH_URL` and `MINISTRY_PLATFORM_BASE_URL` are validated by `src/lib/env.ts`
when the auth module loads, like the secret (`next build` is exempt). A bad value does not stop the container:
every auth request returns 500 and the log names the variable (`[env] BETTER_AUTH_URL is not set.`, never the
value), so check the log after a deploy, not just whether the container is up.

`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` does not belong here: it is a build-time GitHub Actions secret only (see [Server Actions encryption key](#server-actions-encryption-key)).

## Troubleshooting

### Port already in use

```bash
# Check what's using port 3000
lsof -i :3000

# Stop existing Next.js dev server
# Or change port in docker-compose.override.yml
```

### Changes not reflecting

```bash
# Rebuild the container
docker-compose down
docker-compose up --build

# Clear Next.js cache
docker-compose exec mp-charts rm -rf .next
```

### Module not found errors

```bash
# Reinstall dependencies in container
docker-compose exec mp-charts npm ci

# Or rebuild from scratch
docker-compose down -v  # Remove volumes
docker-compose up --build
```

### Permission issues

The container runs as non-root user `nextjs` (UID 1001) in production. For development, it runs as root to allow volume mounts.

## Switching Between Dev and Production

### Development → Production:

```bash
docker-compose down
mv docker-compose.override.yml docker-compose.override.yml.disabled
docker-compose up -d
```

### Production → Development:

```bash
docker-compose down
mv docker-compose.override.yml.disabled docker-compose.override.yml
docker-compose up -d
```

## Docker Commands Reference

```bash
# Start services
docker-compose up              # Foreground
docker-compose up -d           # Background

# Stop services
docker-compose down            # Stop and remove containers
docker-compose down -v         # Also remove volumes

# Rebuild
docker-compose build           # Build images
docker-compose up --build      # Rebuild and start

# View logs
docker-compose logs            # All logs
docker-compose logs -f         # Follow logs
docker-compose logs mp-charts  # Service-specific logs

# Execute commands
docker-compose exec mp-charts <command>

# View running containers
docker-compose ps

# Restart service
docker-compose restart mp-charts
```

## Architecture Notes

### Production Build (Dockerfile)
- Multi-stage build for minimal image size (~150MB)
- Node.js 24 Alpine base
- Standalone output mode (no node_modules in runtime)
- Runs as non-root user for security
- Optimized layer caching
- Exposes port 3000 internally (no public ports, accessed via reverse proxy)

### Development Build (Dockerfile.dev)
- Single stage for faster builds
- Volume mounts for hot reload
- Includes all dev dependencies
- File watching enabled
- No build optimization
- Exposes port 3000 for direct access

### Network Architecture

**Production:**
- External `caddy_network` (legacy name, works with any reverse proxy)
- No ports exposed to host (Cloudflare Tunnel or reverse proxy handles routing)
- Container accessible at `http://mp-charts:3000` within the network

**Development:**
- Default bridge network (isolated)
- Port 3000 exposed to host for direct access
- Hot reload via volume mounts

## Next Steps

1. Set up your `.env` file with Ministry Platform credentials
2. Run `docker-compose up` to start development environment
3. Access http://localhost:3000 (or Codespace forwarded port)
4. Make changes and watch them hot reload
5. When ready for production, disable override file and deploy

For more information, see [README.md](README.md) and [CLAUDE.md](CLAUDE.md).
