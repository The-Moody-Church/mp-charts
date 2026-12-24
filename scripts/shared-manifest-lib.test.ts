// @vitest-environment node
import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "child_process";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "fs";
import { resolve } from "path";

import {
  CANONICAL_PACKAGE_NAMES,
  CANONICAL_REPO,
  DRIFT_FILE,
  EXIT_OK,
  EXIT_REFUSED,
  MANIFEST_FILE,
  PENDING_FAMILIES,
  SIBLING_REPOS,
  canonicalEntryProblems,
  checkRepo,
  compareClones,
  compareFindingCount,
  findEntry,
  formatCheck,
  formatCompare,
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

/** A clone whose tracked files have the given CONTENTS (hashed here). */
function clone(name: string | null, contents: Record<string, string>, extra: { commit?: string; dirty?: string[]; driftText?: string | null } = {}) {
  return {
    name,
    commit: extra.commit ?? (name === "mp-senior-care" ? COMMITS.S : name === "event-manager" ? COMMITS.E : COMMITS.C),
    dirty: extra.dirty ?? [],
    files: new Map(Object.entries(contents).map(([path, text]) => [path, sha256Hex(text)])),
    driftText: extra.driftText ?? null,
  };
}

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
    const result = checkRepo({ manifest: manifestOf({ files }), drift: [], readFile: tree(contents).readFile, today: TODAY });
    expect(result).toEqual({ errors: [], warnings: [], checked: 2, waived: [] });
    expect(formatCheck(result)).toEqual([`Shared-file guard: 2 listed files match ${MANIFEST_FILE}.`]);
  });

  it("fails on a hash mismatch, naming the file and both hashes", () => {
    const result = checkRepo({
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
      expect(checkRepo({ manifest, drift: [], readFile: tree({ "a.ts": text }).readFile, today: TODAY }).errors, JSON.stringify(text)).toHaveLength(1);
    }
    expect(checkRepo({ manifest, drift: [], readFile: tree({ "a.ts": "one\ntwo\n" }).readFile, today: TODAY }).errors).toEqual([]);
  });

  it("fails when a listed file is missing", () => {
    const result = checkRepo({ manifest: manifestOf({ files }), drift: [], readFile: tree({ "src/lib/other.ts": "other" }).readFile, today: TODAY });
    expect(result.errors).toEqual([expect.stringMatching(/^src\/lib\/shared\.ts: listed in shared-manifest\.json but missing here/)]);
  });

  it("a waived path passes while its bytes hash to the waiver's value", () => {
    const result = checkRepo({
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
    const result = checkRepo({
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
    const result = checkRepo({ manifest: manifestOf({ files }), drift: [waiver()], readFile: tree({ "src/lib/other.ts": "other" }).readFile, today: TODAY });
    expect(result.errors).toEqual([expect.stringMatching(/missing here/)]);
  });

  it("an EXPIRED waiver still passes, with a loud warning: a date never blocks a deploy", () => {
    const result = checkRepo({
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
    const result = checkRepo({
      manifest: manifestOf({ files }),
      drift: [waiver({ expires: TODAY })],
      readFile: tree({ ...contents, "src/lib/shared.ts": "hotfix" }).readFile,
      today: TODAY,
    });
    expect(result).toMatchObject({ errors: [], warnings: [], waived: ["src/lib/shared.ts"] });
  });

  it("warns about a waiver that is no longer needed, or names an unlisted path", () => {
    const stale = checkRepo({ manifest: manifestOf({ files }), drift: [waiver()], readFile: tree(contents).readFile, today: TODAY });
    expect(stale.errors).toEqual([]);
    expect(stale.warnings).toEqual([expect.stringMatching(/src\/lib\/shared\.ts matches the manifest again; delete its waiver/)]);

    const unlisted = checkRepo({ manifest: manifestOf({ files }), drift: [waiver({ path: "src/lib/unlisted.ts" })], readFile: tree(contents).readFile, today: TODAY });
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
    expect(checkRepo({ manifest, drift: [], readFile, today: TODAY }).errors).toEqual([]);
    expect(asked.sort()).toEqual(["src/lib/other.ts", "src/lib/shared.ts"]);
  });

  it("reports an invalid manifest or waiver file instead of checking", () => {
    const { readFile, asked } = tree(contents);
    const bad = checkRepo({ manifest: manifestOf({ files, version: 9 }), drift: [], readFile, today: TODAY });
    expect(bad.errors).toEqual([`${MANIFEST_FILE}: version must be 1`]);
    const badDrift = checkRepo({ manifest: manifestOf({ files }), drift: [waiver({ expires: "tomorrow" })], readFile, today: TODAY });
    expect(badDrift.errors).toEqual([expect.stringMatching(/expires must be a YYYY-MM-DD date/)]);
    expect(asked).toEqual([]);
  });

  it("fails on a listed path that is also exempt", () => {
    const manifest = manifestOf({ files, exempt: [{ glob: "src/lib/*.ts", reason: "per-app" }] });
    const result = checkRepo({ manifest, drift: [], readFile: tree(contents).readFile, today: TODAY });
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
        const result = checkRepo({ manifest, drift: [], readFile: tree(contents).readFile, today: TODAY, packageName, trackedPaths: tracked });
        expect(result.errors).toEqual([
          expect.stringMatching(/exempt entry siblings-only\.config\.ts matches no tracked file in mp-charts/),
          expect.stringMatching(/pending entry src\/lib\/siblings-only\/\*\* matches no tracked file in mp-charts/),
        ]);
      }
    });

    it("passes once the entries match tracked files", () => {
      const all = [...tracked, "siblings-only.config.ts", "src/lib/siblings-only/thing.ts"];
      expect(checkRepo({ manifest, drift: [], readFile: tree(contents).readFile, today: TODAY, packageName: "mp-next", trackedPaths: all }).errors).toEqual([]);
    });

    it("a sibling, which copies the manifest, is not held to it", () => {
      for (const packageName of [...SIBLING_REPOS, null, undefined]) {
        expect(checkRepo({ manifest, drift: [], readFile: tree(contents).readFile, today: TODAY, packageName, trackedPaths: tracked }).errors).toEqual([]);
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

    it("takes new bytes when all three changed together", () => {
      const next = { "src/lib/shared.ts": "shared v2" };
      const plan = written(planWrite({ canonical: C(next, { commit: "1".repeat(40) }), siblings: [S(next), E(next)], previous: seeded() }));
      expect(plan.rehashed).toEqual(["src/lib/shared.ts"]);
      expect(plan.manifest.files["src/lib/shared.ts"]).toBe(sha256Hex("shared v2"));
      expect(plan.manifest.source["mp-charts"]).toBe("1".repeat(40));
    });
  });

  it("keeps the recorded commits when nothing it lists changed", () => {
    const first = written(planWrite({ canonical: C(), siblings: [S(), E()], previous: start() }));
    const later = { commit: "9".repeat(40) };
    const again = written(planWrite({ canonical: C({}, later), siblings: [S({ "src/s-feature.ts": "new" }, later), E({}, later)], previous: first.manifest }));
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
    expect(lines).toContain("  in mp-charts (1): run --write if identical, else add a pending or exempt entry with a reason");
    expect(lines).toContain("    src/lib/new-shared.ts  [mp-charts, mp-senior-care, event-manager; differ]");
    expect(lines).toContain("  in the sibling clones only (1): these cannot be named in the public manifest of mp-charts; they wait for the sibling-only list");
    expect(lines).toContain("    src/lib/sibling-only.ts  [mp-senior-care, event-manager; identical]");
    expect(lines.at(-1)).toBe("RESULT: 2 finding(s).");
  });

  it("(b) leaves out listed, exempt, pending and single-clone paths", () => {
    // package.json (exempt), auth.ts and models (pending) differ everywhere; each feature file is in one clone.
    const result = compared(C({ "src/models/B.ts": "c" }), [S({ "src/models/B.ts": "s" }), E()]);
    expect(result.b).toEqual([]);
  });

  it("(c) reports a sibling whose own manifest differs from this one", () => {
    const result = compared(C(), [S({ [MANIFEST_FILE]: manifestText }), E({ [MANIFEST_FILE]: `${manifestText} ` })]);
    expect(result.c).toEqual([expect.stringMatching(/^event-manager: its shared-manifest\.json differs from this one/)]);
    expect(compareFindingCount(result)).toBe(1);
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
    expect(result.notes).toContain("mp-senior-care: src/lib/shared.ts differs under a waiver until 2027-01-06 (pr #401)");
    // The waiver file itself is in one clone only here, and exempt in the real manifest.
    expect(compareFindingCount(result)).toBe(0);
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
    expect(result.notes).toContain("event-manager: not regular files, left out (a-symlink)");
    const lines = formatCompare(result);
    expect(lines).toContain("(c) sibling manifests that differ from this one: 1");
    expect(lines).toContain("    event-manager: its shared-manifest.json differs from this one; copy the file from mp-charts");
    expect(lines).toContain("(w) expired or unreadable waivers: 1");
    expect(lines).toContain("    event-manager: expired waiver src/lib/shared.ts (pr #401, expired 2026-12-01)");
    expect(lines.at(-1)).toBe("RESULT: 2 finding(s).");
  });

  it("refuses outside mp-charts, with the wrong siblings, or with an invalid manifest", () => {
    const outside = compareClones({ manifest, manifestText, canonical: S(), siblings: [S(), E()], today: TODAY });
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
 * checkout: no sibling clone, no network.
 */
const ROOT = resolve(__dirname, "..");
const readJson = (name: string) => JSON.parse(readFileSync(resolve(ROOT, name), "utf8"));
/** The bytes of a regular file, else null: one open, then fstat and read on that descriptor (no check-then-read gap). */
const readRegularFile = (path: string) => {
  let fd: number | undefined;
  try {
    fd = openSync(resolve(ROOT, path), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    return fstatSync(fd).isFile() ? readFileSync(fd) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
};
/** Tracked paths, or null when git cannot list them. */
function trackedHere(): string[] | null {
  try {
    return execFileSync("git", ["-C", ROOT, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] })
      .split("\0")
      .filter(Boolean);
  } catch {
    return null;
  }
}

describe("this repository's shared files", () => {
  const manifest = readJson(MANIFEST_FILE);
  const drift = readJson(DRIFT_FILE);
  const packageName = readJson("package.json").name;
  const tracked = trackedHere();
  const result = checkRepo({ manifest, drift, readFile: readRegularFile, today: todayUtc(), packageName, trackedPaths: tracked });

  it("every path listed in shared-manifest.json exists here with the listed bytes (or a waiver's)", () => {
    // An expired waiver is printed, loudly, and never fails: a date must not block an urgent deploy.
    // Written straight to stderr, not console.warn: Vitest's `agent` reporter (on automatically for
    // AI coding agents) hides console output from passing tests, and this must be seen every time.
    // `::warning::` makes it an annotation on the GitHub Actions run.
    for (const warning of result.warnings) process.stderr.write(`\n::warning::${warning}\n`);
    expect(result.errors).toEqual([]);
    expect(result.checked).toBe(Object.keys(manifest.files).length);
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
