import { describe, expect, it } from "vitest";
import { ROLE_LABELS, ROLES } from "@/lib/constants/roles";

describe("RBAC role definitions", () => {
  it("retains the exact five approved roles", () => {
    expect(ROLES).toEqual(["RECRUITER", "MANAGER", "HR", "ACCOUNT_TEAM", "SUPER_ADMIN"]);
    for (const role of ROLES) {
      expect(ROLE_LABELS[role]).toBeTruthy();
    }
  });
});
