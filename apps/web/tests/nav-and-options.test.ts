import { describe, expect, it } from "vitest";
import { filterNavItemsForRoles, NAV_ACCESS_RULES } from "@/lib/auth/navigation";

describe("role-based AppShell navigation visibility", () => {
  const allItems = NAV_ACCESS_RULES.map((r) => ({ href: r.href, label: r.label }));

  it("shows only Overview when user is unauthenticated", () => {
    expect(filterNavItemsForRoles(allItems, undefined).map((i) => i.href)).toEqual(["/"]);
    expect(filterNavItemsForRoles(allItems, []).map((i) => i.href)).toEqual(["/"]);
  });

  it("hides HR, Audit Logs, and Admin from RECRUITER", () => {
    const hrefs = filterNavItemsForRoles(allItems, ["RECRUITER"]).map((i) => i.href);
    expect(hrefs).toContain("/candidates");
    expect(hrefs).toContain("/search");
    expect(hrefs).toContain("/jobs");
    expect(hrefs).toContain("/job-alerts");
    expect(hrefs).not.toContain("/hr");
    expect(hrefs).not.toContain("/vendors");
    expect(hrefs).not.toContain("/invoices");
    expect(hrefs).not.toContain("/payments");
    expect(hrefs).not.toContain("/audit-logs");
    expect(hrefs).not.toContain("/admin/users");
  });

  it("shows Audit Logs but hides HR and Admin for MANAGER", () => {
    const hrefs = filterNavItemsForRoles(allItems, ["MANAGER"]).map((i) => i.href);
    expect(hrefs).toContain("/audit-logs");
    expect(hrefs).toContain("/jobs");
    expect(hrefs).toContain("/job-alerts");
    expect(hrefs).not.toContain("/hr");
    expect(hrefs).not.toContain("/vendors");
    expect(hrefs).not.toContain("/payments");
    expect(hrefs).not.toContain("/admin/users");
  });

  it("isolates HR to workforce, timesheets, finance, audit logs, and self integrations only", () => {
    const hrefs = filterNavItemsForRoles(allItems, ["HR"]).map((i) => i.href);
    expect(hrefs).toEqual([
      "/",
      "/hr",
      "/timesheets",
      "/vendors",
      "/invoices",
      "/payments",
      "/integrations",
      "/audit-logs",
    ]);
  });

  it("hides unrestricted Candidates, Search, Job Alerts, HR, Audit Logs, and Admin from ACCOUNT_TEAM", () => {
    const hrefs = filterNavItemsForRoles(allItems, ["ACCOUNT_TEAM"]).map((i) => i.href);
    expect(hrefs).toEqual(["/", "/jobs", "/accounts", "/timesheets", "/integrations"]);
    expect(hrefs).not.toContain("/job-alerts");
  });

  it("shows all navigation links for SUPER_ADMIN", () => {
    const hrefs = filterNavItemsForRoles(allItems, ["SUPER_ADMIN"]).map((i) => i.href);
    expect(hrefs).toHaveLength(allItems.length);
  });
});
