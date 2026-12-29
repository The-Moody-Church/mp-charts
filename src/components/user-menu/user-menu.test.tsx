import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { CurrentUserProfile } from "@/lib/dto/user-profile";

/**
 * UserMenu: the shell's only sign-out control.
 *
 * What is pinned here is the sign-out SEQUENCE: the menu calls
 * `authClient.getSession()` (which re-issues the one-hour cookie cache) before
 * `handleSignOut`. Until the auth instance was shared per process
 * (`sharedInstance` in src/lib/auth.ts, 2026-09-29) that refresh was what let
 * the server action find the session, and so the `id_token_hint`, after an
 * idle hour. It is now a cheap backup rather than a requirement; the order is
 * still pinned so a refresh, if kept, can never race the action.
 *
 * `./actions` is mocked in full (it is covered by `actions.test.ts`), and so is
 * the auth client, the same way `sign-in.test.tsx` mocks it.
 */

const { mockHandleSignOut, mockGetSession } = vi.hoisted(() => ({
  mockHandleSignOut: vi.fn(),
  mockGetSession: vi.fn(),
}));

vi.mock("./actions", () => ({
  handleSignOut: mockHandleSignOut,
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { getSession: mockGetSession },
}));

import { UserMenu } from "./user-menu";

// Radix primitives need a few browser APIs jsdom does not implement. Without
// these, DropdownMenu throws on mount rather than failing an assertion.
function installJsdomPolyfills() {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
}

/**
 * Runs `run()` with Node's unhandled-rejection reporting diverted into an array
 * and returns what was collected. The click handler's promise is not awaited by
 * anything, so a rejection inside it surfaces only here.
 */
async function captureUnhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const captured: unknown[] = [];
  const priorListeners = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", (reason) => captured.push(reason));

  try {
    await run();
    // Node reports an unhandled rejection only after the microtask queue has
    // drained; yield the macrotask turns that takes before reading the result.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return captured;
  } finally {
    process.removeAllListeners("unhandledRejection");
    for (const listener of priorListeners) {
      process.on("unhandledRejection", listener as NodeJS.UnhandledRejectionListener);
    }
  }
}

/**
 * As `captureUnhandledRejections`, but keeps the promise each rejection was
 * reported for as well as its reason.
 */
async function captureUnhandledRejectionEvents(
  run: () => Promise<void>
): Promise<Array<{ reason: unknown; promise: Promise<unknown> }>> {
  const captured: Array<{ reason: unknown; promise: Promise<unknown> }> = [];
  const priorListeners = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", (reason, promise) => captured.push({ reason, promise }));

  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return captured;
  } finally {
    process.removeAllListeners("unhandledRejection");
    for (const listener of priorListeners) {
      process.on("unhandledRejection", listener as NodeJS.UnhandledRejectionListener);
    }
  }
}

const profile: CurrentUserProfile = {
  First_Name: "Samuel",
  Nickname: "Sam",
  Last_Name: "Ortiz",
  Email_Address: "sam@example.com",
  Image_GUID: null,
};

/** Renders the menu, opens it, and returns its menu scope. */
async function openMenu(onClose?: () => void, userProfile: CurrentUserProfile | null = profile) {
  render(
    <UserMenu userProfile={userProfile} onClose={onClose}>
      <button type="button">Open user menu</button>
    </UserMenu>
  );
  // Radix opens on pointerdown (primary button), not click.
  fireEvent.pointerDown(screen.getByRole("button", { name: /open user menu/i }), {
    button: 0,
    ctrlKey: false,
  });
  return within(await screen.findByRole("menu"));
}

describe("UserMenu", () => {
  let alertSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    installJsdomPolyfills();
    vi.clearAllMocks();
    mockHandleSignOut.mockResolvedValue(undefined);
    mockGetSession.mockResolvedValue({ data: null, error: null });
    // jsdom's alert only logs "not implemented"; stub it so it is assertable.
    alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens from the supplied trigger and offers Sign out", async () => {
    const menu = await openMenu();

    // The identity header: display name and email address.
    expect(menu.getByText("Sam Ortiz")).toBeInTheDocument();
    expect(menu.getByText("sam@example.com")).toBeInTheDocument();
    expect(menu.getByRole("menuitem", { name: /sign out/i })).toBeInTheDocument();
  });

  // Upstream MPNext f3cb739, adapted: the menu is the shell's only sign-out
  // control, so a missing profile (no dp_Users row, or MP down) must not take
  // Sign out away with it.
  it.each([
    ["null", () => openMenu(undefined, null)],
    ["missing", () => {
      render(
        <UserMenu>
          <button type="button">Open user menu</button>
        </UserMenu>
      );
      fireEvent.pointerDown(screen.getByRole("button", { name: /open user menu/i }), { button: 0, ctrlKey: false });
      return screen.findByRole("menu").then((m) => within(m));
    }],
  ] as const)("still opens and offers Sign out with a %s profile", async (_label, open) => {
    const menu = await open();

    expect(menu.getByText("Your profile couldn't be loaded")).toBeInTheDocument();
    fireEvent.click(menu.getByRole("menuitem", { name: /sign out/i }));
    await waitFor(() => expect(mockHandleSignOut).toHaveBeenCalledTimes(1));
  });

  it("does nothing merely by opening the menu", async () => {
    await openMenu();

    expect(mockGetSession).not.toHaveBeenCalled();
    expect(mockHandleSignOut).not.toHaveBeenCalled();
  });

  it("calls handleSignOut once, with no arguments, when Sign out is selected", async () => {
    const menu = await openMenu();

    fireEvent.click(menu.getByRole("menuitem", { name: /sign out/i }));

    await waitFor(() => expect(mockHandleSignOut).toHaveBeenCalledTimes(1));
    expect(mockHandleSignOut).toHaveBeenCalledWith();
  });

  it("refreshes the session cookie through the auth route BEFORE the server action", async () => {
    // A backup since the auth instance became shared (see the header), but
    // if it runs it must finish before the server action does.
    const order: string[] = [];
    const onClose = vi.fn(() => {
      order.push("onClose");
    });
    mockGetSession.mockImplementation(async () => {
      // Settle on a later macrotask: a caller that fired the refresh without
      // AWAITING it would then record handleSignOut first and fail this test.
      await new Promise((resolve) => setTimeout(resolve, 0));
      order.push("getSession");
      return { data: null, error: null };
    });
    mockHandleSignOut.mockImplementation(async () => {
      order.push("handleSignOut");
    });

    const menu = await openMenu(onClose);
    fireEvent.click(menu.getByRole("menuitem", { name: /sign out/i }));

    await waitFor(() => expect(mockHandleSignOut).toHaveBeenCalledTimes(1));
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["onClose", "getSession", "handleSignOut"]);
  });

  it("refreshes before the server action when no onClose is supplied", async () => {
    // The header mounts the menu without an onClose. The refresh must not
    // depend on one: same order, minus the close.
    const order: string[] = [];
    mockGetSession.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      order.push("getSession");
      return { data: null, error: null };
    });
    mockHandleSignOut.mockImplementation(async () => {
      order.push("handleSignOut");
    });

    const menu = await openMenu();
    fireEvent.click(menu.getByRole("menuitem", { name: /sign out/i }));

    await waitFor(() => expect(mockHandleSignOut).toHaveBeenCalledTimes(1));
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["getSession", "handleSignOut"]);
  });

  it("still signs out, silently, when the session refresh fails", async () => {
    mockGetSession.mockRejectedValue(new TypeError("Failed to fetch"));

    const escaped = await captureUnhandledRejections(async () => {
      const menu = await openMenu();
      fireEvent.click(menu.getByRole("menuitem", { name: /sign out/i }));

      await waitFor(() => expect(mockHandleSignOut).toHaveBeenCalledTimes(1));
    });

    expect(alertSpy).not.toHaveBeenCalled();
    // The refresh failure is swallowed, not left to escape the click handler.
    expect(escaped).toEqual([]);
  });

  it("still signs out when the refresh answers with an error instead of throwing", async () => {
    // better-auth's client reports HTTP failures in `error` rather than throwing.
    mockGetSession.mockResolvedValue({ data: null, error: { status: 500, message: "boom" } });

    const menu = await openMenu();
    fireEvent.click(menu.getByRole("menuitem", { name: /sign out/i }));

    await waitFor(() => expect(mockHandleSignOut).toHaveBeenCalledTimes(1));
    expect(alertSpy).not.toHaveBeenCalled();
  });

  // The server action rejects when it cannot finish (see actions.ts: a missing
  // or unusable URL setting, after the local session is already cleared). The
  // menu has no way to show that, so it must at least not hide it.
  it("does not swallow a failed sign-out", async () => {
    const failure = new Error("sign-out failed");
    mockHandleSignOut.mockRejectedValue(failure);

    const escaped = await captureUnhandledRejections(async () => {
      const menu = await openMenu();
      fireEvent.click(menu.getByRole("menuitem", { name: /sign out/i }));

      await waitFor(() => expect(mockHandleSignOut).toHaveBeenCalledTimes(1));
    });

    expect(escaped).toEqual([failure]);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("awaits the server action, so a failed sign-out rejects the click handler itself", async () => {
    const failure = new Error("sign-out failed");
    let actionPromise: Promise<void> | undefined;
    mockHandleSignOut.mockImplementation(() => {
      actionPromise = Promise.reject(failure);
      return actionPromise;
    });

    const events = await captureUnhandledRejectionEvents(async () => {
      const menu = await openMenu();
      fireEvent.click(menu.getByRole("menuitem", { name: /sign out/i }));

      await waitFor(() => expect(mockHandleSignOut).toHaveBeenCalledTimes(1));
    });

    // The failure belongs to the click handler's promise, because the handler
    // awaited the action. A handler that fired the action and returned would
    // resolve at once and leave the failure on a promise nobody holds.
    expect(events.map((event) => event.reason)).toEqual([failure]);
    expect(actionPromise).toBeInstanceOf(Promise);
    expect(events[0].promise).not.toBe(actionPromise);
  });

  describe("identity header fallbacks", () => {
    it("falls back to First_Name when Nickname is absent", async () => {
      const menu = await openMenu(undefined, { ...profile, Nickname: "" });

      expect(menu.getByText("Samuel Ortiz")).toBeInTheDocument();
    });

    it("renders without an email address", async () => {
      const menu = await openMenu(undefined, { ...profile, Email_Address: null });

      expect(menu.getByText("Sam Ortiz")).toBeInTheDocument();
      expect(menu.getByRole("menuitem", { name: /sign out/i })).toBeInTheDocument();
    });
  });
});
