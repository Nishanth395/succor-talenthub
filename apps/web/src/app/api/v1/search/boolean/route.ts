import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth/authorize";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import {
  BOOLEAN_SEARCH_TEMPLATES,
  booleanGenerateSchema,
  generateBooleanQuery,
  validateBooleanQuery,
} from "@/modules/matching";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "candidates:read", { submittedToAccountIds: [] });
    return NextResponse.json(
      { data: { templates: BOOLEAN_SEARCH_TEMPLATES }, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "candidates:read", { submittedToAccountIds: [] });

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = booleanGenerateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid Boolean search payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    if (parsed.data.action === "validate") {
      const validation = validateBooleanQuery(parsed.data.query ?? "");
      return NextResponse.json(
        {
          data: {
            valid: validation.valid,
            errors: validation.errors,
            warnings: validation.warnings,
            tokenCount: validation.tokens.length,
          },
          meta: { requestId },
        },
        { headers: { "X-Request-Id": requestId } },
      );
    }

    const generated = generateBooleanQuery(parsed.data);
    const validation = generated.query
      ? validateBooleanQuery(generated.query)
      : { valid: false, errors: ["Provide at least a title, skill, or technology."], warnings: [] };

    return NextResponse.json(
      {
        data: {
          ...generated,
          valid: validation.valid,
          errors: validation.errors,
          warnings: validation.warnings,
        },
        meta: { requestId },
      },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
