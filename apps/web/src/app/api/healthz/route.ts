import { NextResponse } from "next/server";
import { checkDatabaseHealth } from "@/lib/db";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  const url = new URL(request.url);
  const includeDb = url.searchParams.get("check") === "db";

  try {
    const dbHealth = includeDb ? await checkDatabaseHealth() : undefined;
    const isReady = includeDb ? Boolean(dbHealth?.connected) : true;

    if (includeDb && !isReady) {
      logger.warn("Database readiness check failed", {
        requestId,
        errorCode: dbHealth?.errorCode,
      });
    }

    return NextResponse.json(
      {
        data: {
          service: "talenthub-web",
          status: isReady ? "healthy" : "degraded",
          ...(dbHealth ? { database: dbHealth } : {}),
        },
        meta: { requestId },
      },
      {
        status: isReady ? 200 : 503,
        headers: { "X-Request-Id": requestId },
      },
    );
  } catch (err) {
    logger.error("Unexpected healthz error", { requestId });
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, {
      status,
      headers: { "X-Request-Id": requestId },
    });
  }
}
