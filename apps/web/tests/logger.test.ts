import { describe, expect, it } from "vitest";
import { redactSensitiveData } from "@/lib/logger";

describe("redactSensitiveData", () => {
  it("redacts tokens, secrets, passwords, and resume text recursively", () => {
    const input = {
      requestId: "req_123",
      authorization: "Bearer super-secret",
      nested: {
        password: "pw",
        oauthToken: "tok",
        resumeText: "Candidate private resume body",
        safeField: "visible",
      },
    };

    expect(redactSensitiveData(input)).toEqual({
      requestId: "req_123",
      authorization: "[REDACTED]",
      nested: {
        password: "[REDACTED]",
        oauthToken: "[REDACTED]",
        resumeText: "[REDACTED]",
        safeField: "visible",
      },
    });
  });
});
