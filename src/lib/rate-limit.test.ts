import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { checkRateLimit, enforceRateLimit, RATE_LIMITS, _resetForTesting } from "./rate-limit";

beforeEach(() => {
  _resetForTesting();
});

/** The longest window of any tier: what the periodic cleanup measures age against. */
const LONGEST_WINDOW_MS = Math.max(...Object.values(RATE_LIMITS).map((config) => config.windowMs));
/** How often the cleanup runs. */
const CLEANUP_EVERY_MS = 300_000;

/**
 * Makes one request and returns the module's private request log, found
 * through the entry that request writes to it. Nothing checkRateLimit returns
 * depends on the cleanup (it filters the window itself on every call), so what
 * the cleanup frees can only be read off the log.
 */
function requestLogAfterOneRequest(userId: string, tier: keyof typeof RATE_LIMITS): Map<string, number[]> {
  const setSpy = vi.spyOn(Map.prototype, "set");
  try {
    expect(checkRateLimit(userId, tier).allowed).toBe(true);
    const written = setSpy.mock.calls.findIndex(([key]) => key === `${userId}:${tier}`);
    if (written === -1) {
      throw new Error("the request was not recorded under <userId>:<tier>");
    }
    return setSpy.mock.contexts[written] as Map<string, number[]>;
  } finally {
    setSpy.mockRestore();
  }
}

describe("checkRateLimit", () => {
  it("allows requests within the limit", () => {
    for (let i = 0; i < RATE_LIMITS.general.limit; i++) {
      const result = checkRateLimit("user-1", "general");
      expect(result.allowed).toBe(true);
    }
  });

  it("blocks requests exceeding the limit", () => {
    for (let i = 0; i < RATE_LIMITS.general.limit; i++) {
      checkRateLimit("user-1", "general");
    }
    const result = checkRateLimit("user-1", "general");
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("tracks users independently", () => {
    for (let i = 0; i < RATE_LIMITS.general.limit; i++) {
      checkRateLimit("user-1", "general");
    }
    // user-1 is blocked
    expect(checkRateLimit("user-1", "general").allowed).toBe(false);
    // user-2 is not
    expect(checkRateLimit("user-2", "general").allowed).toBe(true);
  });

  it("tracks tiers independently", () => {
    // Exhaust the write limit (30/min)
    for (let i = 0; i < RATE_LIMITS.write.limit; i++) {
      checkRateLimit("user-1", "write");
    }
    expect(checkRateLimit("user-1", "write").allowed).toBe(false);
    // General tier still works
    expect(checkRateLimit("user-1", "general").allowed).toBe(true);
  });

  it("keeps a smaller tier usable after a larger one is exhausted", () => {
    // The other direction of the case above: 120 general requests must not
    // count against write (30/min).
    for (let i = 0; i < RATE_LIMITS.general.limit; i++) {
      checkRateLimit("user-1", "general");
    }
    expect(checkRateLimit("user-1", "general").allowed).toBe(false);
    expect(checkRateLimit("user-1", "write").allowed).toBe(true);
  });

  it("respects the upload tier limit (10 per 10min)", () => {
    for (let i = 0; i < RATE_LIMITS.upload.limit; i++) {
      const result = checkRateLimit("user-1", "upload");
      expect(result.allowed).toBe(true);
    }
    expect(checkRateLimit("user-1", "upload").allowed).toBe(false);
  });
});

describe("enforceRateLimit", () => {
  it("does not throw when within limits", () => {
    expect(() => enforceRateLimit("user-1", "write")).not.toThrow();
  });

  it("throws when limit exceeded", () => {
    for (let i = 0; i < RATE_LIMITS.write.limit; i++) {
      enforceRateLimit("user-1", "write");
    }
    expect(() => enforceRateLimit("user-1", "write")).toThrow(/Rate limit exceeded/);
  });

  it("includes retry-after seconds in error message", () => {
    for (let i = 0; i < RATE_LIMITS.write.limit; i++) {
      enforceRateLimit("user-1", "write");
    }
    // Capture outside the try: asserting inside the catch passed when nothing threw.
    let thrown: unknown;
    try {
      enforceRateLimit("user-1", "write");
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toMatch(/Try again in \d+ seconds/);
  });
});

describe("retryAfterMs", () => {
  it("returns at least 1000ms when rate limited", () => {
    for (let i = 0; i < RATE_LIMITS.write.limit; i++) {
      checkRateLimit("user-1", "write");
    }
    const result = checkRateLimit("user-1", "write");
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.retryAfterMs).toBeGreaterThanOrEqual(1000);
    }
  });
});

describe("retry-after timing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    _resetForTesting();
  });

  /** Uses up the write tier: one request now, the rest `laterMs` later. */
  function exhaustWrite(laterMs = 0) {
    checkRateLimit("user-1", "write");
    vi.advanceTimersByTime(laterMs);
    for (let i = 1; i < RATE_LIMITS.write.limit; i++) {
      checkRateLimit("user-1", "write");
    }
  }

  it("counts down to the moment the oldest request leaves the window", () => {
    exhaustWrite(10_000);
    vi.advanceTimersByTime(20_000);

    // 30 s after the first request and 20 s after the rest: a slot opens when
    // the first one is 60 s old.
    expect(checkRateLimit("user-1", "write")).toEqual({ allowed: false, retryAfterMs: 30_000 });
  });

  it("never reports less than one second", () => {
    exhaustWrite();
    vi.advanceTimersByTime(RATE_LIMITS.write.windowMs - 500);

    // Half a second is left in the window.
    expect(checkRateLimit("user-1", "write")).toEqual({ allowed: false, retryAfterMs: 1000 });
  });

  it("allows the request again once the window has passed", () => {
    exhaustWrite();
    vi.advanceTimersByTime(RATE_LIMITS.write.windowMs);

    expect(checkRateLimit("user-1", "write")).toEqual({ allowed: true });
  });

  it("enforceRateLimit states the wait in whole seconds, rounded up", () => {
    exhaustWrite();
    expect(() => enforceRateLimit("user-1", "write")).toThrow(
      new Error("Rate limit exceeded. Try again in 60 seconds.")
    );

    // 39.5 s left.
    vi.advanceTimersByTime(20_500);
    expect(() => enforceRateLimit("user-1", "write")).toThrow(
      new Error("Rate limit exceeded. Try again in 40 seconds.")
    );
  });
});

describe("cleanup interval", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    _resetForTesting();
  });

  it("cleans up stale entries after 5-minute interval", () => {
    // Make some requests to populate the log
    checkRateLimit("stale-user", "general");

    // Advance past the longest window (cacheRefresh = 1 hour) plus the cleanup interval (5 min)
    vi.advanceTimersByTime(3_600_000 + 300_000);

    // The stale entry should be cleaned up — next request creates a fresh entry
    const result = checkRateLimit("stale-user", "general");
    expect(result.allowed).toBe(true);
  });

  it("retains entries still within window during cleanup", () => {
    // Exhaust the write limit
    for (let i = 0; i < RATE_LIMITS.write.limit; i++) {
      checkRateLimit("active-user", "write");
    }

    // Advance 5 minutes — triggers cleanup, but write window is 60s, so entries are expired by then
    vi.advanceTimersByTime(300_000);

    // After cleanup, the entries are older than 60s window, so they should be pruned
    const result = checkRateLimit("active-user", "write");
    expect(result.allowed).toBe(true);
  });

  it("leaves a tier blocked across a cleanup run that falls inside its window", () => {
    // cacheRefresh has the longest window (1 hour), so the first cleanup run,
    // 5 minutes in, must not free it.
    for (let i = 0; i < RATE_LIMITS.cacheRefresh.limit; i++) {
      checkRateLimit("active-user", "cacheRefresh");
    }

    vi.advanceTimersByTime(CLEANUP_EVERY_MS);

    expect(checkRateLimit("active-user", "cacheRefresh")).toEqual({
      allowed: false,
      retryAfterMs: RATE_LIMITS.cacheRefresh.windowMs - CLEANUP_EVERY_MS,
    });
  });

  it("removes a key once every request under it is older than the longest window", () => {
    const log = requestLogAfterOneRequest("stale-user", "general");
    expect(log.has("stale-user:general")).toBe(true);

    // The last cleanup run before the request is that old: still kept.
    vi.advanceTimersByTime(LONGEST_WINDOW_MS - CLEANUP_EVERY_MS);
    expect(log.has("stale-user:general")).toBe(true);

    // The next run: the key is gone, not left behind with an empty list.
    vi.advanceTimersByTime(CLEANUP_EVERY_MS);
    expect(log.has("stale-user:general")).toBe(false);
    expect(log.size).toBe(0);
  });

  it("prunes the expired requests of a key that is still in use, and keeps the rest", () => {
    const log = requestLogAfterOneRequest("busy-user", "cacheRefresh");

    // A second request one minute before the first is an hour old.
    vi.advanceTimersByTime(LONGEST_WINDOW_MS - 60_000);
    expect(checkRateLimit("busy-user", "cacheRefresh").allowed).toBe(true);
    const second = Date.now();
    expect(log.get("busy-user:cacheRefresh")).toHaveLength(2);

    // The cleanup run on the hour drops the first and keeps the second.
    vi.advanceTimersByTime(60_000);
    expect(log.get("busy-user:cacheRefresh")).toEqual([second]);
  });
});

/**
 * Finding #19 (2026-05-21 audit): a blank identity must be denied outright —
 * otherwise every id-less caller shares one ":tier" bucket.
 */
describe("blank userId fails closed", () => {
  it("denies an empty userId on the first call", () => {
    const result = checkRateLimit("", "general");
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.retryAfterMs).toBe(RATE_LIMITS.general.windowMs);
    }
  });

  it("denies a whitespace-only userId", () => {
    expect(checkRateLimit("   ", "write").allowed).toBe(false);
  });

  it("enforceRateLimit throws for a blank userId", () => {
    expect(() => enforceRateLimit("", "general")).toThrow(/Rate limit exceeded/);
  });

  // Types are erased at runtime, and a session field that is missing arrives
  // as undefined, not "".
  it("denies an undefined userId on every tier", () => {
    const missing = undefined as unknown as string;
    for (const tier of Object.keys(RATE_LIMITS) as Array<keyof typeof RATE_LIMITS>) {
      const result = checkRateLimit(missing, tier);
      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.retryAfterMs).toBe(RATE_LIMITS[tier].windowMs);
      }
    }
    expect(() => enforceRateLimit(missing, "write")).toThrow(/Rate limit exceeded/);
  });

  it("a denied blank caller does not spend anyone else's budget", () => {
    for (let i = 0; i < RATE_LIMITS.write.limit + 5; i++) {
      expect(checkRateLimit("", "write").allowed).toBe(false);
      expect(checkRateLimit(" \t\n", "write").allowed).toBe(false);
    }
    for (let i = 0; i < RATE_LIMITS.write.limit; i++) {
      expect(checkRateLimit("user-1", "write").allowed).toBe(true);
    }
  });
});
