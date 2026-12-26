import { NextResponse } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { assertAuthorized } from "@/lib/auth/authorize";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getDb } from "@/lib/db";
import { candidates, jobs, offers, submissions } from "@/lib/db/schema";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Minimal read-only submission picker endpoint strictly for HR offer drafting.
 * Returns only non-commercial, non-sensitive summary labels for submissions
 * that do not already have an offer.
 */
export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "hr:write");

    const db = getDb();
    const existingOfferRows = await db.select({ submissionId: offers.submissionId }).from(offers);
    const offeredIds = existingOfferRows.map((r) => r.submissionId);

    const rows = await db
      .select({
        id: submissions.id,
        candidateName: candidates.fullName,
        jobCode: jobs.jobCode,
        jobTitle: jobs.title,
        stageCode: submissions.stageCode,
      })
      .from(submissions)
      .innerJoin(candidates, eq(submissions.candidateId, candidates.id))
      .innerJoin(jobs, eq(submissions.jobId, jobs.id))
      .where(
        sql`${candidates.deletedAt} IS NULL AND ${jobs.deletedAt} IS NULL AND ${submissions.stageCode} NOT IN ('REJECTED', 'WITHDRAWN')`,
      )
      .orderBy(desc(submissions.updatedAt))
      .limit(100);

    // Exclude submissions that already have an offer record.
    const offeredSet = new Set(offeredIds);
    const items = rows.filter((r) => !offeredSet.has(r.id));

    return NextResponse.json(
      { data: items, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Offer submission options GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
