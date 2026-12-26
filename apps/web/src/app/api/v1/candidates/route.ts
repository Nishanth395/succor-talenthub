import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createCandidateSchema,
  createCandidatesService,
  createDrizzleCandidatesRepository,
  listCandidatesQuerySchema,
} from "@/modules/candidates";

export const dynamic = "force-dynamic";

function logUnexpectedError(method: string, requestId: string, err: unknown): void {
  logServerError("Candidates API request failed", requestId, err, { method });
}

function buildService() {
  return createCandidatesService({
    repository: createDrizzleCandidatesRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
  });
}

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const parsed = listCandidatesQuerySchema.safeParse({
      q: url.searchParams.get("q") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      skills: url.searchParams.get("skills") ?? undefined,
      minExperience: url.searchParams.get("minExperience") ?? undefined,
      maxExperience: url.searchParams.get("maxExperience") ?? undefined,
      experienceBand: url.searchParams.get("experienceBand") ?? undefined,
      employmentPreferences: url.searchParams.get("employmentPreferences") ?? undefined,
      availabilityStatus: url.searchParams.get("availabilityStatus") ?? undefined,
      isBench: url.searchParams.get("isBench") ?? undefined,
      suitabilityStatus: url.searchParams.get("suitabilityStatus") ?? undefined,
      scope: url.searchParams.get("scope") ?? undefined,
      createdBy: url.searchParams.get("createdBy") ?? undefined,
      uploadedBy: url.searchParams.get("uploadedBy") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid query parameters.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const result = await buildService().listCandidates(actor, parsed.data);
    return NextResponse.json(
      {
        data: result.items,
        pagination: {
          mode: "cursor",
          limit: parsed.data.limit,
          nextCursor: result.nextCursor,
          hasMore: result.nextCursor !== null,
        },
        meta: { requestId },
      },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logUnexpectedError("GET", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createCandidateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "One or more fields failed validation.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const result = await buildService().createCandidate(actor, parsed.data, requestId);
    return NextResponse.json(
      {
        data: result.candidate,
        meta: { requestId, possibleDuplicates: result.possibleDuplicates },
      },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logUnexpectedError("POST", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
