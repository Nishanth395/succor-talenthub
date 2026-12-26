export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACTED_KEY_PATTERN =
  /password|secret|token|authorization|cookie|api[-_]?key|credential|private[-_]?key|resume[-_]?text/i;

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = REDACTED_KEY_PATTERN.test(key)
        ? "[REDACTED]"
        : redactSensitiveData(entry, depth + 1);
    }
    return output;
  }
  return value;
}

export interface LogEntry {
  timestamp: string;
  severity: Uppercase<LogLevel>;
  service: string;
  message: string;
  requestId?: string;
  actorId?: string;
  context?: Record<string, unknown>;
}

export function createLogger(service = "talenthub-web", minLevel: LogLevel = "info") {
  function emit(level: LogLevel, message: string, context?: Record<string, unknown>) {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[minLevel]) return;

    const sanitized = context
      ? (redactSensitiveData(context) as Record<string, unknown>)
      : undefined;

    const requestId = typeof sanitized?.requestId === "string" ? sanitized.requestId : undefined;
    const actorId = typeof sanitized?.actorId === "string" ? sanitized.actorId : undefined;

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      severity: level.toUpperCase() as Uppercase<LogLevel>,
      service,
      message,
      ...(requestId ? { requestId } : {}),
      ...(actorId ? { actorId } : {}),
      ...(sanitized ? { context: sanitized } : {}),
    };

    const serialized = JSON.stringify(entry);
    if (level === "error") {
      console.error(serialized);
    } else if (level === "warn") {
      console.warn(serialized);
    } else {
      // Cloud Logging parses structured stdout JSON lines cleanly.
      process.stdout.write(`${serialized}\n`);
    }
  }

  return {
    debug: (message: string, context?: Record<string, unknown>) => emit("debug", message, context),
    info: (message: string, context?: Record<string, unknown>) => emit("info", message, context),
    warn: (message: string, context?: Record<string, unknown>) => emit("warn", message, context),
    error: (message: string, context?: Record<string, unknown>) => emit("error", message, context),
  };
}

export function parseLogLevel(raw: string | undefined): LogLevel {
  const normalized = raw?.trim().toLowerCase();
  if (
    normalized === "debug" ||
    normalized === "info" ||
    normalized === "warn" ||
    normalized === "error"
  ) {
    return normalized;
  }
  return "info";
}

export const logger = createLogger("talenthub-web", parseLogLevel(process.env.LOG_LEVEL));

/**
 * Logs safe server-side diagnostics for unexpected 5xx failures without
 * exposing raw credentials, tokens, signed URLs, or full SQL payloads.
 */
export function logServerError(
  message: string,
  requestId: string,
  err: unknown,
  extra?: Record<string, unknown>,
): void {
  const errObj = err as {
    name?: string;
    code?: string | number;
    status?: number;
    response?: { status?: number; data?: { error?: { status?: string; message?: string } } };
    cause?: { code?: string };
  } | null;
  const gcpError = errObj?.response?.data?.error;
  const rawMessage =
    typeof (err as { message?: unknown } | null)?.message === "string"
      ? (err as { message: string }).message
      : null;
  const safeMessage = rawMessage
    ? rawMessage
        .replace(/https?:\/\/\S+/gi, "[URL]")
        .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
        .slice(0, 240)
    : null;
  logger.error(message, {
    requestId,
    ...extra,
    errorName: errObj?.name ?? "UnknownError",
    errorCode: errObj?.cause?.code ?? errObj?.code ?? null,
    httpStatus: errObj?.response?.status ?? errObj?.status ?? null,
    gcpStatus: gcpError?.status ?? null,
    reason: typeof gcpError?.message === "string" ? gcpError.message.slice(0, 200) : safeMessage,
  });
}
