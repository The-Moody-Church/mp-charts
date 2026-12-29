import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { redirect } from "next/navigation";
import { FEATURES, getDynamicFeatures, type DynamicFeature as AppDynamicFeature } from "@/app.server";
import { type Session } from "@/lib/auth";
import { requireSession, getUserGuid } from "@/lib/auth-helpers";
import { errorForLog } from "@/lib/log-safe";
import { UserService } from "@/services/userService";

// This file is the same bytes in every app that shares this stack. What is one
// app's own (which features exist, and what the admin screens call them) is in
// src/app.server.ts, and nothing else is read from there. Every access DECISION
// is made here: the super-admin rule, the "admin" feature, the group match and
// the fail-closed read of the config file are code in this file, not data.

const CONFIG_PATH = join(process.cwd(), "data", "feature-access.json");

/**
 * What an app declares for one feature: how the admin screens name it. Group
 * grants are deliberately not part of a declaration. They come only from
 * data/feature-access.json, so no built-in default can grant anything.
 */
export interface FeatureDefinition {
  label: string;
  description: string;
}

/**
 * The shape `FEATURES` in src/app.server.ts must satisfy, in the order the app
 * lists its features. "admin" is reserved: it is the super-admin-only feature
 * below and can never be declared, or granted through the config file.
 */
export type FeatureRegistry = { readonly [key: string]: FeatureDefinition } & { readonly admin?: never };

/**
 * A feature that exists only while something else is configured (a tool an
 * admin has enabled, say), as `getDynamicFeatures()` in src/app.server.ts
 * returns it. An app with none returns [] and types its keys `never`.
 */
export interface DynamicFeatureDefinition<Key extends string = string> extends FeatureDefinition {
  key: Key;
}

/** The app's declared features, plus "admin". A literal union: a misspelt name does not compile. */
export type StaticFeature = keyof typeof FEATURES | "admin";

/** The key pattern of the app's dynamic features; `never` in an app that has none. */
export type DynamicFeature = AppDynamicFeature;

export type Feature = StaticFeature | DynamicFeature;

export interface FeatureConfig {
  label: string;
  description: string;
  allowedGroupIds: number[];
}

export type FeatureAccessConfig = Record<string, FeatureConfig>;

/**
 * Parse ADMIN_USER_GROUP_IDS from .env (comma-separated).
 * Users in ANY of these groups are super-admins with full access.
 */
export function getAdminGroupIds(): number[] {
  const raw = process.env.ADMIN_USER_GROUP_IDS || "";
  return raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => !isNaN(n) && n > 0);
}

/**
 * Check if a user is a super-admin based on their User Group IDs.
 */
export function isSuperAdmin(userGroupIds: number[]): boolean {
  const adminIds = getAdminGroupIds();
  if (adminIds.length === 0) return false;
  return userGroupIds.some((id) => adminIds.includes(id));
}

/**
 * The built-in defaults: every declared feature, then every dynamic one, each
 * granted to nobody.
 *
 * Built from scratch on every call. There is no module-level default object to
 * hand out, so a caller that changes what `loadFeatureAccess()` returned (an
 * admin write action does) cannot change the defaults for the rest of the
 * process.
 */
function builtInFeatureAccess(): FeatureAccessConfig {
  const config: FeatureAccessConfig = {};
  for (const [key, feature] of Object.entries<FeatureDefinition>(FEATURES)) {
    config[key] = { label: feature.label, description: feature.description, allowedGroupIds: [] };
  }
  for (const feature of getDynamicFeatures()) {
    config[feature.key] = { label: feature.label, description: feature.description, allowedGroupIds: [] };
  }
  return config;
}

const CONFIG_LOG_PREFIX =
  "[authorization] feature-access.json could not be used; falling back to the built-in defaults, which grant no feature access:";

/**
 * Parse the text of feature-access.json into its top-level object.
 *
 * Throws a FIXED message on anything else. JSON.parse's own SyntaxError quotes
 * a piece of the text it could not parse, and that text is the file's content,
 * so the original error never leaves this function: it is not rethrown, not
 * wrapped as a cause and not logged.
 */
function parseFeatureAccessFile(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SyntaxError("not valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("top level is not a JSON object");
  }
  return parsed as Record<string, unknown>;
}

/**
 * Load feature access config from disk.
 *
 * Never throws on the file's account, and returns fresh objects on every call
 * (see `builtInFeatureAccess`). A file that does not exist yet, or is empty,
 * is a normal state: the defaults, and no log line.
 */
export function loadFeatureAccess(): FeatureAccessConfig {
  const merged = builtInFeatureAccess();

  // The set of valid feature keys (declared + dynamic).
  const validKeys = new Set(Object.keys(merged));

  if (!existsSync(CONFIG_PATH)) return merged;

  // Merge saved config, but only for keys that still exist.
  //
  // This file is operator-editable and lives on a named Docker volume, so
  // whatever it contains survives restart AND redeploy. Trusting its shape is
  // what makes a bad write persistent: `hasFeatureAccess()` calls `.includes()`
  // on `allowedGroupIds`, so a non-array throws out of every authorization
  // check for every non-super-admin user, and a STRING fails open, because
  // `"44".includes(4)` is true. Validate defensively, and fail CLOSED (fall
  // back to the built-in defaults, which grant nothing) rather than throwing.
  try {
    const raw = readFileSync(CONFIG_PATH, "utf-8");
    if (!raw.trim()) return merged;

    for (const [key, value] of Object.entries(parseFeatureAccessFile(raw))) {
      // Unknown keys are dropped, which also discards a "__proto__" own-property
      // that JSON.parse may have created.
      if (!validKeys.has(key)) continue;
      // A bad entry is skipped, not thrown on: the entries after it keep their
      // grants, and this one keeps the default, which grants nothing.
      if (!value || typeof value !== "object") continue;

      const candidate = value as Partial<FeatureConfig>;
      if (!Array.isArray(candidate.allowedGroupIds)) continue;

      merged[key] = {
        ...merged[key],
        ...candidate,
        allowedGroupIds: candidate.allowedGroupIds.filter(
          (id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0
        ),
      };
    }
  } catch (error) {
    // Unreadable file, malformed JSON or a non-object top level: keep the
    // defaults rather than taking down every authorization check in the app.
    // Failing closed is quiet (non-super-admins simply see nothing), so this
    // line is the operator's only signal that the file is being ignored. Its
    // detail is a read error or one of the two fixed messages above, never
    // the file's text.
    console.error(CONFIG_LOG_PREFIX, errorForLog(error));
  }

  return merged;
}

/**
 * Save feature access config to disk.
 * Creates the data directory if it doesn't exist.
 *
 * Writes what it is given. A caller that takes input from a request must
 * validate it first (known feature key, an array of positive integer group
 * IDs); the read above is the second line of defence, not the first.
 */
export function saveFeatureAccess(config: FeatureAccessConfig): void {
  const dir = join(process.cwd(), "data");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + "\n", "utf-8");
}

/**
 * Check if a user can access a specific feature.
 *
 * - Super-admins (ADMIN_USER_GROUP_IDS) can access everything
 * - The "admin" feature is super-admin only (not in the config file)
 * - Other features check the config file's allowedGroupIds
 */
export function hasFeatureAccess(
  userGroupIds: number[],
  feature: Feature
): boolean {
  if (isSuperAdmin(userGroupIds)) return true;
  if (feature === "admin") return false;

  const config = loadFeatureAccess();
  const featureConfig = config[feature];
  if (!featureConfig) return false;

  return userGroupIds.some((id) => featureConfig.allowedGroupIds.includes(id));
}

/**
 * Get the list of features a user can access: the declared features in the
 * app's own order, then "admin", then the dynamic features.
 * Used by the client to gate UI elements.
 */
export function getAccessibleFeatures(userGroupIds: number[]): Feature[] {
  const declared = Object.keys(FEATURES) as (keyof typeof FEATURES)[];
  const dynamic = getDynamicFeatures().map((feature) => feature.key);

  const allFeatures: Feature[] = [...declared, "admin", ...dynamic];
  return allFeatures.filter((f) => hasFeatureAccess(userGroupIds, f));
}

/**
 * Server-side enforcement — requires the authenticated user to have access
 * to the specified feature. Throws if unauthorized.
 *
 * Calls requireSession() internally, so it also handles authentication
 * and general rate limiting.
 *
 * @param feature - The feature to check access for
 * @returns The authenticated session
 * @throws Error("Unauthorized") if no user GUID in session
 * @throws Error("Forbidden: insufficient permissions") if user lacks access
 */
export async function requireFeatureAccess(feature: Feature): Promise<Session> {
  const session = await requireSession();
  const userGuid = getUserGuid(session);
  if (!userGuid) throw new Error("Unauthorized");

  const userService = await UserService.getInstance();
  const profile = await userService.getUserProfile(userGuid);
  if (!profile || !hasFeatureAccess(profile.userGroupIds, feature)) {
    throw new Error("Forbidden: insufficient permissions");
  }
  return session;
}

/**
 * Page-level gate: sends the user home unless they may use `feature`.
 *
 * For server components (pages and layouts), not server actions: actions call
 * `requireFeatureAccess` and let it throw. Every failure redirects the same way
 * (no session, no access, a rate limit, an MP error). Call it BEFORE reading
 * anything feature-specific, such as a tool's config: `hasFeatureAccess` is
 * false for any feature key it does not know, so an unknown, a disabled and a
 * forbidden key all redirect identically and the gate is not an existence
 * oracle. A super-admin passes for any key, so a page should still
 * `notFound()` an unknown one after the gate.
 *
 * `redirect()` stays outside the try: it works by throwing a control-flow error.
 */
export async function requireFeaturePageAccess(feature: Feature): Promise<void> {
  let allowed = false;
  try {
    await requireFeatureAccess(feature);
    allowed = true;
  } catch {
    allowed = false;
  }
  if (!allowed) redirect("/");
}
