import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { timesheetReportsQuerySchema } from "@/modules/timesheets";
import { buildTimesheetsService } from "@/modules/timesheets/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const parsed = timesheetReportsQuerySchema.safeParse({
      periodStart: url.searchParams.get("periodStart") ?? undefined,
      periodEnd: url.searchParams.get("periodEnd") ?? undefined,
      accountId: url.searchParams.get("accountId") ?? undefined,
      recruiterUserId: url.searchParams.get("recruiterUserId") ?? undefined,
      candidateId: url.searchParams.get("candidateId") ?? undefined,
      assignmentId: url.searchParams.get("assignmentId") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid timesheet report query parameters.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = buildTimesheetsService();
    const report = await service.getReports(actor, parsed.data);
    return NextResponse.json(
      { data: report, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Timesheet reports GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
