#!/usr/bin/env node
// @ts-check
/**
 * Shared-file guard: keeps the files mp-charts, mp-senior-care and
 * event-manager share byte-identical. The rule, the manifest format and the
 * reasons are in scripts/shared-manifest-lib.mjs; this file supplies git and
 * the file system.
 *
 *   node scripts/shared-manifest.mjs --check
 *   node scripts/shared-manifest.mjs --compare <mp-senior-care clone> <event-manager clone>
 *   node scripts/shared-manifest.mjs --write   <mp-senior-care clone> <event-manager clone>
 *
 * --check    What the test in `npm run test:run` does, from this repository
 *            alone: every path listed in shared-manifest.json exists here and
 *            has the listed sha256 (or the one a shared-drift.json waiver
 *            names). An expired waiver is a warning, never a failure.
 * --compare  Read-only report across the three clones (mp-charts only):
 *            (a) listed paths that differ or are missing in a clone,
 *            (b) same-path tracked files in two or more clones that are
 *            listed, exempt and pending nowhere, (c) a sibling whose own
 *            shared-manifest.json differs from this one or is checked by
 *            nothing there, plus waivers that are expired or overlong. A
 *            listed path whose file mode differs between clones is reported
 *            under (a). Paths that exist only in the siblings are printed
 *            here and written nowhere.
 * --write    Regenerates `files` and `source` in shared-manifest.json
 *            (mp-charts only; all three trees must be clean for tracked
 *            files). Keeps the hand-edited `exempt` and `pending` lists.
 *
 * The sibling clones may be given in either order; each is identified by its
 * package.json name. Only tracked files (`git ls-files`) are read, and the
 * sibling clones are never written to. Each clone is judged as it is checked
 * out: the first line of --compare and --write says which commit and branch
 * that is, and how far it is from its upstream as last fetched.
 *
 * Exit 0: clean. Exit 1: a failed check, or drift in --compare.
 * Exit 2: refused or could not run (wrong repository, a dirty tree, an
 *         invalid manifest, git missing). Never a pass.
 * Exit 3: --compare only. Nothing has drifted; the only findings are
 *         same-path files that the siblings have and mp-charts does not.
 *
 * Needs no installed dependencies: plain node + the git on PATH. Works on the
 * repository this file lives in, whatever the working directory.
 */
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CANONICAL_REPO,
  DRIFT_FILE,
  EXIT_FINDINGS,
  EXIT_OK,
  EXIT_REFUSED,
  MANIFEST_FILE,
  checkRepo,
  compareClones,
  compareExitCode,
  describeCheckout,
  formatCheck,
  formatCompare,
  gitEnvironment,
  planWrite,
  sha256Hex,
  todayUtc,
} from "./shared-manifest-lib.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const USAGE = [
  "usage:",
  "  node scripts/shared-manifest.mjs --check",
  "  node scripts/shared-manifest.mjs --compare <mp-senior-care clone> <event-manager clone>",
  "  node scripts/shared-manifest.mjs --write   <mp-senior-care clone> <event-manager clone>",
].join("\n");

/**
 * Runs git in `dir` and returns its output. `--no-optional-locks` keeps
 * `git status` from refreshing the index on disk: the sibling clones are
 * read, never written. The environment is passed on without the variables
 * that point git at a repository (see `gitEnvironment`): run from a hook or
 * `git rebase --exec`, an inherited GIT_DIR would otherwise make every clone
 * read as this one.
 * @param {string} dir
 * @param {readonly string[]} args
 */
function git(dir, args) {
  return execFileSync("git", ["--no-optional-locks", "-C", dir, ...args], {
    encoding: "utf8",
    env: gitEnvironment(process.env),
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * The bytes of the regular file at `path` inside `root`, else null: missing,
 * a directory, a symlink, or a path that reaches its file through a symlinked
 * directory (which could lead out of the repository).
 *
 * The directory is resolved first and must be the directory the path names.
 * Then one open, with fstat and read on that descriptor: checking the path
 * and reading it by name afterwards would leave a gap in which it could be
 * swapped. O_NOFOLLOW refuses a symlink as the last component (it is 0 on
 * Windows).
 * @param {string} root
 * @param {string} path repository-relative, forward slashes
 * @param {Map<string, boolean>} [checkedDirs] reuse across calls on one unchanging tree
 */
export function regularFile(root, path, checkedDirs) {
  let fd;
  try {
    const file = join(realpathSync(root), path);
    const dir = dirname(file);
    let direct = checkedDirs?.get(dir);
    if (direct === undefined) {
      direct = realpathSync(dir) === dir;
      checkedDirs?.set(dir, direct);
    }
    if (!direct) return null;
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    return fstatSync(fd).isFile() ? readFileSync(fd) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** @param {string} dir @param {string} name @returns {unknown} */
function readJson(dir, name) {
  return JSON.parse(readFileSync(join(dir, name), "utf8"));
}

/** A repository's package.json name, or null. @param {string} dir */
function packageName(dir) {
  try {
    const name = /** @type {{ name?: unknown }} */ (readJson(dir, "package.json")).name;
    return typeof name === "string" ? name : null;
  } catch {
    return null;
  }
}

/** Tracked paths, or null when `dir` is not a git work tree. @param {string} dir */
export function trackedPaths(dir) {
  try {
    return git(dir, ["ls-files", "-z"]).split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * The branch `dir` is on (null when HEAD is detached) and how far it is from
 * its upstream as last fetched (null when it has none). No network.
 * @param {string} dir
 */
function checkout(dir) {
  /** @type {string | null} */
  let branch = null;
  try {
    branch = git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]).trim() || null;
  } catch {
    // Detached HEAD.
  }
  /** @type {import("./shared-manifest-lib.mjs").Upstream | null} */
  let upstream = null;
  if (branch !== null) {
    try {
      const name = git(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]).trim();
      const [behind, ahead] = git(dir, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]).trim().split(/\s+/).map(Number);
      if (name !== "" && Number.isInteger(behind) && Number.isInteger(ahead)) upstream = { name, ahead, behind };
    } catch {
      // No upstream configured.
    }
  }
  return { branch, upstream };
}

/**
 * Everything the guard reads from one clone: its tracked files' hashes (from
 * the working tree) and index modes, HEAD and where it is checked out, what
 * `git status` says about tracked files, and the files it would not mention.
 * @param {string} dir
 * @returns {import("./shared-manifest-lib.mjs").RepoSnapshot}
 */
function snapshot(dir) {
  const root = resolve(dir);
  if (git(root, ["rev-parse", "--show-prefix"]).trim() !== "") throw new Error(`${dir} is not the top of a git work tree`);
  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {Map<string, string>} */
  const modes = new Map();
  /** @type {string[]} */
  const unhashable = [];
  /** @type {string[]} */
  const hidden = [];
  /** @type {Map<string, boolean>} */
  const checkedDirs = new Map();
  // One entry per index stage: "<tag> <mode> <object> <stage>\t<path>". The
  // tag is S for skip-worktree and lowercase for assume-unchanged.
  for (const entry of git(root, ["ls-files", "--stage", "-v", "-z"]).split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    const [tag, mode] = entry.slice(0, tab).split(" ");
    const path = entry.slice(tab + 1);
    if (modes.has(path)) continue;
    modes.set(path, mode);
    if (tag === "S" || tag !== tag.toUpperCase()) hidden.push(path);
    const bytes = regularFile(root, path, checkedDirs);
    if (bytes === null) unhashable.push(path);
    else files.set(path, sha256Hex(bytes));
  }
  const drift = files.has(DRIFT_FILE) ? regularFile(root, DRIFT_FILE) : null;
  return {
    name: packageName(root),
    commit: git(root, ["rev-parse", "HEAD"]).trim(),
    dirty: git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=no"]).split("\0").filter(Boolean),
    files,
    unhashable,
    driftText: drift === null ? null : drift.toString("utf8"),
    modes,
    hidden,
    ...checkout(root),
  };
}

/** The line that says what was read. @param {string} title @param {import("./shared-manifest-lib.mjs").RepoSnapshot} canonical @param {readonly import("./shared-manifest-lib.mjs").RepoSnapshot[]} siblings */
function heading(title, canonical, siblings) {
  return `${title} (${[describeCheckout(CANONICAL_REPO, canonical), ...siblings.map((sibling) => describeCheckout(sibling.name ?? "unnamed", sibling))].join("; ")})`;
}

/** @param {string} line */
function print(line) {
  process.stdout.write(`${line}\n`);
}

/** @param {readonly string[]} refusals */
function refuse(refusals) {
  for (const refusal of refusals) print(`::error::${refusal}`);
  print(`Refused: nothing was written.`);
  return EXIT_REFUSED;
}

function check() {
  const result = checkRepo({
    manifest: readJson(ROOT, MANIFEST_FILE),
    drift: readJson(ROOT, DRIFT_FILE),
    readFile: (path) => regularFile(ROOT, path),
    today: todayUtc(),
    packageName: packageName(ROOT),
    trackedPaths: trackedPaths(ROOT),
  });
  for (const line of formatCheck(result)) print(line);
  return result.errors.length === 0 ? EXIT_OK : EXIT_FINDINGS;
}

/** @param {readonly string[]} siblingDirs */
function compare(siblingDirs) {
  const canonical = snapshot(ROOT);
  const siblings = siblingDirs.map(snapshot);
  const manifestText = readFileSync(join(ROOT, MANIFEST_FILE), "utf8");
  const outcome = compareClones({ manifest: JSON.parse(manifestText), manifestText, canonical, siblings, today: todayUtc() });
  if (!outcome.ok) return refuse(outcome.refusals);
  print(heading("Shared-file guard, three-clone compare", canonical, siblings));
  for (const line of formatCompare(outcome.result)) print(line);
  return compareExitCode(outcome.result);
}

/** @param {readonly string[]} siblingDirs */
function write(siblingDirs) {
  const manifestPath = join(ROOT, MANIFEST_FILE);
  // This path is about to be replaced, so it is read as a regular file or not
  // at all: through a symlink the new manifest would land on the link's target.
  const existingBytes = regularFile(ROOT, MANIFEST_FILE);
  if (existingBytes === null) {
    return refuse([`${MANIFEST_FILE} is missing or is not a regular file here (a symlink is refused: --write replaces this path and never writes through it)`]);
  }
  const existing = existingBytes.toString("utf8");
  const canonical = snapshot(ROOT);
  const siblings = siblingDirs.map(snapshot);
  print(heading("Shared-file guard, regenerating from", canonical, siblings));
  const plan = planWrite({ canonical, siblings, previous: JSON.parse(existing) });
  if (!plan.ok) return refuse(plan.refusals);
  // Not a refusal: a convergence branch is a legitimate thing to hash. But say it.
  for (const note of plan.notes) print(`::warning::${note}`);

  /** @param {string} label @param {readonly string[]} paths */
  const list = (label, paths) => {
    if (paths.length === 0) return;
    print(`${label} (${paths.length}):`);
    for (const path of paths) print(`    ${path}`);
  };
  list("pending paths now identical in all three, moved to files", plan.graduated);
  list("listed", plan.added);
  list("listed with new bytes", plan.rehashed);
  list("no longer listed (exempt, pending, or gone from all three)", plan.removed);

  const listed = Object.keys(plan.manifest.files).length;
  const summary = `${listed} listed, ${plan.manifest.exempt.length} exempt entries, ${plan.manifest.pending.length} pending entries`;
  if (plan.text === existing) {
    print(`${MANIFEST_FILE} is already up to date (${summary}).`);
    return EXIT_OK;
  }
  // A new file moved into place: the path is replaced, never followed.
  const temporary = join(ROOT, `.${MANIFEST_FILE}.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, plan.text, { flag: "wx" });
    renameSync(temporary, manifestPath);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  print(`Wrote ${MANIFEST_FILE} (${summary})${plan.changed ? "" : "; only its formatting changed"}.`);
  print(`Commit it, then copy the same bytes to ${Object.keys(plan.manifest.source).filter((repo) => repo !== CANONICAL_REPO).join(" and ")}.`);
  return EXIT_OK;
}

function main() {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "--check" && rest.length === 0) return check();
  if (mode === "--compare" && rest.length === 2) return compare(rest);
  if (mode === "--write" && rest.length === 2) return write(rest);
  print(USAGE);
  return EXIT_REFUSED;
}

/** True when this file is the script node was started with, not an import (the test imports `regularFile`). */
function isMain() {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  let code;
  try {
    code = main();
  } catch (error) {
    print(`::error::Shared-file guard could not run: ${error instanceof Error ? error.message : String(error)}`);
    code = EXIT_REFUSED;
  }
  process.exit(code);
}
