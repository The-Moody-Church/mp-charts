// @vitest-environment node
import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";

import { regularFile, trackedPaths } from "./shared-manifest.mjs";
import {
  CANONICAL_PACKAGE_NAMES,
  CANONICAL_REPO,
  DRIFT_FILE,
  EXIT_FINDINGS,
  EXIT_OK,
  EXIT_REFUSED,
  EXIT_SIBLING_ONLY,
  GIT_LOCATION_VARIABLES,
  GUARD_FILES,
  MANIFEST_FILE,
  MAX_WAIVER_DAYS,
  PENDING_FAMILIES,
  REQUIRED_LISTED,
  SIBLING_REPOS,
  canonicalEntryProblems,
  checkRepo,
  compareClones,
  compareExitCode,
  compareFindingCount,
  compareSummary,
  describeCheckout,
  findEntry,
  formatCheck,
  formatCompare,
  gitEnvironment,
  globProblem,
  isCanonicalPackage,
  isExactPath,
  isSafeRelativePath,
  matchesGlob,
  pendingFamily,
  planWrite,
  serializeManifest,
  sha256Hex,
  todayUtc,
  validateDrift,
  validateManifest,
} from "./shared-manifest-lib.mjs";

/**
 * The shared-file guard (scripts/shared-manifest.mjs). The last describe
 * blocks check THIS repository against shared-manifest.json: that is the test
 * CI's `verify` job runs before any image build. Everything above them tests
 * the decision logic on made-up trees.
 */

const TODAY = "2026-12-23";
const COMMITS = { C: "c".repeat(40), S: "5".repeat(40), E: "e".repeat(40) };
const SOURCE = { "mp-charts": COMMITS.C, "mp-senior-care": COMMITS.S, "event-manager": COMMITS.E };

type Entry = { glob: string; reason: string };
type TestManifest = { version: number; source: Record<string, string>; exempt: Entry[]; pending: Entry[]; files: Record<string, string> };

function manifestOf(overrides: Partial<TestManifest> = {}): TestManifest {
  return { version: 1, source: SOURCE, exempt: [], pending: [], files: {}, ...overrides };
}

type CloneExtra = {
  commit?: string;
  dirty?: string[];
  driftText?: string | null;
  unhashable?: string[];
  hidden?: string[];
  modes?: Record<string, string>;
  branch?: string | null;
  upstream?: { name: string; ahead: number; behind: number } | null;
};

/** A clone whose tracked files have the given CONTENTS (hashed here). */
function clone(name: string | null, contents: Record<string, string>, extra: CloneExtra = {}) {
  return {
    name,
    commit: extra.commit ?? (name === "mp-senior-care" ? COMMITS.S : name === "event-manager" ? COMMITS.E : COMMITS.C),
    dirty: extra.dirty ?? [],
    files: new Map(Object.entries(contents).map(([path, text]) => [path, sha256Hex(text)])),
    driftText: extra.driftText ?? null,
    unhashable: extra.unhashable,
    hidden: extra.hidden,
    modes: extra.modes ? new Map(Object.entries(extra.modes)) : undefined,
    branch: extra.branch,
    upstream: extra.upstream,
  };
}

/** `checkRepo` on a made-up tree, which has none of this repository's REQUIRED_LISTED paths. */
const checkMade = (input: Omit<Parameters<typeof checkRepo>[0], "requiredListed">) => checkRepo({ ...input, requiredListed: [] });

/** A `readFile` over an in-memory tree; records what was asked for. */
function tree(contents: Record<string, string>) {
  const asked: string[] = [];
  const readFile = (path: string) => {
    asked.push(path);
    return Object.hasOwn(contents, path) ? new TextEncoder().encode(contents[path]) : null;
  };
  return { readFile, asked };
}

const waiver = (overrides: Record<string, unknown> = {}) => ({
  path: "src/lib/shared.ts",
  sha256: sha256Hex("hotfix"),
  reason: "urgent fix, port pending",
  pr: "#401",
  expires: "2027-01-06",
  ...overrides,
});

describe("sha256Hex hashes raw bytes", () => {
  it("matches a known digest", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("does not normalise line endings, a trailing newline or a BOM", () => {
    const hashes = ["a\nb\n", "a\r\nb\r\n", "a\nb", "\uFEFFa\nb\n", "a\nb\n "].map((text) => sha256Hex(text));
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

describe("globs", () => {
  it("matches an exact path only", () => {
    expect(matchesGlob("package.json", "package.json")).toBe(true);
    expect(matchesGlob("package.json", "apps/x/package.json")).toBe(false);
    expect(matchesGlob("package.json", "package.json.bak")).toBe(false);
    expect(matchesGlob("package.json", "package-json")).toBe(false);
  });

  it("* stays inside one segment", () => {
    expect(matchesGlob("docker-compose*.yml", "docker-compose.yml")).toBe(true);
    expect(matchesGlob("docker-compose*.yml", "docker-compose.override.yml")).toBe(true);
    expect(matchesGlob("docker-compose*.yml", "deploy/docker-compose.yml")).toBe(false);
    expect(matchesGlob("docker-compose*.yml", "docker-compose/x.yml")).toBe(false);
    expect(matchesGlob("scripts/*.mjs", "scripts/a.mjs")).toBe(true);
    expect(matchesGlob("scripts/*.mjs", "scripts/deep/a.mjs")).toBe(false);
  });

  it("a ** segment spans directories", () => {
    expect(matchesGlob("src/models/**", "src/models/A.ts")).toBe(true);
    expect(matchesGlob("src/models/**", "src/models/deep/er/A.ts")).toBe(true);
    expect(matchesGlob("src/models/**", "src/models")).toBe(false);
    expect(matchesGlob("src/models/**", "src/models-old/A.ts")).toBe(false);
    expect(matchesGlob("**/*.md", "README.md")).toBe(true);
    expect(matchesGlob("**/*.md", "docs/a/b.md")).toBe(true);
    expect(matchesGlob("**/*.md", "docs/a/b.mdx")).toBe(false);
    expect(matchesGlob("src/**/index.ts", "src/index.ts")).toBe(true);
    expect(matchesGlob("src/**/index.ts", "src/a/b/index.ts")).toBe(true);
    expect(matchesGlob("src/**/index.ts", "lib/index.ts")).toBe(false);
  });

  it("treats every other character literally, so Next's route folders name themselves", () => {
    expect(matchesGlob("src/app/(web)/page.tsx", "src/app/(web)/page.tsx")).toBe(true);
    expect(matchesGlob("src/app/(web)/page.tsx", "src/app/web/page.tsx")).toBe(false);
    expect(matchesGlob("src/app/api/auth/[...all]/route.ts", "src/app/api/auth/[...all]/route.ts")).toBe(true);
    expect(matchesGlob("src/app/api/auth/[...all]/route.ts", "src/app/api/auth/a/route.ts")).toBe(false);
    expect(matchesGlob("a.ts", "abts")).toBe(false);
    expect(matchesGlob("a+b?{c}.ts", "a+b?{c}.ts")).toBe(true);
  });

  it("refuses patterns that are not repository-relative", () => {
    for (const bad of ["", "/etc/passwd", "../sibling/file.ts", "a/../b", "a//b", "a/", "./a", "a\\b", ".git/config", "a/**b/c", "**x"]) {
      expect(globProblem(bad), JSON.stringify(bad)).not.toBeNull();
    }
    expect(globProblem(42)).not.toBeNull();
    expect(() => matchesGlob("../x", "x")).toThrow(/glob/);
    for (const good of ["a", "a/b.ts", "**", "a/**", "**/*.md", "a/*/b", ".github/workflows/codeql.yml"]) {
      expect(globProblem(good), good).toBeNull();
    }
  });

  it("knows a wildcard from an exact path, and finds the first matching entry", () => {
    expect(isExactPath("src/app/(web)/page.tsx")).toBe(true);
    expect(isExactPath("src/models/**")).toBe(false);
    const entries = [
      { glob: "a/*.ts", reason: "first" },
      { glob: "a/b.ts", reason: "second" },
    ];
    expect(findEntry(entries, "a/b.ts")?.reason).toBe("first");
    expect(findEntry(entries, "c.ts")).toBeNull();
  });
});

describe("isSafeRelativePath", () => {
  it("accepts repository-relative paths and refuses anything that could leave the tree", () => {
    for (const good of ["a.ts", "src/app/(web)/page.tsx", ".github/dependabot.yml", "public/assets/icons/favicon.ico"]) {
      expect(isSafeRelativePath(good), good).toBe(true);
    }
    for (const bad of ["", "/abs", "../up", "a/../../b", "a/./b", "a//b", "a/", "C:/x", "a\\b", "a\nb", "a\0b", ".git/hooks/x", 7, null]) {
      expect(isSafeRelativePath(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("refuses git's own directory however it is capitalised (a case-insensitive volume opens .GIT/config)", () => {
    for (const bad of [".GIT/config", ".Git/HEAD", ".gIt/hooks/pre-commit"]) expect(isSafeRelativePath(bad), bad).toBe(false);
    // Only the top-level directory is git's; these are ordinary tracked paths.
    for (const good of [".github/workflows/x.yml", ".gitignore", ".gitattributes", "docs/.git-notes.md"]) expect(isSafeRelativePath(good), good).toBe(true);
  });
});

describe("validateManifest", () => {
  it("accepts a well-formed manifest", () => {
    const manifest = manifestOf({
      files: { "src/lib/shared.ts": sha256Hex("x") },
      exempt: [{ glob: "package.json", reason: "per-app" }],
      pending: [{ glob: "src/lib/auth.ts", reason: "auth and proxy: converges last" }],
    });
    expect(validateManifest(manifest)).toEqual([]);
  });

  it("accepts the empty starting manifest, with no source yet", () => {
    expect(validateManifest(manifestOf({ source: {} }))).toEqual([]);
  });

  it("a path that is listed AND exempt is an error", () => {
    const manifest = manifestOf({
      files: { "docker-compose.yml": sha256Hex("x") },
      exempt: [{ glob: "docker-compose*.yml", reason: "per-app" }],
    });
    expect(validateManifest(manifest)).toEqual([expect.stringMatching(/docker-compose\.yml is listed AND exempt \(docker-compose\*\.yml\)/)]);
  });

  it("a path that is listed AND pending is an error", () => {
    const manifest = manifestOf({
      files: { "src/models/A.ts": sha256Hex("x") },
      pending: [{ glob: "src/models/**", reason: "tooling: generated" }],
    });
    expect(validateManifest(manifest)).toEqual([expect.stringMatching(/src\/models\/A\.ts is listed AND pending/)]);
    // --write regenerates `files`, so it alone may read such a manifest.
    expect(validateManifest(manifest, { allowListedOverlap: true })).toEqual([]);
  });

  it("every exempt and pending entry needs a written reason", () => {
    for (const reason of ["", "   ", undefined, 3]) {
      expect(validateManifest(manifestOf({ exempt: [{ glob: "a.ts", reason } as unknown as Entry] })).join("\n")).toMatch(/needs a written reason/);
      expect(validateManifest(manifestOf({ pending: [{ glob: "a.ts", reason } as unknown as Entry] })).join("\n")).toMatch(/needs a written reason/);
    }
  });

  it("a pending reason must start with its family", () => {
    for (const family of PENDING_FAMILIES) {
      expect(pendingFamily(`${family}: why`)).toBe(family);
      expect(validateManifest(manifestOf({ pending: [{ glob: "a.ts", reason: `${family}: why` }] }))).toEqual([]);
    }
    expect(pendingFamily(undefined)).toBeNull();
    for (const reason of ["differs today", "Comments: wrong case", "comments:", "comments: ", "comments - no colon", "models: not a family"]) {
      expect(pendingFamily(reason), reason).toBeNull();
      expect(validateManifest(manifestOf({ pending: [{ glob: "a.ts", reason }] })).join("\n"), reason).toMatch(/must start with its family/);
    }
    // Exempt entries have no family.
    expect(validateManifest(manifestOf({ exempt: [{ glob: "a.ts", reason: "per-app by design" }] }))).toEqual([]);
  });

  it("refuses malformed structure", () => {
    expect(validateManifest(null)).toEqual([`${MANIFEST_FILE} must be a JSON object`]);
    expect(validateManifest([])).toEqual([`${MANIFEST_FILE} must be a JSON object`]);
    expect(validateManifest(manifestOf({ version: 2 })).join("\n")).toMatch(/version must be 1/);
    expect(validateManifest({ ...manifestOf(), extra: true }).join("\n")).toMatch(/unknown key\(s\): extra/);
    expect(validateManifest({ ...manifestOf(), about: 1 }).join("\n")).toMatch(/about must be a string/);
    expect(validateManifest({ ...manifestOf(), exempt: {} }).join("\n")).toMatch(/exempt must be an array/);
    expect(validateManifest({ ...manifestOf(), files: [] }).join("\n")).toMatch(/files must be an object/);
    expect(validateManifest({ ...manifestOf(), source: "x" }).join("\n")).toMatch(/source must be an object/);
    expect(validateManifest(manifestOf({ exempt: ["a.ts" as unknown as Entry] })).join("\n")).toMatch(/exempt\[0\] must be an object/);
    expect(validateManifest(manifestOf({ exempt: [{ glob: "a.ts", reason: "r", note: "n" } as Entry] })).join("\n")).toMatch(/unknown key\(s\): note/);
    expect(validateManifest(manifestOf({ exempt: [{ glob: "../x", reason: "r" }] })).join("\n")).toMatch(/exempt\[0\]\.glob/);
  });

  it("refuses a glob that appears twice, in one list or across both", () => {
    const twice = manifestOf({
      exempt: [{ glob: "a.ts", reason: "r" }],
      pending: [{ glob: "a.ts", reason: "tests: r" }],
    });
    expect(validateManifest(twice).join("\n")).toMatch(/a\.ts appears more than once/);
  });

  it("refuses unsafe listed paths and anything but a sha256", () => {
    expect(validateManifest(manifestOf({ files: { "../outside.ts": sha256Hex("x") } })).join("\n")).toMatch(/not a safe repository-relative path/);
    expect(validateManifest(manifestOf({ files: { "/etc/passwd": sha256Hex("x") } })).join("\n")).toMatch(/not a safe repository-relative path/);
    for (const hash of ["abc", sha256Hex("x").toUpperCase(), 5, null]) {
      expect(validateManifest(manifestOf({ files: { "a.ts": hash as string } })).join("\n")).toMatch(/must map to a lowercase sha256/);
    }
  });

  it("hashes need the three commits they were taken from", () => {
    const files = { "a.ts": sha256Hex("x") };
    expect(validateManifest(manifestOf({ files, source: {} }))).toHaveLength(3);
    expect(validateManifest(manifestOf({ files, source: { "mp-charts": COMMITS.C, "event-manager": COMMITS.E } }))).toEqual([
      expect.stringMatching(/missing the mp-senior-care commit/),
    ]);
    expect(validateManifest(manifestOf({ source: { ...SOURCE, "music-db": COMMITS.C } })).join("\n")).toMatch(/unknown repository "music-db"/);
    expect(validateManifest(manifestOf({ source: { ...SOURCE, "mp-charts": "abc123" } })).join("\n")).toMatch(/mp-charts must be a full commit id/);
  });
});

describe("validateDrift", () => {
  it("accepts [] and a complete waiver", () => {
    expect(validateDrift([])).toEqual([]);
    expect(validateDrift([waiver()])).toEqual([]);
    expect(validateDrift([waiver({ pr: 401 })])).toEqual([]);
  });

  it("refuses anything incomplete", () => {
    expect(validateDrift({})).toEqual([`${DRIFT_FILE} must be a JSON array (normally [])`]);
    expect(validateDrift(["x"]).join("\n")).toMatch(/must be an object/);
    expect(validateDrift([waiver({ path: "../x" })]).join("\n")).toMatch(/path is not a safe/);
    expect(validateDrift([waiver({ sha256: "abc" })]).join("\n")).toMatch(/sha256 must be/);
    expect(validateDrift([waiver({ reason: " " })]).join("\n")).toMatch(/needs a written reason/);
    for (const pr of [undefined, "", 0, -1, 1.5]) expect(validateDrift([waiver({ pr })]).join("\n"), String(pr)).toMatch(/pr must name the pull request/);
    for (const expires of [undefined, "soon", "2026-13-01", "2026-02-30", "2026-1-5"]) {
      expect(validateDrift([waiver({ expires })]).join("\n"), String(expires)).toMatch(/expires must be a YYYY-MM-DD date/);
    }
    expect(validateDrift([waiver({ owner: "x" })]).join("\n")).toMatch(/unknown key\(s\): owner/);
    expect(validateDrift([waiver(), waiver()]).join("\n")).toMatch(/has more than one waiver/);
  });
});

describe("checkRepo (what the CI test decides)", () => {
  const files = { "src/lib/shared.ts": sha256Hex("shared"), "src/lib/other.ts": sha256Hex("other") };
  const contents = { "src/lib/shared.ts": "shared", "src/lib/other.ts": "other" };

  it("passes when every listed file has the listed bytes", () => {
    const result = checkMade({ manifest: manifestOf({ files }), drift: [], readFile: tree(contents).readFile, today: TODAY });
    expect(result).toEqual({ errors: [], warnings: [], checked: 2, waived: [], usable: true });
    expect(formatCheck(result)).toEqual([`Shared-file guard: 2 listed files match ${MANIFEST_FILE}.`]);
  });

  it("fails on a hash mismatch, naming the file and both hashes", () => {
    const result = checkMade({
      manifest: manifestOf({ files }),
      drift: [],
      readFile: tree({ ...contents, "src/lib/shared.ts": "shared, edited here only" }).readFile,
      today: TODAY,
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("src/lib/shared.ts");
    expect(result.errors[0]).toContain(sha256Hex("shared, edited here only"));
    expect(result.errors[0]).toContain(files["src/lib/shared.ts"]);
    expect(result.errors[0]).toMatch(/make the same change in all three/);
    expect(formatCheck(result).at(0)).toMatch(/^::error::src\/lib\/shared\.ts/);
    expect(formatCheck(result).at(-1)).toBe("Shared-file guard: 1 problem(s) in 2 listed files.");
  });

  it("a line-ending or trailing-newline change is a mismatch", () => {
    const manifest = manifestOf({ files: { "a.ts": sha256Hex("one\ntwo\n") } });
    for (const text of ["one\r\ntwo\r\n", "one\ntwo", "one\ntwo\n\n"]) {
      expect(checkMade({ manifest, drift: [], readFile: tree({ "a.ts": text }).readFile, today: TODAY }).errors, JSON.stringify(text)).toHaveLength(1);
    }
    expect(checkMade({ manifest, drift: [], readFile: tree({ "a.ts": "one\ntwo\n" }).readFile, today: TODAY }).errors).toEqual([]);
  });

  it("fails when a listed file is missing", () => {
    const result = checkMade({ manifest: manifestOf({ files }), drift: [], readFile: tree({ "src/lib/other.ts": "other" }).readFile, today: TODAY });
    expect(result.errors).toEqual([expect.stringMatching(/^src\/lib\/shared\.ts: listed in shared-manifest\.json but missing here/)]);
  });

  it("a waived path passes while its bytes hash to the waiver's value", () => {
    const result = checkMade({
      manifest: manifestOf({ files }),
      drift: [waiver()],
      readFile: tree({ ...contents, "src/lib/shared.ts": "hotfix" }).readFile,
      today: TODAY,
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.waived).toEqual(["src/lib/shared.ts"]);
    expect(formatCheck(result)).toEqual([`Shared-file guard: 2 listed files match ${MANIFEST_FILE}, 1 waived (src/lib/shared.ts).`]);
  });

  it("a waiver for other bytes does not pass", () => {
    const result = checkMade({
      manifest: manifestOf({ files }),
      drift: [waiver()],
      readFile: tree({ ...contents, "src/lib/shared.ts": "a second, unwaived edit" }).readFile,
      today: TODAY,
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/its waiver names a different hash/);
    expect(result.waived).toEqual([]);
  });

  it("a waiver cannot excuse a missing file", () => {
    const result = checkMade({ manifest: manifestOf({ files }), drift: [waiver()], readFile: tree({ "src/lib/other.ts": "other" }).readFile, today: TODAY });
    expect(result.errors).toEqual([expect.stringMatching(/missing here/)]);
  });

  it("an EXPIRED waiver still passes, with a loud warning: a date never blocks a deploy", () => {
    const result = checkMade({
      manifest: manifestOf({ files }),
      drift: [waiver({ expires: "2026-12-22" })],
      readFile: tree({ ...contents, "src/lib/shared.ts": "hotfix" }).readFile,
      today: TODAY,
    });
    expect(result.errors).toEqual([]);
    expect(result.waived).toEqual(["src/lib/shared.ts"]);
    expect(result.warnings).toEqual([expect.stringMatching(/^EXPIRED WAIVER: src\/lib\/shared\.ts \(pr #401, expired 2026-12-22\)/)]);
    expect(formatCheck(result)[0]).toMatch(/^::warning::EXPIRED WAIVER/);
  });

  it("a waiver is still good on the day it expires", () => {
    const result = checkMade({
      manifest: manifestOf({ files }),
      drift: [waiver({ expires: TODAY })],
      readFile: tree({ ...contents, "src/lib/shared.ts": "hotfix" }).readFile,
      today: TODAY,
    });
    expect(result).toMatchObject({ errors: [], warnings: [], waived: ["src/lib/shared.ts"] });
  });

  it("warns about a waiver that is no longer needed, or names an unlisted path", () => {
    const stale = checkMade({ manifest: manifestOf({ files }), drift: [waiver()], readFile: tree(contents).readFile, today: TODAY });
    expect(stale.errors).toEqual([]);
    expect(stale.warnings).toEqual([expect.stringMatching(/src\/lib\/shared\.ts matches the manifest again; delete its waiver/)]);

    const unlisted = checkMade({ manifest: manifestOf({ files }), drift: [waiver({ path: "src/lib/unlisted.ts" })], readFile: tree(contents).readFile, today: TODAY });
    expect(unlisted.errors).toEqual([]);
    expect(unlisted.warnings).toEqual([expect.stringMatching(/src\/lib\/unlisted\.ts is not on the manifest/)]);
  });

  it("does not hash exempt or pending paths", () => {
    const { readFile, asked } = tree({ ...contents, "package.json": "{ different }", "src/lib/auth.ts": "different" });
    const manifest = manifestOf({
      files,
      exempt: [{ glob: "package.json", reason: "per-app" }],
      pending: [
        { glob: "src/lib/auth.ts", reason: "auth and proxy: converges last" },
        { glob: "src/models/**", reason: "tooling: generated" },
      ],
    });
    expect(checkMade({ manifest, drift: [], readFile, today: TODAY }).errors).toEqual([]);
    expect(asked.sort()).toEqual(["src/lib/other.ts", "src/lib/shared.ts"]);
  });

  it("reports an invalid manifest or waiver file instead of checking", () => {
    const { readFile, asked } = tree(contents);
    const bad = checkMade({ manifest: manifestOf({ files, version: 9 }), drift: [], readFile, today: TODAY });
    expect(bad.errors).toEqual([`${MANIFEST_FILE}: version must be 1`]);
    const badDrift = checkMade({ manifest: manifestOf({ files }), drift: [waiver({ expires: "tomorrow" })], readFile, today: TODAY });
    expect(badDrift.errors).toEqual([expect.stringMatching(/expires must be a YYYY-MM-DD date/)]);
    expect(asked).toEqual([]);
  });

  it("fails on a listed path that is also exempt", () => {
    const manifest = manifestOf({ files, exempt: [{ glob: "src/lib/*.ts", reason: "per-app" }] });
    const result = checkMade({ manifest, drift: [], readFile: tree(contents).readFile, today: TODAY });
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toMatch(/is listed AND exempt/);
  });

  describe("public-repository rule (mp-charts only)", () => {
    const manifest = manifestOf({
      files,
      exempt: [{ glob: "siblings-only.config.ts", reason: "per-app" }],
      pending: [{ glob: "src/lib/siblings-only/**", reason: "services and shell: later" }],
    });
    const tracked = ["src/lib/shared.ts", "src/lib/other.ts", "package.json"];

    it("in mp-charts, an entry that matches nothing tracked here fails", () => {
      for (const packageName of CANONICAL_PACKAGE_NAMES) {
        const result = checkMade({ manifest, drift: [], readFile: tree(contents).readFile, today: TODAY, packageName, trackedPaths: tracked });
        expect(result.errors).toEqual([
          expect.stringMatching(/exempt entry siblings-only\.config\.ts matches no tracked file in mp-charts/),
          expect.stringMatching(/pending entry src\/lib\/siblings-only\/\*\* matches no tracked file in mp-charts/),
        ]);
      }
    });

    it("passes once the entries match tracked files", () => {
      const all = [...tracked, "siblings-only.config.ts", "src/lib/siblings-only/thing.ts"];
      expect(checkMade({ manifest, drift: [], readFile: tree(contents).readFile, today: TODAY, packageName: "mp-next", trackedPaths: all }).errors).toEqual([]);
    });

    it("a sibling, which copies the manifest, is not held to it", () => {
      for (const packageName of [...SIBLING_REPOS, null, undefined]) {
        expect(checkMade({ manifest, drift: [], readFile: tree(contents).readFile, today: TODAY, packageName, trackedPaths: tracked }).errors).toEqual([]);
      }
    });

    it("a tracked path claimed by both lists is a problem", () => {
      const both = manifestOf({
        exempt: [{ glob: "src/**", reason: "per-app" }],
        pending: [{ glob: "src/lib/shared.ts", reason: "tests: later" }],
      });
      expect(canonicalEntryProblems(both, tracked)).toEqual([expect.stringMatching(/src\/lib\/shared\.ts is both exempt \(src\/\*\*\) and pending/)]);
    });
  });
});

describe("checkRepo: what a hand edit cannot quietly turn off", () => {
  const files = { "src/lib/shared.ts": sha256Hex("shared"), "src/lib/other.ts": sha256Hex("other") };
  const contents = { "src/lib/shared.ts": "shared", "src/lib/other.ts": "other" };
  const required = Object.fromEntries(REQUIRED_LISTED.map((path) => [path, `shared ${path}`]));
  const requiredFiles = Object.fromEntries(Object.entries(required).map(([path, text]) => [path, sha256Hex(text)]));

  it("fails when files is empty: a manifest that lists nothing checks nothing", () => {
    for (const source of [{}, SOURCE]) {
      const result = checkRepo({ manifest: manifestOf({ source }), drift: [], readFile: tree({}).readFile, today: TODAY });
      expect(result.errors).toEqual([expect.stringMatching(/^shared-manifest\.json: files is empty, so nothing is checked/)]);
      expect(result.checked).toBe(0);
      expect(formatCheck(result).at(-1)).toBe("Shared-file guard: 1 problem(s) in 0 listed files.");
    }
    // The lib still accepts the empty manifest --write starts from; only the repository check refuses it.
    expect(validateManifest(manifestOf({ source: {} }))).toEqual([]);
  });

  it("fails when files no longer lists a path the check will not run without", () => {
    expect(REQUIRED_LISTED.length).toBeGreaterThanOrEqual(3);
    for (const path of REQUIRED_LISTED) expect(isSafeRelativePath(path), path).toBe(true);
    const whole = checkRepo({ manifest: manifestOf({ files: requiredFiles }), drift: [], readFile: tree(required).readFile, today: TODAY });
    expect(whole).toMatchObject({ errors: [], checked: REQUIRED_LISTED.length });

    for (const dropped of REQUIRED_LISTED) {
      const cut = Object.fromEntries(Object.entries(requiredFiles).filter(([path]) => path !== dropped));
      const result = checkRepo({ manifest: manifestOf({ files: cut }), drift: [], readFile: tree(required).readFile, today: TODAY });
      expect(result.errors, dropped).toHaveLength(1);
      expect(result.errors[0]).toContain(`shared-manifest.json: ${dropped} is not listed.`);
      expect(result.errors[0]).toMatch(/REQUIRED_LISTED/);
    }

    // The reviewer's case: files cut to one unrelated entry, every hash in it still right.
    const one = checkRepo({ manifest: manifestOf({ files: { "src/lib/other.ts": files["src/lib/other.ts"] } }), drift: [], readFile: tree(contents).readFile, today: TODAY });
    expect(one.errors).toHaveLength(REQUIRED_LISTED.length);
    expect(formatCheck(one).at(-1)).toBe(`Shared-file guard: ${REQUIRED_LISTED.length} problem(s) in 1 listed files.`);
  });

  it("a listed path must be tracked by git here, and an untracked one is never opened", () => {
    const outside = { ...files, "linkdir/secret.txt": sha256Hex("outside the repository") };
    const { readFile, asked } = tree({ ...contents, "linkdir/secret.txt": "outside the repository" });
    const result = checkMade({ manifest: manifestOf({ files: outside }), drift: [], readFile, today: TODAY, trackedPaths: Object.keys(contents) });
    expect(result.errors).toEqual(["linkdir/secret.txt: listed in shared-manifest.json but not tracked by git here; only a tracked file is a shared file"]);
    expect(asked).not.toContain("linkdir/secret.txt");
    // A sibling checked without git (no checkout to ask) still hashes what is listed.
    expect(checkMade({ manifest: manifestOf({ files: outside }), drift: [], readFile, today: TODAY, trackedPaths: null }).errors).toEqual([]);
  });

  it("in mp-charts, a check that cannot list tracked files fails instead of skipping the public-repository rule", () => {
    for (const packageName of CANONICAL_PACKAGE_NAMES) {
      const result = checkMade({ manifest: manifestOf({ files }), drift: [], readFile: tree(contents).readFile, today: TODAY, packageName, trackedPaths: null });
      expect(result.errors).toEqual([expect.stringMatching(/^shared-manifest\.json: git could not list the tracked files here/)]);
    }
    for (const packageName of SIBLING_REPOS) {
      expect(checkMade({ manifest: manifestOf({ files }), drift: [], readFile: tree(contents).readFile, today: TODAY, packageName, trackedPaths: null }).errors).toEqual([]);
    }
  });

  it("warns, and never fails, on a waiver dated further ahead than a hotfix needs", () => {
    expect(MAX_WAIVER_DAYS).toBe(14);
    const withWaiver = (expires: string) =>
      checkMade({ manifest: manifestOf({ files }), drift: [waiver({ expires })], readFile: tree({ ...contents, "src/lib/shared.ts": "hotfix" }).readFile, today: TODAY });
    // TODAY is 2026-12-23: fourteen days ahead is the limit, the fifteenth is over it.
    expect(withWaiver("2027-01-06")).toMatchObject({ errors: [], warnings: [], waived: ["src/lib/shared.ts"] });
    const long = withWaiver("2027-01-07");
    expect(long.errors).toEqual([]);
    expect(long.waived).toEqual(["src/lib/shared.ts"]);
    expect(long.warnings).toEqual([expect.stringMatching(/^LONG WAIVER: src\/lib\/shared\.ts \(pr #401\) is waived until 2027-01-07, 15 days ahead; a waiver is for a hotfix and runs at most 14 days\./)]);
    expect(formatCheck(long)[0]).toMatch(/^::warning::LONG WAIVER/);
    const forever = withWaiver("9999-12-31");
    expect(forever.errors).toEqual([]);
    expect(forever.warnings).toEqual([expect.stringMatching(/^LONG WAIVER: .* is waived until 9999-12-31, \d+ days ahead/)]);
  });

  it("says so when the bytes differ only by CRLF line endings", () => {
    const manifest = manifestOf({ files: { "a.ts": sha256Hex("one\ntwo\n") } });
    const crlf = checkMade({ manifest, drift: [], readFile: tree({ "a.ts": "one\r\ntwo\r\n" }).readFile, today: TODAY });
    expect(crlf.errors).toHaveLength(1);
    expect(crlf.errors[0]).toBe(
      "a.ts: the bytes here differ from shared-manifest.json only in line endings (CRLF here, LF there), and a CRLF is a difference. Either this checkout converts line endings (git config core.autocrlf; the guard needs the committed bytes, so check out with it off), or the file was saved with CRLF.",
    );
    // Any other difference gets no such hint, a lone carriage return included.
    for (const text of ["one\ntwo", "one\rtwo\n", "one\r\ntwo\r\nthree\r\n"]) {
      const other = checkMade({ manifest, drift: [], readFile: tree({ "a.ts": text }).readFile, today: TODAY });
      expect(other.errors, JSON.stringify(text)).toHaveLength(1);
      expect(other.errors[0], JSON.stringify(text)).not.toMatch(/CRLF/);
    }
  });

  it("the mismatch message covers a Dependabot pull request and rules out editing the hash", () => {
    const result = checkMade({ manifest: manifestOf({ files }), drift: [], readFile: tree({ ...contents, "src/lib/shared.ts": "bumped by a bot" }).readFile, today: TODAY });
    expect(result.errors[0]).toMatch(/regenerate the manifest in mp-charts with --write \(a hash is never edited by hand\)/);
    expect(result.errors[0]).toMatch(/A Dependabot pull request that rewrites a shared file is the same case; see CLAUDE\.md, "Shared-file guard"/);
  });

  it("says no file was checked when the manifest or the waiver file is unusable", () => {
    const bad = checkMade({ manifest: manifestOf({ files, pending: [{ glob: "src/lib/shared.ts", reason: "tooling: moved by hand" }] }), drift: [], readFile: tree(contents).readFile, today: TODAY });
    expect(bad.usable).toBe(false);
    expect(formatCheck(bad).at(-1)).toBe("Shared-file guard: 1 problem(s) in shared-manifest.json or shared-drift.json; no file was checked.");
  });
});

describe("gitEnvironment", () => {
  it("drops the variables that point git at a repository, and nothing else", () => {
    const env = {
      PATH: "/usr/bin",
      HOME: "/home/someone",
      GIT_AUTHOR_NAME: "kept",
      GIT_DIR: "/work/mp-charts/.git",
      GIT_WORK_TREE: "/work/mp-charts",
      GIT_INDEX_FILE: "/work/mp-charts/.git/index",
      GIT_COMMON_DIR: "/work/mp-charts/.git",
      GIT_OBJECT_DIRECTORY: "/work/mp-charts/.git/objects",
      GIT_PREFIX: "scripts/",
    };
    expect(gitEnvironment(env)).toEqual({ PATH: "/usr/bin", HOME: "/home/someone", GIT_AUTHOR_NAME: "kept" });
    // The caller's environment is left alone.
    expect(env.GIT_DIR).toBe("/work/mp-charts/.git");
    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) expect(GIT_LOCATION_VARIABLES).toContain(name);
  });
});

describe("serializeManifest", () => {
  it("writes the same bytes whatever order the content arrived in", () => {
    const a = manifestOf({ files: { "b.ts": sha256Hex("b"), "a.ts": sha256Hex("a"), "B.ts": sha256Hex("B") } });
    const b = manifestOf({
      source: { "event-manager": COMMITS.E, "mp-senior-care": COMMITS.S, "mp-charts": COMMITS.C },
      files: { "B.ts": sha256Hex("B"), "a.ts": sha256Hex("a"), "b.ts": sha256Hex("b") },
    });
    const text = serializeManifest(a);
    expect(serializeManifest(b)).toBe(text);
    expect(text.endsWith("}\n")).toBe(true);
    const parsed = JSON.parse(text);
    expect(Object.keys(parsed)).toEqual(["version", "about", "source", "exempt", "pending", "files"]);
    expect(Object.keys(parsed.files)).toEqual(["B.ts", "a.ts", "b.ts"]);
    expect(Object.keys(parsed.source)).toEqual(["mp-charts", "mp-senior-care", "event-manager"]);
    expect(validateManifest(parsed)).toEqual([]);
  });
});

describe("planWrite (--write)", () => {
  const shared = { "src/lib/shared.ts": "shared", "tsconfig.json": "{}" };
  const lists = {
    exempt: [{ glob: "package.json", reason: "per-app" }],
    pending: [
      { glob: "src/lib/auth.ts", reason: "auth and proxy: converges last" },
      { glob: "src/models/**", reason: "tooling: generated" },
    ],
  };
  const C = (extra: Record<string, string> = {}, options = {}) =>
    clone("mp-next", { ...shared, "package.json": "C", "src/lib/auth.ts": "auth C", "src/models/A.ts": "A", "src/feature-c.ts": "c", ...extra }, options);
  const S = (extra: Record<string, string> = {}, options = {}) =>
    clone("mp-senior-care", { ...shared, "package.json": "S", "src/lib/auth.ts": "auth S", "src/models/A.ts": "A", ...extra }, options);
  const E = (extra: Record<string, string> = {}, options = {}) =>
    clone("event-manager", { ...shared, "package.json": "E", "src/lib/auth.ts": "auth E", "src/models/A.ts": "A", ...extra }, options);
  const start = () => manifestOf({ source: {}, ...lists });

  function written(plan: ReturnType<typeof planWrite>) {
    if (!plan.ok) throw new Error(`refused: ${plan.refusals.join(" | ")}`);
    return plan;
  }
  function refused(plan: ReturnType<typeof planWrite>) {
    if (plan.ok) throw new Error("expected a refusal");
    return plan.refusals;
  }

  it("lists every tracked path that is byte-identical in all three, minus exempt and pending", () => {
    const plan = written(planWrite({ canonical: C(), siblings: [S(), E()], previous: start() }));
    expect(plan.manifest.files).toEqual({ "src/lib/shared.ts": sha256Hex("shared"), "tsconfig.json": sha256Hex("{}") });
    expect(plan.added).toEqual(["src/lib/shared.ts", "tsconfig.json"]);
    expect(plan.changed).toBe(true);
    expect(plan.manifest.exempt).toEqual(lists.exempt);
    expect(plan.manifest.pending).toEqual(lists.pending);
    expect(validateManifest(JSON.parse(plan.text))).toEqual([]);
  });

  it("records the commit of each of the three clones it hashed", () => {
    const plan = written(planWrite({ canonical: C(), siblings: [S(), E()], previous: start() }));
    expect(plan.manifest.source).toEqual(SOURCE);
  });

  it("identifies the siblings by package name, whatever order they are given in", () => {
    const plan = written(planWrite({ canonical: C(), siblings: [E(), S()], previous: start() }));
    expect(plan.manifest.source).toEqual(SOURCE);
    expect(Object.keys(JSON.parse(plan.text).source)).toEqual(["mp-charts", "mp-senior-care", "event-manager"]);
  });

  it("an exempt path is never listed, even when identical in all three", () => {
    const same = { "package.json": "same everywhere" };
    const plan = written(planWrite({ canonical: C(same), siblings: [S(same), E(same)], previous: start() }));
    expect(plan.manifest.files).not.toHaveProperty("package.json");
  });

  it("a wildcard pending entry keeps its identical files unlisted until someone removes it", () => {
    const plan = written(planWrite({ canonical: C(), siblings: [S(), E()], previous: start() }));
    expect(plan.manifest.files).not.toHaveProperty("src/models/A.ts");
    expect(plan.manifest.pending).toContainEqual(lists.pending[1]);
    expect(plan.graduated).toEqual([]);
  });

  it("an exact pending path is listed, and its entry dropped, once identical in all three", () => {
    const same = { "src/lib/auth.ts": "one auth.ts" };
    const plan = written(planWrite({ canonical: C(same), siblings: [S(same), E(same)], previous: start() }));
    expect(plan.graduated).toEqual(["src/lib/auth.ts"]);
    expect(plan.manifest.files["src/lib/auth.ts"]).toBe(sha256Hex("one auth.ts"));
    expect(plan.manifest.pending).toEqual([lists.pending[1]]);
  });

  it("refuses outside mp-charts", () => {
    for (const name of ["mp-senior-care", "event-manager", "music-db", "", null]) {
      const refusals = refused(planWrite({ canonical: clone(name, shared), siblings: [S(), E()], previous: start() }));
      expect(refusals.join("\n"), String(name)).toMatch(/--write runs only in mp-charts/);
    }
    for (const name of CANONICAL_PACKAGE_NAMES) expect(isCanonicalPackage(name)).toBe(true);
    for (const name of [...SIBLING_REPOS, "MP-NEXT", "mp-next ", null, undefined, 1]) expect(isCanonicalPackage(name)).toBe(false);
  });

  it("refuses when any of the three trees has uncommitted changes to tracked files", () => {
    const dirty = { dirty: [" M src/lib/shared.ts"] };
    expect(refused(planWrite({ canonical: C({}, dirty), siblings: [S(), E()], previous: start() })).join("\n")).toMatch(
      /mp-charts has uncommitted changes to tracked files \( M src\/lib\/shared\.ts\)/,
    );
    expect(refused(planWrite({ canonical: C(), siblings: [S({}, dirty), E()], previous: start() })).join("\n")).toMatch(/mp-senior-care has uncommitted changes/);
    expect(refused(planWrite({ canonical: C(), siblings: [S(), E({}, dirty)], previous: start() })).join("\n")).toMatch(/event-manager has uncommitted changes/);
    // A long list is cut short, with a count.
    const many = { dirty: Array.from({ length: 13 }, (_, index) => ` M file-${index}.ts`) };
    expect(refused(planWrite({ canonical: C({}, many), siblings: [S(), E()], previous: start() })).join("\n")).toMatch(/ M file-9\.ts, and 3 more\)/);
  });

  it("refuses clones that are not exactly mp-senior-care and event-manager", () => {
    const other = clone("music-db", shared);
    expect(refused(planWrite({ canonical: C(), siblings: [S(), other], previous: start() })).join("\n")).toMatch(/exactly one sibling clone whose package\.json name is event-manager, got 0/);
    expect(refused(planWrite({ canonical: C(), siblings: [S(), S()], previous: start() })).join("\n")).toMatch(/name is mp-senior-care, got 2/);
    expect(refused(planWrite({ canonical: C(), siblings: [S()], previous: start() })).join("\n")).toMatch(/expected 2 sibling clones/);
    expect(refused(planWrite({ canonical: C(), siblings: [S(), C()], previous: start() })).join("\n")).toMatch(/event-manager, got 0/);
  });

  it("refuses a clone whose HEAD could not be read", () => {
    expect(refused(planWrite({ canonical: C(), siblings: [S({}, { commit: "" }), E()], previous: start() })).join("\n")).toMatch(/mp-senior-care: could not read its HEAD commit/);
  });

  it("refuses an invalid manifest on disk", () => {
    expect(refused(planWrite({ canonical: C(), siblings: [S(), E()], previous: { version: 1 } })).join("\n")).toMatch(/exempt must be an array/);
  });

  describe("a path that exists only in the siblings can never be written", () => {
    const only = { "src/lib/sibling-only.ts": "private", "siblings-only.config.ts": "private too" };

    it("not into `files`, though both siblings hold identical bytes", () => {
      const plan = written(planWrite({ canonical: C(), siblings: [S(only), E(only)], previous: start() }));
      expect(Object.keys(plan.manifest.files)).toEqual(["src/lib/shared.ts", "tsconfig.json"]);
      expect(plan.text).not.toContain("sibling-only");
      expect(plan.text).not.toContain("siblings-only");
      for (const path of Object.keys(plan.manifest.files)) expect(C().files.has(path), path).toBe(true);
    });

    it("not as an exempt or pending entry: an entry must match a file tracked in mp-charts", () => {
      const exempt = manifestOf({ source: {}, exempt: [{ glob: "siblings-only.config.ts", reason: "per-app" }] });
      expect(refused(planWrite({ canonical: C(), siblings: [S(only), E(only)], previous: exempt })).join("\n")).toMatch(
        /exempt entry siblings-only\.config\.ts matches no tracked file in mp-charts/,
      );
      const pending = manifestOf({ source: {}, pending: [{ glob: "src/lib/sibling-only.ts", reason: "tests: later" }] });
      expect(refused(planWrite({ canonical: C(), siblings: [S(only), E(only)], previous: pending })).join("\n")).toMatch(
        /pending entry src\/lib\/sibling-only\.ts matches no tracked file in mp-charts/,
      );
    });

    it("not when it is in mp-charts and one sibling only", () => {
      const plan = written(planWrite({ canonical: C({ "src/two.ts": "x" }), siblings: [S({ "src/two.ts": "x" }), E()], previous: start() }));
      expect(plan.manifest.files).not.toHaveProperty("src/two.ts");
    });
  });

  describe("a listed path never leaves the manifest because it drifted", () => {
    const seeded = () => written(planWrite({ canonical: C(), siblings: [S(), E()], previous: start() })).manifest;

    it("refuses when a sibling's copy changed", () => {
      const refusals = refused(planWrite({ canonical: C(), siblings: [S({ "src/lib/shared.ts": "edited in S" }), E()], previous: seeded() }));
      expect(refusals).toEqual([expect.stringMatching(/^src\/lib\/shared\.ts is listed but is no longer identical in all three .*2 different states/)]);
    });

    it("refuses when a clone no longer has it", () => {
      const sibling = S();
      sibling.files.delete("src/lib/shared.ts");
      const refusals = refused(planWrite({ canonical: C(), siblings: [sibling, E()], previous: seeded() }));
      expect(refusals.join("\n")).toMatch(/present in mp-charts, event-manager/);
    });

    it("lets it go when it was given a pending or exempt entry by hand", () => {
      const before = seeded();
      before.pending = [...before.pending, { glob: "src/lib/shared.ts", reason: "services and shell: diverged on purpose, converging" }];
      const plan = written(planWrite({ canonical: C(), siblings: [S({ "src/lib/shared.ts": "edited in S" }), E()], previous: before }));
      expect(plan.removed).toEqual(["src/lib/shared.ts"]);
      expect(plan.manifest.files).toEqual({ "tsconfig.json": sha256Hex("{}") });
    });

    it("lets it go when it is gone from all three", () => {
      const without = (c: ReturnType<typeof clone>) => {
        c.files.delete("tsconfig.json");
        return c;
      };
      const plan = written(planWrite({ canonical: without(C()), siblings: [without(S()), without(E())], previous: seeded() }));
      expect(plan.removed).toEqual(["tsconfig.json"]);
    });

    it("refuses when it became a symlink: a tracked path that cannot be hashed has not gone", () => {
      const linked = (c: ReturnType<typeof clone>) => {
        c.files.delete("tsconfig.json");
        return { ...c, unhashable: ["tsconfig.json"] };
      };
      const everywhere = refused(planWrite({ canonical: linked(C()), siblings: [linked(S()), linked(E())], previous: seeded() }));
      expect(everywhere).toEqual([expect.stringMatching(/^tsconfig\.json is listed but is no longer a regular file in mp-charts, mp-senior-care, event-manager /)]);
      const one = refused(planWrite({ canonical: C(), siblings: [linked(S()), E()], previous: seeded() }));
      expect(one).toEqual([expect.stringMatching(/^tsconfig\.json is listed but is no longer a regular file in mp-senior-care /)]);
    });

    it("takes new bytes when all three changed together", () => {
      const next = { "src/lib/shared.ts": "shared v2" };
      const plan = written(planWrite({ canonical: C(next, { commit: "1".repeat(40) }), siblings: [S(next), E(next)], previous: seeded() }));
      expect(plan.rehashed).toEqual(["src/lib/shared.ts"]);
      expect(plan.manifest.files["src/lib/shared.ts"]).toBe(sha256Hex("shared v2"));
      expect(plan.manifest.source["mp-charts"]).toBe("1".repeat(40));
    });
  });

  it("refuses a clone that hides files from git status (skip-worktree, assume-unchanged)", () => {
    const hidden = { hidden: ["postcss.config.mjs"] };
    expect(refused(planWrite({ canonical: C(), siblings: [S({}, hidden), E()], previous: start() }))).toEqual([
      expect.stringMatching(/^mp-senior-care has tracked files flagged skip-worktree or assume-unchanged \(postcss\.config\.mjs\); git status does not report changes to them/),
    ]);
    expect(refused(planWrite({ canonical: C({}, hidden), siblings: [S(), E()], previous: start() })).join("\n")).toMatch(/^mp-charts has tracked files flagged/);
  });

  it("writes from a detached or stale clone, and says so: it hashes what is checked out", () => {
    const plan = written(
      planWrite({
        canonical: C({}, { branch: "chore/converge", upstream: { name: "origin/chore/converge", ahead: 1, behind: 0 } }),
        siblings: [S({}, { branch: null }), E({}, { branch: "main", upstream: { name: "origin/main", ahead: 0, behind: 3 } })],
        previous: start(),
      }),
    );
    expect(plan.notes).toEqual([
      "mp-senior-care is on a detached HEAD (555555555555), not a branch tip: whatever its branch holds beyond that commit was not read",
      "event-manager (main) is 3 commit(s) behind origin/main as last fetched: pull it first",
    ]);
    expect(written(planWrite({ canonical: C(), siblings: [S(), E()], previous: start() })).notes).toEqual([]);
  });

  it("refuses when two clones report the same HEAD: they were read through one repository", () => {
    // What an inherited GIT_DIR does: every `git -C <clone>` answers for mp-charts.
    const same = { commit: COMMITS.C };
    expect(refused(planWrite({ canonical: C(), siblings: [S({}, same), E({}, same)], previous: start() }))).toEqual([
      "mp-charts and mp-senior-care report the same HEAD commit (cccccccccccc), so they were not read as separate repositories",
      "mp-charts and event-manager report the same HEAD commit (cccccccccccc), so they were not read as separate repositories",
    ]);
  });

  it("refuses, naming the path, when a shared file's name cannot be written to the manifest", () => {
    const odd = { "src/odd/tab\tname.ts": "same everywhere", "src/odd/back\\slash.ts": "same everywhere" };
    expect(refused(planWrite({ canonical: C(odd), siblings: [S(odd), E(odd)], previous: start() }))).toEqual([
      expect.stringMatching(/^"src\/odd\/tab\\tname\.ts" is identical in all three, but its name cannot be written to the manifest/),
      expect.stringMatching(/^"src\/odd\/back\\\\slash\.ts" is identical in all three, but its name cannot be written to the manifest/),
    ]);
    // A wildcard entry is the way to keep such a file out of it.
    const covered = manifestOf({ source: {}, ...lists, exempt: [...lists.exempt, { glob: "src/odd/**", reason: "per-app" }] });
    const plan = written(planWrite({ canonical: C(odd), siblings: [S(odd), E(odd)], previous: covered }));
    expect(Object.keys(plan.manifest.files)).toEqual(["src/lib/shared.ts", "tsconfig.json"]);
    // One that differs somewhere was never a candidate, so it is no reason to refuse.
    written(planWrite({ canonical: C(odd), siblings: [S({ ...odd, "src/odd/tab\tname.ts": "S", "src/odd/back\\slash.ts": "S" }), E(odd)], previous: start() }));
  });

  it("keeps the recorded commits when nothing it lists changed", () => {
    const first = written(planWrite({ canonical: C(), siblings: [S(), E()], previous: start() }));
    const later = (digit: string) => ({ commit: digit.repeat(40) });
    const again = written(
      planWrite({ canonical: C({}, later("7")), siblings: [S({ "src/s-feature.ts": "new" }, later("8")), E({}, later("9"))], previous: first.manifest }),
    );
    expect(again.changed).toBe(false);
    expect(again.text).toBe(first.text);
  });
});

describe("compareClones (--compare)", () => {
  const shared = { "src/lib/shared.ts": "shared", "tsconfig.json": "{}" };
  const manifest = manifestOf({
    files: { "src/lib/shared.ts": sha256Hex("shared"), "tsconfig.json": sha256Hex("{}") },
    exempt: [
      { glob: "package.json", reason: "per-app" },
      { glob: MANIFEST_FILE, reason: "cannot list its own hash" },
    ],
    pending: [
      { glob: "src/lib/auth.ts", reason: "auth and proxy: converges last" },
      { glob: "src/models/**", reason: "tooling: generated" },
    ],
  });
  const manifestText = serializeManifest(manifest);
  const base = (name: string, extra: Record<string, string> = {}, options = {}) =>
    clone(name, { ...shared, "package.json": name, "src/lib/auth.ts": `auth ${name}`, "src/models/A.ts": "A", ...extra }, options);
  const C = (extra: Record<string, string> = {}, options = {}) => base("mp-next", { "src/c-feature.ts": "c", ...extra }, options);
  const S = (extra: Record<string, string> = {}, options = {}) => base("mp-senior-care", { "src/s-feature.ts": "s", ...extra }, options);
  const E = (extra: Record<string, string> = {}, options = {}) => base("event-manager", { "src/e-feature.ts": "e", ...extra }, options);

  function compared(canonical: ReturnType<typeof clone>, siblings: ReturnType<typeof clone>[], today = TODAY) {
    const outcome = compareClones({ manifest, manifestText, canonical, siblings, today });
    if (!outcome.ok) throw new Error(`refused: ${outcome.refusals.join(" | ")}`);
    return outcome.result;
  }

  it("is clean when the three clones agree with the manifest", () => {
    const result = compared(C(), [S(), E()]);
    expect(result).toMatchObject({ a: [], b: [], c: [], waivers: [] });
    expect(compareFindingCount(result)).toBe(0);
    expect(formatCompare(result).at(-1)).toBe("RESULT: clean, the three clones agree with the manifest.");
  });

  it("(a) reports a listed path whose bytes differ or are missing in any clone", () => {
    const sibling = E();
    sibling.files.delete("tsconfig.json");
    const result = compared(C(), [S({ "src/lib/shared.ts": "edited in S" }), sibling]);
    expect(result.a).toEqual([
      { path: "src/lib/shared.ts", problems: ["differs in mp-senior-care"] },
      { path: "tsconfig.json", problems: ["missing in event-manager"] },
    ]);
    expect(compareFindingCount(result)).toBe(2);
    expect(formatCompare(result)).toContain("    src/lib/shared.ts: differs in mp-senior-care");
  });

  it("(a) reports drift in mp-charts itself", () => {
    expect(compared(C({ "src/lib/shared.ts": "edited in C" }), [S(), E()]).a).toEqual([{ path: "src/lib/shared.ts", problems: ["differs in mp-charts"] }]);
  });

  it("(b) reports same-path files in two or more clones that are on no list", () => {
    const result = compared(C({ "src/lib/new-shared.ts": "x" }), [
      S({ "src/lib/new-shared.ts": "x", "src/lib/sibling-only.ts": "p", "src/lib/two.ts": "s" }),
      E({ "src/lib/new-shared.ts": "y", "src/lib/sibling-only.ts": "p" }),
    ]);
    expect(result.b).toEqual([
      { path: "src/lib/new-shared.ts", clones: ["mp-charts", "mp-senior-care", "event-manager"], identical: false, inCanonical: true },
      { path: "src/lib/sibling-only.ts", clones: ["mp-senior-care", "event-manager"], identical: true, inCanonical: false },
    ]);
    const lines = formatCompare(result);
    expect(lines).toContain("  in mp-charts (1): --write lists a path only when it is identical in all three; any other needs a pending or exempt entry with a reason");
    expect(lines).toContain("    src/lib/new-shared.ts  [mp-charts, mp-senior-care, event-manager; differ]");
    expect(lines).toContain("  in the sibling clones only (1): these cannot be named in the public manifest of mp-charts; they wait for the sibling-only list");
    expect(lines).toContain("    src/lib/sibling-only.ts  [mp-senior-care, event-manager; identical]");
    expect(lines.at(-1)).toBe("RESULT: 1 drift finding(s), and 1 same-path file(s) that only the siblings have are on no list yet.");
  });

  it("(b) leaves out listed, exempt, pending and single-clone paths", () => {
    // package.json (exempt), auth.ts and models (pending) differ everywhere; each feature file is in one clone.
    const result = compared(C({ "src/models/B.ts": "c" }), [S({ "src/models/B.ts": "s" }), E()]);
    expect(result.b).toEqual([]);
  });

  /** The guard's own code, as a sibling that has adopted the guard holds it. */
  const guard = Object.fromEntries(GUARD_FILES.map((path) => [path, `guard ${path}`]));
  const guarded = manifestOf({ ...manifest, pending: [...manifest.pending, { glob: "scripts/shared-manifest*", reason: "tooling: the guard itself" }] });
  const guardedText = serializeManifest(guarded);
  const comparedGuarded = (canonical: ReturnType<typeof clone>, siblings: ReturnType<typeof clone>[]) => {
    const outcome = compareClones({ manifest: guarded, manifestText: guardedText, canonical, siblings, today: TODAY });
    if (!outcome.ok) throw new Error(`refused: ${outcome.refusals.join(" | ")}`);
    return outcome.result;
  };

  it("(c) reports a sibling whose own manifest differs from this one", () => {
    const result = comparedGuarded(C(guard), [S({ ...guard, [MANIFEST_FILE]: guardedText }), E({ ...guard, [MANIFEST_FILE]: `${guardedText} ` })]);
    expect(result.c).toEqual([expect.stringMatching(/^event-manager: its shared-manifest\.json differs from this one/)]);
    expect(compareFindingCount(result)).toBe(1);
  });

  it("(c) reports a sibling that has the manifest but not the test that reads it", () => {
    // The manifest alone checks nothing: without the test file the sibling's CI never opens it.
    const withoutTest = Object.fromEntries(Object.entries(guard).filter(([path]) => path !== "scripts/shared-manifest-lib.test.ts"));
    const result = comparedGuarded(C(guard), [S({ ...guard, [MANIFEST_FILE]: guardedText }), E({ ...withoutTest, [MANIFEST_FILE]: guardedText })]);
    expect(result.c).toEqual(["event-manager: has shared-manifest.json but not scripts/shared-manifest-lib.test.ts, so its CI checks nothing; copy the guard's files from mp-charts"]);
    expect(compareExitCode(result)).toBe(EXIT_FINDINGS);
    // With only the manifest copied, all three guard files are named.
    const bare = comparedGuarded(C(guard), [S({ [MANIFEST_FILE]: guardedText }), E({ ...guard, [MANIFEST_FILE]: guardedText })]);
    expect(bare.c).toEqual([expect.stringContaining(`mp-senior-care: has shared-manifest.json but not ${[...GUARD_FILES].join(", ")}`)]);
    expect(bare.notes.join("\n")).not.toMatch(/has no shared-manifest\.json yet/);
  });

  it("a sibling with no manifest yet is a note, not a finding", () => {
    const result = compared(C(), [S(), E()]);
    expect(result.c).toEqual([]);
    expect(result.notes).toContain("mp-senior-care has no shared-manifest.json yet, so its CI checks nothing");
  });

  it("an unexpired waiver for exactly those bytes is the agreed state, not a finding", () => {
    const drift = JSON.stringify([waiver()]);
    const result = compared(C(), [S({ "src/lib/shared.ts": "hotfix", [DRIFT_FILE]: drift }, { driftText: drift }), E()]);
    expect(result.a).toEqual([]);
    expect(result.waivers).toEqual([]);
    // Not a finding, and not buried in the notes either: every waiver in force has its own counted section.
    expect(result.active).toEqual(["mp-senior-care: src/lib/shared.ts until 2027-01-06 (pr #401)"]);
    expect(formatCompare(result)).toContain("(v) waivers in force (each is a known difference, not a finding): 1");
    expect(formatCompare(result)).toContain("    mp-senior-care: src/lib/shared.ts until 2027-01-06 (pr #401)");
    // The waiver file itself is in one clone only here, and exempt in the real manifest.
    expect(compareFindingCount(result)).toBe(0);
  });

  it("a waiver dated further ahead than a hotfix needs is a finding, in a sibling or here", () => {
    const drift = JSON.stringify([waiver({ expires: "9999-12-31" })]);
    for (const [canonical, siblings, label] of [
      [C(), [S({ "src/lib/shared.ts": "hotfix" }, { driftText: drift }), E()], "mp-senior-care"],
      [C({ "src/lib/shared.ts": "hotfix" }, { driftText: drift }), [S(), E()], "mp-charts"],
    ] as const) {
      const result = compared(canonical, [...siblings]);
      // The bytes are still waived, so (a) stays empty; the date is what is reported.
      expect(result.a).toEqual([]);
      expect(result.waivers).toEqual([expect.stringMatching(new RegExp(`^${label}: overlong waiver, src/lib/shared\\.ts \\(pr #401\\) is waived until 9999-12-31, \\d+ days ahead; a waiver is for a hotfix and runs at most ${MAX_WAIVER_DAYS} days$`))]);
      expect(result.active).toEqual([`${label}: src/lib/shared.ts until 9999-12-31 (pr #401)`]);
      expect(compareExitCode(result)).toBe(EXIT_FINDINGS);
    }
  });

  it("an expired waiver is a finding, and no longer covers the difference", () => {
    const drift = JSON.stringify([waiver({ expires: "2026-12-01" })]);
    const result = compared(C(), [S({ "src/lib/shared.ts": "hotfix" }, { driftText: drift }), E()]);
    expect(result.waivers).toEqual(["mp-senior-care: expired waiver src/lib/shared.ts (pr #401, expired 2026-12-01)"]);
    expect(result.a).toEqual([{ path: "src/lib/shared.ts", problems: ["differs in mp-senior-care"] }]);
    expect(compareFindingCount(result)).toBe(2);
  });

  it("a waiver for other bytes covers nothing, and an unreadable waiver file is a finding", () => {
    const other = JSON.stringify([waiver({ sha256: sha256Hex("something else") })]);
    expect(compared(C(), [S({ "src/lib/shared.ts": "hotfix" }, { driftText: other }), E()]).a).toHaveLength(1);
    expect(compared(C(), [S({}, { driftText: "{ not json" }), E()]).waivers).toEqual(["mp-senior-care: shared-drift.json is not valid JSON"]);
    expect(compared(C(), [S({}, { driftText: "{}" }), E()]).waivers).toEqual([expect.stringMatching(/^mp-senior-care: shared-drift\.json must be a JSON array/)]);
  });

  it("notes pending paths that are ready, dirty trees and moved siblings", () => {
    const same = { "src/lib/auth.ts": "one auth.ts" };
    const result = compared(C(same), [S(same, { dirty: [" M README.md"], commit: "7".repeat(40) }), E(same)]);
    expect(compareFindingCount(result)).toBe(0);
    expect(result.notes).toEqual([
      "mp-senior-care has uncommitted changes to tracked files ( M README.md); its hashes are of the working tree, not of 777777777777",
      "mp-senior-care is at 777777777777; the manifest was generated from 555555555555",
      "mp-senior-care has no shared-manifest.json yet, so its CI checks nothing",
      "event-manager has no shared-manifest.json yet, so its CI checks nothing",
      "1 pending path(s) are now identical in all three and will be listed by the next --write: src/lib/auth.ts",
      "every path under the pending glob src/models/** is identical in all three (1); remove the entry and run --write to list them",
    ]);
  });

  it("prints (c) and waiver findings, and notes tracked paths that are not regular files", () => {
    const drift = JSON.stringify([waiver({ expires: "2026-12-01" })]);
    const sibling = { ...E({ [MANIFEST_FILE]: "another manifest" }, { driftText: drift }), unhashable: ["a-symlink"] };
    const result = compared(C(), [S(), sibling]);
    expect(result.notes).toContain("event-manager: tracked paths that are not regular files, so not hashed (a-symlink)");
    const lines = formatCompare(result);
    expect(lines).toContain("(c) sibling manifests that differ from this one, or that nothing checks: 2");
    expect(lines).toContain("    event-manager: its shared-manifest.json differs from this one; copy the file from mp-charts");
    expect(lines).toContain("(w) waivers that are expired, overlong or unreadable: 1");
    expect(lines).toContain("    event-manager: expired waiver src/lib/shared.ts (pr #401, expired 2026-12-01)");
    expect(lines).toContain("(v) waivers in force (each is a known difference, not a finding): 0");
    expect(lines.at(-1)).toBe("RESULT: 3 drift finding(s).");
  });

  it("(a) reports a listed path whose file mode differs between clones: the hash covers bytes only", () => {
    const withMode = (mode: string) => ({ modes: { "src/lib/shared.ts": mode, "tsconfig.json": "100644" } });
    const result = compared(C({}, withMode("100755")), [S({}, withMode("100644")), E({}, withMode("100755"))]);
    expect(result.a).toEqual([{ path: "src/lib/shared.ts", problems: ["file mode differs: 100755 in mp-charts, event-manager / 100644 in mp-senior-care"] }]);
    expect(compareExitCode(result)).toBe(EXIT_FINDINGS);
    expect(compared(C({}, withMode("100755")), [S({}, withMode("100755")), E({}, withMode("100755"))]).a).toEqual([]);
    // A clone that is missing the file is reported as missing, not as a third mode.
    const sibling = E({}, withMode("100755"));
    sibling.files.delete("src/lib/shared.ts");
    expect(compared(C({}, withMode("100755")), [S({}, withMode("100755")), sibling]).a).toEqual([{ path: "src/lib/shared.ts", problems: ["missing in event-manager"] }]);
  });

  it("a tracked symlink is present, not missing: (a) says so and (b) counts it", () => {
    const linked = S({}, { unhashable: ["tsconfig.json", "src/lib/link.ts", "src/lib/sibling-link.ts"] });
    linked.files.delete("tsconfig.json");
    const result = compared(C({}, { unhashable: ["src/lib/link.ts"] }), [linked, E({}, { unhashable: ["src/lib/sibling-link.ts"] })]);
    expect(result.a).toEqual([{ path: "tsconfig.json", problems: ["not a regular file in mp-senior-care"] }]);
    // Same-path symlinks in two clones are on no list, and may point anywhere: never "identical".
    expect(result.b).toEqual([
      { path: "src/lib/link.ts", clones: ["mp-charts", "mp-senior-care"], identical: false, inCanonical: true },
      { path: "src/lib/sibling-link.ts", clones: ["mp-senior-care", "event-manager"], identical: false, inCanonical: false },
    ]);
  });

  it("tells drift from the sibling-only paths it cannot name: counts, exit code and last line", () => {
    const only = { "src/lib/sibling-only.ts": "p" };
    const clean = compared(C(), [S(), E()]);
    expect(compareSummary(clean)).toEqual({ drift: 0, siblingOnly: 0 });
    expect(compareExitCode(clean)).toBe(EXIT_OK);

    const waiting = compared(C(), [S(only), E(only)]);
    expect(compareSummary(waiting)).toEqual({ drift: 0, siblingOnly: 1 });
    expect(compareExitCode(waiting)).toBe(EXIT_SIBLING_ONLY);
    expect(formatCompare(waiting).at(-1)).toBe("RESULT: no drift; 1 same-path file(s) that only the siblings have are on no list yet (exit 3).");

    // One real difference must change the exit status, not just a count.
    const drifted = compared(C(), [S({ ...only, "src/lib/shared.ts": "edited in S" }), E(only)]);
    expect(compareSummary(drifted)).toEqual({ drift: 1, siblingOnly: 1 });
    expect(compareExitCode(drifted)).toBe(EXIT_FINDINGS);
    expect(formatCompare(drifted).at(-1)).toBe("RESULT: 1 drift finding(s), and 1 same-path file(s) that only the siblings have are on no list yet.");

    const driftOnly = compared(C(), [S({ "src/lib/shared.ts": "edited in S" }), E()]);
    expect(formatCompare(driftOnly).at(-1)).toBe("RESULT: 1 drift finding(s).");
    // An unlisted path that mp-charts has is drift: it can be listed or given an entry.
    expect(compareSummary(compared(C({ "src/new.ts": "x" }), [S({ "src/new.ts": "x" }), E()]))).toEqual({ drift: 1, siblingOnly: 0 });
    // Non-zero in every case with a finding, and each code distinct.
    expect(new Set([EXIT_OK, EXIT_FINDINGS, EXIT_REFUSED, EXIT_SIBLING_ONLY]).size).toBe(4);
    expect(EXIT_OK).toBe(0);
  });

  it("says where each clone is checked out, and notes one that is detached or behind its upstream", () => {
    const level = { branch: "main", upstream: { name: "origin/main", ahead: 0, behind: 0 } };
    expect(describeCheckout("mp-charts", C())).toBe("mp-charts cccccccccccc");
    expect(describeCheckout("mp-charts", C({}, level))).toBe("mp-charts cccccccccccc (main, level with origin/main)");
    expect(describeCheckout("mp-senior-care", S({}, { branch: null }))).toBe("mp-senior-care 555555555555 (detached HEAD)");
    expect(describeCheckout("event-manager", E({}, { branch: "main", upstream: { name: "origin/main", ahead: 1, behind: 2 } }))).toBe(
      "event-manager eeeeeeeeeeee (main, 2 behind and 1 ahead of origin/main)",
    );
    expect(describeCheckout("event-manager", E({}, { branch: "fix", upstream: { name: "origin/fix", ahead: 3, behind: 0 } }))).toBe("event-manager eeeeeeeeeeee (fix, 3 ahead of origin/fix)");
    expect(describeCheckout("event-manager", E({}, { branch: "local", upstream: null }))).toBe("event-manager eeeeeeeeeeee (local, no upstream)");

    const result = compared(C({}, level), [S({}, { branch: null }), E({}, { branch: "main", upstream: { name: "origin/main", ahead: 0, behind: 2 } })]);
    expect(result.notes).toContain("mp-senior-care is on a detached HEAD (555555555555), not a branch tip: whatever its branch holds beyond that commit was not read");
    expect(result.notes).toContain("event-manager (main) is 2 commit(s) behind origin/main as last fetched: pull it first");
    expect(compareFindingCount(result)).toBe(0);
    // Level with, or ahead of, the upstream is nothing to note.
    const fine = compared(C({}, level), [S({}, level), E({}, { branch: "fix", upstream: { name: "origin/fix", ahead: 3, behind: 0 } })]);
    expect(fine.notes.join("\n")).not.toMatch(/detached|behind/);
  });

  it("notes files that git status would not report", () => {
    const result = compared(C(), [S({}, { hidden: ["postcss.config.mjs"] }), E()]);
    expect(result.notes).toContain("mp-senior-care has tracked files flagged skip-worktree or assume-unchanged (postcss.config.mjs); git status does not report changes to them, and --write will refuse");
  });

  it("refuses outside mp-charts, with the wrong siblings, or with an invalid manifest", () => {
    const outside = compareClones({ manifest, manifestText, canonical: S({}, { commit: "1".repeat(40) }), siblings: [S(), E()], today: TODAY });
    expect(outside).toMatchObject({ ok: false, refusals: [expect.stringMatching(/--compare runs only in mp-charts/)] });
    const wrong = compareClones({ manifest, manifestText, canonical: C(), siblings: [S(), clone("music-db", shared)], today: TODAY });
    expect(wrong).toMatchObject({ ok: false, refusals: [expect.stringMatching(/name is event-manager, got 0/)] });
    const invalid = compareClones({ manifest: { ...manifest, version: 0 }, manifestText, canonical: C(), siblings: [S(), E()], today: TODAY });
    expect(invalid).toMatchObject({ ok: false, refusals: [`${MANIFEST_FILE}: version must be 1`] });
  });
});

describe("todayUtc", () => {
  it("is the UTC date", () => {
    expect(todayUtc(new Date("2026-12-23T23:59:59Z"))).toBe("2026-12-23");
    expect(todayUtc(new Date("2026-12-24T00:00:00Z"))).toBe("2026-12-24");
  });
});

/**
 * THIS repository against its own shared-manifest.json. Needs nothing but the
 * checkout: no sibling clone, no network. It reads files and lists tracked
 * paths with the CLI's own functions, so `--check` and this test cannot part.
 */
const ROOT = resolve(__dirname, "..");
const readJson = (name: string) => JSON.parse(readFileSync(resolve(ROOT, name), "utf8"));

describe("this repository's shared files", () => {
  const manifest = readJson(MANIFEST_FILE);
  const drift = readJson(DRIFT_FILE);
  const packageName = readJson("package.json").name;
  const tracked = trackedPaths(ROOT);
  const result = checkRepo({ manifest, drift, readFile: (path) => regularFile(ROOT, path), today: todayUtc(), packageName, trackedPaths: tracked });

  it("every path listed in shared-manifest.json exists here with the listed bytes (or a waiver's)", () => {
    // An expired waiver is printed, loudly, and never fails: a date must not block an urgent deploy.
    // Written straight to stderr, not console.warn: Vitest's `agent` reporter (on automatically for
    // AI coding agents) hides console output from passing tests, and this must be seen every time.
    // `::warning::` makes it an annotation on the GitHub Actions run.
    for (const warning of result.warnings) process.stderr.write(`\n::warning::${warning}\n`);
    expect(result.errors).toEqual([]);
    expect(result.checked).toBe(Object.keys(manifest.files).length);
    // The floor: a manifest that lists nothing, or has lost one of these, is not a pass.
    expect(result.checked).toBeGreaterThan(0);
    for (const path of REQUIRED_LISTED) expect(Object.hasOwn(manifest.files, path), path).toBe(true);
  });

  it("a pending test is filed with the code it tests, unless that code is shared or differs only in comments", () => {
    // `tests` is the batch that copies test files alone. A test whose code under test converges in a later
    // batch would fail in the siblings if it were copied first, so it belongs to that later batch.
    type Pending = { glob: string; reason: string };
    const pending: Pending[] = manifest.pending;
    for (const entry of pending.filter((candidate) => pendingFamily(candidate.reason) === "tests")) {
      const stem = entry.glob.replace(/\.test\.tsx?$/, "");
      if (stem === entry.glob) continue;
      for (const source of [`${stem}.ts`, `${stem}.tsx`]) {
        const beside = pending.find((candidate) => candidate.glob === source);
        if (beside) expect(pendingFamily(beside.reason), `${entry.glob} is filed under tests, but ${source} is pending`).toBe("comments");
      }
    }
  });

  it("shared-manifest.json is in the form --write produces", () => {
    expect(validateManifest(manifest)).toEqual([]);
    expect(readFileSync(resolve(ROOT, MANIFEST_FILE), "utf8")).toBe(serializeManifest(manifest));
  });

  it("in mp-charts, git can list the tracked files the public-repository rule is checked against", () => {
    // A sibling copies the manifest and is not held to the rule (see checkRepo).
    if (isCanonicalPackage(packageName)) expect(tracked).not.toBeNull();
  });

  it("in mp-charts, the guard's own data files are exempt and its code is listed or pending", () => {
    if (!isCanonicalPackage(packageName)) return;
    expect(findEntry(manifest.exempt, MANIFEST_FILE)).not.toBeNull();
    expect(findEntry(manifest.exempt, DRIFT_FILE)).not.toBeNull();
    for (const path of ["scripts/shared-manifest.mjs", "scripts/shared-manifest-lib.mjs", "scripts/shared-manifest-lib.test.ts"]) {
      expect(Object.hasOwn(manifest.files, path) || findEntry(manifest.pending, path) !== null, path).toBe(true);
    }
  });
});

describe("scripts/shared-manifest.mjs", () => {
  const script = resolve(__dirname, "shared-manifest.mjs");
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

  it("--check passes here and says how many files it hashed", () => {
    const { status, stdout } = run("--check");
    expect(stdout).toMatch(/Shared-file guard: \d+ listed files match shared-manifest\.json/);
    expect(status).toBe(EXIT_OK);
  });

  it("refuses (exit 2) anything but one of its three modes", () => {
    for (const args of [[], ["--write"], ["--compare", "only-one"], ["--check", "extra"], ["--delete"]]) {
      const { status, stdout } = run(...args);
      expect(status, args.join(" ")).toBe(EXIT_REFUSED);
      expect(stdout).toMatch(/^usage:/);
    }
  });

  it("names the canonical repository the lib does", () => {
    expect(CANONICAL_REPO).toBe("mp-charts");
    expect([...SIBLING_REPOS]).toEqual(["mp-senior-care", "event-manager"]);
  });
});

/**
 * The CLI end to end, on three throwaway git repositories under the system's
 * temporary directory. This is where git and the file system are real: the
 * commits `--write` records, the exit codes, and the cases a made-up tree
 * cannot show (an inherited GIT_DIR, a symlink, a file mode, skip-worktree, a
 * detached HEAD). Nothing here reads or writes the real sibling clones.
 */
describe("the CLI on three scratch clones", () => {
  const TIMEOUT = 60_000;
  const shared: Record<string, string> = { ...Object.fromEntries(REQUIRED_LISTED.map((path) => [path, `shared ${path}\n`])), "bin/run.sh": "#!/bin/sh\n" };
  const lists = {
    exempt: [
      { glob: "package.json", reason: "per-app" },
      { glob: MANIFEST_FILE, reason: "cannot list its own hash" },
      { glob: DRIFT_FILE, reason: "per-app waivers" },
    ],
    pending: [{ glob: "scripts/shared-manifest*", reason: "tooling: the guard itself, in mp-charts only here" }],
  };
  let base = "";
  let template = "";
  let count = 0;

  /** git in a scratch repository: its own identity, no signing, no hooks, and never this checkout's GIT_* variables. */
  const git = (dir: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-C", dir, "-c", "user.name=shared guard test", "-c", "user.email=shared-guard-test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", ...args],
      { encoding: "utf8", env: gitEnvironment(process.env), stdio: ["ignore", "pipe", "pipe"] },
    );
  const put = (dir: string, files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
  };
  const commit = (dir: string, message = "change") => {
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", message);
    return git(dir, "rev-parse", "HEAD").trim();
  };

  /** A fresh copy of the seeded trio: mp-charts with a written, committed manifest, and the two siblings. */
  function trio() {
    const root = join(base, `trio-${++count}`);
    cpSync(template, root, { recursive: true });
    const C = join(root, CANONICAL_REPO);
    const S = join(root, "mp-senior-care");
    const E = join(root, "event-manager");
    const cli = (args: string[], env: Record<string, string> = {}) =>
      spawnSync(process.execPath, [join(C, "scripts/shared-manifest.mjs"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
    const manifest = () => JSON.parse(readFileSync(join(C, MANIFEST_FILE), "utf8"));
    return { root, C, S, E, cli, manifest };
  }

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), "shared-guard-"));
    template = join(base, "template");
    for (const [repo, name] of [[CANONICAL_REPO, CANONICAL_PACKAGE_NAMES[0]], ...SIBLING_REPOS.map((sibling) => [sibling, sibling])]) {
      const dir = join(template, repo);
      mkdirSync(dir, { recursive: true });
      git(dir, "init", "-q", "-b", "main");
      put(dir, { ...shared, "package.json": `${JSON.stringify({ name })}\n` });
    }
    const C = join(template, CANONICAL_REPO);
    put(C, { [MANIFEST_FILE]: serializeManifest({ version: 1, source: {}, ...lists, files: {} }), [DRIFT_FILE]: "[]\n" });
    // The guard as it is in this checkout: the scratch mp-charts runs its own copy.
    for (const file of ["shared-manifest.mjs", "shared-manifest-lib.mjs"]) cpSync(resolve(__dirname, file), join(C, "scripts", file));
    for (const repo of [CANONICAL_REPO, ...SIBLING_REPOS]) commit(join(template, repo), "start");
  }, TIMEOUT);

  afterAll(() => {
    if (base !== "") rmSync(base, { recursive: true, force: true });
  });

  /** `--write`, then the manifest committed: the state a merged guard is in. */
  function seeded() {
    const t = trio();
    const wrote = t.cli(["--write", t.S, t.E]);
    expect(wrote.stdout).toMatch(/Wrote shared-manifest\.json/);
    expect(wrote.status).toBe(EXIT_OK);
    commit(t.C, "manifest");
    return t;
  }

  it("--write lists what is identical in all three, records the three commits, and is deterministic", () => {
    const t = trio();
    const heads = { [CANONICAL_REPO]: git(t.C, "rev-parse", "HEAD").trim(), "mp-senior-care": git(t.S, "rev-parse", "HEAD").trim(), "event-manager": git(t.E, "rev-parse", "HEAD").trim() };
    const first = t.cli(["--write", t.S, t.E]);
    expect(first.status).toBe(EXIT_OK);
    expect(first.stdout).toMatch(/^Shared-file guard, regenerating from \(mp-charts [0-9a-f]{12} \(main, no upstream\); mp-senior-care [0-9a-f]{12} \(main, no upstream\); event-manager [0-9a-f]{12} \(main, no upstream\)\)$/m);
    expect(first.stdout).toContain(`Wrote ${MANIFEST_FILE} (${Object.keys(shared).length} listed, 3 exempt entries, 1 pending entries).`);
    expect(t.manifest().source).toEqual(heads);
    expect(Object.keys(t.manifest().files)).toEqual(Object.keys(shared).sort());
    for (const [path, text] of Object.entries(shared)) expect(t.manifest().files[path]).toBe(sha256Hex(text));
    // No temporary file is left behind, and the manifest is a regular file.
    expect(git(t.C, "status", "--porcelain").trim()).toBe(`M ${MANIFEST_FILE}`);

    const bytes = readFileSync(join(t.C, MANIFEST_FILE), "utf8");
    commit(t.C, "manifest");
    const again = t.cli(["--write", t.S, t.E]);
    expect(again.stdout).toMatch(/shared-manifest\.json is already up to date/);
    expect(again.status).toBe(EXIT_OK);
    expect(readFileSync(join(t.C, MANIFEST_FILE), "utf8")).toBe(bytes);

    expect(t.cli(["--check"]).stdout).toContain(`Shared-file guard: ${Object.keys(shared).length} listed files match ${MANIFEST_FILE}.`);
    const compared = t.cli(["--compare", t.S, t.E]);
    expect(compared.stdout).toMatch(/RESULT: clean, the three clones agree with the manifest\.$/m);
    expect(compared.status).toBe(EXIT_OK);
  }, TIMEOUT);

  it("--compare exits 3 when all it found is files only the siblings have, and 1 as soon as something drifted", () => {
    const t = seeded();
    for (const dir of [t.S, t.E]) {
      put(dir, { "src/sibling-only.ts": "theirs\n" });
      commit(dir);
    }
    const waiting = t.cli(["--compare", t.S, t.E]);
    expect(waiting.stdout).toMatch(/RESULT: no drift; 1 same-path file\(s\) that only the siblings have are on no list yet \(exit 3\)\.$/m);
    expect(waiting.status).toBe(EXIT_SIBLING_ONLY);

    put(t.S, { "tsconfig.json": "edited in one repository\n" });
    commit(t.S);
    const drifted = t.cli(["--compare", t.S, t.E]);
    expect(drifted.stdout).toContain("    tsconfig.json: differs in mp-senior-care");
    expect(drifted.stdout).toMatch(/RESULT: 1 drift finding\(s\), and 1 same-path file\(s\) that only the siblings have are on no list yet\.$/m);
    expect(drifted.status).toBe(EXIT_FINDINGS);
  }, TIMEOUT);

  it("reads each clone as its own repository when git's location variables are inherited (a hook, git rebase --exec)", () => {
    const t = seeded();
    for (const dir of [t.S, t.E]) {
      put(dir, { "src/sibling-only.ts": "theirs\n" });
      commit(dir);
    }
    const plain = t.cli(["--compare", t.S, t.E]);
    expect(plain.status).toBe(EXIT_SIBLING_ONLY);
    const inherited = t.cli(["--compare", t.S, t.E], { GIT_DIR: join(t.C, ".git"), GIT_WORK_TREE: t.C, GIT_INDEX_FILE: join(t.C, ".git", "index") });
    expect(inherited.stdout).toBe(plain.stdout);
    expect(inherited.status).toBe(plain.status);
    // Three different commits in the first line, not mp-charts' three times.
    const commits = [...plain.stdout.split("\n")[0].matchAll(/ ([0-9a-f]{12}) \(/g)].map((match) => match[1]);
    expect(new Set(commits).size).toBe(3);
  }, TIMEOUT);

  it("--compare reports a listed file whose mode changed in one clone, which the hash cannot see", () => {
    const t = seeded();
    chmodSync(join(t.S, "bin/run.sh"), 0o755);
    commit(t.S, "make it executable here only");
    const compared = t.cli(["--compare", t.S, t.E]);
    expect(compared.stdout).toContain("    bin/run.sh: file mode differs: 100644 in mp-charts, event-manager / 100755 in mp-senior-care");
    expect(compared.status).toBe(EXIT_FINDINGS);
    // Bytes only: the check in each repository, and --write, are unmoved.
    expect(t.cli(["--write", t.S, t.E]).stdout).toMatch(/already up to date/);
  }, TIMEOUT);

  it("--write refuses a clone whose file is hidden from git status (skip-worktree)", () => {
    const t = seeded();
    git(t.S, "update-index", "--skip-worktree", "tsconfig.json");
    put(t.S, { "tsconfig.json": "local only, never committed\n" });
    expect(git(t.S, "status", "--porcelain", "--untracked-files=no").trim()).toBe("");
    const before = readFileSync(join(t.C, MANIFEST_FILE), "utf8");
    const refusedWrite = t.cli(["--write", t.S, t.E]);
    expect(refusedWrite.stdout).toMatch(/::error::mp-senior-care has tracked files flagged skip-worktree or assume-unchanged \(tsconfig\.json\)/);
    expect(refusedWrite.stdout).toMatch(/Refused: nothing was written\.$/m);
    expect(refusedWrite.status).toBe(EXIT_REFUSED);
    expect(readFileSync(join(t.C, MANIFEST_FILE), "utf8")).toBe(before);
  }, TIMEOUT);

  it("--write never writes through a symlinked manifest", () => {
    const t = trio();
    // A manifest outside the repository, without the entry that exempts the manifest itself.
    const outside = join(t.root, "outside-manifest.json");
    const text = serializeManifest({ version: 1, source: {}, exempt: lists.exempt.filter((entry) => entry.glob !== MANIFEST_FILE), pending: lists.pending, files: {} });
    writeFileSync(outside, text);
    rmSync(join(t.C, MANIFEST_FILE));
    symlinkSync(outside, join(t.C, MANIFEST_FILE));
    commit(t.C, "the manifest is a symlink");
    const refusedWrite = t.cli(["--write", t.S, t.E]);
    expect(refusedWrite.stdout).toMatch(/::error::shared-manifest\.json is missing or is not a regular file here \(a symlink is refused/);
    expect(refusedWrite.status).toBe(EXIT_REFUSED);
    expect(readFileSync(outside, "utf8")).toBe(text);
  }, TIMEOUT);

  it("--check and the file reader do not leave the repository through a symlinked directory", () => {
    const t = seeded();
    const outside = join(t.root, "outside");
    put(outside, { "secret.txt": "outside the repository\n" });
    symlinkSync(outside, join(t.C, "linkdir"));
    symlinkSync(join(t.C, "tsconfig.json"), join(t.C, "link-to-file"));

    expect(regularFile(t.C, "tsconfig.json")?.toString("utf8")).toBe(shared["tsconfig.json"]);
    expect(regularFile(t.C, "bin/run.sh")?.toString("utf8")).toBe(shared["bin/run.sh"]);
    expect(regularFile(t.C, "linkdir/secret.txt")).toBeNull();
    expect(regularFile(t.C, "link-to-file")).toBeNull();
    expect(regularFile(t.C, "bin")).toBeNull();
    expect(regularFile(t.C, "no-such-file")).toBeNull();
    expect(trackedPaths(t.C)).toContain("tsconfig.json");
    expect(trackedPaths(join(t.root, "outside"))).toBeNull();

    // A hand-written entry naming the outside file, with its true hash, is not a pass.
    const manifest = t.manifest();
    manifest.files["linkdir/secret.txt"] = sha256Hex("outside the repository\n");
    writeFileSync(join(t.C, MANIFEST_FILE), serializeManifest(manifest));
    const checked = t.cli(["--check"]);
    expect(checked.stdout).toContain("::error::linkdir/secret.txt: listed in shared-manifest.json but not tracked by git here");
    expect(checked.stdout).not.toContain(sha256Hex("outside the repository\n"));
    expect(checked.status).toBe(EXIT_FINDINGS);
  }, TIMEOUT);

  it("--write refuses when a listed path has become a symlink in all three, instead of dropping it", () => {
    const t = seeded();
    for (const dir of [t.C, t.S, t.E]) {
      rmSync(join(dir, "tsconfig.json"));
      symlinkSync("package.json", join(dir, "tsconfig.json"));
      commit(dir, "a symlink now");
    }
    const refusedWrite = t.cli(["--write", t.S, t.E]);
    expect(refusedWrite.stdout).toMatch(/::error::tsconfig\.json is listed but is no longer a regular file in mp-charts, mp-senior-care, event-manager /);
    expect(refusedWrite.status).toBe(EXIT_REFUSED);
    expect(t.cli(["--compare", t.S, t.E]).stdout).toContain("    tsconfig.json: not a regular file in mp-charts; not a regular file in mp-senior-care; not a regular file in event-manager");
  }, TIMEOUT);

  it("--compare says when a sibling is checked out on a detached HEAD behind its own branch", () => {
    const t = seeded();
    put(t.S, { "tsconfig.json": "drifted on its branch\n" });
    commit(t.S);
    git(t.S, "checkout", "-q", "--detach", "HEAD~1");
    const compared = t.cli(["--compare", t.S, t.E]);
    expect(compared.stdout.split("\n")[0]).toMatch(/mp-senior-care [0-9a-f]{12} \(detached HEAD\)/);
    expect(compared.stdout).toMatch(/^ {4}mp-senior-care is on a detached HEAD \([0-9a-f]{12}\), not a branch tip/m);
  }, TIMEOUT);

  it("--check fails in mp-charts when git cannot list the tracked files, as the test does", () => {
    const t = seeded();
    rmSync(join(t.C, ".git"), { recursive: true });
    const checked = t.cli(["--check"]);
    expect(checked.stdout).toMatch(/::error::shared-manifest\.json: git could not list the tracked files here/);
    expect(checked.status).toBe(EXIT_FINDINGS);
  }, TIMEOUT);
});
