// @vitest-environment node
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { dirname, join, relative, resolve, sep } from "path";
import ts from "typescript";

/**
 * The two per-app files, and the line between them.
 *
 * Every app that shares this stack has src/app.config.ts and src/app.server.ts
 * at the same path, each with that app's own content; the shared files read
 * them and hold all of the logic. This test is the same bytes in every app and
 * pins what must be true of both files whatever an app puts in them. Each
 * app's VALUES are pinned in its own src/app.config.test.ts and
 * src/app.server.test.ts.
 *
 * - src/app.config.ts is client-safe plain data. Client components import it,
 *   so all of it ships in static chunks that are served without a session. It
 *   may therefore load no other module at all (no server code, no fs), and it
 *   is a .ts file (no JSX). `import type` is allowed, because every compiler
 *   erases it: the data can be checked against a type that lives elsewhere (a
 *   feature name against `Feature`, say) without shipping anything.
 * - src/app.server.ts is server-only: it holds the feature registry, whose
 *   labels and descriptions say what each role may do. Only the shared server
 *   modules listed in SERVER_READERS may import it, so nothing can carry it
 *   into a client chunk by accident. A new shared reader is added to that
 *   list, in every app, in the same change. The file also imports `fs`, as
 *   each reader does, so the build itself refuses a client import of it.
 * - Whatever src/app.server.ts imports, every one of its readers loads, and so
 *   does everything that imports a reader. It must therefore load nothing that
 *   leads back to a reader (a load-time cycle). Something heavier than data,
 *   or something that itself needs a reader, goes in as a function that
 *   imports it when called.
 * - Neither is a 'use client' or 'use server' module. In a 'use server' file
 *   every export would be a POST endpoint.
 */
const ROOT = resolve(__dirname, "..");
const SRC = resolve(ROOT, "src");
const APP_CONFIG = "src/app.config.ts";
const APP_SERVER = "src/app.server.ts";

/** The only non-test modules that may import src/app.server.ts (`import type` aside). */
const SERVER_READERS = ["src/lib/authorization.ts"];

const EXTENSIONS = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];
const SOURCE = new RegExp(`\\.(${EXTENSIONS.join("|")})$`);
const DECLARATION = /\.d\.[cm]?ts$/;
const TEST_ONLY = new RegExp(`\\.(test|spec)\\.(${EXTENSIONS.join("|")})$`);
const TEST_DIR = /(^|\/)__(tests|mocks)__\//;
const TEST_SETUP = "src/test-setup.ts";

const rel = (file: string) => relative(ROOT, file).split(sep).join("/");
const isSource = (name: string) => SOURCE.test(name) && !DECLARATION.test(name);
const isTestFile = (file: string) => {
  const r = rel(file);
  return TEST_ONLY.test(r) || TEST_DIR.test(r) || r === TEST_SETUP;
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (isSource(name)) out.push(full);
  }
  return out;
}

function parse(fileName: string, text: string): ts.SourceFile {
  const kind = fileName.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : fileName.endsWith(".jsx")
      ? ts.ScriptKind.JSX
      : /\.[cm]?js$/.test(fileName)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
}

/**
 * One reference a file makes to another module.
 *
 * `typeOnly`: the whole statement is `import type` or `export type`, or the
 * reference is an import() in a type position. Every compiler erases those,
 * whatever its settings. `import { type X } from "m"` is NOT counted: with
 * `verbatimModuleSyntax` that statement stays behind as `import "m"`, which
 * loads the module.
 *
 * `lazy`: an import() or require() inside a function body, which runs when the
 * function is called and not when the file is loaded.
 */
type ModuleRef = { spec: string; typeOnly: boolean; lazy: boolean };

/** Every module a file references: imports, re-exports, import(), require() and import types. */
function moduleRefs(sf: ts.SourceFile): ModuleRef[] {
  const refs: ModuleRef[] = [];
  const literal = (node: ts.Node | undefined) =>
    node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
  const add = (spec: string | null, typeOnly: boolean, lazy: boolean) => {
    if (spec !== null) refs.push({ spec, typeOnly, lazy });
  };
  const visit = (node: ts.Node, inFunction: boolean) => {
    if (ts.isImportDeclaration(node)) {
      add(literal(node.moduleSpecifier), !!node.importClause?.isTypeOnly, false);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(literal(node.moduleSpecifier), node.isTypeOnly, false);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(literal(node.moduleReference.expression), node.isTypeOnly, false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(literal(node.argument.literal), true, false);
    } else if (ts.isCallExpression(node)) {
      const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if (isImport || isRequire) add(literal(node.arguments[0]), false, inFunction);
    }
    const inside = inFunction || ts.isFunctionLike(node);
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(sf, false);
  return refs;
}

type IsFile = (path: string) => boolean;
const onDisk: IsFile = (path) => existsSync(path) && statSync(path).isFile();

/** The file under src/ that `spec`, written in `fromFile`, names. Null for a package or a Node builtin. */
function resolveInSrc(spec: string, fromFile: string, isFile: IsFile = onDisk): string | null {
  const base = spec.startsWith("@/")
    ? resolve(SRC, spec.slice(2))
    : spec.startsWith(".")
      ? resolve(dirname(fromFile), spec)
      : null;
  if (base === null) return null;
  // As written; with an extension added; "x.js" written for x.ts; a directory's index file.
  const stems = [base, base.replace(/\.[cm]?js$/, "")];
  for (const stem of stems) {
    const candidates = [stem, ...EXTENSIONS.map((ext) => `${stem}.${ext}`), ...EXTENSIONS.map((ext) => join(stem, `index.${ext}`))];
    const found = candidates.find((candidate) => isFile(candidate));
    if (found) return found;
  }
  return null;
}

/** Does `spec`, written in `fromFile`, name src/app.server.ts? */
const namesAppServer = (spec: string, fromFile: string) =>
  /(^|\/)app\.server(\.[cm]?[jt]s)?$/.test(spec) && resolveInSrc(spec, fromFile) === resolve(ROOT, APP_SERVER);

/**
 * Every source file under src/ that is loaded when `start` is: its static
 * value imports, followed all the way down. `start` itself is in the result
 * only if something it loads imports it back.
 */
function loadedWith(
  start: string,
  readText: (path: string) => string = (path) => readFileSync(path, "utf8"),
  isFile: IsFile = onDisk,
): string[] {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.pop()!;
    for (const ref of moduleRefs(parse(file, readText(file)))) {
      if (ref.typeOnly || ref.lazy) continue;
      const target = resolveInSrc(ref.spec, file, isFile);
      if (target !== null && isSource(target) && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return [...seen];
}

/** The leading directive prologue of a module ("use client", "use server", ...). */
function directives(sf: ts.SourceFile): string[] {
  const found: string[] = [];
  for (const statement of sf.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    found.push(statement.expression.text);
  }
  return found;
}

const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

describe("src/app.config.ts (client-safe plain data)", () => {
  it("exists as a .ts file, with no .tsx twin", () => {
    expect(existsSync(resolve(ROOT, APP_CONFIG))).toBe(true);
    expect(existsSync(resolve(ROOT, "src/app.config.tsx"))).toBe(false);
  });

  it("loads no other module: nothing but `import type` may name one", () => {
    const refs = moduleRefs(parse(APP_CONFIG, read(APP_CONFIG)));
    expect(refs.filter((ref) => !ref.typeOnly)).toEqual([]);
  });

  it("reads no environment variable", () => {
    expect(read(APP_CONFIG)).not.toMatch(/process\s*\.\s*env/);
  });

  it("carries no directive", () => {
    expect(directives(parse(APP_CONFIG, read(APP_CONFIG)))).toEqual([]);
  });
});

describe("src/app.server.ts (server-only)", () => {
  it("exists as a .ts file, with no .tsx twin", () => {
    expect(existsSync(resolve(ROOT, APP_SERVER))).toBe(true);
    expect(existsSync(resolve(ROOT, "src/app.server.tsx"))).toBe(false);
  });

  it("carries no directive", () => {
    expect(directives(parse(APP_SERVER, read(APP_SERVER)))).toEqual([]);
  });

  it("is imported only by the shared server modules that are listed here", () => {
    const importers = walk(SRC)
      .filter((file) => !isTestFile(file) && rel(file) !== APP_SERVER)
      .filter((file) =>
        moduleRefs(parse(file, readFileSync(file, "utf8"))).some(
          (ref) => !ref.typeOnly && namesAppServer(ref.spec, file),
        ),
      )
      .map(rel)
      .sort();

    expect(importers).toEqual([...SERVER_READERS].sort());
  });

  it("loads nothing that leads back to one of its readers", () => {
    // A reader imports this file. If this file, or anything it statically
    // imports, imported a reader back, the two would load in a cycle, and
    // whichever was entered second would see the other half-initialised.
    const loaded = loadedWith(resolve(ROOT, APP_SERVER)).map(rel);
    expect(loaded.filter((file) => SERVER_READERS.includes(file))).toEqual([]);
    expect(loaded).not.toContain(APP_SERVER);
  });

  it("is itself a module no client bundle can hold: it imports a Node builtin", () => {
    // The importer list above is a test. This is the build: a client component
    // that imported this file would otherwise compile, and the registry would
    // be in a static chunk. A static import of `fs` (nothing has to use it)
    // cannot be resolved for the browser, so `next build` refuses the import
    // and names the component.
    const specs = moduleRefs(parse(APP_SERVER, read(APP_SERVER)))
      .filter((ref) => !ref.typeOnly && !ref.lazy)
      .map((ref) => ref.spec);
    expect(specs.some((spec) => spec === "fs" || spec === "node:fs")).toBe(true);
  });

  it("has readers that no client bundle can hold: each one imports a Node builtin", () => {
    // A client component that imported a reader would fail the build on its
    // `fs` import, which is what keeps the registry out of static chunks.
    for (const reader of SERVER_READERS) {
      const specs = moduleRefs(parse(reader, read(reader)))
        .filter((ref) => !ref.typeOnly)
        .map((ref) => ref.spec);
      expect(specs.some((spec) => spec === "fs" || spec === "node:fs"), reader).toBe(true);
      expect(directives(parse(reader, read(reader))), reader).toEqual([]);
    }
  });
});

describe("this test's own readers", () => {
  const refsOf = (text: string) => moduleRefs(parse("src/lib/fixture.ts", text));

  it("sees every way a module can be referenced, and which are erased or deferred", () => {
    const refs = refsOf(
      [
        'import a from "m0";',
        'import { b, type C } from "m1";',
        'import type { D } from "m2";',
        'import type E from "m3";',
        'import type * as F from "m4";',
        // Not erased under verbatimModuleSyntax, so not type-only here.
        'import { type G } from "m5";',
        'export { h } from "m6";',
        'export * from "m7";',
        'export type { I } from "m8";',
        'const j = await import("m9");',
        'const k = require("m10");',
        'type L = import("m11").L;',
        'import "m12";',
        'import m = require("m13");',
        'export const n = async () => import("m14");',
        'export function o() { return require("m15"); }',
        'class P { q = import("m16"); r() { return import("m17"); } }',
      ].join("\n"),
    );
    expect(refs.map((ref) => ref.spec)).toEqual(Array.from({ length: 18 }, (_, i) => `m${i}`));
    expect(refs.filter((ref) => ref.typeOnly).map((ref) => ref.spec)).toEqual(["m2", "m3", "m4", "m8", "m11"]);
    expect(refs.filter((ref) => ref.lazy).map((ref) => ref.spec)).toEqual(["m14", "m15", "m17"]);
  });

  it("recognises the alias, a relative path and an explicit extension, and nothing else", () => {
    const from = resolve(SRC, "lib/fixture.ts");
    expect(namesAppServer("@/app.server", from)).toBe(true);
    expect(namesAppServer("@/app.server.ts", from)).toBe(true);
    expect(namesAppServer("@/app.server.js", from)).toBe(true);
    expect(namesAppServer("../app.server", from)).toBe(true);
    expect(namesAppServer("./app.server", resolve(SRC, "proxy.ts"))).toBe(true);
    expect(namesAppServer("./app.server", from)).toBe(false);
    expect(namesAppServer("@/app.config", from)).toBe(false);
    expect(namesAppServer("@/app.server.test", from)).toBe(false);
    expect(namesAppServer("app.server", from)).toBe(false);
  });

  it("walks every source extension, and no declaration file", () => {
    for (const name of ["a.ts", "a.tsx", "a.mts", "a.cts", "a.js", "a.jsx", "a.mjs", "a.cjs", "a.test.mts"]) {
      expect(isSource(name), name).toBe(true);
    }
    for (const name of ["a.d.ts", "a.d.mts", "a.d.cts", "a.json", "a.md", "a.css", "ts"]) {
      expect(isSource(name), name).toBe(false);
    }
    expect(isTestFile(resolve(SRC, "lib/a.test.mts"))).toBe(true);
    expect(isTestFile(resolve(SRC, "lib/a.mts"))).toBe(false);
  });

  it("follows static value imports all the way, and neither erased nor deferred ones", () => {
    const at = (path: string) => resolve(SRC, path);
    const files: Record<string, string> = {
      [at("start.ts")]: [
        'import { b } from "./lib/b";',
        'import type { T } from "@/lib/erased";',
        'export const later = async () => import("@/lib/deferred");',
        'const now = await import("@/lib/top-level");',
        'import fs from "fs";',
        'import data from "./data.json";',
      ].join("\n"),
      [at("lib/b.ts")]: 'export { c } from "@/lib/c";',
      [at("lib/c.tsx")]: 'import "../start.js";',
      [at("lib/erased.ts")]: 'import "@/lib/never-reached";',
      [at("lib/deferred.ts")]: 'import "@/lib/never-reached";',
      [at("lib/never-reached.ts")]: "",
      [at("lib/top-level/index.mts")]: "",
      [at("data.json")]: "{}",
    };
    const loaded = loadedWith(
      at("start.ts"),
      (path) => files[path],
      (path) => path in files,
    );
    // start.ts is in its own result because lib/c.tsx imports it back: a cycle.
    expect(loaded.map(rel).sort()).toEqual(["src/lib/b.ts", "src/lib/c.tsx", "src/lib/top-level/index.mts", "src/start.ts"]);
  });

  it("reads the directive prologue only", () => {
    expect(directives(parse("a.ts", '"use client";\nimport x from "y";'))).toEqual(["use client"]);
    expect(directives(parse("a.ts", 'import x from "y";\n"use server";'))).toEqual([]);
  });
});
