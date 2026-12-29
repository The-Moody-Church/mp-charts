"use client";

import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from "react";
import { EMPTY_USER_AUTHORIZATION_EXTRAS } from "@/app.config";
import { authClient } from "@/lib/auth-client";
import type { CurrentUserProfile } from "@/lib/dto/user-profile";
import { getCurrentUserProfile, getUserAuthorization } from "@/components/shared-actions/user";

// This file is the same bytes in every app that shares this stack. The context
// serves whatever the app's own getUserAuthorization() action returns:
// `accessibleFeatures` and `isSuperAdmin` in every app, plus any extra fields
// one app adds. The types below are derived from that action, so a consumer of
// an app's extra field gets its exact type from useUser() with no cast. What
// the extras read as before anything has loaded is the one value that cannot
// be derived from a type; it is data in src/app.config.ts.

/** What a load of authorization returns in this app. */
type UserAuthorization = Awaited<ReturnType<typeof getUserAuthorization>>;

/** Everything a single load produces. */
type UserBootstrap = UserAuthorization & {
  userProfile: CurrentUserProfile | null;
};

type UserContextValue = UserBootstrap & {
  isLoading: boolean;
  error: Error | null;
  refreshUserProfile: () => Promise<void>;
};

/** What the context serves when nothing loaded belongs to the current session. */
const EMPTY_BOOTSTRAP: UserBootstrap = {
  ...EMPTY_USER_AUTHORIZATION_EXTRAS,
  userProfile: null,
  accessibleFeatures: [],
  isSuperAdmin: false,
};

/**
 * A load, tagged with the userGuid it was made for.
 *
 * The tag is what retires react-hooks/set-state-in-effect here. The old effect
 * held two synchronous setState blocks, one in the loader for the no-guid case
 * and one in an else-branch for sign-out, whose only job was to wipe the state
 * back to its initial values. With the load tagged, "is this data the current
 * user's?" becomes a comparison: signing out or switching identity needs no
 * effect and no wipe, because the stored value stops matching and the context
 * serves EMPTY_BOOTSTRAP instead.
 */
type LoadState =
  | { status: "loading" }
  | { status: "ready"; guid: string; data: UserBootstrap }
  | { status: "failed"; guid: string; error: Error };

const UserContext = createContext<UserContextValue | undefined>(undefined);

interface UserProviderProps {
  children: ReactNode;
}

const toError = (err: unknown) =>
  err instanceof Error ? err : new Error("Failed to load user profile");

// Pure fetch: returns the bootstrap and touches no state, so an effect body may
// call it. Both actions take the user from the SESSION and are called with no
// argument: a server action is a POST endpoint whose arguments the caller
// controls, so a GUID sent from here would prove nothing. `userGuid` is still
// read below to decide whether there is anything to load at all, and to tag
// the result.
async function loadBootstrap(): Promise<UserBootstrap> {
  const [profile, auth] = await Promise.all([
    getCurrentUserProfile(),
    getUserAuthorization(),
  ]);
  // The spread below takes whatever the action returned, so a result that is
  // not there at all would become a load that succeeded with no fields in it.
  // No authorization is a FAILED load: the context then serves EMPTY_BOOTSTRAP
  // and an error, never a profile beside feature lists that are undefined.
  if (auth == null) throw new TypeError("Failed to load user authorization");
  return { ...auth, userProfile: profile ?? null };
}

export function UserProvider({ children }: UserProviderProps) {
  const { data: session, isPending } = authClient.useSession();
  const [state, setState] = useState<LoadState>({ status: "loading" });

  const userGuid = (session?.user as Record<string, unknown> | undefined)?.userGuid as string | undefined;

  useEffect(() => {
    // No setState in this body. While the session is resolving, or when there
    // is no usable session, the derived values below already read as "nothing
    // loaded", which is what the deleted else-branch used to arrange by hand.
    if (isPending || !userGuid) return;

    let cancelled = false;
    loadBootstrap()
      .then((data) => {
        if (!cancelled) setState({ status: "ready", guid: userGuid, data });
      })
      .catch((err) => {
        if (!cancelled) setState({ status: "failed", guid: userGuid, error: toError(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [isPending, userGuid]);

  // Event handler, so setState is unrestricted here.
  const refreshUserProfile = useCallback(async () => {
    if (!userGuid) return;
    setState({ status: "loading" });
    try {
      setState({ status: "ready", guid: userGuid, data: await loadBootstrap() });
    } catch (err) {
      setState({ status: "failed", guid: userGuid, error: toError(err) });
    }
  }, [userGuid]);

  // Stored data belongs to whoever it was loaded for. If that is not the current
  // session's user (signed out, still resolving, or identity switched) it is not
  // served, which is why nothing has to clear it.
  const isCurrent = state.status !== "loading" && state.guid === userGuid;
  const data = isCurrent && state.status === "ready" ? state.data : EMPTY_BOOTSTRAP;
  const error = isCurrent && state.status === "failed" ? state.error : null;
  // Loading only while there is something to load FOR and it isn't loaded yet.
  // No session resolves straight to signed-out, as the old else-branch did, and
  // a session refetch while current data is held does not flash loading.
  const isLoading = !isCurrent && (isPending || !!userGuid);

  return (
    <UserContext.Provider value={{ ...data, isLoading, error, refreshUserProfile }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
}
