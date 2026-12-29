// @vitest-environment node
import { describe, it, expect, expectTypeOf } from "vitest";
import * as appConfig from "./app.config";
import type { useUser } from "@/contexts/user-context";
import type { Feature } from "@/lib/authorization";
import type { ComplianceToolMeta, JourneyToolMeta } from "@/components/shared-actions/user";

// This app's own pin of src/app.config.ts: the exact key set and every value.
// The rules that hold for every app's copy (no imports but `import type`, no
// environment reads, no JSX) are in the shared src/app-files.test.ts.

describe("src/app.config.ts", () => {
  it("exports exactly the keys the shared files read", () => {
    expect(Object.keys(appConfig).sort()).toEqual(["EMPTY_USER_AUTHORIZATION_EXTRAS"]);
  });

  it("serves empty journey and compliance tool lists before a load", () => {
    expect(appConfig.EMPTY_USER_AUTHORIZATION_EXTRAS).toEqual({ journeyTools: [], complianceTools: [] });
    expect(Object.keys(appConfig.EMPTY_USER_AUTHORIZATION_EXTRAS).sort()).toEqual(["complianceTools", "journeyTools"]);
  });

  it("holds plain JSON data only", () => {
    expect(JSON.parse(JSON.stringify(appConfig))).toEqual({ ...appConfig });
  });

  it("gives useUser() consumers the tool lists with their exact types, and no others", () => {
    type Value = ReturnType<typeof useUser>;
    expectTypeOf<Value["journeyTools"]>().toEqualTypeOf<JourneyToolMeta[]>();
    expectTypeOf<Value["complianceTools"]>().toEqualTypeOf<ComplianceToolMeta[]>();
    expectTypeOf<Value["accessibleFeatures"]>().toEqualTypeOf<Feature[]>();
    expectTypeOf<Value["isSuperAdmin"]>().toEqualTypeOf<boolean>();
    expectTypeOf<keyof Value>().toEqualTypeOf<
      | "userProfile"
      | "accessibleFeatures"
      | "isSuperAdmin"
      | "journeyTools"
      | "complianceTools"
      | "isLoading"
      | "error"
      | "refreshUserProfile"
    >();
  });
});
