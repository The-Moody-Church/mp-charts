import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { UserService } from "@/services/userService";

// How long a cached profile is served. The profile carries the user's MP User
// Group IDs, and every requireFeatureAccess() decision is made from them, so
// this is how long a group that was REMOVED in MP keeps working here. It is
// two minutes in every app that shares this stack, as code, not as a setting.
// (userService.test.ts covers the cache itself; it never moves the clock.)

const mockGetTableRecords = vi.fn();

vi.mock("@/lib/providers/ministry-platform", () => {
  return {
    MPHelper: class MockMPHelper {
      getTableRecords = mockGetTableRecords;
    },
  };
});

const GUID = "12345678-1234-1234-1234-123456789abc";
const OTHER_GUID = "87654321-4321-4321-4321-cba987654321";
const TWO_MINUTES = 2 * 60 * 1000;

const userRow = { User_ID: 42, User_GUID: GUID, First_Name: "Sam", Last_Name: "Example" };
const otherUserRow = { User_ID: 43, User_GUID: OTHER_GUID, First_Name: "Alex", Last_Name: "Example" };
const groupRow = (id: number) => ({ User_Group_ID: id, User_Group_Name: `Group ${id}` });

/** One profile read costs two MP calls: the dp_Users row, then its groups. */
function mpAnswers(...groupIds: number[]) {
  mockGetTableRecords.mockResolvedValueOnce([userRow]).mockResolvedValueOnce(groupIds.map(groupRow));
}

describe("UserService profile cache lifetime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTableRecords.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00.000Z"));
    // Reset the private singleton between cases, the way userService.test.ts
    // does: `instance` is private, so the cast is the only way to reach it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (UserService as any).instance = undefined;
    UserService.flushProfileCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("serves the cached profile until just under two minutes, without asking MP again", async () => {
    mpAnswers(44, 45);
    const service = await UserService.getInstance();

    const first = await service.getUserProfile(GUID);
    expect(first?.userGroupIds).toEqual([44, 45]);
    expect(mockGetTableRecords).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(TWO_MINUTES - 1);
    const second = await service.getUserProfile(GUID);
    expect(second).toBe(first);
    expect(mockGetTableRecords).toHaveBeenCalledTimes(2);
  });

  it("asks MP again at two minutes, so a removed group stops working then", async () => {
    mpAnswers(44, 45);
    const service = await UserService.getInstance();
    expect((await service.getUserProfile(GUID))?.userGroupIds).toEqual([44, 45]);

    // Group 44 is removed in MP while the profile is cached.
    mpAnswers(45);
    vi.advanceTimersByTime(TWO_MINUTES);

    const refreshed = await service.getUserProfile(GUID);
    expect(refreshed?.userGroupIds).toEqual([45]);
    expect(mockGetTableRecords).toHaveBeenCalledTimes(4);
  });

  it("does not slide: reads inside the window do not extend it", async () => {
    mpAnswers(44);
    const service = await UserService.getInstance();
    await service.getUserProfile(GUID);

    vi.advanceTimersByTime(TWO_MINUTES - 1000);
    await service.getUserProfile(GUID);
    expect(mockGetTableRecords).toHaveBeenCalledTimes(2);

    mpAnswers();
    vi.advanceTimersByTime(1000);
    const refreshed = await service.getUserProfile(GUID);
    expect(refreshed?.userGroupIds).toEqual([]);
    expect(mockGetTableRecords).toHaveBeenCalledTimes(4);
  });

  // The cache is keyed by the user. One slot for everybody would serve the
  // second user the first user's profile, and with it the first user's groups.
  it("keeps one entry per user: a second user inside the window gets their own profile", async () => {
    const service = await UserService.getInstance();

    mpAnswers(44, 45);
    const first = await service.getUserProfile(GUID);

    mockGetTableRecords.mockResolvedValueOnce([otherUserRow]).mockResolvedValueOnce([groupRow(46)]);
    vi.advanceTimersByTime(1000);
    const second = await service.getUserProfile(OTHER_GUID);

    expect(second?.User_GUID).toBe(OTHER_GUID);
    expect(second?.userGroupIds).toEqual([46]);
    // MP was asked once per user: two calls each.
    expect(mockGetTableRecords).toHaveBeenCalledTimes(4);
    expect(mockGetTableRecords.mock.calls[2][0].filter).toBe(`User_GUID = '${OTHER_GUID}'`);

    // Both are now cached, each under its own key.
    expect(await service.getUserProfile(GUID)).toBe(first);
    expect(await service.getUserProfile(OTHER_GUID)).toBe(second);
    expect(mockGetTableRecords).toHaveBeenCalledTimes(4);
  });
});

// "As code, not as a setting" is a property of the source, so it is read here.
// A lifetime taken from the environment, or from one of the per-app files,
// would pass every case above for as long as the setting happened to be unset
// or two minutes, and would let one deployment keep a removed group working
// for longer than another.
describe("UserService profile cache lifetime is not configurable", () => {
  const source = readFileSync(resolve(__dirname, "userService.ts"), "utf-8");

  it("declares the lifetime as the literal two minutes", () => {
    expect(source).toContain("private static CACHE_TTL = 2 * 60 * 1000;");
    expect(source.match(/CACHE_TTL\s*=/g)).toHaveLength(1);
  });

  it("reads no environment variable", () => {
    expect(source).not.toMatch(/process\s*\.\s*env|process\s*\[|import\.meta\.env/);
  });

  it("imports neither per-app file", () => {
    expect(source).not.toMatch(/app\.(config|server)/);
  });
});
