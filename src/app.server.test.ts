import { describe, it, expect, expectTypeOf, vi, beforeEach, afterEach } from "vitest";

// This app's own pin of src/app.server.ts: the exact export set, the feature
// registry (keys, order, labels, descriptions) and the dynamic-feature hook,
// then the registry seen through the real src/lib/authorization.ts. The
// shared src/lib/authorization.test.ts runs that file against a fixture
// registry and names no app; the cases that name this app's features and its
// journey and compliance tools are here.

const { mockExistsSync, mockReadFileSync, mockGetEnabledJourneyTools, mockGetEnabledComplianceTools } = vi.hoisted(
  () => ({
    mockExistsSync: vi.fn(),
    mockReadFileSync: vi.fn(),
    mockGetEnabledJourneyTools: vi.fn(),
    mockGetEnabledComplianceTools: vi.fn(),
  }),
);

vi.mock("node:fs", () => {
  const exports = {
    existsSync: mockExistsSync,
    readFileSync: mockReadFileSync,
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
  };
  return { ...exports, default: exports };
});
vi.mock("fs", () => {
  const exports = {
    existsSync: mockExistsSync,
    readFileSync: mockReadFileSync,
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
  };
  return { ...exports, default: exports };
});

vi.mock("@/lib/journey-tools-config", () => ({ getEnabledJourneyTools: mockGetEnabledJourneyTools }));
vi.mock("@/lib/compliance-tools-config", () => ({ getEnabledComplianceTools: mockGetEnabledComplianceTools }));

vi.mock("@/lib/auth-helpers", () => ({ requireSession: vi.fn(), getUserGuid: vi.fn() }));
vi.mock("@/services/userService", () => ({ UserService: { getInstance: vi.fn() } }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import * as appServer from "./app.server";
import { FEATURES, getDynamicFeatures } from "./app.server";
import { getAccessibleFeatures, hasFeatureAccess, loadFeatureAccess } from "@/lib/authorization";
import type { DynamicFeature, Feature, StaticFeature } from "@/lib/authorization";

const journeyTool = {
  slug: "baptism-new",
  journeyId: 3,
  journeyName: "Baptism New",
  description: "Test journey",
  enabled: true,
  milestones: [],
  programId: 1,
  trackingGroupId: null,
  pausedGroupId: null,
  defaultGroupRoleId: null,
  supportsPause: false,
  pauseMilestoneId: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const complianceTool = {
  slug: "safety-check",
  toolName: "Safety Check",
  description: "Annual safety compliance",
  enabled: true,
  groupRoleIds: [1],
  journeyId: null,
  journeyMilestones: [],
  requirements: [],
  programId: 1,
  trackingGroupId: null,
  defaultGroupRoleId: null,
  supportsPause: false,
  pausedGroupId: null,
  pauseMilestoneId: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const STATIC_KEYS = ["dashboard", "contact-lookup", "manage-members", "summer-blast-volunteers"];

const mockConfig = {
  dashboard: {
    label: "Dashboard: Journey of a Lifetime",
    description: "View metrics",
    allowedGroupIds: [29, 45],
  },
};

const ORIGINAL_ENV = process.env;

const fileWith = (content: unknown) => {
  mockExistsSync.mockReturnValue(true);
  mockReadFileSync.mockReturnValue(JSON.stringify(content));
};

beforeEach(() => {
  vi.clearAllMocks();
  mockExistsSync.mockReset();
  mockReadFileSync.mockReset();
  mockGetEnabledJourneyTools.mockReset();
  mockGetEnabledJourneyTools.mockReturnValue([]);
  mockGetEnabledComplianceTools.mockReset();
  mockGetEnabledComplianceTools.mockReturnValue([]);
  process.env = { ...ORIGINAL_ENV };
});

afterEach(() => {
  process.env = ORIGINAL_ENV;
});

describe("src/app.server.ts", () => {
  it("exports exactly what the shared files read", () => {
    expect(Object.keys(appServer).sort()).toEqual(["FEATURES", "getDynamicFeatures"]);
  });

  it("declares this app's features, in this order, with these labels and descriptions", () => {
    expect(Object.keys(FEATURES)).toEqual(STATIC_KEYS);
    expect(FEATURES).toEqual({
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
    });
  });

  it("declares labels and descriptions only: no admin feature and no default groups", () => {
    expect(FEATURES).not.toHaveProperty("admin");
    for (const definition of Object.values(FEATURES)) {
      expect(Object.keys(definition).sort()).toEqual(["description", "label"]);
    }
  });

  it("keeps Feature a literal union, so a misspelt feature name does not compile", () => {
    expectTypeOf<StaticFeature>().toEqualTypeOf<
      "dashboard" | "contact-lookup" | "manage-members" | "summer-blast-volunteers" | "admin"
    >();
    expectTypeOf<DynamicFeature>().toEqualTypeOf<`journey:${string}` | `compliance:${string}`>();
    expectTypeOf<Feature>().toEqualTypeOf<StaticFeature | DynamicFeature>();

    // Never called: the two lines below only have to type-check. If `Feature`
    // widened to `string`, the @ts-expect-error would be unused and `tsc` fails.
    const misspelt = () => {
      // @ts-expect-error "dashbord" is not a feature of this app
      hasFeatureAccess([], "dashbord");
      // @ts-expect-error a bare prefix is not a dynamic feature key
      hasFeatureAccess([], "journey");
    };
    expect(typeof misspelt).toBe("function");
  });
});

describe("getDynamicFeatures", () => {
  it("returns nothing when no tool is enabled", () => {
    expect(getDynamicFeatures()).toEqual([]);
  });

  it("returns every enabled journey tool, then every enabled compliance tool", () => {
    mockGetEnabledJourneyTools.mockReturnValue([journeyTool, { ...journeyTool, slug: "membership", journeyName: "Membership" }]);
    mockGetEnabledComplianceTools.mockReturnValue([complianceTool]);

    expect(getDynamicFeatures()).toEqual([
      { key: "journey:baptism-new", label: "Baptism New", description: "Test journey" },
      { key: "journey:membership", label: "Membership", description: "Test journey" },
      { key: "compliance:safety-check", label: "Safety Check", description: "Annual safety compliance" },
    ]);
  });

  it("reads the tool configs on every call, so an enabled or disabled tool takes effect at once", () => {
    getDynamicFeatures();
    mockGetEnabledJourneyTools.mockReturnValue([journeyTool]);
    expect(getDynamicFeatures().map((f) => f.key)).toEqual(["journey:baptism-new"]);
    expect(mockGetEnabledJourneyTools).toHaveBeenCalledTimes(2);
    expect(mockGetEnabledComplianceTools).toHaveBeenCalledTimes(2);
  });

  it("keeps a journey and a compliance tool of the same slug apart", () => {
    mockGetEnabledJourneyTools.mockReturnValue([{ ...journeyTool, slug: "ushers" }]);
    mockGetEnabledComplianceTools.mockReturnValue([{ ...complianceTool, slug: "ushers" }]);

    expect(getDynamicFeatures().map((f) => f.key)).toEqual(["journey:ushers", "compliance:ushers"]);
  });
});

describe("this app's registry through src/lib/authorization.ts", () => {
  it("returns this app's features as the defaults when the config file does not exist", () => {
    mockExistsSync.mockReturnValue(false);
    const config = loadFeatureAccess();
    expect(Object.keys(config)).toEqual(STATIC_KEYS);
    expect(config).toHaveProperty("dashboard");
    expect(config.dashboard).toEqual({
      label: "Dashboard: Journey of a Lifetime",
      description: "View ministry metrics and attendance data",
      allowedGroupIds: [],
    });
    for (const key of STATIC_KEYS) expect(config[key].allowedGroupIds).toEqual([]);
  });

  it("loads a saved dashboard grant and keeps the features the file does not mention", () => {
    fileWith(mockConfig);
    const config = loadFeatureAccess();
    expect(config.dashboard.allowedGroupIds).toEqual([29, 45]);
    expect(config).toHaveProperty("contact-lookup");
  });

  it("lists a super-admin's features: the four declared, admin, then the tools", () => {
    process.env.ADMIN_USER_GROUP_IDS = "99";
    fileWith(mockConfig);
    mockGetEnabledJourneyTools.mockReturnValue([journeyTool]);
    mockGetEnabledComplianceTools.mockReturnValue([complianceTool]);

    expect(getAccessibleFeatures([99])).toEqual([
      "dashboard",
      "contact-lookup",
      "manage-members",
      "summer-blast-volunteers",
      "admin",
      "journey:baptism-new",
      "compliance:safety-check",
    ]);
  });

  it("lists only the allowed features for a regular user, and nothing for a stranger", () => {
    process.env.ADMIN_USER_GROUP_IDS = "99";
    fileWith(mockConfig);

    expect(getAccessibleFeatures([45])).toEqual(["dashboard"]);
    expect(getAccessibleFeatures([999])).toEqual([]);
    expect(hasFeatureAccess([29], "admin")).toBe(false);
    expect(hasFeatureAccess([100], "contact-lookup")).toBe(false);
  });

  describe("dynamic journey features", () => {
    it("injects journey features into loadFeatureAccess", () => {
      mockExistsSync.mockReturnValue(false);
      mockGetEnabledJourneyTools.mockReturnValue([journeyTool]);

      const config = loadFeatureAccess();
      expect(config["journey:baptism-new"]).toBeDefined();
      expect(config["journey:baptism-new"].label).toBe("Baptism New");
      expect(config["journey:baptism-new"]).toEqual({
        label: "Baptism New",
        description: "Test journey",
        allowedGroupIds: [],
      });
    });

    it("does not overwrite existing journey feature config", () => {
      fileWith({
        ...mockConfig,
        "journey:baptism-new": { label: "Custom Label", description: "Custom desc", allowedGroupIds: [10] },
      });
      mockGetEnabledJourneyTools.mockReturnValue([journeyTool]);

      const config = loadFeatureAccess();
      expect(config["journey:baptism-new"].label).toBe("Custom Label");
      expect(config["journey:baptism-new"].allowedGroupIds).toEqual([10]);
    });

    it("includes journey features in getAccessibleFeatures for super-admins", () => {
      process.env.ADMIN_USER_GROUP_IDS = "99";
      fileWith(mockConfig);
      mockGetEnabledJourneyTools.mockReturnValue([journeyTool]);

      expect(getAccessibleFeatures([99])).toContain("journey:baptism-new" as Feature);
    });

    it("checks journey feature access via allowedGroupIds", () => {
      process.env.ADMIN_USER_GROUP_IDS = "99";
      fileWith({
        ...mockConfig,
        "journey:baptism-new": { label: "Baptism New", description: "Test", allowedGroupIds: [77] },
      });
      mockGetEnabledJourneyTools.mockReturnValue([journeyTool]);

      expect(hasFeatureAccess([77], "journey:baptism-new")).toBe(true);
      expect(hasFeatureAccess([88], "journey:baptism-new")).toBe(false);
    });
  });

  describe("dynamic compliance features", () => {
    it("injects compliance features into loadFeatureAccess", () => {
      mockExistsSync.mockReturnValue(false);
      mockGetEnabledComplianceTools.mockReturnValue([complianceTool]);

      const config = loadFeatureAccess();
      expect(config["compliance:safety-check"]).toBeDefined();
      expect(config["compliance:safety-check"].label).toBe("Safety Check");
    });

    it("includes compliance features in getAccessibleFeatures for super-admins", () => {
      process.env.ADMIN_USER_GROUP_IDS = "99";
      fileWith(mockConfig);
      mockGetEnabledComplianceTools.mockReturnValue([complianceTool]);

      expect(getAccessibleFeatures([99])).toContain("compliance:safety-check" as Feature);
    });

    it("checks compliance feature access via allowedGroupIds", () => {
      process.env.ADMIN_USER_GROUP_IDS = "99";
      fileWith({ "compliance:safety-check": { label: "Safety Check", description: "", allowedGroupIds: [46] } });
      mockGetEnabledComplianceTools.mockReturnValue([complianceTool]);

      expect(hasFeatureAccess([46], "compliance:safety-check")).toBe(true);
      expect(hasFeatureAccess([46], "journey:safety-check")).toBe(false);
      expect(getAccessibleFeatures([46])).toEqual(["compliance:safety-check"]);
    });
  });

  describe("stale key pruning", () => {
    it("does not include saved keys of a tool that is no longer enabled", () => {
      fileWith({
        ...mockConfig,
        "journey:deleted-tool": { label: "Old Tool", description: "No longer enabled", allowedGroupIds: [10] },
      });
      mockGetEnabledJourneyTools.mockReturnValue([]);

      expect(loadFeatureAccess()["journey:deleted-tool"]).toBeUndefined();
      expect(hasFeatureAccess([10], "journey:deleted-tool")).toBe(false);
    });
  });
});
