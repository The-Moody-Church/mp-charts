import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

// This file is the same bytes in every app that shares this stack, so it names
// no app's features or extra fields: the two actions and src/app.config.ts are
// mocked with fixtures. Each app's own values are pinned in its
// src/app.config.test.ts.

const { mockUseSession, mockGetCurrentUserProfile, mockGetUserAuthorization } = vi.hoisted(() => ({
  mockUseSession: vi.fn(),
  mockGetCurrentUserProfile: vi.fn(),
  mockGetUserAuthorization: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: mockUseSession,
  },
}));

vi.mock("@/components/shared-actions/user", () => ({
  getCurrentUserProfile: mockGetCurrentUserProfile,
  getUserAuthorization: mockGetUserAuthorization,
}));

// The fixture app has one extra authorization field, `fixtureTools`.
vi.mock("@/app.config", () => ({
  EMPTY_USER_AUTHORIZATION_EXTRAS: { fixtureTools: [] },
}));

import { UserProvider, useUser } from "./user-context";

/** The context value with the fixture's extra field, which no app's type has. */
type FixtureValue = { fixtureTools: unknown[] };
const extrasOf = (value: unknown) => (value as FixtureValue).fixtureTools;

const profile = (firstName: string) => ({
  First_Name: firstName,
  Nickname: null,
  Last_Name: "Example",
  Email_Address: null,
  Image_GUID: null,
});

const authResult = {
  accessibleFeatures: ["feature-one", "feature-two"] as string[],
  isSuperAdmin: false,
  fixtureTools: [{ slug: "tool-a" }],
};

const sessionFor = (id: string, userGuid?: string) => ({
  data: { user: userGuid ? { id, userGuid } : { id } },
  isPending: false,
});

/** A promise a test settles by hand, to script a result that arrives late. */
type Deferred = { promise: Promise<unknown>; resolve: (value: unknown) => void; reject: (error: unknown) => void };
function deferred(): Deferred {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function wrapper({ children }: { children: ReactNode }) {
  return <UserProvider>{children}</UserProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUserProfile.mockReset();
  mockGetUserAuthorization.mockReset();
  mockGetUserAuthorization.mockResolvedValue(authResult);
});

describe("useUser outside the provider", () => {
  it("throws a clear error from a hook", () => {
    // Suppress React's error log for the expected throw.
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => {
      renderHook(() => useUser());
    }).toThrow("useUser must be used within a UserProvider");

    spy.mockRestore();
  });

  it("throws a clear error from a component", () => {
    function Consumer() {
      useUser();
      return null;
    }
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Consumer />)).toThrow(/useUser must be used within a UserProvider/);
    spy.mockRestore();
  });
});

describe("UserProvider — unauthenticated", () => {
  it("returns empty defaults when there is no session", async () => {
    mockUseSession.mockReturnValue({ data: null, isPending: false });

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(result.current.error).toBeNull();
    expect(extrasOf(result.current)).toEqual([]);
    expect(mockGetCurrentUserProfile).not.toHaveBeenCalled();
    expect(mockGetUserAuthorization).not.toHaveBeenCalled();
  });

  it("does not fetch when the session has no userGuid", () => {
    mockUseSession.mockReturnValue(sessionFor("internal-id"));

    const { result } = renderHook(() => useUser(), { wrapper });

    expect(result.current.userProfile).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(mockGetCurrentUserProfile).not.toHaveBeenCalled();
    expect(mockGetUserAuthorization).not.toHaveBeenCalled();
  });

  it("stays loading while the session is still pending", () => {
    mockUseSession.mockReturnValue({ data: undefined, isPending: true });

    const { result } = renderHook(() => useUser(), { wrapper });

    // Must NOT resolve to "signed out" while auth is still resolving, or the
    // app flashes an unauthenticated shell on every load.
    expect(result.current.isLoading).toBe(true);
    expect(result.current.userProfile).toBeNull();
    expect(mockGetCurrentUserProfile).not.toHaveBeenCalled();
    expect(mockGetUserAuthorization).not.toHaveBeenCalled();
  });

  it("stays loading while a null session is still pending", () => {
    mockUseSession.mockReturnValue({ data: null, isPending: true });
    const { result } = renderHook(() => useUser(), { wrapper });
    expect(result.current.isLoading).toBe(true);
    expect(mockGetUserAuthorization).not.toHaveBeenCalled();
  });

  // A refresh is a load like any other: with no user to load FOR it must not
  // call the actions. If it did, the result would be stored for "no user",
  // which is exactly who a signed-out context serves.
  it.each([
    ["there is no session", { data: null, isPending: false }],
    ["the session has no userGuid", sessionFor("internal-id")],
  ])("refreshUserProfile calls no action and serves nothing when %s", async (_label, session) => {
    mockUseSession.mockReturnValue(session);
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));

    const { result } = renderHook(() => useUser(), { wrapper });
    await act(async () => {
      await result.current.refreshUserProfile();
    });

    expect(mockGetCurrentUserProfile).not.toHaveBeenCalled();
    expect(mockGetUserAuthorization).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(extrasOf(result.current)).toEqual([]);
  });
});

describe("UserProvider — authenticated", () => {
  beforeEach(() => {
    mockUseSession.mockReturnValue(sessionFor("u-1", "guid-1"));
  });

  it("does not start a load while the session is still pending, even with a userGuid in hand", async () => {
    // Pending with a user already in hand: the session is not settled, and
    // nothing is loaded for a user it may be about to replace.
    mockUseSession.mockReturnValue({ ...sessionFor("u-1", "guid-1"), isPending: true });
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));

    const { result, rerender } = renderHook(() => useUser(), { wrapper });
    await act(async () => {});

    expect(result.current.isLoading).toBe(true);
    expect(mockGetCurrentUserProfile).not.toHaveBeenCalled();
    expect(mockGetUserAuthorization).not.toHaveBeenCalled();

    // Once the session settles, the load happens, once.
    mockUseSession.mockReturnValue(sessionFor("u-1", "guid-1"));
    rerender();

    await waitFor(() => expect(result.current.userProfile).toEqual(profile("Pat")));
    expect(mockGetCurrentUserProfile).toHaveBeenCalledTimes(1);
    expect(mockGetUserAuthorization).toHaveBeenCalledTimes(1);
  });

  it("loads profile + authorization when a session is present", async () => {
    mockGetCurrentUserProfile.mockResolvedValueOnce(profile("Pat"));

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.userProfile).toEqual(profile("Pat"));
    expect(result.current.userProfile?.First_Name).toBe("Pat");
    expect(result.current.userProfile?.Last_Name).toBe("Example");
    expect(result.current.accessibleFeatures).toEqual(["feature-one", "feature-two"]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(result.current.error).toBeNull();

    // No GUID crosses the wire: the actions take the user from the session.
    expect(mockGetCurrentUserProfile).toHaveBeenCalledExactlyOnceWith();
    expect(mockGetUserAuthorization).toHaveBeenCalledExactlyOnceWith();
  });

  it("serves the app's extra authorization fields as the action returned them", async () => {
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));

    const { result } = renderHook(() => useUser(), { wrapper });

    // Before the load resolves, the extras read as the app's empty value.
    expect(extrasOf(result.current)).toEqual([]);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(extrasOf(result.current)).toEqual([{ slug: "tool-a" }]);
    expect(extrasOf(result.current)).toBe(authResult.fixtureTools);
  });

  it("serves a missing profile as null", async () => {
    mockGetCurrentUserProfile.mockResolvedValue(undefined);

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual(["feature-one", "feature-two"]);
    expect(result.current.error).toBeNull();
  });

  it("handles a profile load error", async () => {
    mockGetCurrentUserProfile.mockRejectedValueOnce(new Error("Network error"));

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.userProfile).toBeNull();
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe("Network error");
  });

  it("propagates the error and falls back to empty when authorization fails", async () => {
    mockGetCurrentUserProfile.mockRejectedValue(new Error("MP down"));
    mockGetUserAuthorization.mockRejectedValue(new Error("MP down"));

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error?.message).toContain("MP down");
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
  });

  it("turns a rejection that is not an Error into a fixed one", async () => {
    mockGetCurrentUserProfile.mockRejectedValue("a string, not an Error");

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe("Failed to load user profile");
  });

  // The action's own type rules this out, and the framework refuses a response
  // that is not an action result before it gets here. It is pinned because the
  // loaded value is the action's result as returned: without the check, no
  // result at all would be served as a load that succeeded, with a profile
  // beside feature lists that are undefined.
  it.each([
    ["undefined", undefined],
    ["null", null],
  ])("fails the load when the authorization action resolves %s", async (_label, nothing) => {
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));
    mockGetUserAuthorization.mockResolvedValue(nothing);

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeInstanceOf(TypeError);
    expect(result.current.error?.message).toBe("Failed to load user authorization");
    // The failed state, whole: no profile either, and nothing undefined.
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(extrasOf(result.current)).toEqual([]);
  });

  it("fails a refresh the same way when the authorization action returns nothing", async () => {
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));

    const { result } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.userProfile).toEqual(profile("Pat")));

    mockGetUserAuthorization.mockResolvedValue(undefined);
    await act(async () => {
      await result.current.refreshUserProfile();
    });

    expect(result.current.error).toBeInstanceOf(TypeError);
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(extrasOf(result.current)).toEqual([]);
  });

  it("does not let the action's result replace the profile or the context's own fields", async () => {
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));
    mockGetUserAuthorization.mockResolvedValue({
      ...authResult,
      userProfile: profile("Someone Else"),
      isLoading: true,
      error: new Error("planted"),
      refreshUserProfile: "planted",
    });

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.userProfile).toEqual(profile("Pat"));
    expect(result.current.error).toBeNull();
    expect(typeof result.current.refreshUserProfile).toBe("function");
  });

  it("resets every field on error, the app's extras included", async () => {
    mockGetCurrentUserProfile.mockRejectedValueOnce(new Error("fail"));

    const { result } = renderHook(() => useUser(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(extrasOf(result.current)).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
  });

  it("refreshUserProfile re-fetches both actions and serves the new profile", async () => {
    mockGetCurrentUserProfile
      .mockResolvedValueOnce(profile("Pat"))
      .mockResolvedValueOnce(profile("Jo"));

    const { result } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.userProfile).toEqual(profile("Pat")));
    expect(mockGetCurrentUserProfile).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.refreshUserProfile();
    });

    expect(result.current.userProfile).toEqual(profile("Jo"));
    expect(mockGetCurrentUserProfile).toHaveBeenCalledTimes(2);
    expect(mockGetUserAuthorization).toHaveBeenCalledTimes(2);
    expect(mockGetCurrentUserProfile).toHaveBeenLastCalledWith();
    expect(mockGetUserAuthorization).toHaveBeenLastCalledWith();
  });

  it("reads as loading, and serves nothing, while a refresh is in flight", async () => {
    mockGetCurrentUserProfile.mockResolvedValueOnce(profile("Pat"));

    const { result } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.userProfile).toEqual(profile("Pat")));

    // The refresh's profile read is left hanging.
    const slow = deferred();
    mockGetCurrentUserProfile.mockImplementationOnce(() => slow.promise);
    let refresh!: Promise<void>;
    act(() => {
      refresh = result.current.refreshUserProfile();
    });

    // What was loaded before is not served as if it were the refreshed data.
    expect(result.current.isLoading).toBe(true);
    expect(result.current.error).toBeNull();
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(extrasOf(result.current)).toEqual([]);

    await act(async () => {
      slow.resolve(profile("Jo"));
      await refresh;
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.userProfile).toEqual(profile("Jo"));
    expect(result.current.accessibleFeatures).toEqual(["feature-one", "feature-two"]);
  });

  // ---------------------------------------------------------------------
  // Characterization tests, written before the setState-in-effect pattern
  // (react-hooks/set-state-in-effect) was refactored away. They pin behaviour
  // the suite did not cover, so a change here can be proven not to alter it.
  // ---------------------------------------------------------------------

  it("reloads the profile when userGuid changes to a different user", async () => {
    mockGetCurrentUserProfile.mockResolvedValueOnce(profile("Ann"));

    const { result, rerender } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.userProfile).toEqual(profile("Ann"));

    // Switch identity: the provider must refetch, not serve user A's data.
    mockUseSession.mockReturnValue(sessionFor("u-2", "guid-2"));
    mockGetCurrentUserProfile.mockResolvedValueOnce(profile("Bob"));
    rerender();

    await waitFor(() => expect(result.current.userProfile).toEqual(profile("Bob")));
    expect(mockGetCurrentUserProfile).toHaveBeenCalledTimes(2);
    expect(mockGetUserAuthorization).toHaveBeenCalledTimes(2);
    expect(mockGetCurrentUserProfile).toHaveBeenLastCalledWith();
  });

  it("does not refetch when re-rendered with an unchanged session", async () => {
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));

    const { result, rerender } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const callsAfterInitialLoad = mockGetCurrentUserProfile.mock.calls.length;
    rerender();
    rerender();

    // Guards against a refactor that re-runs the load on every render: that
    // would hammer the MP API on an already-rate-limited endpoint.
    expect(mockGetCurrentUserProfile.mock.calls.length).toBe(callsAfterInitialLoad);
    expect(mockGetUserAuthorization).toHaveBeenCalledTimes(1);
  });

  // ---------------------------------------------------------------------
  // Each load is tagged with the userGuid it was made for, and the context
  // value is derived from that tag. The first test below is ADDED behaviour:
  // the old provider kept the previous user's data in state until the next
  // load resolved. The second guards the derivation: a session refetch must
  // not flash the whole app back into a loading shell.
  // ---------------------------------------------------------------------

  it("does not serve the previous user's data while the next user loads", async () => {
    mockGetCurrentUserProfile.mockResolvedValueOnce(profile("Ann"));
    mockGetUserAuthorization.mockResolvedValueOnce({
      accessibleFeatures: ["feature-two"],
      isSuperAdmin: true,
      fixtureTools: [{ slug: "tool-a" }],
    });

    const { result, rerender } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.userProfile).toEqual(profile("Ann")));
    expect(result.current.isSuperAdmin).toBe(true);

    // Switch identity, with user B's load left hanging.
    mockUseSession.mockReturnValue(sessionFor("u-2", "guid-2"));
    mockGetCurrentUserProfile.mockImplementation(() => new Promise(() => {}));
    mockGetUserAuthorization.mockImplementation(() => new Promise(() => {}));
    rerender();

    // The old provider kept A's profile in state until B resolved, so A's
    // profile and A's feature list were briefly served under B's session.
    await waitFor(() => expect(result.current.isLoading).toBe(true));
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(extrasOf(result.current)).toEqual([]);
  });

  // A load is cancelled when the session it was started for is no longer the
  // current one. Each load is tagged with its own user, so a late result could
  // never be SERVED under the next user's session; what cancelling protects is
  // the next user's data, which the late result would otherwise replace,
  // leaving the app in its loading shell with nothing left to load.
  it.each([
    ["resolves", (late: Deferred) => late.resolve(profile("Ann"))],
    ["rejects", (late: Deferred) => late.reject(new Error("late failure"))],
  ])("keeps the current user's data when the previous user's load %s late", async (_label, settle) => {
    const late = deferred();
    mockGetCurrentUserProfile.mockImplementationOnce(() => late.promise);
    mockGetUserAuthorization.mockResolvedValueOnce({
      accessibleFeatures: ["feature-two"],
      isSuperAdmin: true,
      fixtureTools: [{ slug: "tool-a" }],
    });

    // User A's load is left hanging.
    const { result, rerender } = renderHook(() => useUser(), { wrapper });
    expect(result.current.isLoading).toBe(true);

    // User B signs in and loads.
    mockUseSession.mockReturnValue(sessionFor("u-2", "guid-2"));
    mockGetCurrentUserProfile.mockResolvedValueOnce(profile("Bob"));
    mockGetUserAuthorization.mockResolvedValueOnce({
      accessibleFeatures: ["feature-one"],
      isSuperAdmin: false,
      fixtureTools: [{ slug: "tool-b" }],
    });
    rerender();
    await waitFor(() => expect(result.current.userProfile).toEqual(profile("Bob")));

    // A's result arrives now. It must change nothing.
    await act(async () => {
      settle(late);
      await late.promise.catch(() => {});
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.userProfile).toEqual(profile("Bob"));
    expect(result.current.accessibleFeatures).toEqual(["feature-one"]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(extrasOf(result.current)).toEqual([{ slug: "tool-b" }]);
  });

  // The error is tagged with the user whose load failed, like the data. It is
  // that user's error: the next session, or no session, must not be told that
  // its own load failed.
  it.each([
    ["changes to another user", sessionFor("u-2", "guid-2"), true],
    ["goes away", { data: null, isPending: false }, false],
  ])("does not serve a failed load's error once the session %s", async (_label, nextSession, loadingNext) => {
    mockGetCurrentUserProfile.mockRejectedValueOnce(new Error("the first user's failure"));

    const { result, rerender } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.error?.message).toBe("the first user's failure"));

    // The next session's own load, if it has one, is left hanging.
    mockUseSession.mockReturnValue(nextSession);
    mockGetCurrentUserProfile.mockImplementation(() => new Promise(() => {}));
    mockGetUserAuthorization.mockImplementation(() => new Promise(() => {}));
    rerender();

    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(loadingNext);
    expect(result.current.userProfile).toBeNull();
    expect(result.current.accessibleFeatures).toEqual([]);
  });

  it("does not flash loading when the session refetches with data already held", async () => {
    const sessionData = { user: { id: "u-1", userGuid: "guid-1" } };
    mockUseSession.mockReturnValue({ data: sessionData, isPending: false });
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));

    const { result, rerender } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // A background session refetch flips isPending while keeping the session.
    mockUseSession.mockReturnValue({ data: sessionData, isPending: true });
    rerender();

    // isLoading is derived, so it must not turn the whole app back into a
    // loading shell for data that is already held and still current.
    expect(result.current.isLoading).toBe(false);
    expect(result.current.userProfile).toEqual(profile("Pat"));
  });

  it("clears a loaded profile when the session goes away", async () => {
    mockGetCurrentUserProfile.mockResolvedValue(profile("Pat"));
    mockGetUserAuthorization.mockResolvedValue({
      accessibleFeatures: ["feature-two"],
      isSuperAdmin: true,
      fixtureTools: [{ slug: "tool-a" }],
    });

    const { result, rerender } = renderHook(() => useUser(), { wrapper });
    await waitFor(() => expect(result.current.userProfile).toEqual(profile("Pat")));

    // Sign out: stale profile data must not linger in context.
    mockUseSession.mockReturnValue({ data: null, isPending: false });
    rerender();

    await waitFor(() => expect(result.current.userProfile).toBeNull());
    expect(result.current.isLoading).toBe(false);
    expect(result.current.accessibleFeatures).toEqual([]);
    expect(result.current.isSuperAdmin).toBe(false);
    expect(extrasOf(result.current)).toEqual([]);
  });
});
