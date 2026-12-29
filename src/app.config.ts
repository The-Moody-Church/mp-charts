/**
 * This app's own client-safe values for the files it shares, byte for byte,
 * with the sibling apps. The file sits at this path in each app with that
 * app's own content; the shared files import it and hold all of the logic.
 *
 * CLIENT-SAFE PLAIN DATA ONLY. Client components import this file, so all of
 * it ships in static chunks that are served without a session. No imports
 * (`import type` aside, which is erased and can check a value against a type
 * that lives elsewhere), no environment reads, no JSX: src/app-files.test.ts
 * fails on each. Anything the browser must not see belongs in
 * src/app.server.ts.
 *
 * Add a key only when a shared file reads it. src/app.config.test.ts pins the
 * exact key set and values.
 */

/**
 * What useUser() serves for this app's extra authorization fields while
 * nothing is loaded for the current session (signed out, still loading, or a
 * failed load). Read by src/contexts/user-context.tsx.
 *
 * One key per field that getUserAuthorization() (src/components/shared-actions/user.ts)
 * returns beyond `accessibleFeatures` and `isSuperAdmin`; the context takes
 * each field's type from that action, so only the empty values live here.
 */
export const EMPTY_USER_AUTHORIZATION_EXTRAS: { journeyTools: never[]; complianceTools: never[] } = {
  journeyTools: [],
  complianceTools: [],
};
