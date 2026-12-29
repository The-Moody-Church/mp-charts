import { readFileSync } from "node:fs";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

// This file is the same bytes in every app that shares this stack. What is one
// app's own (a file only it has, a convention it has not adopted) is data in
// tooling.app.json, and nothing else is read from there. Both keys are
// required and checked, so a deleted or misspelt one fails the lint run and
// cannot quietly relax a rule.
const app = JSON.parse(readFileSync(new URL("./tooling.app.json", import.meta.url), "utf8")).eslint;
if (typeof app?.underscoreMarksUnused !== "boolean") {
  throw new Error("tooling.app.json: eslint.underscoreMarksUnused must be true or false");
}
// Whole files under src/ only, spelt with plain path characters: a wildcard
// here could lift the console rule from more than the files someone reviewed.
if (!Array.isArray(app.infoLogFiles) || !app.infoLogFiles.every((file) => /^src\/[A-Za-z0-9_\-./]+\.tsx?$/.test(file))) {
  throw new Error("tooling.app.json: eslint.infoLogFiles must be a list of src/ .ts or .tsx files, without wildcards");
}

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTypescript,
  globalIgnores([
    ".next/**",
    // Root-relative ".next/**" does not match nested build output, and a
    // worktree under .claude/worktrees/ carries a whole second copy of the
    // source. Either one buries a local run in noise; a CI checkout has
    // neither.
    "**/.next/**",
    ".claude/worktrees/**",
    "out/**",
    "build/**",
    "coverage/**",
    "next-env.d.ts",
  ]),
  // Honor the `_`-prefix convention for intentionally unused vars/args, in the
  // apps that have adopted it. Without it the presets' plain "warn" applies.
  ...(app.underscoreMarksUnused
    ? [
        {
          rules: {
            "@typescript-eslint/no-unused-vars": [
              "warn",
              {
                argsIgnorePattern: "^_",
                varsIgnorePattern: "^_",
                caughtErrorsIgnorePattern: "^_",
              },
            ],
          },
        },
      ]
    : []),
  {
    // cache-handler.js is a CommonJS module loaded by Next.js (next.config.ts →
    // cacheHandlers.default), so require() is required here.
    files: ["cache-handler.js"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    // React Compiler rules from eslint-plugin-react-hooks (pulled in with
    // eslint-config-next). All four are "error", and listed so the severities
    // are visible in one place. Three already are in the plugin's recommended
    // preset. `incompatible-library` is "warn" there; it is pinned to "error"
    // so a future useForm().watch() or a similarly uncompilable library call
    // fails CI instead of silently opting a component out of React Compiler
    // optimisation.
    //
    // NOTE for anyone hitting one of these: the rule does NOT descend into nested
    // function expressions, so wrapping an effect body in an async IIFE silences it
    // with the pattern intact. That is not a fix. A setState reachable before the
    // first `await` belongs either in an async continuation, in an event handler,
    // in a `useState` initialiser, or in a value derived during render. The
    // cheapest correct fix is usually to make the state unnecessary.
    rules: {
      "react-hooks/set-state-in-effect": "error",
      "react-hooks/purity": "error",
      "react-hooks/immutability": "error",
      "react-hooks/incompatible-library": "error",
    },
  },
  // F5 — member PII and pastoral notes must never reach info-level logs.
  // Hosting and log-aggregation platforms retain console output with broader
  // access and longer retention than the Ministry Platform database itself.
  // `warn`/`error` stay allowed, but they must log identifiers and shape only
  // (see .claude/rules/security.md). Generator scripts and tests are exempt.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/lib/providers/ministry-platform/scripts/**",
      "**/*.test.{ts,tsx}",
    ],
    rules: {
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  // Operational lifecycle logging (startup, cache warming) is deliberately
  // kept and deliberately `info`, not `warn` — it is not a problem, and
  // routing it through warn would pollute alerting. These files carry
  // identifiers and counts only, never record content. An app's own lifecycle
  // files, held to the same rule, are `eslint.infoLogFiles` in tooling.app.json.
  {
    files: [
      "src/instrumentation.ts",
      "src/app/api/cache-warm/route.ts",
      "src/lib/cache-warm-retry.ts",
      ...app.infoLogFiles,
    ],
    rules: {
      "no-console": ["error", { allow: ["info", "warn", "error"] }],
    },
  },
]);

export default eslintConfig;
