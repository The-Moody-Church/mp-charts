// @ts-check
/**
 * Decision logic for the shared-file guard (`scripts/shared-manifest.mjs`).
 *
 * WHY THIS EXISTS
 *
 * mp-charts, mp-senior-care and event-manager carry copies of one stack (auth,
 * the Ministry Platform provider, the shell, the CI guards). The copies are
 * being converged so that every shared file is byte-identical in all three,
 * ahead of a move into one repository. Nothing kept a converged file
 * converged: a fix made in one repo left the other two silently behind. This
 * guard pins the sha256 of every shared file in `shared-manifest.json`, and a
 * test in `npm run test:run` (CI's `verify` job, before any image build) fails
 * when a listed file here no longer has those bytes.
 *
 * THE RULE
 *
 * - `files` maps each shared path to the sha256 of its RAW bytes. Nothing is
 *   normalised: a CRLF, a BOM or a trailing newline is a difference. The
 *   bytes are those of the working tree, so the guard needs a checkout that
 *   holds the committed bytes (`core.autocrlf` off: none of the three has a
 *   `.gitattributes`). The file MODE is deliberately not part of the hash;
 *   `--compare` reports a listed path whose mode differs between clones.
 * - mp-charts is the canonical repository. Only `--write`, run there against
 *   clean clones of the two siblings, generates `files`: a path is listed when
 *   it is tracked (`git ls-files`) in all three with the same bytes and is on
 *   neither of the two lists below. The siblings commit the same manifest.
 * - `exempt` holds globs for files that are per-app by design or generated;
 *   `pending` holds same-path files that differ today and are expected to
 *   converge. Every entry carries a written reason, and a pending reason
 *   starts with its family (`PENDING_FAMILIES`). Neither list is hash-checked.
 *   A path that is listed AND matches an exempt or pending entry is an error:
 *   a file is either checked or it is not.
 * - `--write` never drops a listed path because it drifted. A listed path
 *   must stay identical in all three, be moved to `exempt`/`pending` by hand
 *   with a reason, or be gone from all three; anything else is refused. A
 *   pending path named without a wildcard is listed automatically once it is
 *   identical in all three.
 * - `shared-drift.json` (normally `[]`) holds hotfix waivers
 *   `{ path, sha256, reason, pr, expires }`. A waived path passes while its
 *   bytes hash to the waiver's value. An EXPIRED waiver is a warning in the
 *   test output and a finding in `--compare`, never a test failure: a date
 *   must not be able to block an urgent deploy. The same goes for a waiver
 *   dated more than `MAX_WAIVER_DAYS` ahead, which would otherwise be a
 *   permanent, silent exemption. Dates are UTC.
 * - One repository's CI cannot tell a regenerated manifest from a hand-edited
 *   one. The check therefore has a floor that an edit cannot quietly lower:
 *   a manifest that lists nothing fails, and so does one that no longer lists
 *   a `REQUIRED_LISTED` path. Past that floor, only `--compare` and `--write`
 *   see a `files` entry that was removed or rehashed by hand.
 * - CI in one repository cannot see the other two. `--compare` reads all
 *   three clones and reports (a) listed paths that differ or are missing
 *   anywhere, (b) same-path tracked files in two or more clones that are on
 *   no list, (c) a sibling whose own manifest differs from this one, or that
 *   has the manifest without the test that reads it.
 *
 * THE PUBLIC-REPOSITORY RULE
 *
 * mp-charts is public; the siblings are private. The manifest may name only
 * paths that exist in mp-charts. `files` is built from mp-charts' own tracked
 * paths, and in mp-charts every exempt and pending entry must match at least
 * one tracked file here, so an entry cannot spell out a path that only the
 * siblings have. `--compare` prints such paths to the terminal and writes
 * nothing.
 *
 * Everything here is pure; shared-manifest.mjs supplies git and the file
 * system.
 */
import { createHash } from "node:crypto";

export const MANIFEST_FILE = "shared-manifest.json";
export const DRIFT_FILE = "shared-drift.json";
export const MANIFEST_VERSION = 1;

/** The repository that generates the manifest, and the two that copy it. */
export const CANONICAL_REPO = "mp-charts";
export const SIBLING_REPOS = Object.freeze(["mp-senior-care", "event-manager"]);

/**
 * package.json names that identify mp-charts. Its package is still named
 * `mp-next`, inherited from the MPNext fork; `mp-charts` is accepted so a
 * rename does not disarm the check. A sibling is named after its repository.
 */
export const CANONICAL_PACKAGE_NAMES = Object.freeze(["mp-next", "mp-charts"]);

/** The convergence batches. A pending entry's reason starts with one of these and a colon. */
export const PENDING_FAMILIES = Object.freeze([
  "comments",
  "tests",
  "tooling",
  "authorization",
  "services and shell",
  "auth and proxy",
]);

/**
 * Exit codes: 0 clean, 1 findings or a failed check, 2 refused or could not
 * run. 3 is `--compare` only: nothing has drifted, and the only findings are
 * same-path files that exist in the siblings and not in mp-charts. Those
 * cannot be named in this public manifest, so until they have a list of their
 * own a wrapper can tell them (3) from real drift (1).
 */
export const EXIT_OK = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_REFUSED = 2;
export const EXIT_SIBLING_ONLY = 3;

/** The guard's own code. A clone that has the manifest without these checks nothing. */
export const GUARD_FILES = Object.freeze(["scripts/shared-manifest-lib.mjs", "scripts/shared-manifest-lib.test.ts", "scripts/shared-manifest.mjs"]);

/**
 * The floor under `files`: paths the check refuses to run without. They are
 * shared today and sit at the centre of what the three apps share, so a
 * manifest that has lost one has been cut down (a bad conflict resolution, a
 * hand edit). If one of them really stops being shared, change this list in
 * the same pull request, in all three repositories.
 */
export const REQUIRED_LISTED = Object.freeze([
  "scripts/audit-gate-lib.mjs",
  "src/lib/providers/ministry-platform/helper.ts",
  "src/lib/utils.ts",
  "tsconfig.json",
]);

/** A waiver is for a hotfix. One dated further ahead than this is reported, never failed. */
export const MAX_WAIVER_DAYS = 14;

/**
 * Environment variables that point git at a repository. Git sets them for a
 * command it runs from a hook or `git rebase --exec`, and `git -C <clone>`
 * does not override them: every clone would then be read through the first
 * repository's index.
 */
export const GIT_LOCATION_VARIABLES = Object.freeze([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
]);

/**
 * `env` without the variables that would point git at another repository.
 * @template {Record<string, string | undefined>} T
 * @param {T} env
 * @returns {T}
 */
export function gitEnvironment(env) {
  /** @type {Record<string, string | undefined>} */
  const clean = { ...env };
  for (const name of GIT_LOCATION_VARIABLES) delete clean[name];
  return /** @type {T} */ (clean);
}

export const ABOUT =
  "Shared-file guard. `files` and `source` are generated by `node scripts/shared-manifest.mjs --write <mp-senior-care clone> <event-manager clone>` in mp-charts; `exempt` and `pending` are edited by hand. See CLAUDE.md, \"Shared-file guard\".";

const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;
const MANIFEST_KEYS = ["version", "about", "source", "exempt", "pending", "files"];
const WAIVER_KEYS = ["path", "sha256", "reason", "pr", "expires"];

/**
 * @typedef {{ glob: string, reason: string }} ListEntry
 * @typedef {{ version: number, about?: string, source: Record<string, string>, exempt: ListEntry[], pending: ListEntry[], files: Record<string, string> }} Manifest
 * @typedef {{ path: string, sha256: string, reason: string, pr: string | number, expires: string }} Waiver
 * @typedef {{ name: string, ahead: number, behind: number }} Upstream
 * @typedef {{
 *   name: string | null,
 *   commit: string,
 *   dirty: string[],
 *   files: Map<string, string>,
 *   unhashable?: string[],
 *   driftText?: string | null,
 *   modes?: Map<string, string>,
 *   hidden?: string[],
 *   branch?: string | null,
 *   upstream?: Upstream | null,
 * }} RepoSnapshot `files` is path -> sha256 of every tracked regular file; `unhashable` is tracked paths that are
 *   something else (a symlink, a submodule); `modes` is the index mode per path; `hidden` is paths flagged
 *   skip-worktree or assume-unchanged, which `git status` does not report; `branch` is null when HEAD is detached.
 * @typedef {{ label: string, snapshot: RepoSnapshot }} Clone
 * @typedef {{ errors: string[], warnings: string[], checked: number, waived: string[], usable?: boolean }} CheckResult
 * @typedef {{ ok: false, refusals: string[] } | { ok: true, changed: boolean, manifest: Manifest, text: string, added: string[], removed: string[], rehashed: string[], graduated: string[], notes: string[] }} WritePlan
 * @typedef {{ path: string, problems: string[] }} DriftFinding
 * @typedef {{ path: string, clones: string[], identical: boolean, inCanonical: boolean }} UnlistedFinding
 * @typedef {{ a: DriftFinding[], b: UnlistedFinding[], c: string[], waivers: string[], active: string[], notes: string[] }} CompareResult
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string} */
function isIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Plain code-unit order, so the output never depends on the machine's locale. @param {string} a @param {string} b */
function byCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Today's date (UTC) as YYYY-MM-DD. @param {Date} [now] */
export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** sha256 of the bytes exactly as given. @param {Uint8Array | string} bytes */
export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** @param {unknown} name */
export function isCanonicalPackage(name) {
  return typeof name === "string" && CANONICAL_PACKAGE_NAMES.includes(name);
}

/**
 * A repository-relative path with forward slashes that cannot leave the
 * repository: no leading slash, no backslash or control character, no empty,
 * `.` or `..` segment.
 * The check opens files by these strings, so they are never trusted.
 * @param {unknown} path
 * @returns {path is string}
 */
export function isSafeRelativePath(path) {
  if (typeof path !== "string" || path === "" || path.includes("\\") || CONTROL_CHARACTER.test(path)) return false;
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return false;
  const segments = path.split("/");
  // Case-insensitively: on a case-insensitive volume `.GIT/config` is git's own file.
  if (segments[0].toLowerCase() === ".git") return false;
  return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/**
 * Why `glob` is not a usable pattern; null when it is. The grammar is small on
 * purpose (no brackets, braces or extglobs, and no matcher dependency): a glob
 * is a safe relative path in which `*` matches any run of characters inside
 * one segment and a whole `**` segment matches any number of directories
 * (`dir/**` is everything below `dir`). Every other character is literal, so
 * `src/app/(web)/page.tsx` and `src/app/api/auth/[...all]/route.ts` name
 * exactly those files.
 * @param {unknown} glob
 * @returns {string | null}
 */
export function globProblem(glob) {
  if (typeof glob !== "string" || glob === "") return "is not a non-empty string";
  if (!isSafeRelativePath(glob)) return "is not a repository-relative path (no leading /, backslash, empty, . or .. segment)";
  for (const segment of glob.split("/")) {
    if (segment.includes("**") && segment !== "**") return "uses ** inside a segment (it must be a whole segment)";
  }
  return null;
}

/** True when the glob names exactly one path. @param {string} glob */
export function isExactPath(glob) {
  return !glob.includes("*");
}

/** @type {Map<string, RegExp>} */
const compiled = new Map();

/** @param {string} glob */
function globRegExp(glob) {
  const cached = compiled.get(glob);
  if (cached) return cached;
  const problem = globProblem(glob);
  if (problem !== null) throw new Error(`glob ${JSON.stringify(glob)} ${problem}`);
  const segments = glob.split("/");
  let source = "^";
  segments.forEach((segment, index) => {
    const last = index === segments.length - 1;
    if (segment === "**") {
      source += last ? ".+" : "(?:[^/]+/)*";
      return;
    }
    source += segment
      .split("*")
      .map((literal) => literal.replace(/[\\^$.|?+()[\]{}]/g, "\\$&"))
      .join("[^/]*");
    if (!last) source += "/";
  });
  const regexp = new RegExp(`${source}$`);
  compiled.set(glob, regexp);
  return regexp;
}

/** @param {string} glob @param {string} path */
export function matchesGlob(glob, path) {
  return globRegExp(glob).test(path);
}

/** The first entry whose glob matches `path`. @param {readonly ListEntry[]} entries @param {string} path */
export function findEntry(entries, path) {
  return entries.find((entry) => matchesGlob(entry.glob, path)) ?? null;
}

/** The family a pending reason starts with; null when it names none. @param {unknown} reason */
export function pendingFamily(reason) {
  if (typeof reason !== "string") return null;
  return PENDING_FAMILIES.find((family) => reason.startsWith(`${family}: `) && reason.length > family.length + 2) ?? null;
}

/**
 * @param {unknown} list
 * @param {"exempt" | "pending"} name
 * @param {string[]} problems
 * @returns {ListEntry[]}
 */
function validateEntries(list, name, problems) {
  if (!Array.isArray(list)) {
    problems.push(`${name} must be an array of { glob, reason }`);
    return [];
  }
  /** @type {ListEntry[]} */
  const entries = [];
  list.forEach((entry, index) => {
    const where = `${name}[${index}]`;
    if (!isPlainObject(entry)) {
      problems.push(`${where} must be an object { glob, reason }`);
      return;
    }
    const extra = Object.keys(entry).filter((key) => key !== "glob" && key !== "reason");
    if (extra.length > 0) problems.push(`${where} has unknown key(s): ${extra.join(", ")}`);
    const problem = globProblem(entry.glob);
    if (problem !== null) {
      problems.push(`${where}.glob ${problem}`);
      return;
    }
    const glob = /** @type {string} */ (entry.glob);
    if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
      problems.push(`${where} (${glob}) needs a written reason`);
      return;
    }
    if (name === "pending" && pendingFamily(entry.reason) === null) {
      problems.push(`${where} (${glob}): a pending reason must start with its family and a colon (${PENDING_FAMILIES.join(", ")})`);
    }
    entries.push({ glob, reason: entry.reason });
  });
  return entries;
}

/**
 * Every structural problem with a manifest; empty when it can be used.
 * `allowListedOverlap` is for `--write` only, which regenerates `files` and so
 * resolves a listed path that someone has just moved to exempt or pending.
 * @param {unknown} manifest
 * @param {{ allowListedOverlap?: boolean }} [options]
 * @returns {string[]}
 */
export function validateManifest(manifest, { allowListedOverlap = false } = {}) {
  /** @type {string[]} */
  const problems = [];
  if (!isPlainObject(manifest)) return [`${MANIFEST_FILE} must be a JSON object`];
  const unknown = Object.keys(manifest).filter((key) => !MANIFEST_KEYS.includes(key));
  if (unknown.length > 0) problems.push(`unknown key(s): ${unknown.join(", ")}`);
  if (manifest.version !== MANIFEST_VERSION) problems.push(`version must be ${MANIFEST_VERSION}`);
  if (manifest.about !== undefined && typeof manifest.about !== "string") problems.push("about must be a string");

  const exempt = validateEntries(manifest.exempt, "exempt", problems);
  const pending = validateEntries(manifest.pending, "pending", problems);
  const seen = new Set();
  for (const { glob } of [...exempt, ...pending]) {
    if (seen.has(glob)) problems.push(`${glob} appears more than once in exempt/pending`);
    seen.add(glob);
  }

  const files = manifest.files;
  let listed = 0;
  if (!isPlainObject(files)) {
    problems.push("files must be an object of path -> sha256");
  } else {
    for (const [path, hash] of Object.entries(files)) {
      listed++;
      if (!isSafeRelativePath(path)) {
        problems.push(`files: ${JSON.stringify(path)} is not a safe repository-relative path`);
        continue;
      }
      if (typeof hash !== "string" || !SHA256.test(hash)) problems.push(`files: ${path} must map to a lowercase sha256 hex digest`);
      if (allowListedOverlap) continue;
      const exemptBy = findEntry(exempt, path);
      if (exemptBy) problems.push(`${path} is listed AND exempt (${exemptBy.glob}): a file is either hash-checked or exempt, not both`);
      const pendingBy = findEntry(pending, path);
      if (pendingBy) problems.push(`${path} is listed AND pending (${pendingBy.glob}): a file is either hash-checked or pending, not both`);
    }
  }

  const repos = [CANONICAL_REPO, ...SIBLING_REPOS];
  if (!isPlainObject(manifest.source)) {
    problems.push("source must be an object of repository -> commit");
  } else {
    for (const [repo, commit] of Object.entries(manifest.source)) {
      if (!repos.includes(repo)) problems.push(`source: unknown repository ${JSON.stringify(repo)}`);
      else if (typeof commit !== "string" || !COMMIT.test(commit)) problems.push(`source: ${repo} must be a full commit id`);
    }
    // Hashes with no record of what was hashed are not a manifest.
    if (listed > 0) {
      for (const repo of repos) {
        if (!Object.hasOwn(manifest.source, repo)) problems.push(`source: missing the ${repo} commit the hashes were taken from`);
      }
    }
  }
  return problems;
}

/**
 * Every structural problem with a waiver file; empty when it can be used.
 * Expiry is NOT a problem here: see `checkRepo`.
 * @param {unknown} drift
 * @returns {string[]}
 */
export function validateDrift(drift) {
  if (!Array.isArray(drift)) return [`${DRIFT_FILE} must be a JSON array (normally [])`];
  /** @type {string[]} */
  const problems = [];
  const seen = new Set();
  drift.forEach((waiver, index) => {
    const where = `${DRIFT_FILE}[${index}]`;
    if (!isPlainObject(waiver)) {
      problems.push(`${where} must be an object { path, sha256, reason, pr, expires }`);
      return;
    }
    const extra = Object.keys(waiver).filter((key) => !WAIVER_KEYS.includes(key));
    if (extra.length > 0) problems.push(`${where} has unknown key(s): ${extra.join(", ")}`);
    if (!isSafeRelativePath(waiver.path)) {
      problems.push(`${where}.path is not a safe repository-relative path`);
      return;
    }
    if (seen.has(waiver.path)) problems.push(`${where}: ${waiver.path} has more than one waiver`);
    seen.add(waiver.path);
    if (typeof waiver.sha256 !== "string" || !SHA256.test(waiver.sha256)) problems.push(`${where} (${waiver.path}): sha256 must be a lowercase sha256 hex digest`);
    if (typeof waiver.reason !== "string" || waiver.reason.trim() === "") problems.push(`${where} (${waiver.path}) needs a written reason`);
    const prOk = (typeof waiver.pr === "string" && waiver.pr.trim() !== "") || (typeof waiver.pr === "number" && Number.isInteger(waiver.pr) && waiver.pr > 0);
    if (!prOk) problems.push(`${where} (${waiver.path}): pr must name the pull request that made the change`);
    if (!isIsoDate(waiver.expires)) problems.push(`${where} (${waiver.path}): expires must be a YYYY-MM-DD date`);
  });
  return problems;
}

/** @param {Waiver} waiver @param {string} today */
function isExpired(waiver, today) {
  return today > waiver.expires;
}

/** @param {Waiver} waiver */
function describeWaiver(waiver) {
  return `${waiver.path} (pr ${waiver.pr}, expired ${waiver.expires})`;
}

/** Whole days from `today` to `date`, both YYYY-MM-DD (UTC). @param {string} today @param {string} date */
function daysUntil(today, date) {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** True when the waiver runs further ahead than a hotfix needs. @param {Waiver} waiver @param {string} today */
function isOverlong(waiver, today) {
  return daysUntil(today, waiver.expires) > MAX_WAIVER_DAYS;
}

/** @param {Waiver} waiver @param {string} today */
function describeOverlong(waiver, today) {
  return `${waiver.path} (pr ${waiver.pr}) is waived until ${waiver.expires}, ${daysUntil(today, waiver.expires)} days ahead; a waiver is for a hotfix and runs at most ${MAX_WAIVER_DAYS} days`;
}

/** `bytes` with every CRLF turned into LF. @param {Uint8Array} bytes */
function withoutCarriageReturns(bytes) {
  return Uint8Array.from(bytes).filter((byte, index, all) => !(byte === 0x0d && all[index + 1] === 0x0a));
}

/**
 * Tracked paths that both lists claim, and (for the public-repository rule)
 * entries that match nothing tracked in mp-charts.
 * @param {Manifest} manifest
 * @param {Iterable<string>} trackedPaths mp-charts' own tracked paths
 * @returns {string[]}
 */
export function canonicalEntryProblems(manifest, trackedPaths) {
  const tracked = [...trackedPaths];
  /** @type {string[]} */
  const problems = [];
  for (const [name, entries] of /** @type {const} */ ([["exempt", manifest.exempt], ["pending", manifest.pending]])) {
    for (const entry of entries) {
      if (!tracked.some((path) => matchesGlob(entry.glob, path))) {
        problems.push(
          `${name} entry ${entry.glob} matches no tracked file in ${CANONICAL_REPO}. The manifest is public: it may only name paths that exist in ${CANONICAL_REPO} (remove the entry if it is stale).`,
        );
      }
    }
  }
  for (const path of tracked) {
    const exemptBy = findEntry(manifest.exempt, path);
    const pendingBy = exemptBy && findEntry(manifest.pending, path);
    if (exemptBy && pendingBy) problems.push(`${path} is both exempt (${exemptBy.glob}) and pending (${pendingBy.glob}); pick one`);
  }
  return problems;
}

/**
 * What the test in `npm run test:run` and `--check` decide, from this
 * repository alone: every listed path exists here and has the manifest's
 * bytes, or the bytes a waiver names, expired or not. `errors` fail the test;
 * `warnings` (an expired, overlong or stale waiver) never do.
 *
 * The floor: a manifest that lists nothing, or that has lost a
 * `requiredListed` path, is an error, so `files` cannot be emptied or cut
 * down with the check still green. Where git can list the tracked files, a
 * listed path must be one of them, which also keeps a hand-written entry from
 * naming a file outside the tree through a symlinked directory.
 * @param {{
 *   manifest: unknown,
 *   drift: unknown,
 *   readFile: (path: string) => Uint8Array | null,
 *   today: string,
 *   packageName?: unknown,
 *   trackedPaths?: Iterable<string> | null,
 *   requiredListed?: readonly string[],
 * }} input `readFile` returns null for a missing path or anything but a regular file. `trackedPaths` is null when
 *   git cannot list them, which is an error in mp-charts (the public-repository rule needs them).
 * @returns {CheckResult}
 */
export function checkRepo({ manifest, drift, readFile, today, packageName = null, trackedPaths = null, requiredListed = REQUIRED_LISTED }) {
  /** @type {CheckResult} */
  const result = { errors: [], warnings: [], checked: 0, waived: [], usable: false };
  const manifestProblems = validateManifest(manifest).map((problem) => `${MANIFEST_FILE}: ${problem}`);
  const driftProblems = validateDrift(drift);
  result.errors.push(...manifestProblems, ...driftProblems);
  if (manifestProblems.length > 0 || driftProblems.length > 0) return result;
  result.usable = true;

  const valid = /** @type {Manifest} */ (manifest);
  const waivers = /** @type {Waiver[]} */ (drift);
  /** @type {Map<string, Waiver>} */
  const waiverFor = new Map(waivers.map((waiver) => [waiver.path, waiver]));
  const tracked = trackedPaths === null ? null : new Set(trackedPaths);

  if (Object.keys(valid.files).length === 0) {
    result.errors.push(`${MANIFEST_FILE}: files is empty, so nothing is checked. Regenerate it in ${CANONICAL_REPO} with --write; it is never cleared by hand.`);
  } else {
    for (const path of requiredListed) {
      if (Object.hasOwn(valid.files, path)) continue;
      result.errors.push(
        `${MANIFEST_FILE}: ${path} is not listed. The check does not run without it (REQUIRED_LISTED in scripts/shared-manifest-lib.mjs), so files has been cut down: restore it from ${CANONICAL_REPO}, or regenerate it there with --write.`,
      );
    }
  }

  for (const [path, expected] of Object.entries(valid.files)) {
    result.checked++;
    if (tracked !== null && !tracked.has(path)) {
      result.errors.push(`${path}: listed in ${MANIFEST_FILE} but not tracked by git here; only a tracked file is a shared file`);
      continue;
    }
    const bytes = readFile(path);
    if (bytes === null) {
      result.errors.push(`${path}: listed in ${MANIFEST_FILE} but missing here (or not a regular file)`);
      continue;
    }
    const actual = sha256Hex(bytes);
    const waiver = waiverFor.get(path);
    if (actual === expected) {
      if (waiver) result.warnings.push(`${DRIFT_FILE}: ${path} matches the manifest again; delete its waiver (pr ${waiver.pr})`);
      continue;
    }
    if (waiver && waiver.sha256 === actual) {
      result.waived.push(path);
      continue;
    }
    if (sha256Hex(withoutCarriageReturns(bytes)) === expected) {
      // Usually not a change to the file at all: the checkout rewrote its line endings.
      result.errors.push(
        `${path}: the bytes here differ from ${MANIFEST_FILE} only in line endings (CRLF here, LF there), and a CRLF is a difference. Either this checkout converts line endings (git config core.autocrlf; the guard needs the committed bytes, so check out with it off), or the file was saved with CRLF.`,
      );
      continue;
    }
    result.errors.push(
      `${path}: sha256 ${actual} does not match ${MANIFEST_FILE} (${expected})` +
        (waiver ? `, and its waiver names a different hash (${waiver.sha256})` : "") +
        `. This file is shared with ${[CANONICAL_REPO, ...SIBLING_REPOS].join(", ")}: make the same change in all three and regenerate the manifest in ${CANONICAL_REPO} with --write (a hash is never edited by hand), or add a waiver to ${DRIFT_FILE} for a hotfix. A Dependabot pull request that rewrites a shared file is the same case; see CLAUDE.md, "Shared-file guard".`,
    );
  }

  for (const waiver of waivers) {
    if (!Object.hasOwn(valid.files, waiver.path)) {
      result.warnings.push(`${DRIFT_FILE}: ${waiver.path} is not on the manifest, so its waiver does nothing; delete it`);
    }
    if (isExpired(waiver, today)) {
      result.warnings.push(
        `EXPIRED WAIVER: ${describeWaiver(waiver)}. The test still passes (a date never blocks a deploy), but this file has drifted from the shared copy for longer than agreed: port the change to ${CANONICAL_REPO}, regenerate the manifest, and delete the waiver.`,
      );
    } else if (isOverlong(waiver, today)) {
      result.warnings.push(`LONG WAIVER: ${describeOverlong(waiver, today)}. The test still passes, but a date that far ahead is an exemption nobody will be reminded of: shorten it, or converge the file.`);
    }
  }

  if (isCanonicalPackage(packageName)) {
    if (tracked === null) {
      result.errors.push(`${MANIFEST_FILE}: git could not list the tracked files here, so the public-repository rule cannot be checked. Run the check in a git checkout of ${CANONICAL_REPO}.`);
    } else {
      result.errors.push(...canonicalEntryProblems(valid, tracked).map((problem) => `${MANIFEST_FILE}: ${problem}`));
    }
  }
  return result;
}

/** The lines `--check` prints. @param {CheckResult} result @returns {string[]} */
export function formatCheck(result) {
  const lines = [];
  for (const warning of result.warnings) lines.push(`::warning::${warning}`);
  for (const error of result.errors) lines.push(`::error::${error}`);
  const waived = result.waived.length > 0 ? `, ${result.waived.length} waived (${result.waived.join(", ")})` : "";
  if (result.usable === false) {
    lines.push(`Shared-file guard: ${result.errors.length} problem(s) in ${MANIFEST_FILE} or ${DRIFT_FILE}; no file was checked.`);
  } else {
    lines.push(
      result.errors.length === 0
        ? `Shared-file guard: ${result.checked} listed files match ${MANIFEST_FILE}${waived}.`
        : `Shared-file guard: ${result.errors.length} problem(s) in ${result.checked} listed files${waived}.`,
    );
  }
  return lines;
}

/**
 * The manifest file's bytes: fixed key order, paths in code-unit order,
 * two-space JSON and one trailing newline, so the same content always
 * serialises to the same bytes.
 * @param {Manifest} manifest
 */
export function serializeManifest(manifest) {
  /** @type {Record<string, string>} */
  const source = {};
  for (const repo of [CANONICAL_REPO, ...SIBLING_REPOS]) {
    if (Object.hasOwn(manifest.source, repo)) source[repo] = manifest.source[repo];
  }
  /** @type {Record<string, string>} */
  const files = {};
  for (const path of Object.keys(manifest.files).sort(byCodeUnit)) files[path] = manifest.files[path];
  const ordered = {
    version: manifest.version,
    about: manifest.about ?? ABOUT,
    source,
    exempt: manifest.exempt.map(({ glob, reason }) => ({ glob, reason })),
    pending: manifest.pending.map(({ glob, reason }) => ({ glob, reason })),
    files,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** @param {string[]} paths @param {number} [limit] */
function sample(paths, limit = 10) {
  const shown = paths.slice(0, limit).join(", ");
  return paths.length > limit ? `${shown}, and ${paths.length - limit} more` : shown;
}

/**
 * The three clones in a fixed order (mp-charts, mp-senior-care,
 * event-manager), each identified by its package.json name whatever order the
 * sibling paths were given in; problems when this is not mp-charts or the two
 * others are not exactly those siblings. Pointing the guard at any other
 * repository (music-db shares much of the stack) must not produce a manifest.
 * @param {string} mode
 * @param {RepoSnapshot} canonical
 * @param {readonly RepoSnapshot[]} siblings
 * @returns {{ clones: Clone[], problems: string[] }}
 */
function identifyClones(mode, canonical, siblings) {
  /** @type {string[]} */
  const problems = [];
  /** @type {Clone[]} */
  const clones = [{ label: CANONICAL_REPO, snapshot: canonical }];
  if (!isCanonicalPackage(canonical.name)) {
    problems.push(
      `${mode} runs only in ${CANONICAL_REPO} (package.json name ${CANONICAL_PACKAGE_NAMES.join(" or ")}); this package is ${JSON.stringify(canonical.name)}. The manifest is generated in ${CANONICAL_REPO} and copied to the siblings: regenerating it in a sibling would turn that sibling's own drift green.`,
    );
  }
  if (siblings.length !== SIBLING_REPOS.length) {
    problems.push(`expected ${SIBLING_REPOS.length} sibling clones (${SIBLING_REPOS.join(", ")}), got ${siblings.length}`);
    return { clones, problems };
  }
  for (const repo of SIBLING_REPOS) {
    const found = siblings.filter((sibling) => sibling.name === repo);
    if (found.length === 1) clones.push({ label: repo, snapshot: found[0] });
    else problems.push(`expected exactly one sibling clone whose package.json name is ${repo}, got ${found.length} (names given: ${siblings.map((s) => JSON.stringify(s.name)).join(", ")})`);
  }
  // Three repositories never share a HEAD. When two do, git read both through
  // one repository (an inherited GIT_DIR), or one directory was given twice.
  /** @type {Map<string, string>} */
  const headOf = new Map();
  for (const { label, snapshot } of clones) {
    if (!COMMIT.test(snapshot.commit)) continue;
    const other = headOf.get(snapshot.commit);
    if (other === undefined) headOf.set(snapshot.commit, label);
    else problems.push(`${other} and ${label} report the same HEAD commit (${snapshot.commit.slice(0, 12)}), so they were not read as separate repositories`);
  }
  return { clones, problems };
}

/**
 * Where a clone is checked out, for the report's first line: the commit, the
 * branch, and how far it is from its upstream AS LAST FETCHED (nothing here
 * talks to a remote).
 * @param {string} label
 * @param {RepoSnapshot} snapshot
 */
export function describeCheckout(label, snapshot) {
  const at = `${label} ${snapshot.commit.slice(0, 12)}`;
  if (snapshot.branch === undefined) return at;
  if (snapshot.branch === null) return `${at} (detached HEAD)`;
  const upstream = snapshot.upstream;
  if (!upstream) return `${at} (${snapshot.branch}, no upstream)`;
  if (upstream.ahead === 0 && upstream.behind === 0) return `${at} (${snapshot.branch}, level with ${upstream.name})`;
  const apart = [upstream.behind > 0 ? `${upstream.behind} behind` : "", upstream.ahead > 0 ? `${upstream.ahead} ahead of` : ""].filter(Boolean).join(" and ");
  return `${at} (${snapshot.branch}, ${apart} ${upstream.name})`;
}

/**
 * What `--write` would write, or why it refuses. Pure: the CLI supplies the
 * three snapshots (tracked files only) and the manifest currently on disk,
 * whose hand-edited `exempt` and `pending` lists it keeps.
 * @param {{ canonical: RepoSnapshot, siblings: readonly RepoSnapshot[], previous: unknown }} input
 * @returns {WritePlan}
 */
export function planWrite({ canonical, siblings, previous }) {
  const { clones, problems: refusals } = identifyClones("--write", canonical, siblings);
  for (const { label, snapshot } of clones) {
    if (snapshot.dirty.length > 0) {
      refusals.push(`${label} has uncommitted changes to tracked files (${sample(snapshot.dirty)}); the manifest records a commit, so every tree must be clean`);
    }
    // `git status` says nothing about these, so a clean status does not make
    // their bytes the committed ones.
    if (snapshot.hidden && snapshot.hidden.length > 0) {
      refusals.push(
        `${label} has tracked files flagged skip-worktree or assume-unchanged (${sample(snapshot.hidden)}); git status does not report changes to them, so their bytes cannot be tied to the commit the manifest records. Clear the flag first (git update-index --no-skip-worktree or --no-assume-unchanged).`,
      );
    }
    if (!COMMIT.test(snapshot.commit)) refusals.push(`${label}: could not read its HEAD commit`);
  }
  // `files` is regenerated below, so a listed path that was just given an
  // exempt or pending entry is resolved here, not refused.
  const previousProblems = validateManifest(previous, { allowListedOverlap: true });
  refusals.push(...previousProblems.map((problem) => `${MANIFEST_FILE}: ${problem}`));
  if (refusals.length > 0) return { ok: false, refusals };

  const before = /** @type {Manifest} */ (previous);
  refusals.push(...canonicalEntryProblems(before, canonical.files.keys()));
  if (refusals.length > 0) return { ok: false, refusals };

  /** @param {string} path */
  const identicalEverywhere = (path) => {
    const hash = canonical.files.get(path);
    return hash !== undefined && clones.every(({ snapshot }) => snapshot.files.get(path) === hash);
  };

  // A pending path named without a wildcard graduates once it is identical in
  // all three. A wildcard entry (the generated models) stays until removed.
  /** @type {string[]} */
  const graduated = [];
  const pending = before.pending.filter((entry) => {
    if (!isExactPath(entry.glob) || !identicalEverywhere(entry.glob)) return true;
    graduated.push(entry.glob);
    return false;
  });

  /** @type {Record<string, string>} */
  const files = {};
  // Only mp-charts' own tracked paths are ever candidates, so a path that
  // exists only in the siblings cannot reach the file.
  for (const [path, hash] of canonical.files) {
    if (!identicalEverywhere(path)) continue;
    if (findEntry(before.exempt, path) || findEntry(pending, path)) continue;
    if (!isSafeRelativePath(path)) {
      // Skipping it silently would leave it in --compare's (b) for good.
      refusals.push(
        `${JSON.stringify(path)} is identical in all three, but its name cannot be written to the manifest (a control character or a backslash). Rename it in all three, or cover it with a wildcard exempt or pending entry.`,
      );
      continue;
    }
    files[path] = hash;
  }

  // Never launder drift: a listed path may leave the manifest only by a
  // written exempt/pending entry or by being gone from all three.
  for (const path of Object.keys(before.files)) {
    if (Object.hasOwn(files, path) || findEntry(before.exempt, path) || findEntry(pending, path)) continue;
    const present = clones.filter(({ snapshot }) => snapshot.files.has(path)).map(({ label }) => label);
    // A tracked symlink or submodule is still there: it has not "gone".
    const special = clones.filter(({ snapshot }) => snapshot.unhashable?.includes(path)).map(({ label }) => label);
    if (special.length > 0) {
      refusals.push(
        `${path} is listed but is no longer a regular file in ${special.join(", ")} (a symlink or a submodule has no bytes to hash). Restore the file, or move the path to pending or exempt with a reason; --write never drops a listed path on its own.`,
      );
      continue;
    }
    if (present.length === 0) continue;
    const hashes = new Set(clones.map(({ snapshot }) => snapshot.files.get(path)));
    refusals.push(
      `${path} is listed but is no longer identical in all three (present in ${present.join(", ")}; ${hashes.size} different states). Converge it, or move it to pending or exempt with a reason; --write never drops a listed path on its own.`,
    );
  }
  if (refusals.length > 0) return { ok: false, refusals };

  const added = Object.keys(files).filter((path) => !Object.hasOwn(before.files, path)).sort(byCodeUnit);
  const removed = Object.keys(before.files).filter((path) => !Object.hasOwn(files, path)).sort(byCodeUnit);
  const rehashed = Object.keys(files).filter((path) => Object.hasOwn(before.files, path) && before.files[path] !== files[path]).sort(byCodeUnit);
  const changed = added.length > 0 || removed.length > 0 || rehashed.length > 0 || graduated.length > 0;

  /** @type {Manifest} */
  const manifest = {
    version: MANIFEST_VERSION,
    about: ABOUT,
    // Unchanged content keeps the commits it was generated from, so a re-run
    // does not force a three-repository manifest copy for nothing.
    source: changed ? Object.fromEntries(clones.map(({ label, snapshot }) => [label, snapshot.commit])) : before.source,
    exempt: before.exempt,
    pending,
    files,
  };
  // The file this writes must pass the check that reads it.
  const written = validateManifest(manifest).map((problem) => `would write an invalid ${MANIFEST_FILE}: ${problem}`);
  if (written.length > 0) return { ok: false, refusals: written };
  const notes = clones.flatMap(({ label, snapshot }) => checkoutNotes(label, snapshot));
  return { ok: true, changed, manifest, text: serializeManifest(manifest), added, removed, rehashed, graduated, notes };
}

/**
 * A clone's waivers, for `--compare`. Problems are findings there.
 * @param {string} label
 * @param {RepoSnapshot} snapshot
 * @returns {{ waivers: Waiver[], problems: string[] }}
 */
function readWaivers(label, snapshot) {
  if (snapshot.driftText === undefined || snapshot.driftText === null) return { waivers: [], problems: [] };
  let parsed;
  try {
    parsed = JSON.parse(snapshot.driftText);
  } catch {
    return { waivers: [], problems: [`${label}: ${DRIFT_FILE} is not valid JSON`] };
  }
  const problems = validateDrift(parsed).map((problem) => `${label}: ${problem}`);
  return problems.length > 0 ? { waivers: [], problems } : { waivers: /** @type {Waiver[]} */ (parsed), problems: [] };
}

/**
 * What to know about where a clone is checked out before trusting what was
 * read from it: a detached HEAD or a branch behind its upstream is judged as
 * it stands, and may not be what its repository's main holds.
 * @param {string} label
 * @param {RepoSnapshot} snapshot
 * @returns {string[]}
 */
function checkoutNotes(label, snapshot) {
  if (snapshot.branch === null) {
    return [`${label} is on a detached HEAD (${snapshot.commit.slice(0, 12)}), not a branch tip: whatever its branch holds beyond that commit was not read`];
  }
  if (snapshot.upstream && snapshot.upstream.behind > 0) {
    return [`${label} (${snapshot.branch}) is ${snapshot.upstream.behind} commit(s) behind ${snapshot.upstream.name} as last fetched: pull it first`];
  }
  return [];
}

/**
 * A listed path's index modes, when the clones that hold it disagree; null
 * when they agree. The sha256 covers bytes only, so an executable bit dropped
 * in one clone is reported here and nowhere else.
 * @param {readonly Clone[]} clones
 * @param {string} path
 */
function modeDifference(clones, path) {
  /** @type {Map<string, string[]>} */
  const holders = new Map();
  for (const { label, snapshot } of clones) {
    const mode = snapshot.files.has(path) ? snapshot.modes?.get(path) : undefined;
    if (mode === undefined) continue;
    holders.set(mode, [...(holders.get(mode) ?? []), label]);
  }
  if (holders.size < 2) return null;
  return `file mode differs: ${[...holders].map(([mode, labels]) => `${mode} in ${labels.join(", ")}`).join(" / ")}`;
}

/**
 * The three-clone report: what CI in one repository cannot see. Read-only.
 * @param {{ manifest: unknown, manifestText: string, canonical: RepoSnapshot, siblings: readonly RepoSnapshot[], today: string }} input
 * @returns {{ ok: false, refusals: string[] } | { ok: true, result: CompareResult }}
 */
export function compareClones({ manifest, manifestText, canonical, siblings, today }) {
  const { clones, problems: refusals } = identifyClones("--compare", canonical, siblings);
  refusals.push(...validateManifest(manifest).map((problem) => `${MANIFEST_FILE}: ${problem}`));
  if (refusals.length > 0) return { ok: false, refusals };

  const valid = /** @type {Manifest} */ (manifest);
  /** @type {CompareResult} */
  const result = { a: [], b: [], c: [], waivers: [], active: [], notes: [] };
  /** @param {string} path */
  const identicalEverywhere = (path) => {
    const hash = canonical.files.get(path);
    return hash !== undefined && clones.every(({ snapshot }) => snapshot.files.get(path) === hash);
  };
  // Tracked paths that are not regular files (a symlink, a submodule): present, with no bytes to hash.
  /** @type {Map<string, Set<string>>} */
  const special = new Map(clones.map(({ label, snapshot }) => [label, new Set(snapshot.unhashable ?? [])]));
  /** @param {Clone} clone @param {string} path */
  const isSpecial = (clone, path) => special.get(clone.label)?.has(path) === true;

  /** @type {Map<string, Waiver[]>} */
  const waiversOf = new Map();
  for (const { label, snapshot } of clones) {
    const { waivers, problems: waiverProblems } = readWaivers(label, snapshot);
    result.waivers.push(...waiverProblems);
    waiversOf.set(label, waivers);
    for (const waiver of waivers) {
      if (isExpired(waiver, today)) {
        result.waivers.push(`${label}: expired waiver ${describeWaiver(waiver)}`);
        continue;
      }
      result.active.push(`${label}: ${waiver.path} until ${waiver.expires} (pr ${waiver.pr})`);
      if (isOverlong(waiver, today)) result.waivers.push(`${label}: overlong waiver, ${describeOverlong(waiver, today)}`);
    }
    if (snapshot.dirty.length > 0) {
      result.notes.push(`${label} has uncommitted changes to tracked files (${sample(snapshot.dirty, 5)}); its hashes are of the working tree, not of ${snapshot.commit.slice(0, 12)}`);
    }
    if (snapshot.hidden && snapshot.hidden.length > 0) {
      result.notes.push(`${label} has tracked files flagged skip-worktree or assume-unchanged (${sample(snapshot.hidden, 5)}); git status does not report changes to them, and --write will refuse`);
    }
    if (snapshot.unhashable && snapshot.unhashable.length > 0) {
      result.notes.push(`${label}: tracked paths that are not regular files, so not hashed (${sample(snapshot.unhashable, 5)})`);
    }
    result.notes.push(...checkoutNotes(label, snapshot));
    const recorded = valid.source[label];
    if (label !== CANONICAL_REPO && recorded !== undefined && recorded !== snapshot.commit) {
      result.notes.push(`${label} is at ${snapshot.commit.slice(0, 12)}; the manifest was generated from ${recorded.slice(0, 12)}`);
    }
  }

  // (a) listed paths whose bytes differ, or that are missing, in any clone.
  for (const path of Object.keys(valid.files).sort(byCodeUnit)) {
    const expected = valid.files[path];
    /** @type {string[]} */
    const pathProblems = [];
    for (const clone of clones) {
      const { label, snapshot } = clone;
      const actual = snapshot.files.get(path);
      if (actual === undefined) {
        pathProblems.push(isSpecial(clone, path) ? `not a regular file in ${label}` : `missing in ${label}`);
      } else if (actual !== expected) {
        // An unexpired waiver for exactly these bytes is the agreed state (it
        // is listed under (v)); an expired one is reported under (w), and the
        // difference here.
        const waiver = (waiversOf.get(label) ?? []).find((w) => w.path === path && w.sha256 === actual);
        if (!waiver || isExpired(waiver, today)) pathProblems.push(`differs in ${label}`);
      }
    }
    const modes = modeDifference(clones, path);
    if (modes !== null) pathProblems.push(modes);
    if (pathProblems.length > 0) result.a.push({ path, problems: pathProblems });
  }

  // (b) same-path tracked files in two or more clones that are on no list.
  const everyPath = [...new Set(clones.flatMap(({ snapshot }) => [...snapshot.files.keys(), ...(snapshot.unhashable ?? [])]))].sort(byCodeUnit);
  for (const path of everyPath) {
    const holders = clones.filter((clone) => clone.snapshot.files.has(path) || isSpecial(clone, path));
    if (holders.length < 2) continue;
    if (Object.hasOwn(valid.files, path) || findEntry(valid.exempt, path) || findEntry(valid.pending, path)) continue;
    result.b.push({
      path,
      clones: holders.map(({ label }) => label),
      // A symlink or submodule has no hash here, so it never counts as identical.
      identical: holders.every((clone) => clone.snapshot.files.has(path)) && new Set(holders.map(({ snapshot }) => snapshot.files.get(path))).size === 1,
      inCanonical: canonical.files.has(path) || isSpecial(clones[0], path),
    });
  }

  // (c) a sibling whose own manifest is not this one, byte for byte, or that
  // has the manifest without the code that checks it.
  const ownHash = sha256Hex(manifestText);
  for (const { label, snapshot } of clones.slice(1)) {
    const theirs = snapshot.files.get(MANIFEST_FILE);
    if (theirs === undefined) {
      result.notes.push(`${label} has no ${MANIFEST_FILE} yet, so its CI checks nothing`);
      continue;
    }
    if (theirs !== ownHash) result.c.push(`${label}: its ${MANIFEST_FILE} differs from this one; copy the file from ${CANONICAL_REPO}`);
    const absent = GUARD_FILES.filter((path) => !snapshot.files.has(path));
    if (absent.length > 0) {
      result.c.push(`${label}: has ${MANIFEST_FILE} but not ${absent.join(", ")}, so its CI checks nothing; copy the guard's files from ${CANONICAL_REPO}`);
    }
  }

  // Not findings: what the pending list is waiting on.
  const ready = valid.pending.filter((entry) => isExactPath(entry.glob) && identicalEverywhere(entry.glob)).map((entry) => entry.glob);
  if (ready.length > 0) {
    result.notes.push(`${ready.length} pending path(s) are now identical in all three and will be listed by the next --write: ${sample(ready, 20)}`);
  }
  for (const entry of valid.pending.filter((candidate) => !isExactPath(candidate.glob))) {
    const matched = everyPath.filter((path) => matchesGlob(entry.glob, path));
    const same = matched.filter(identicalEverywhere);
    result.notes.push(
      matched.length > 0 && same.length === matched.length
        ? `every path under the pending glob ${entry.glob} is identical in all three (${matched.length}); remove the entry and run --write to list them`
        : `pending glob ${entry.glob}: ${same.length} of ${matched.length} paths are identical in all three`,
    );
  }
  return { ok: true, result };
}

/**
 * The two kinds of finding. `drift` is everything that can be acted on:
 * (a), (b) paths that mp-charts has, (c) and (w). `siblingOnly` is (b) paths
 * that exist in the siblings and not in mp-charts, which this public manifest
 * cannot name and which therefore stay findings until they have a list of
 * their own.
 * @param {CompareResult} result
 */
export function compareSummary(result) {
  const siblingOnly = result.b.filter((finding) => !finding.inCanonical).length;
  return { drift: result.a.length + (result.b.length - siblingOnly) + result.c.length + result.waivers.length, siblingOnly };
}

/** @param {CompareResult} result */
export function compareFindingCount(result) {
  const { drift, siblingOnly } = compareSummary(result);
  return drift + siblingOnly;
}

/** Non-zero whenever (a), (b), (c) or (w) is non-empty; 3 when sibling-only (b) paths are all there is. @param {CompareResult} result */
export function compareExitCode(result) {
  const { drift, siblingOnly } = compareSummary(result);
  if (drift > 0) return EXIT_FINDINGS;
  return siblingOnly > 0 ? EXIT_SIBLING_ONLY : EXIT_OK;
}

/**
 * The report `--compare` prints. Sibling-only paths appear here and nowhere
 * else: this goes to the terminal, never to a tracked file.
 * @param {CompareResult} result
 * @returns {string[]}
 */
export function formatCompare(result) {
  const lines = [];
  lines.push(`(a) listed paths that differ or are missing in a clone: ${result.a.length}`);
  for (const finding of result.a) lines.push(`    ${finding.path}: ${finding.problems.join("; ")}`);

  const own = result.b.filter((finding) => finding.inCanonical);
  const siblingOnly = result.b.filter((finding) => !finding.inCanonical);
  /** @param {UnlistedFinding} finding */
  const describe = (finding) => `    ${finding.path}  [${finding.clones.join(", ")}; ${finding.identical ? "identical" : "differ"}]`;
  lines.push(`(b) same-path files in two or more clones that are listed, exempt and pending nowhere: ${result.b.length}`);
  if (own.length > 0) {
    lines.push(`  in ${CANONICAL_REPO} (${own.length}): --write lists a path only when it is identical in all three; any other needs a pending or exempt entry with a reason`);
    lines.push(...own.map(describe));
  }
  if (siblingOnly.length > 0) {
    lines.push(`  in the sibling clones only (${siblingOnly.length}): these cannot be named in the public manifest of ${CANONICAL_REPO}; they wait for the sibling-only list`);
    lines.push(...siblingOnly.map(describe));
  }

  lines.push(`(c) sibling manifests that differ from this one, or that nothing checks: ${result.c.length}`);
  for (const finding of result.c) lines.push(`    ${finding}`);
  lines.push(`(w) waivers that are expired, overlong or unreadable: ${result.waivers.length}`);
  for (const finding of result.waivers) lines.push(`    ${finding}`);
  lines.push(`(v) waivers in force (each is a known difference, not a finding): ${result.active.length}`);
  for (const waiver of result.active) lines.push(`    ${waiver}`);
  if (result.notes.length > 0) {
    lines.push("notes (not findings):");
    for (const note of result.notes) lines.push(`    ${note}`);
  }
  const { drift, siblingOnly: waiting } = compareSummary(result);
  const unclassified = `${waiting} same-path file(s) that only the siblings have are on no list yet`;
  if (drift > 0) lines.push(`RESULT: ${drift} drift finding(s)${waiting > 0 ? `, and ${unclassified}` : ""}.`);
  else if (waiting > 0) lines.push(`RESULT: no drift; ${unclassified} (exit ${EXIT_SIBLING_ONLY}).`);
  else lines.push("RESULT: clean, the three clones agree with the manifest.");
  return lines;
}
