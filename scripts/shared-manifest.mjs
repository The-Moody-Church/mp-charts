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
 *            shared-manifest.json differs from this one, plus expired
 *            waivers. Paths that exist only in the siblings are printed here
 *            and written nowhere.
 * --write    Regenerates `files` and `source` in shared-manifest.json
 *            (mp-charts only; all three trees must be clean for tracked
 *            files). Keeps the hand-edited `exempt` and `pending` lists.
 *
 * The sibling clones may be given in either order; each is identified by its
 * package.json name. Only tracked files (`git ls-files`) are read, and the
 * sibling clones are never written to.
 *
 * Exit 0: clean. Exit 1: a failed check, or findings in --compare.
 * Exit 2: refused or could not run (wrong repository, a dirty tree, an
 *         invalid manifest, git missing). Never a pass.
 *
 * Needs no installed dependencies: plain node + the git on PATH. Works on the
 * repository this file lives in, whatever the working directory.
 */
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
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
  compareFindingCount,
  formatCheck,
  formatCompare,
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
 * read, never written.
 * @param {string} dir
 * @param {readonly string[]} args
 */
function git(dir, args) {
  return execFileSync("git", ["--no-optional-locks", "-C", dir, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * The bytes of a regular file, else null (missing, a directory, a symlink).
 * One open, then fstat and read on that descriptor: checking the path first
 * and reading it afterwards would leave a gap in which it could be swapped.
 * O_NOFOLLOW refuses a symlink as the last component (it is 0 on Windows).
 * @param {string} file
 */
function regularFile(file) {
  let fd;
  try {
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
function trackedPaths(dir) {
  try {
    return git(dir, ["ls-files", "-z"]).split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * Everything the guard reads from one clone: its tracked files' hashes (from
 * the working tree), HEAD, and what `git status` says about tracked files.
 * @param {string} dir
 * @returns {import("./shared-manifest-lib.mjs").RepoSnapshot}
 */
function snapshot(dir) {
  const root = resolve(dir);
  if (git(root, ["rev-parse", "--show-prefix"]).trim() !== "") throw new Error(`${dir} is not the top of a git work tree`);
  const tracked = git(root, ["ls-files", "-z"]).split("\0").filter(Boolean);
  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {string[]} */
  const unhashable = [];
  for (const path of tracked) {
    const bytes = regularFile(join(root, path));
    if (bytes === null) unhashable.push(path);
    else files.set(path, sha256Hex(bytes));
  }
  const drift = files.has(DRIFT_FILE) ? regularFile(join(root, DRIFT_FILE)) : null;
  return {
    name: packageName(root),
    commit: git(root, ["rev-parse", "HEAD"]).trim(),
    dirty: git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=no"]).split("\0").filter(Boolean),
    files,
    unhashable,
    driftText: drift === null ? null : drift.toString("utf8"),
  };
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
    readFile: (path) => regularFile(join(ROOT, path)),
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
  print(`Shared-file guard, three-clone compare (${CANONICAL_REPO} ${canonical.commit.slice(0, 12)}; siblings ${siblings.map((s) => `${s.name} ${s.commit.slice(0, 12)}`).join(", ")})`);
  for (const line of formatCompare(outcome.result)) print(line);
  return compareFindingCount(outcome.result) === 0 ? EXIT_OK : EXIT_FINDINGS;
}

/** @param {readonly string[]} siblingDirs */
function write(siblingDirs) {
  const manifestPath = join(ROOT, MANIFEST_FILE);
  const existing = readFileSync(manifestPath, "utf8");
  const plan = planWrite({ canonical: snapshot(ROOT), siblings: siblingDirs.map(snapshot), previous: JSON.parse(existing) });
  if (!plan.ok) return refuse(plan.refusals);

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
  writeFileSync(manifestPath, plan.text);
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

let code;
try {
  code = main();
} catch (error) {
  print(`::error::Shared-file guard could not run: ${error instanceof Error ? error.message : String(error)}`);
  code = EXIT_REFUSED;
}
process.exit(code);
