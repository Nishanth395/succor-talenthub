import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { createTimesheetRateLimiter, publicTimesheetSubmitSchema } from "@/modules/timesheets";
import { buildTimesheetsService } from "@/modules/timesheets/http";

export const dynamic = "force-dynamic";

const rateLimiter = createTimesheetRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const tokenSchema = z.string().trim().min(20).max(128);

function getClientKey(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/**
 * Public single-use timesheet link view for external candidates/resources without app accounts.
 * Exposes zero commercial rates, internal notes, or other candidates' data.
 */
export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    if (!rateLimiter.check(`get:${getClientKey(request.headers)}`)) {
      throw new AppError("RATE_LIMITED", "Too many requests. Please try again shortly.", 429);
    }
    const url = new URL(request.url);
    const parsedToken = tokenSchema.safeParse(url.searchParams.get("token") ?? "");
    if (!parsedToken.success) throw new ValidationError("Invalid submission token format.");

    const service = buildTimesheetsService();
    const view = await service.getPublicTimesheetView(parsedToken.data);
    return NextResponse.json(
      { data: view, meta: { requestId } },
      { headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Public timesheet GET failed", requestId, err);
    return NextResponse.json(body, {
      status,
      headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" },
    });
  }
}

/**
 * Public single-use timesheet submission endpoint for external resources.
 * Consumes token atomically and notifies assigned recruiters (DRY_RUN emails).
 */
export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    if (!rateLimiter.check(`post:${getClientKey(request.headers)}`)) {
      throw new AppError("RATE_LIMITED", "Too many requests. Please try again shortly.", 429);
    }
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = publicTimesheetSubmitSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid timesheet submission.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = buildTimesheetsService();
    const updated = await service.submitByPublicToken(parsed.data, requestId);
    return NextResponse.json(
      {
        data: { id: updated.id, status: updated.status, totalHours: updated.totalHours },
        meta: { requestId },
      },
      { headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Public timesheet POST failed", requestId, err);
    return NextResponse.json(body, {
      status,
      headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" },
    });
  }
}
