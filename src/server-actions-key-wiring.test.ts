import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

/**
 * NEXT_SERVER_ACTIONS_ENCRYPTION_KEY wiring (Dockerfile + CI).
 *
 * Next derives every Server Action ID from this key at build time. Without a
 * stable key each build renames every action, and a tab opened before a deploy
 * fails its next one, sign-out included, with "Failed to find Server Action".
 *
 * Both halves fail SILENTLY: if the Dockerfile stops reading the secret, or
 * the push job stops passing it, the image still builds (Next falls back to a
 * throwaway key) and nothing else in CI notices. Hence these source checks,
 * in the same spirit as the check:shells wiring test in src/app/layout.test.tsx.
 * The one loud part, the push job's fail-closed "Require …" step, is pinned
 * too, because losing it is just as silent.
 * See DOCKER.md, "Server Actions encryption key".
 */
const KEY = "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY";
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

/** The workflow split into the `verify` job and the `build-scan-and-push` job (the last one). */
function workflowJobs() {
  const wf = read(".github/workflows/docker-build-push.yml");
  const verify = wf.indexOf("\n  verify:");
  const push = wf.indexOf("\n  build-scan-and-push:");
  expect(verify).toBeGreaterThan(0);
  expect(push).toBeGreaterThan(verify);
  return { verifyJob: wf.slice(verify, push), pushJob: wf.slice(push) };
}

/** One step of a job, found by its exact `- name:`. */
function jobStep(job: string, name: string): string {
  const steps = job.split(/\n(?=\s*- name: )/);
  const matches = steps.filter((s) => s.trimStart().startsWith(`- name: ${name}\n`));
  expect(matches).toHaveLength(1);
  return matches[0];
}

describe("Server Actions encryption key wiring", () => {
  it("Dockerfile builder reads it as an optional BuildKit secret, never ARG/ENV", () => {
    const df = read("Dockerfile");
    // The mount, the existence check, the export from the secret file, then
    // the build, all in ONE RUN so the exported value reaches `next build`.
    expect(df).toMatch(
      /RUN --mount=type=secret,id=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \\\n\s+if \[ -f \/run\/secrets\/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \]; then \\\n\s+export NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="\$\(cat \/run\/secrets\/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY\)"; \\\n\s+fi; \\\n\s+npm run build$/m,
    );
    // ARG/ENV would put the key in `docker history` / the image config.
    expect(df).not.toMatch(/^\s*(ARG|ENV)\s+NEXT_SERVER_ACTIONS_ENCRYPTION_KEY/m);
    // Optional on purpose: verify and Dependabot builds have no secret.
    expect(df).not.toMatch(/required=true/);
  });

  it("only build-scan-and-push passes it; verify (runs for Dependabot) stays secret-free", () => {
    const { verifyJob, pushJob } = workflowJobs();
    // Neither a `secrets:` input on its image build nor any secrets.* expression.
    expect(verifyJob).not.toMatch(/^\s+secrets:/m);
    expect(verifyJob).not.toMatch(/\$\{\{\s*secrets\./);
    expect(jobStep(pushJob, "Build and push with SHA tag")).toMatch(
      /^ +secrets: \|\n +NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=\$\{\{ secrets\.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \}\}$/m,
    );
  });

  it("build-scan-and-push refuses to build when the repository secret is missing", () => {
    // build-push-action only WARNS on an empty secret, and BuildKit leaves
    // secret values out of the cache key, so a keyless `npm run build` layer
    // would land in :buildcache and be reused by main's build of the same
    // tree. This step is the only thing that turns a missing secret into a
    // failed run. See DOCKER.md, "Server Actions encryption key".
    const { pushJob } = workflowJobs();
    const step = jobStep(pushJob, `Require ${KEY}`);
    // Dependabot runs cannot read Actions secrets; they must never reach it.
    expect(step).toMatch(/^\s*if: github\.actor != 'dependabot\[bot\]'$/m);
    expect(step).not.toMatch(/continue-on-error/);
    expect(step).toMatch(new RegExp(`^\\s*SA_KEY: \\$\\{\\{ secrets\\.${KEY} \\}\\}$`, "m"));
    const test = step.indexOf('if [ -z "$SA_KEY" ]; then');
    expect(test).toBeGreaterThan(-1);
    expect(step.indexOf("exit 1", test)).toBeGreaterThan(test);
    // Tests the value and never prints it: the -z test is its only use.
    expect(step.match(/\$\{?SA_KEY\b/g)).toHaveLength(1);
    expect(step).not.toMatch(/set -x|printenv/);
    // It must run before the build that would write the layer to the cache.
    expect(pushJob.indexOf(`- name: Require ${KEY}\n`)).toBeLessThan(
      pushJob.indexOf("- name: Build and push with SHA tag\n"),
    );
  });
});

/**
 * The image carries the key, and this repository is public, so two more things
 * are silent if lost: who can start the job that pushes, and whether the
 * package it pushes to can be pulled by anyone. See DOCKER.md, "Registry
 * access" and "Exposure".
 */
describe("GHCR push: who can start it, and who can pull the result", () => {
  const wf = () => read(".github/workflows/docker-build-push.yml");
  /** Workflow lines that are not comments. */
  const code = (text: string) =>
    text
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"))
      .join("\n");

  it("starts on push only, so a fork's pull request never runs with the write token or the secret", () => {
    const text = wf();
    const start = text.indexOf("\non:\n");
    const end = text.indexOf("\n\n", start + 1);
    expect(start).toBeGreaterThan(-1);
    // pull_request_target and workflow_run would run a fork's change with this
    // repository's token and secrets; pull_request would add unreviewed runs.
    expect(text.slice(start + 1, end)).toBe("on:\n  push:\n    branches:\n      - '**'");
    expect(code(text)).not.toMatch(/pull_request|workflow_run|workflow_dispatch/);
  });

  it("grants packages: write to build-scan-and-push and to nothing else", () => {
    const { pushJob } = workflowJobs();
    const all = code(wf());
    // Two blocks and no third: the workflow-level default (next test) and the
    // push job's own.
    expect(all.match(/^\s*permissions:/gm)).toHaveLength(2);
    expect(all.match(/:\s*write\b/g)).toHaveLength(1);
    expect(pushJob).toMatch(
      /\n {4}if: github\.actor != 'dependabot\[bot\]'\n {4}runs-on: ubuntu-latest\n {4}permissions:\n {6}contents: read\n {6}packages: write\n {4}steps:\n/,
    );
  });

  it("leaves every other job with contents: read only, so its token cannot pull the package", () => {
    // With no workflow-level block, security-lint and verify got the
    // repository default, which includes `packages: read`. verify runs npm ci,
    // the tests and next build for every actor, Dependabot included, so an
    // install script there could have pulled the image that carries the key.
    const all = code(wf());
    expect(all).toMatch(/\npermissions:\n {2}contents: read\n(?! {2}\S)/);
    expect(all.match(/^permissions:/gm)).toHaveLength(1);
    // The only job-level block is the push job's: the others inherit the above.
    const { verifyJob } = workflowJobs();
    const lint = all.slice(all.indexOf("\n  security-lint:"), all.indexOf("\n  verify:"));
    expect(lint.length).toBeGreaterThan(0);
    expect(lint).not.toMatch(/permissions:/);
    expect(code(verifyJob)).not.toMatch(/permissions:/);
    expect(all).not.toMatch(/packages:\s*read|read-all|write-all/);
  });

  it("no checkout leaves the token on disk for later steps", () => {
    for (const file of [".github/workflows/docker-build-push.yml", ".github/workflows/audit-nightly.yml"]) {
      const steps = code(read(file)).split(/\n(?=\s*- name: )/).filter((s) => /uses: actions\/checkout@/.test(s));
      expect(steps.length).toBe(file.endsWith("audit-nightly.yml") ? 1 : 3);
      for (const step of steps) {
        expect(step).toMatch(/\n +uses: actions\/checkout@v\d+\n +with:\n +persist-credentials: false(\n|$)/);
      }
    }
  });

  it("the nightly audit, which also runs npm ci, gets contents: read only", () => {
    const nightly = code(read(".github/workflows/audit-nightly.yml"));
    expect(nightly).toMatch(/\npermissions:\n {2}contents: read\n(?! {2}\S)/);
    expect(nightly.match(/^\s*permissions:/gm)).toHaveLength(1);
    expect(nightly).not.toMatch(/:\s*write\b|packages:|secrets\./);
  });

  it("logs in with the workflow's own token and pushes only to the IMAGE package", () => {
    const { verifyJob, pushJob } = workflowJobs();
    expect(wf()).toMatch(/\nenv:\n(?: +#.*\n)* {2}IMAGE: ghcr\.io\/the-moody-church\/mp-charts\n/);
    const login = jobStep(pushJob, "Login to GitHub Container Registry");
    expect(login).toMatch(/^ +registry: ghcr\.io$/m);
    expect(login).toMatch(/^ +password: \$\{\{ secrets\.GITHUB_TOKEN \}\}$/m);
    // No stored registry credential, and no second registry.
    expect(code(wf())).not.toMatch(/gitlab/i);
    expect(code(wf()).match(/\$\{\{\s*secrets\.(\w+)/g)?.map((m) => m.replace(/.*\./, "")).sort()).toEqual([
      "GITHUB_TOKEN",
      "GITHUB_TOKEN",
      "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY",
      "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY",
    ]);
    // (verifyJob runs up to the push job, so it ends with that job's comment.)
    expect(code(verifyJob)).not.toMatch(/ghcr\.io|env\.IMAGE/);
  });

  it("refuses a publicly pullable package before the build that holds the key", () => {
    const { pushJob } = workflowJobs();
    const step = jobStep(pushJob, "Refuse a publicly pullable package");
    expect(step).not.toMatch(/continue-on-error|^\s*if: /m);
    // The check must be anonymous: no token of ours in this step.
    expect(step).not.toMatch(/\$\{\{\s*(secrets|github\.token)/);
    expect(code(step)).not.toMatch(/GITHUB_TOKEN|config\.json/);
    // Fail closed: only "refused" goes on; "public" and anything else stop.
    const branches = step.slice(step.indexOf('case "$result" in'));
    expect(branches).toMatch(/refused\*\)\n[^;]*\n\s*;;\n\s*public\)\n[^;]*\n\s*exit 1\n\s*;;\n\s*\*\)\n[^;]*\n\s*exit 1\n\s*;;/);
    // The control: the same request for a public image must succeed first.
    expect(step).toMatch(/if \[ "\$control" != "public" \]; then\n[^\n]*\n\s*exit 1\n/);
    const at = (name: string) => pushJob.indexOf(`- name: ${name}\n`);
    expect(at("Login to GitHub Container Registry")).toBeGreaterThan(-1);
    expect(at("Refuse a publicly pullable package")).toBeGreaterThan(at("Login to GitHub Container Registry"));
    expect(at("Refuse a publicly pullable package")).toBeLessThan(at("Build and push with SHA tag"));
  });

  it("stops before the build until a fork's pull has been tested and refused", () => {
    // A pull request from a fork runs here with this repository's read-only
    // token. Whether that token can pull the private package is untested, and
    // the anonymous check cannot see it. Only a recorded `denied` goes on.
    const { pushJob } = workflowJobs();
    const step = jobStep(pushJob, "Require the fork pull test");
    expect(step).not.toMatch(/continue-on-error|^\s*if: /m);
    // The value is a constant in the file, so changing it is a reviewed commit
    // and not a repository setting.
    expect(code(step)).toMatch(/\n {8}env:\n {10}FORK_PULL_TEST: [\w-]+\n {8}run: \|\n/);
    expect(code(step)).not.toMatch(/\$\{\{/);
    expect(code(step)).toMatch(
      /run: \|\n {10}if \[ "\$FORK_PULL_TEST" != "denied" \]; then\n[^\n]*\n {12}exit 1\n {10}fi\n/,
    );
    const at = (name: string) => pushJob.indexOf(`- name: ${name}\n`);
    expect(at("Require the fork pull test")).toBeGreaterThan(at("Refuse a publicly pullable package"));
    expect(at("Require the fork pull test")).toBeLessThan(at("Build and push with SHA tag"));
    // Nothing that carries the key may be pushed from a step before it.
    const before = code(pushJob.slice(0, at("Require the fork pull test")));
    expect(before).not.toMatch(/secrets: \|/);
    expect(before.match(/--push|push: true/g)).toEqual(["--push"]);
  });
});
