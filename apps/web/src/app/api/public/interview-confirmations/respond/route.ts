import { NextResponse } from "next/server";
import { z } from "zod";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { AppError, getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleInterviewConfirmationsRepository,
  createInterviewConfirmationsService,
  createRateLimiter,
  respondConfirmationSchema,
} from "@/modules/interview-confirmations";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";

export const dynamic = "force-dynamic";

const rateLimiter = createRateLimiter({ maxRequests: 20, windowMs: 60_000 });
const tokenQuerySchema = z.string().trim().min(20).max(128);

function getClientKey(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || "local";
}

function buildPublicService() {
  const env = getServerEnv();
  const auditWriter = createDrizzleAuditLogWriter();
  return createInterviewConfirmationsService({
    repository: createDrizzleInterviewConfirmationsRepository(),
    auditWriter,
    notificationsDeps: {
      repository: createDrizzleNotificationsRepository(),
      auditWriter,
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    },
  });
}

/**
 * Public single-use token inspection endpoint for `/interview-confirmation/[token]`.
 * Deliberately unauthenticated by Firebase; secured by 256-bit random token hash + rate limiting.
 * Returns strictly minimal metadata (no candidate PII, notes, or commercial rates).
 */
export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    if (!rateLimiter.check(`get:${getClientKey(request.headers)}`)) {
      throw new AppError("RATE_LIMITED", "Too many requests. Please try again shortly.", 429);
    }

    const url = new URL(request.url);
    const parsedToken = tokenQuerySchema.safeParse(url.searchParams.get("token") ?? "");
    if (!parsedToken.success) {
      throw new ValidationError("Invalid confirmation token format.");
    }

    const service = buildPublicService();
    const view = await service.getPublicConfirmationView(parsedToken.data);
    return NextResponse.json(
      { data: view, meta: { requestId } },
      { headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Public interview confirmation GET failed", requestId, err);
    }
    return NextResponse.json(body, {
      status,
      headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" },
    });
  }
}

/**
 * Public single-use candidate confirmation response endpoint.
 * Consumes the token atomically and notifies the assigned recruiter in-app (DRY_RUN emails).
 */
export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    if (!rateLimiter.check(`post:${getClientKey(request.headers)}`)) {
      throw new AppError("RATE_LIMITED", "Too many requests. Please try again shortly.", 429);
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = respondConfirmationSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid confirmation response.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = buildPublicService();
    const result = await service.respondToConfirmation(parsed.data, requestId);
    return NextResponse.json(
      { data: result, meta: { requestId } },
      { headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Public interview confirmation POST failed", requestId, err);
    }
    return NextResponse.json(body, {
      status,
      headers: { "X-Request-Id": requestId, "Cache-Control": "no-store" },
    });
  }
}
