// Not a dependency: nothing here calls fs. A client bundle cannot resolve it,
// so `next build` fails if a client component ever imports this file.
import "fs";
import type { DynamicFeatureDefinition, FeatureRegistry } from "@/lib/authorization";
import { getEnabledJourneyTools } from "@/lib/journey-tools-config";
import { getEnabledComplianceTools } from "@/lib/compliance-tools-config";

/**
 * This app's own server-side values for the files it shares, byte for byte,
 * with the sibling apps. The file sits at this path in each app with that
 * app's own content; the shared files import it and hold all of the logic.
 *
 * SERVER-ONLY. The labels and descriptions below say what each role may do,
 * and they must never reach a client chunk: only the shared server modules
 * that src/app-files.test.ts lists may import this file. What a client
 * component needs goes in src/app.config.ts. The `import "fs"` above is the
 * build's own refusal of a client import; src/app-files.test.ts requires it.
 *
 * Add an export only when a shared file reads it. src/app.server.test.ts pins
 * the exact export set and values.
 *
 * KEEP ITS IMPORTS LIGHT. Whatever this file imports is loaded by
 * src/lib/authorization.ts, and so by every module and test that imports
 * that. It must never import, directly or through another module, anything
 * that imports src/lib/authorization.ts (a load-time cycle;
 * src/app-files.test.ts fails on one). A later export that needs a service
 * is written as a function that imports the service when it is called.
 */

/**
 * The features this app gates, in the order the admin screens and
 * getAccessibleFeatures() list them. Read by src/lib/authorization.ts, which
 * derives the `Feature` union from these keys, so a misspelt feature name at
 * a call site does not compile.
 *
 * A feature has no default groups: grants come only from
 * data/feature-access.json. "admin" (super-admin only) is not declared here.
 */
export const FEATURES = {
  "dashboard": {
    label: "Dashboard: Journey of a Lifetime",
    description: "View ministry metrics and attendance data",
  },
  "contact-lookup": {
    label: "Contact Lookup",
    description: "Search and view contact records",
  },
  "manage-members": {
    label: "Manage Members",
    description: "View and manage church membership statuses",
  },
  "summer-blast-volunteers": {
    label: "Summer Blast Volunteers",
    description: "Manage signups and volunteers for the Summer Blast event",
  },
} as const satisfies FeatureRegistry;

/** Dynamic features follow the pattern "journey:{slug}" or "compliance:{slug}". */
export type DynamicFeature = `journey:${string}` | `compliance:${string}`;

/**
 * The features that exist only while a tool is enabled: every enabled journey
 * tool, then every enabled compliance tool. Read from disk on each call, so a
 * tool an admin enables or disables takes effect on the next check.
 */
export function getDynamicFeatures(): DynamicFeatureDefinition<DynamicFeature>[] {
  const journeys = getEnabledJourneyTools().map((tool) => ({
    key: `journey:${tool.slug}` as const,
    label: tool.journeyName,
    description: tool.description,
  }));
  const compliance = getEnabledComplianceTools().map((tool) => ({
    key: `compliance:${tool.slug}` as const,
    label: tool.toolName,
    description: tool.description,
  }));
  return [...journeys, ...compliance];
}
