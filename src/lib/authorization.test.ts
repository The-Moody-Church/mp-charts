import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// This file is the same bytes in every app that shares this stack, so it names
// no app's features. It runs the real src/lib/authorization.ts against the
// FIXTURE registry mocked in below; each app's own registry is pinned in its
// src/app.server.test.ts.

const { mockExistsSync, mockReadFileSync, mockWriteFileSync, mockMkdirSync } = vi.hoisted(() => ({
  mockExistsSync: vi.fn(),
  mockReadFileSync: vi.fn(),
  mockWriteFileSync: vi.fn(),
  mockMkdirSync: vi.fn(),
}));

vi.mock("node:fs", () => {
  const exports = {
    existsSync: mockExistsSync,
    readFileSync: mockReadFileSync,
    writeFileSync: mockWriteFileSync,
    mkdirSync: mockMkdirSync,
  };
  return { ...exports, default: exports };
});
vi.mock("fs", () => {
  const exports = {
    existsSync: mockExistsSync,
    readFileSync: mockReadFileSync,
    writeFileSync: mockWriteFileSync,
    mkdirSync: mockMkdirSync,
  };
  return { ...exports, default: exports };
});

const { mockRequireSession, mockGetUserGuid, mockGetUserProfile, mockGetDynamicFeatures, mockRedirect } = vi.hoisted(
  () => ({
    mockRequireSession: vi.fn(),
    mockGetUserGuid: vi.fn(),
    mockGetUserProfile: vi.fn(),
    mockGetDynamicFeatures: vi.fn(),
    mockRedirect: vi.fn(),
  }),
);

// The fixture registry: four declared features, in this order. Dynamic
// features come from mockGetDynamicFeatures, [] unless a test says otherwise.
//
// "gamma" is declared the way no app may declare a feature: with a group list
// and a key of its own. The type each app's registry must satisfy refuses
// both, but a type is not what stands between a declaration and a grant at
// run time. Only a label and a description may be read from a declaration, so
// every test below that expects gamma to grant nothing is also a test of that.
vi.mock("@/app.server", () => ({
  FEATURES: {
    alpha: { label: "Alpha Feature", description: "Fixture: the alpha feature" },
    beta: { label: "Beta Feature", description: "Fixture: the beta feature" },
    gamma: {
      label: "Gamma Feature",
      description: "Fixture: the gamma feature",
      allowedGroupIds: [44],
      undeclared: "a key no declaration has",
    },
    lookup: { label: "Lookup Feature", description: "Fixture: the lookup feature" },
  },
  getDynamicFeatures: mockGetDynamicFeatures,
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireSession: mockRequireSession,
  getUserGuid: mockGetUserGuid,
  getMpUserId: vi.fn(),
  getMpContactId: vi.fn(),
}));

vi.mock("@/services/userService", () => ({
  UserService: {
    getInstance: vi.fn().mockResolvedValue({
      getUserProfile: mockGetUserProfile,
    }),
  },
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

import {
  getAdminGroupIds,
  isSuperAdmin,
  loadFeatureAccess,
  saveFeatureAccess,
  hasFeatureAccess,
  getAccessibleFeatures,
  requireFeatureAccess,
  requireFeaturePageAccess,
} from "./authorization";
import type { Feature } from "./authorization";
// The mocked module: this is the fixture registry object itself.
import { FEATURES as FIXTURE_REGISTRY } from "@/app.server";

// The fixture's names are in no app's `Feature` union, so each is cast once here.
const feature = (name: string) => name as Feature;
const ALPHA = feature("alpha");
const BETA = feature("beta");
const GAMMA = feature("gamma");
const LOOKUP = feature("lookup");
const TOOL_ONE = feature("tool:one");
const TOOL_TWO = feature("kit:two");

const FIXTURE_KEYS = ["alpha", "beta", "gamma", "lookup"];
const dynamicOne = { key: "tool:one", label: "Tool One", description: "Fixture: a dynamic tool" };
const dynamicTwo = { key: "kit:two", label: "Kit Two", description: "Fixture: a dynamic kit" };

const ORIGINAL_ENV = process.env;

const noFile = () => mockExistsSync.mockReturnValue(false);
const fileWith = (content: unknown) => {
  mockExistsSync.mockReturnValue(true);
  mockReadFileSync.mockReturnValue(typeof content === "string" ? content : JSON.stringify(content));
};

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks keeps implementations: reset the ones tests replace, so a
  // standing return value or throw cannot leak into the next test.
  mockExistsSync.mockReset();
  mockReadFileSync.mockReset();
  mockGetDynamicFeatures.mockReset();
  mockGetDynamicFeatures.mockReturnValue([]);
  // next/navigation's redirect() throws a control-flow error; mimic that so a
  // test can tell "redirected" from "returned".
  mockRedirect.mockReset();
  mockRedirect.mockImplementation((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  });
  process.env = { ...ORIGINAL_ENV };
});

afterEach(() => {
  process.env = ORIGINAL_ENV;
});

describe("getAdminGroupIds", () => {
  it("parses comma-separated IDs from env", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29,42,53";
    expect(getAdminGroupIds()).toEqual([29, 42, 53]);
  });

  it("handles a single ID", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    expect(getAdminGroupIds()).toEqual([29]);
  });

  it("returns an empty array when the env var is unset or empty", () => {
    delete process.env.ADMIN_USER_GROUP_IDS;
    expect(getAdminGroupIds()).toEqual([]);
    process.env.ADMIN_USER_GROUP_IDS = "";
    expect(getAdminGroupIds()).toEqual([]);
  });

  it("filters out non-numeric values", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29,abc,42";
    expect(getAdminGroupIds()).toEqual([29, 42]);
  });

  it("handles whitespace", () => {
    process.env.ADMIN_USER_GROUP_IDS = " 29 , 42 ";
    expect(getAdminGroupIds()).toEqual([29, 42]);
    process.env.ADMIN_USER_GROUP_IDS = "29, 32, 45";
    expect(getAdminGroupIds()).toEqual([29, 32, 45]);
  });

  it("filters out zero and negative numbers", () => {
    process.env.ADMIN_USER_GROUP_IDS = "0,-1,29";
    expect(getAdminGroupIds()).toEqual([29]);
  });

  it("filters out non-positive and non-finite values together", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29, abc, -1, 0, 32";
    expect(getAdminGroupIds()).toEqual([29, 32]);
  });
});

describe("isSuperAdmin", () => {
  it("returns true when the user is in any configured admin group", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29,42";
    expect(isSuperAdmin([29, 100])).toBe(true);
    expect(isSuperAdmin([100, 29])).toBe(true);
    expect(isSuperAdmin([42])).toBe(true);
  });

  it("returns false when the user has no admin group", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29,42";
    expect(isSuperAdmin([100, 200])).toBe(false);
    expect(isSuperAdmin([44, 45])).toBe(false);
  });

  it("returns false when no admin groups are configured", () => {
    delete process.env.ADMIN_USER_GROUP_IDS;
    expect(isSuperAdmin([29])).toBe(false);
    expect(isSuperAdmin([29, 44, 45])).toBe(false);
  });

  it("returns false for a user with no groups", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    expect(isSuperAdmin([])).toBe(false);
  });
});

describe("loadFeatureAccess", () => {
  it("returns the built-in defaults when the file does not exist", () => {
    noFile();
    const config = loadFeatureAccess();
    // Exactly the declared features, in the registry's order, each granted to nobody.
    expect(Object.keys(config)).toEqual(FIXTURE_KEYS);
    for (const key of FIXTURE_KEYS) expect(config[key].allowedGroupIds).toEqual([]);
    expect(config.alpha).toEqual({
      label: "Alpha Feature",
      description: "Fixture: the alpha feature",
      allowedGroupIds: [],
    });
    expect(config).not.toHaveProperty("admin");
    expect(mockReadFileSync).not.toHaveBeenCalled();
  });

  it("returns the defaults when the file is empty", () => {
    fileWith("");
    const config = loadFeatureAccess();
    expect(Object.keys(config)).toEqual(FIXTURE_KEYS);
    expect(config.alpha.allowedGroupIds).toEqual([]);
  });

  it("loads the config from the file when it exists", () => {
    fileWith({ alpha: { label: "Alpha Feature", description: "from the file", allowedGroupIds: [29, 45] } });
    expect(loadFeatureAccess().alpha.allowedGroupIds).toEqual([29, 45]);
  });

  it("merges with the defaults for features the file does not mention", () => {
    fileWith({ alpha: { label: "Alpha", description: "desc", allowedGroupIds: [29] } });

    const config = loadFeatureAccess();
    expect(config.alpha.allowedGroupIds).toEqual([29]);
    expect(config).toHaveProperty("lookup");
    expect(config.lookup).toEqual({
      label: "Lookup Feature",
      description: "Fixture: the lookup feature",
      allowedGroupIds: [],
    });
    expect(Object.keys(config)).toEqual(FIXTURE_KEYS);
  });

  it("merges saved config over the defaults, only for known keys", () => {
    fileWith({
      alpha: { label: "Alpha Feature", description: "x", allowedGroupIds: [44] },
      beta: { label: "Beta Feature", description: "y", allowedGroupIds: [45] },
      "stale-feature": { label: "Stale", description: "", allowedGroupIds: [99] },
    });
    const config = loadFeatureAccess();
    expect(config.alpha.allowedGroupIds).toEqual([44]);
    expect(config.beta.allowedGroupIds).toEqual([45]);
    expect(config["stale-feature"]).toBeUndefined();
  });

  it("reads only the label and description of a declaration: a declaration cannot grant", () => {
    // The fixture declares gamma with `allowedGroupIds: [44]` and an extra key.
    process.env.ADMIN_USER_GROUP_IDS = "29";
    const plain = { label: "Gamma Feature", description: "Fixture: the gamma feature", allowedGroupIds: [] };

    for (const arrange of [
      () => noFile(),
      () => fileWith(""),
      () => fileWith({ alpha: { label: "A", description: "a", allowedGroupIds: [44] } }),
      () => fileWith({ gamma: { label: "Gamma Feature", description: "Fixture: the gamma feature" } }),
    ]) {
      arrange();
      const gamma = loadFeatureAccess().gamma;
      expect(gamma).toEqual(plain);
      expect(Object.keys(gamma).sort()).toEqual(["allowedGroupIds", "description", "label"]);
      expect(hasFeatureAccess([44], GAMMA)).toBe(false);
      expect(getAccessibleFeatures([44])).not.toContain(GAMMA);
    }

    // What the file grants replaces the default; it is not added to a declared list.
    fileWith({ gamma: { allowedGroupIds: [46] } });
    expect(loadFeatureAccess().gamma).toEqual({ ...plain, allowedGroupIds: [46] });
    expect(hasFeatureAccess([46], GAMMA)).toBe(true);
    expect(hasFeatureAccess([44], GAMMA)).toBe(false);
  });

  it("never lets the file grant the reserved admin feature", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    fileWith({ admin: { label: "Admin", description: "", allowedGroupIds: [44] } });

    expect(loadFeatureAccess()).not.toHaveProperty("admin");
    expect(hasFeatureAccess([44], "admin")).toBe(false);
    expect(getAccessibleFeatures([44])).toEqual([]);
  });
});

describe("dynamic features", () => {
  it("adds each dynamic feature to loadFeatureAccess, after the declared ones", () => {
    noFile();
    mockGetDynamicFeatures.mockReturnValue([dynamicOne, dynamicTwo]);

    const config = loadFeatureAccess();
    expect(Object.keys(config)).toEqual([...FIXTURE_KEYS, "tool:one", "kit:two"]);
    expect(config["tool:one"]).toBeDefined();
    expect(config["tool:one"]).toEqual({
      label: "Tool One",
      description: "Fixture: a dynamic tool",
      allowedGroupIds: [],
    });
    expect(config["kit:two"].label).toBe("Kit Two");
  });

  it("keeps what the file says about a dynamic feature", () => {
    fileWith({
      alpha: { label: "Alpha Feature", description: "x", allowedGroupIds: [29, 45] },
      "tool:one": { label: "Custom Label", description: "Custom desc", allowedGroupIds: [10] },
    });
    mockGetDynamicFeatures.mockReturnValue([dynamicOne]);

    const config = loadFeatureAccess();
    expect(config["tool:one"].label).toBe("Custom Label");
    expect(config["tool:one"].allowedGroupIds).toEqual([10]);
  });

  it("lists dynamic features for a super-admin, after admin", () => {
    process.env.ADMIN_USER_GROUP_IDS = "99";
    fileWith({ alpha: { label: "Alpha Feature", description: "x", allowedGroupIds: [29, 45] } });
    mockGetDynamicFeatures.mockReturnValue([dynamicOne, dynamicTwo]);

    const features = getAccessibleFeatures([99]);
    expect(features).toContain(TOOL_ONE);
    expect(features).toContain(TOOL_TWO);
    expect(features).toEqual([...FIXTURE_KEYS, "admin", "tool:one", "kit:two"]);
  });

  it("checks a dynamic feature's access through its allowedGroupIds", () => {
    process.env.ADMIN_USER_GROUP_IDS = "99";
    fileWith({
      alpha: { label: "Alpha Feature", description: "x", allowedGroupIds: [29, 45] },
      "tool:one": { label: "Tool One", description: "Test", allowedGroupIds: [77] },
    });
    mockGetDynamicFeatures.mockReturnValue([dynamicOne]);

    expect(hasFeatureAccess([77], TOOL_ONE)).toBe(true);
    expect(hasFeatureAccess([88], TOOL_ONE)).toBe(false);
    expect(getAccessibleFeatures([77])).toEqual(["tool:one"]);
  });

  it("does not include saved keys of a dynamic feature that no longer exists", () => {
    fileWith({
      alpha: { label: "Alpha Feature", description: "x", allowedGroupIds: [29, 45] },
      "tool:deleted": { label: "Old Tool", description: "No longer enabled", allowedGroupIds: [10] },
    });
    mockGetDynamicFeatures.mockReturnValue([]);

    expect(loadFeatureAccess()["tool:deleted"]).toBeUndefined();
    expect(hasFeatureAccess([10], feature("tool:deleted"))).toBe(false);
  });

  it("reads only the key, label and description of a dynamic feature: the hook cannot grant", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    noFile();
    mockGetDynamicFeatures.mockReturnValue([{ ...dynamicOne, allowedGroupIds: [44], undeclared: "a key no entry has" }]);

    const entry = loadFeatureAccess()["tool:one"];
    expect(entry).toEqual({ label: "Tool One", description: "Fixture: a dynamic tool", allowedGroupIds: [] });
    expect(Object.keys(entry).sort()).toEqual(["allowedGroupIds", "description", "label"]);
    expect(hasFeatureAccess([44], TOOL_ONE)).toBe(false);
    expect(getAccessibleFeatures([44])).toEqual([]);
  });

  it("builds a dynamic feature's entry afresh on every call", () => {
    noFile();
    mockGetDynamicFeatures.mockReturnValue([dynamicOne]);

    const first = loadFeatureAccess();
    first["tool:one"].allowedGroupIds.push(77);
    first["tool:one"].label = "mutated";

    const second = loadFeatureAccess();
    expect(second["tool:one"]).not.toBe(first["tool:one"]);
    expect(second["tool:one"].allowedGroupIds).toEqual([]);
    expect(second["tool:one"].label).toBe("Tool One");
    // The hook's own objects are not handed out either.
    expect(dynamicOne).toEqual({ key: "tool:one", label: "Tool One", description: "Fixture: a dynamic tool" });
  });
});

describe("loadFeatureAccess — malformed config is not trusted", () => {
  // The config file is operator-editable and lives on a named Docker volume, so
  // a bad value survives restart AND redeploy. hasFeatureAccess() calls
  // .includes() on allowedGroupIds: a non-array threw out of every
  // authorization check for every non-super-admin user, and a string failed
  // OPEN by substring match.
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.ADMIN_USER_GROUP_IDS = "29";
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  const loggedText = () => errorSpy.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");

  it("ignores an entry whose allowedGroupIds is not an array", () => {
    fileWith({ alpha: { label: "A", description: "a", allowedGroupIds: 5 } });

    const config = loadFeatureAccess();
    expect(Array.isArray(config.alpha.allowedGroupIds)).toBe(true);
    // Falls back to the built-in default, which grants nothing.
    expect(config.alpha.allowedGroupIds).toEqual([]);
    expect(config.alpha.label).toBe("Alpha Feature");
    expect(() => hasFeatureAccess([5], ALPHA)).not.toThrow();
    expect(hasFeatureAccess([5], ALPHA)).toBe(false);
  });

  it("a string instead of an array grants nothing (\"44\" must not admit group 4 or 44)", () => {
    // The fail-open case: "44".includes(4) and "44".includes(44) are both true,
    // because String.prototype.includes coerces its argument.
    fileWith({
      alpha: { label: "A", description: "a", allowedGroupIds: "44" },
      beta: { label: "B", description: "b", allowedGroupIds: "44,45" },
      gamma: { label: "G", description: "g", allowedGroupIds: "46" },
    });

    const config = loadFeatureAccess();
    expect(config.alpha.allowedGroupIds).toEqual([]);
    expect(config.beta.allowedGroupIds).toEqual([]);
    for (const groupId of [4, 44, 45, 5, 46, 6]) {
      expect(hasFeatureAccess([groupId], ALPHA)).toBe(false);
      expect(hasFeatureAccess([groupId], BETA)).toBe(false);
      expect(hasFeatureAccess([groupId], GAMMA)).toBe(false);
      expect(getAccessibleFeatures([groupId])).toEqual([]);
    }
    expect(getAccessibleFeatures([4, 44, 45])).toEqual([]);
  });

  // The bad entry comes FIRST here, which is what pins the two per-entry
  // `continue` guards. Without them the bad entry throws a TypeError inside the
  // try: the result still fails closed, but the loop stops there, so every entry
  // listed AFTER it silently loses its grant, and a log line blames the whole
  // file. Most cases need the Array.isArray guard; the null entry needs the
  // object guard (`null.allowedGroupIds` throws; a string, number or array
  // entry does not, and is caught by the Array.isArray guard instead).
  it.each([
    ["a string allowedGroupIds", '{"label":"A","description":"a","allowedGroupIds":"44"}'],
    ["a numeric allowedGroupIds", '{"label":"A","description":"a","allowedGroupIds":44}'],
    ["a null allowedGroupIds", '{"allowedGroupIds":null}'],
    ["an array-like object allowedGroupIds", '{"allowedGroupIds":{"0":45,"length":1}}'],
    ["a true allowedGroupIds", '{"allowedGroupIds":true}'],
    ["no allowedGroupIds", '{"label":"A","description":"a"}'],
    ["a null entry", "null"],
  ])("skips a bad entry (%s) and keeps the entries listed after it, without logging", (_label, badEntry) => {
    fileWith(
      `{"alpha":${badEntry},` +
        '"beta":{"label":"B","description":"b","allowedGroupIds":[45]},' +
        '"lookup":{"allowedGroupIds":[44,46]}}',
    );

    const config = loadFeatureAccess();
    // The bad entry keeps the built-in default, which grants nothing...
    expect(config.alpha.allowedGroupIds).toEqual([]);
    expect(config.alpha.label).toBe("Alpha Feature");
    // ...and the entries after it keep their grants.
    expect(config.beta.allowedGroupIds).toEqual([45]);
    expect(config.lookup.allowedGroupIds).toEqual([44, 46]);

    expect(hasFeatureAccess([45], BETA)).toBe(true);
    expect(getAccessibleFeatures([44])).toEqual(["lookup"]);
    expect(getAccessibleFeatures([45])).toEqual(["beta"]);
    for (const groupId of [4, 44, 45]) {
      expect(hasFeatureAccess([groupId], ALPHA)).toBe(false);
    }
    // A skipped entry is not a fault of the file: the "could not be used;
    // falling back to the built-in defaults" line would be false here.
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("keeps the valid entries of a file that also holds a bad one", () => {
    fileWith({
      alpha: { label: "A", description: "a", allowedGroupIds: [44] },
      beta: { label: "B", description: "b", allowedGroupIds: "45" },
    });

    expect(hasFeatureAccess([44], ALPHA)).toBe(true);
    expect(hasFeatureAccess([45], BETA)).toBe(false);
    expect(getAccessibleFeatures([44, 45])).toEqual(["alpha"]);
  });

  it("drops non-positive-integer members from allowedGroupIds", () => {
    fileWith({
      alpha: { label: "A", description: "a", allowedGroupIds: [3, "7", -1, 0, 1.5, null, 9] },
    });

    expect(loadFeatureAccess().alpha.allowedGroupIds).toEqual([3, 9]);
    // ["7"].includes(7) is false either way; the point is the list handed to
    // callers holds only positive integers.
    expect(hasFeatureAccess([7], ALPHA)).toBe(false);
    expect(hasFeatureAccess([9], ALPHA)).toBe(true);
  });

  it("skips entries that are not objects, or have no allowedGroupIds, without throwing", () => {
    fileWith({
      alpha: {},
      beta: null,
      gamma: "46",
      lookup: [44],
    });

    const config = loadFeatureAccess();
    for (const key of FIXTURE_KEYS) {
      expect(config[key].allowedGroupIds).toEqual([]);
      expect(typeof config[key].label).toBe("string");
    }
    expect(() => getAccessibleFeatures([44, 45, 46])).not.toThrow();
    expect(getAccessibleFeatures([44, 45, 46])).toEqual([]);
  });

  it("skips entries that are not objects and keeps the valid ones", () => {
    fileWith({
      alpha: 5,
      beta: null,
      lookup: { label: "Lookup Feature", description: "", allowedGroupIds: [44] },
    });

    const config = loadFeatureAccess();
    expect(config.alpha).toEqual({
      label: "Alpha Feature",
      description: "Fixture: the alpha feature",
      allowedGroupIds: [],
    });
    expect(config.beta.allowedGroupIds).toEqual([]);
    expect(config.lookup.allowedGroupIds).toEqual([44]);
    expect(() => getAccessibleFeatures([44])).not.toThrow();
    expect(getAccessibleFeatures([44])).toEqual(["lookup"]);
  });

  it("an entry of {} (no allowedGroupIds) does not throw and grants nothing", () => {
    fileWith({ alpha: {} });

    expect(() => hasFeatureAccess([44], ALPHA)).not.toThrow();
    expect(hasFeatureAccess([44], ALPHA)).toBe(false);
    expect(loadFeatureAccess().alpha.allowedGroupIds).toEqual([]);
  });

  it("falls back to defaults instead of throwing on malformed JSON", () => {
    fileWith('{ "alpha": { "allowedGroupIds": [44] }, not valid json');

    expect(() => loadFeatureAccess()).not.toThrow();
    const config = loadFeatureAccess();
    expect(Object.keys(config)).toEqual(FIXTURE_KEYS);
    expect(config.alpha).toBeDefined();
    expect(config.alpha.allowedGroupIds).toEqual([]);
    // Fails closed, not open: nobody below super-admin gets anything...
    expect(hasFeatureAccess([44], ALPHA)).toBe(false);
    // ...and a super-admin, who never reads the file, is unaffected.
    expect(hasFeatureAccess([29], ALPHA)).toBe(true);
  });

  it("malformed JSON: non-super-admins get nothing, super-admins keep everything", async () => {
    fileWith('{"alpha": {"allowedGroupIds": [44],');

    expect(getAccessibleFeatures([44])).toEqual([]);
    expect(hasFeatureAccess([44], ALPHA)).toBe(false);
    expect(getAccessibleFeatures([29])).toEqual([...FIXTURE_KEYS, "admin"]);

    mockRequireSession.mockResolvedValue({ user: { id: "u1" } });
    mockGetUserGuid.mockReturnValue("guid-1");
    mockGetUserProfile.mockResolvedValue({ userGroupIds: [44] });
    await expect(requireFeatureAccess(ALPHA)).rejects.toThrow("Forbidden");
  });

  it("logs one fixed line for a malformed file, and never the file's content", () => {
    // V8 quotes the offending text in the SyntaxError message
    // (`Unexpected token 'S', ..."ds": [44, SECRETMARK"... is not valid JSON`),
    // so the raw error must not reach the log.
    fileWith('{"alpha": {"label": "LABELMARK", "allowedGroupIds": [4455, SECRETMARK]}}\n[forged] log line');

    loadFeatureAccess();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const args = errorSpy.mock.calls[0];
    expect(args).toHaveLength(2);
    expect(args.every((arg: unknown) => typeof arg === "string")).toBe(true);
    const [prefix, detail] = args;
    expect(prefix).toBe(
      "[authorization] feature-access.json could not be used; falling back to the built-in defaults, which grant no feature access:",
    );
    expect(detail).toBe("SyntaxError: not valid JSON");
    const line = args.join(" ");
    expect(line).toContain("feature-access.json");
    expect(line).toContain("not valid JSON");
    expect(line).not.toContain("SECRETMARK");
    expect(line).not.toContain("LABELMARK");
    expect(line).not.toContain("4455");
    expect(line).not.toContain("44");
    expect(line).not.toContain("forged");
    expect(line).not.toMatch(/[\r\n]/);
  });

  it.each([
    ["null", "null"],
    ["an array", JSON.stringify([{ allowedGroupIds: [44] }])],
    ["a number", "44"],
    ["a string", JSON.stringify("alpha")],
    ["true", "true"],
  ])("falls back to defaults when the top level is %s", (_name, raw) => {
    fileWith(raw);

    expect(() => loadFeatureAccess()).not.toThrow();
    const config = loadFeatureAccess();
    expect(Object.keys(config)).toEqual(FIXTURE_KEYS);
    for (const entry of Object.values(config)) expect(entry.allowedGroupIds).toEqual([]);
    expect(hasFeatureAccess([44], ALPHA)).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
    expect(errorSpy.mock.calls[0][1]).toBe("TypeError: top level is not a JSON object");
    expect(loggedText()).toContain("top level is not a JSON object");
    expect(loggedText()).not.toContain("44");
  });

  it("falls back to defaults, with one log line, when the file cannot be read", () => {
    mockExistsSync.mockReturnValue(true);
    mockReadFileSync.mockImplementation(() => {
      throw Object.assign(new Error("EACCES: permission denied, open 'data/feature-access.json'"), {
        code: "EACCES",
      });
    });

    let config: ReturnType<typeof loadFeatureAccess> | undefined;
    expect(() => {
      config = loadFeatureAccess();
    }).not.toThrow();
    expect(config?.alpha.allowedGroupIds).toEqual([]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(errorSpy.mock.calls[0][0])).toContain("[authorization] feature-access.json could not be used");
    expect(String(errorSpy.mock.calls[0][1])).toContain("EACCES");
    expect(hasFeatureAccess([44], ALPHA)).toBe(false);
    expect(loggedText()).toContain("EACCES");
  });

  it("does not log for an empty or whitespace-only file (a normal state)", () => {
    for (const raw of ["", "  \n"]) {
      fileWith(raw);
      expect(loadFeatureAccess().alpha.allowedGroupIds).toEqual([]);
      expect(hasFeatureAccess([44], ALPHA)).toBe(false);
    }
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("does not log for a well-formed file", () => {
    fileWith({ alpha: { label: "A", description: "a", allowedGroupIds: [44] } });
    expect(loadFeatureAccess().alpha.allowedGroupIds).toEqual([44]);
    expect(hasFeatureAccess([44], ALPHA)).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("drops unknown keys, and a __proto__ key in the file pollutes nothing", () => {
    fileWith(
      '{"__proto__":{"allowedGroupIds":[1,2,3]},"constructor":{"allowedGroupIds":[1]},"stale-feature":{"allowedGroupIds":[99]},"alpha":{"label":"A","description":"a","allowedGroupIds":[4]}}',
    );

    const config = loadFeatureAccess();
    expect(({} as Record<string, unknown>).allowedGroupIds).toBeUndefined();
    // The returned object keeps the plain prototype and exactly the declared keys.
    expect(Object.getPrototypeOf(config)).toBe(Object.prototype);
    expect(Object.keys(config)).toEqual(FIXTURE_KEYS);
    expect(Object.hasOwn(config, "__proto__")).toBe(false);
    expect(Object.hasOwn(config, "constructor")).toBe(false);
    expect(config.alpha.allowedGroupIds).toEqual([4]);
  });

  it("rebuilds each entry from the default plus the file entry", () => {
    // A file entry with no label or description keeps the built-in ones; one
    // that has them overrides.
    fileWith({
      alpha: { allowedGroupIds: [44] },
      beta: { label: "Renamed", description: "r", allowedGroupIds: [45] },
      gamma: { description: "from the file", allowedGroupIds: [46] },
    });

    const config = loadFeatureAccess();
    expect(config.alpha).toEqual({
      label: "Alpha Feature",
      description: "Fixture: the alpha feature",
      allowedGroupIds: [44],
    });
    expect(config.beta).toEqual({ label: "Renamed", description: "r", allowedGroupIds: [45] });
    expect(config.gamma).toEqual({ label: "Gamma Feature", description: "from the file", allowedGroupIds: [46] });
  });

  it("reads the file exactly once per call", () => {
    fileWith('{ "alpha": not valid json');
    loadFeatureAccess();
    expect(mockReadFileSync).toHaveBeenCalledTimes(1);

    mockReadFileSync.mockClear();
    fileWith({ alpha: { label: "A", description: "a", allowedGroupIds: [44] } });
    loadFeatureAccess();
    expect(mockReadFileSync).toHaveBeenCalledTimes(1);
  });
});

describe("loadFeatureAccess — nothing returned aliases the built-in defaults", () => {
  // Every entry is a fresh object on every call, keys the file does not mention
  // included. Otherwise a caller that mutates its result (an admin write action
  // does) would change the defaults for every later call in the process, and a
  // file that later went missing would leave those "defaults" granting access.
  const fileStates: Array<[string, () => void]> = [
    ["no file", () => noFile()],
    ["an empty file", () => fileWith("")],
    [
      "a file that names only another feature",
      () => fileWith({ lookup: { label: "L", description: "l", allowedGroupIds: [45] } }),
    ],
    ["a malformed file", () => fileWith("{ not valid json")],
  ];

  it.each(fileStates)("with %s, mutating a returned entry does not leak into the next call", (_name, arrange) => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      process.env.ADMIN_USER_GROUP_IDS = "29";
      arrange();

      const first = loadFeatureAccess();
      first.alpha.allowedGroupIds.push(44);
      first.alpha.label = "mutated";
      first.beta.allowedGroupIds = [44];
      first.gamma = { label: "x", description: "y", allowedGroupIds: [44] };

      const second = loadFeatureAccess();
      expect(second.alpha).not.toBe(first.alpha);
      expect(second.alpha.allowedGroupIds).not.toBe(first.alpha.allowedGroupIds);
      expect(second.alpha.allowedGroupIds).toEqual([]);
      expect(second.alpha.label).toBe("Alpha Feature");
      expect(second.beta.allowedGroupIds).toEqual([]);
      expect(second.gamma.allowedGroupIds).toEqual([]);
      // The mutation must not have become a grant.
      expect(hasFeatureAccess([44], ALPHA)).toBe(false);
      expect(hasFeatureAccess([44], BETA)).toBe(false);
      expect(hasFeatureAccess([44], GAMMA)).toBe(false);
      expect(getAccessibleFeatures([44])).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("an entry present in the file is a fresh object on every call too", () => {
    fileWith({ alpha: { label: "A", description: "a", allowedGroupIds: [44] } });

    const first = loadFeatureAccess();
    first.alpha.allowedGroupIds.push(99);
    first.beta.allowedGroupIds.push(44);
    const second = loadFeatureAccess();
    expect(second.alpha).not.toBe(first.alpha);
    expect(second.alpha.allowedGroupIds).toEqual([44]);
    expect(second.beta.allowedGroupIds).toEqual([]);
  });

  it("a write through a loaded config does not survive the file's removal", () => {
    // What an admin write action does: load, set a grant on an entry the file
    // did not have yet, save. The save is mocked away here, so afterwards the
    // only place the grant could live is a default left changed in memory.
    process.env.ADMIN_USER_GROUP_IDS = "29";
    noFile();

    const config = loadFeatureAccess();
    config.alpha.allowedGroupIds = [44];
    saveFeatureAccess(config);
    expect(mockWriteFileSync).toHaveBeenCalledOnce();

    expect(loadFeatureAccess().alpha.allowedGroupIds).toEqual([]);
    expect(hasFeatureAccess([44], ALPHA)).toBe(false);
  });
});

describe("saveFeatureAccess", () => {
  const config = { alpha: { label: "x", description: "y", allowedGroupIds: [44, 45] } };

  it("writes the config to disk", () => {
    mockExistsSync.mockReturnValue(true);
    saveFeatureAccess(config);

    expect(mockMkdirSync).not.toHaveBeenCalled();
    expect(mockWriteFileSync).toHaveBeenCalledOnce();
    const [path, content] = mockWriteFileSync.mock.calls[0];
    expect(String(path)).toMatch(/[\\/]data[\\/]feature-access\.json$/);
    expect(JSON.parse(String(content))).toEqual(config);
    expect(JSON.parse(String(content)).alpha.allowedGroupIds).toEqual([44, 45]);
    expect(String(content).endsWith("\n")).toBe(true);
  });

  it("creates the data directory if missing", () => {
    mockExistsSync.mockReturnValue(false);
    saveFeatureAccess(config);

    expect(mockMkdirSync).toHaveBeenCalledOnce();
    expect(mockWriteFileSync).toHaveBeenCalled();
    const writtenContent = mockWriteFileSync.mock.calls[0][1] as string;
    expect(JSON.parse(writtenContent)).toEqual(config);
  });
});

describe("hasFeatureAccess", () => {
  beforeEach(() => {
    fileWith({
      alpha: { label: "Alpha Feature", description: "", allowedGroupIds: [44] },
      beta: { label: "Beta Feature", description: "", allowedGroupIds: [45] },
      lookup: { label: "Lookup Feature", description: "", allowedGroupIds: [44] },
    });
  });

  it("a super-admin has access to every feature, including admin, whatever the file says", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    expect(hasFeatureAccess([29], ALPHA)).toBe(true);
    expect(hasFeatureAccess([29], BETA)).toBe(true);
    expect(hasFeatureAccess([29], GAMMA)).toBe(true);
    expect(hasFeatureAccess([29], LOOKUP)).toBe(true);
    expect(hasFeatureAccess([29], "admin")).toBe(true);
    expect(mockReadFileSync).not.toHaveBeenCalled();
  });

  it("a non-admin can only access features whose allowedGroupIds match theirs", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    expect(hasFeatureAccess([44], ALPHA)).toBe(true);
    expect(hasFeatureAccess([44], BETA)).toBe(false);
    expect(hasFeatureAccess([45], BETA)).toBe(true);
    expect(hasFeatureAccess([45], ALPHA)).toBe(false);
    expect(hasFeatureAccess([100, 45], BETA)).toBe(true);
  });

  it("the admin feature is super-admin only, never granted via feature-access.json", () => {
    process.env.ADMIN_USER_GROUP_IDS = "";
    expect(hasFeatureAccess([29, 44, 45], "admin")).toBe(false);
    process.env.ADMIN_USER_GROUP_IDS = "29";
    expect(hasFeatureAccess([44], "admin")).toBe(false);
  });

  // Two things keep "admin" from being granted through the file: nothing can
  // declare it, so the read drops the key, and the check refuses it before it
  // reads anything. This pins the second on its own. The registry type and
  // each app's own test refuse a declaration of "admin"; if one got through
  // anyway, the file could hold a grant for it, and only the check would be
  // left between that grant and the admin screens.
  describe("the admin feature stays super-admin only even if an app declared it", () => {
    const adminGrant = { admin: { label: "Admin", description: "", allowedGroupIds: [44] } };

    it("declared in the registry", () => {
      process.env.ADMIN_USER_GROUP_IDS = "29";
      const registry = FIXTURE_REGISTRY as Record<string, unknown>;
      registry.admin = { label: "Admin", description: "Fixture: a declaration no app may make" };
      try {
        fileWith(adminGrant);
        // The grant is really there to be read: this is not the dropped-key case.
        expect(loadFeatureAccess().admin.allowedGroupIds).toEqual([44]);

        expect(hasFeatureAccess([44], "admin")).toBe(false);
        expect(getAccessibleFeatures([44])).toEqual([]);
        expect(hasFeatureAccess([29], "admin")).toBe(true);
      } finally {
        delete registry.admin;
      }
      expect(Object.keys(FIXTURE_REGISTRY)).toEqual(FIXTURE_KEYS);
    });

    it("returned by the dynamic-feature hook", () => {
      process.env.ADMIN_USER_GROUP_IDS = "29";
      mockGetDynamicFeatures.mockReturnValue([{ key: "admin", label: "Admin", description: "Fixture: not a tool" }]);
      fileWith(adminGrant);
      expect(loadFeatureAccess().admin.allowedGroupIds).toEqual([44]);

      expect(hasFeatureAccess([44], "admin")).toBe(false);
      expect(getAccessibleFeatures([44])).toEqual([]);
      expect(hasFeatureAccess([29], "admin")).toBe(true);
    });
  });

  it("returns false for a user in no relevant groups", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    expect(hasFeatureAccess([100], ALPHA)).toBe(false);
    expect(hasFeatureAccess([], ALPHA)).toBe(false);
  });

  // This is the line that decides every access below super-admin. The file
  // here is WELL-formed: the string and substring cases further up never reach
  // the match, because the read drops a list that is not an array of numbers.
  it("matches group ids exactly, as numbers: no substring, no prefix, no string match", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    fileWith({ alpha: { label: "Alpha Feature", description: "", allowedGroupIds: [44, 445] } });

    expect(hasFeatureAccess([44], ALPHA)).toBe(true);
    expect(hasFeatureAccess([445], ALPHA)).toBe(true);
    expect(hasFeatureAccess([100, 445], ALPHA)).toBe(true);
    for (const id of [4, 5, 45, 444, 4445, 0, -44, 44.5, 445.9, NaN]) {
      expect(hasFeatureAccess([id], ALPHA), `group ${id}`).toBe(false);
    }
    // A user id that is not a number matches nothing, whatever it looks like.
    for (const id of ["44", "445", "44,445", [44], null, true]) {
      expect(hasFeatureAccess([id] as unknown as number[], ALPHA), `group ${JSON.stringify(id)}`).toBe(false);
    }
    expect(getAccessibleFeatures([4, 5, 45])).toEqual([]);
    expect(getAccessibleFeatures([44])).toEqual(["alpha"]);
  });

  it("matches a dynamic feature's group ids exactly too", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    mockGetDynamicFeatures.mockReturnValue([dynamicOne]);
    fileWith({ "tool:one": { label: "Tool One", description: "", allowedGroupIds: [77, 778] } });

    expect(hasFeatureAccess([77], TOOL_ONE)).toBe(true);
    for (const id of [7, 78, 777, 7778, 77.5]) expect(hasFeatureAccess([id], TOOL_ONE), `group ${id}`).toBe(false);
    expect(hasFeatureAccess(["77"] as unknown as number[], TOOL_ONE)).toBe(false);
  });

  it("returns false for an unknown feature", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    expect(hasFeatureAccess([44], "nonexistent" as never)).toBe(false);
  });

  it("returns false for a feature with empty allowedGroupIds", () => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    expect(hasFeatureAccess([100], GAMMA)).toBe(false);
    expect(hasFeatureAccess([44], GAMMA)).toBe(false);
  });
});

describe("getAccessibleFeatures", () => {
  beforeEach(() => {
    process.env.ADMIN_USER_GROUP_IDS = "29";
    fileWith({
      alpha: { label: "Alpha Feature", description: "", allowedGroupIds: [44] },
      beta: { label: "Beta Feature", description: "", allowedGroupIds: [45] },
      lookup: { label: "Lookup Feature", description: "", allowedGroupIds: [44] },
    });
  });

  it("a super-admin sees every feature: the declared ones in order, then admin", () => {
    const features = getAccessibleFeatures([29]);
    expect(features).toContain(ALPHA);
    expect(features).toContain("admin");
    expect(features).toEqual(["alpha", "beta", "gamma", "lookup", "admin"]);
  });

  it("a user sees only the features their groups hold, in the registry's order, and not admin", () => {
    const features = getAccessibleFeatures([44]);
    expect(features).toEqual(["alpha", "lookup"]);
    expect(features).not.toContain("admin");
    expect(features).not.toContain(BETA);
  });

  it("a user in one group sees only that group's feature", () => {
    expect(getAccessibleFeatures([45])).toEqual(["beta"]);
  });

  it("a user in no relevant groups sees nothing", () => {
    expect(getAccessibleFeatures([100])).toEqual([]);
    expect(getAccessibleFeatures([999])).toEqual([]);
    expect(getAccessibleFeatures([])).toEqual([]);
  });
});

describe("requireFeatureAccess", () => {
  beforeEach(() => {
    fileWith({
      alpha: { label: "Alpha Feature", description: "", allowedGroupIds: [44] },
      beta: { label: "Beta Feature", description: "", allowedGroupIds: [45] },
      lookup: { label: "Lookup Feature", description: "", allowedGroupIds: [] },
    });
    process.env.ADMIN_USER_GROUP_IDS = "29";
  });

  it("returns the session when the user has access", async () => {
    const session = { user: { id: "u1", userGuid: "guid-1" } };
    mockRequireSession.mockResolvedValue(session);
    mockGetUserGuid.mockReturnValue("guid-1");
    mockGetUserProfile.mockResolvedValue({ userGroupIds: [44] });

    const result = await requireFeatureAccess(ALPHA);
    expect(result).toBe(session);
    // The profile is looked up for the SESSION's user.
    expect(mockGetUserGuid).toHaveBeenCalledExactlyOnceWith(session);
    expect(mockGetUserProfile).toHaveBeenCalledExactlyOnceWith("guid-1");
  });

  it("throws Unauthorized when the session has no user GUID", async () => {
    const session = { user: { id: "u1" } };
    mockRequireSession.mockResolvedValue(session);
    mockGetUserGuid.mockReturnValue(undefined);

    await expect(requireFeatureAccess(ALPHA)).rejects.toThrow("Unauthorized");
    expect(mockGetUserProfile).not.toHaveBeenCalled();
  });

  it("throws Forbidden when the user lacks the feature", async () => {
    const session = { user: { id: "u1" } };
    mockRequireSession.mockResolvedValue(session);
    mockGetUserGuid.mockReturnValue("guid-1");
    mockGetUserProfile.mockResolvedValue({ userGroupIds: [45] }); // beta, not alpha

    await expect(requireFeatureAccess(ALPHA)).rejects.toThrow("Forbidden: insufficient permissions");
  });

  it("throws Forbidden when the user is in no group at all", async () => {
    mockRequireSession.mockResolvedValue({ user: { id: "u1" } });
    mockGetUserGuid.mockReturnValue("guid-1");
    mockGetUserProfile.mockResolvedValue({ userGroupIds: [888] });

    await expect(requireFeatureAccess(ALPHA)).rejects.toThrow("Forbidden: insufficient permissions");
  });

  it("throws Forbidden when there is no profile", async () => {
    mockRequireSession.mockResolvedValue({ user: { id: "u1" } });
    mockGetUserGuid.mockReturnValue("guid-1");
    mockGetUserProfile.mockResolvedValue(null);

    await expect(requireFeatureAccess(ALPHA)).rejects.toThrow("Forbidden: insufficient permissions");
  });

  it("a super-admin bypasses the feature-access check", async () => {
    const session = { user: { id: "u1" } };
    mockRequireSession.mockResolvedValue(session);
    mockGetUserGuid.mockReturnValue("guid-1");
    mockGetUserProfile.mockResolvedValue({ userGroupIds: [29] });

    expect(await requireFeatureAccess(ALPHA)).toBe(session);
    expect(await requireFeatureAccess(LOOKUP)).toEqual(session);
    expect(await requireFeatureAccess("admin")).toBe(session);
  });

  it("rejects with requireSession's own error when there is no session", async () => {
    mockRequireSession.mockRejectedValue(new Error("Authentication required"));

    await expect(requireFeatureAccess(ALPHA)).rejects.toThrow("Authentication required");
    expect(mockGetUserGuid).not.toHaveBeenCalled();
    expect(mockGetUserProfile).not.toHaveBeenCalled();
  });
});

describe("requireFeaturePageAccess", () => {
  const session = { user: { id: "u1", userGuid: "guid-1" } };

  beforeEach(() => {
    process.env.ADMIN_USER_GROUP_IDS = "99";
    fileWith({
      alpha: { label: "Alpha Feature", description: "", allowedGroupIds: [29, 45] },
      "tool:one": { label: "Tool One", description: "", allowedGroupIds: [45] },
      "kit:two": { label: "Kit Two", description: "", allowedGroupIds: [46] },
    });
    // A dynamic key exists only while the hook returns it.
    mockGetDynamicFeatures.mockReturnValue([dynamicOne, dynamicTwo]);
    mockRequireSession.mockResolvedValue(session);
    mockGetUserGuid.mockReturnValue("guid-1");
  });

  function withGroups(userGroupIds: number[] | null) {
    mockGetUserProfile.mockResolvedValue(userGroupIds ? { userGroupIds } : null);
  }

  it("returns without redirecting when the user has the feature", async () => {
    withGroups([45]);
    await expect(requireFeaturePageAccess(TOOL_ONE)).resolves.toBeUndefined();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("lets a second dynamic feature's group through", async () => {
    withGroups([46]);
    await expect(requireFeaturePageAccess(TOOL_TWO)).resolves.toBeUndefined();
  });

  it("lets a declared feature's group through", async () => {
    withGroups([29]);
    await expect(requireFeaturePageAccess(ALPHA)).resolves.toBeUndefined();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("lets a super-admin through for any key, even an unknown one", async () => {
    withGroups([99]);
    await expect(requireFeaturePageAccess(feature("tool:no-such-tool"))).resolves.toBeUndefined();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("redirects home for a dynamic feature that is configured in the file but no longer exists", async () => {
    mockGetDynamicFeatures.mockReturnValue([]);
    withGroups([45]);
    await expect(requireFeaturePageAccess(TOOL_ONE)).rejects.toThrow("NEXT_REDIRECT:/");
  });

  it.each([
    ["a forbidden feature", [888], "tool:one"],
    ["an unknown key", [45], "tool:no-such-tool"],
    ["an existing dynamic feature the user lacks", [45], "kit:two"],
    ["admin for a non-admin", [45], "admin"],
    ["a missing profile", null, "tool:one"],
  ] as const)("redirects home for %s", async (_label, groups, name) => {
    withGroups(groups ? [...groups] : null);
    await expect(requireFeaturePageAccess(feature(name))).rejects.toThrow("NEXT_REDIRECT:/");
    expect(mockRedirect).toHaveBeenCalledExactlyOnceWith("/");
  });

  // The next two use a super-admin profile, so the redirect can only come from
  // the session/GUID failure, not from a profile mock left by an earlier test.
  it("redirects home when there is no session", async () => {
    withGroups([99]);
    mockRequireSession.mockRejectedValue(new Error("Authentication required"));
    await expect(requireFeaturePageAccess(ALPHA)).rejects.toThrow("NEXT_REDIRECT:/");
    expect(mockRedirect).toHaveBeenCalledExactlyOnceWith("/");
  });

  it("redirects home when the session has no user GUID", async () => {
    withGroups([99]);
    mockGetUserGuid.mockReturnValue(undefined);
    await expect(requireFeaturePageAccess(ALPHA)).rejects.toThrow("NEXT_REDIRECT:/");
  });

  it("redirects home when the profile lookup fails (MP error)", async () => {
    mockGetUserProfile.mockRejectedValue(new Error("fetch failed"));
    await expect(requireFeaturePageAccess(ALPHA)).rejects.toThrow("NEXT_REDIRECT:/");
    expect(mockRedirect).toHaveBeenCalledExactlyOnceWith("/");
  });
});
