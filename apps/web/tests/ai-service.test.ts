import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AiEmbeddingClient } from "@/lib/ai/client";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { AiRepository, ParseReviewRecord } from "@/modules/ai/repository";
import { createAiService } from "@/modules/ai/service";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "rec-1",
    identityUid: "fb-1",
    email: "rec@succortech.example",
    fullName: "Recruiter One",
    roles: ["RECRUITER"],
    managedAccountIds: [],
    ...overrides,
  };
}

function makeReview(overrides: Partial<ParseReviewRecord> = {}): ParseReviewRecord {
  return {
    id: "rev-1",
    resumeVersionId: "rv-1",
    candidateId: "cand-1",
    reviewStatus: "PENDING_REVIEW",
    suggestedProfile: { full_name: "Priya Nair", current_title: "Staff Engineer" },
    modelProvider: "vertex_ai",
    modelName: "stub-llm",
    appliedFields: [],
    reviewerNotes: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function makeMocks() {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (ev) => {
      audits.push(ev);
    }),
  };
  const aiClient: AiEmbeddingClient = {
    embedQuery: vi.fn(async () => ({
      provider: "vertex_ai",
      model: "stub-embed",
      dimensions: 768,
      embedding: [0.1, 0.2],
    })),
  };
  const repository: AiRepository = {
    getParseReviewByResumeVersion: vi.fn(async () => makeReview()),
    applyParseReview: vi.fn(async (_id, input) =>
      makeReview({
        reviewStatus: input.decision,
        appliedFields: input.appliedFields,
      }),
    ),
    semanticSearchCandidates: vi.fn(async () => [
      {
        candidateId: "cand-1",
        resumeVersionId: "rv-1",
        fullName: "Priya Nair",
        currentTitle: "Staff Engineer",
        currentCompany: "Acme",
        locationCity: "Hyderabad",
        similarityScore: 0.8921,
        modelName: "stub-embed",
      },
    ]),
  };
  return { service: createAiService({ repository, aiClient, auditWriter }), aiClient, audits };
}

describe("AI service RBAC & human-in-the-loop review", () => {
  it("blocks HR and ACCOUNT_TEAM from unrestricted semantic candidate search", async () => {
    const { service, aiClient } = makeMocks();
    for (const role of ["HR", "ACCOUNT_TEAM"] as const) {
      await expect(
        service.semanticSearch(
          makeActor({ roles: [role], managedAccountIds: ["acc-1"] }),
          { q: "PostgreSQL architect", limit: 10 },
          "r_deny",
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(aiClient.embedQuery).not.toHaveBeenCalled();
  });

  it("allows RECRUITER to run semantic search against configured embedding model", async () => {
    const { service } = makeMocks();
    const res = await service.semanticSearch(
      makeActor({ roles: ["RECRUITER"] }),
      { q: "PostgreSQL architect", limit: 10 },
      "r_ok",
    );
    expect(res.model).toBe("stub-embed");
    expect(res.hits[0]?.similarityScore).toBe(0.8921);
  });

  it("records audit event when a human applies approved parse review fields", async () => {
    const { service, audits } = makeMocks();
    const updated = await service.applyParseReview(
      makeActor({ roles: ["RECRUITER"] }),
      "rv-1",
      { decision: "PARTIALLY_APPLIED", appliedFields: ["currentTitle"] },
      "r_rev",
    );
    expect(updated.appliedFields).toEqual(["currentTitle"]);
    expect(audits[0]).toMatchObject({
      action: "RESUME_PARSE_REVIEWED",
      requestId: "r_rev",
    });
  });

  it("blocks HR and ACCOUNT_TEAM from applying parse reviews", async () => {
    const { service } = makeMocks();
    await expect(
      service.applyParseReview(
        makeActor({ roles: ["ACCOUNT_TEAM"], managedAccountIds: ["acc-1"] }),
        "rv-1",
        { decision: "APPROVED", appliedFields: ["currentTitle"] },
        "r_deny_rev",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
