import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
import appTooling from './tooling.app.json';

// This file is the same bytes in every app that shares this stack. What is one
// app's own (its measured coverage floors) is data in tooling.app.json, and
// nothing else is read from there.
type CoverageFloors = { statements: number; branches: number; functions: number; lines: number };
const FLOOR_KEYS = ['statements', 'branches', 'functions', 'lines'] as const;

/**
 * The app's floors, or `null` when it has set none. The key is required and
 * all four numbers with it: a deleted or misspelt one fails the run, here and
 * in `tsc`, and cannot quietly drop a floor.
 */
function coverageFloors(value: CoverageFloors | null): CoverageFloors | null {
  if (value === undefined) {
    throw new Error('tooling.app.json: vitest.coverageThresholds is required (the four floors, or null for none)');
  }
  if (value !== null && !FLOOR_KEYS.every((key) => typeof value[key] === 'number')) {
    throw new Error(`tooling.app.json: vitest.coverageThresholds needs a number for each of ${FLOOR_KEYS.join(', ')}`);
  }
  return value;
}
const thresholds = coverageFloors(appTooling.vitest.coverageThresholds);

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    // scripts/ holds the tests of the CI guards (scripts/audit-gate-lib.test.ts
    // and its neighbours).
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'scripts/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['node_modules', '.next'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      // Without `include`, v8 coverage counts only the files a test happens to
      // import, so a file with no test at all never enters the denominator and
      // the percentage overstates real coverage. List the source explicitly.
      include: ['src/**/*.{ts,tsx}', 'scripts/audit-gate-lib.mjs', 'scripts/standalone-check-lib.mjs', 'scripts/shared-manifest-lib.mjs'],
      // With floors, `npm run test:coverage` fails if coverage drops below them.
      ...(thresholds === null ? {} : { thresholds }),
      // Explicit `/**` globs: since Vitest 5 these match paths relative to the
      // root, and a bare `models/` no longer excluded the generated models.
      exclude: [
        'node_modules/**',
        '.next/**',
        'src/test-setup.ts',
        '**/*.d.ts',
        'src/lib/providers/ministry-platform/models/**', // Auto-generated files
        'src/lib/providers/ministry-platform/scripts/**', // mp:generate:models CLI, not app code
      ],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
