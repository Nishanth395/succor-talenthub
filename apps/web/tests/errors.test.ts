import { describe, expect, it } from "vitest";
import {
  ForbiddenError,
  getOrCreateRequestId,
  toErrorEnvelope,
  ValidationError,
} from "@/lib/errors";

describe("errors", () => {
  it("serializes ValidationError into the standard envelope", () => {
    const err = new ValidationError("Invalid payload.", [
      { field: "email", issue: "Must be valid." },
    ]);
    const res = toErrorEnvelope(err, "req_test_1");

    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid payload.",
        details: [{ field: "email", issue: "Must be valid." }],
        requestId: "req_test_1",
      },
    });
  });

  it("serializes ForbiddenError with 403", () => {
    const res = toErrorEnvelope(new ForbiddenError(), "req_test_2");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("masks unexpected internal errors without leaking details", () => {
    const res = toErrorEnvelope(new Error("SELECT password FROM users"), "req_test_3");
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(res.body.error.message).toBe("An unexpected error occurred.");
  });

  it("reuses safe X-Request-Id headers and replaces unsafe ones", () => {
    expect(getOrCreateRequestId(new Headers({ "x-request-id": "req_abc-123" }))).toBe(
      "req_abc-123",
    );
    expect(getOrCreateRequestId(new Headers({ "x-request-id": "bad header\nvalue" }))).toMatch(
      /^req_/,
    );
  });
});
