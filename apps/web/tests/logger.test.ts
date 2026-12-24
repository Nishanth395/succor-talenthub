import { describe, expect, it } from "vitest";
import { parseLogLevel, redactSensitiveData } from "@/lib/logger";

describe("parseLogLevel", () => {
  it("normalizes valid log levels and falls back to info for invalid values", () => {
    expect(parseLogLevel("DEBUG")).toBe("debug");
    expect(parseLogLevel(" warn ")).toBe("warn");
    expect(parseLogLevel("ERROR")).toBe("error");
    expect(parseLogLevel("verbose")).toBe("info");
    expect(parseLogLevel(undefined)).toBe("info");
  });
});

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
