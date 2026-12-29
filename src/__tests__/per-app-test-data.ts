/**
 * This app's own values for tests that are shared, byte for byte, with the
 * sibling apps. The file sits at this path in each app with that app's own
 * content; the shared tests import it and hold all of the logic.
 *
 * Test-only: it lives under `__tests__/`, so src/test-only-imports.test.ts
 * refuses any runtime import of it, and nothing here ships.
 */

/**
 * Every source file that carries the session guard's ignore attribute, and
 * how many times. Read by src/lib/session-guard-ignore-marks.test.ts, which
 * fails when a listed count is off and when a file outside this list carries
 * the attribute. That test counts every non-test source file that contains
 * the attribute's name, so do not spell the name out in this file.
 */
export const SESSION_GUARD_IGNORE_MARKS: Record<string, number> = {
  "src/components/contact-lookup/contact-lookup-search.tsx": 1,
  "src/components/processing/processing-search-bar.tsx": 1,
  "src/components/admin/permissions/permissions-admin.tsx": 1,
  "src/components/manage-members/manage-members-shell.tsx": 1,
  // program, group and paused-group pickers
  "src/components/admin/journey-tools/journey-tool-editor.tsx": 3,
  "src/components/admin/compliance-tools/compliance-tool-editor.tsx": 3,
};

/**
 * Root-level source files of this app that never reach the image, beyond the
 * build-only files every app has (those are listed in
 * src/test-only-imports.test.ts). None here.
 */
export const ROOT_BUILD_ONLY_EXTRA: readonly string[] = [];
