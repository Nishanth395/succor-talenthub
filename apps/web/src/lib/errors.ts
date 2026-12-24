export interface ErrorDetail {
  field?: string;
  issue: string;
}

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: ErrorDetail[];
    requestId: string;
  };
}

/**
 * Base application error aligned with docs/api-conventions.md.
 * Never expose raw stack traces, SQL errors, or internal secrets in `message`.
 */
export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: ErrorDetail[];

  constructor(code: string, message: string, statusCode = 500, details?: ErrorDetail[]) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message = "One or more fields failed validation.", details?: ErrorDetail[]) {
    super("VALIDATION_ERROR", message, 422, details);
    this.name = "ValidationError";
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication is required.") {
    super("UNAUTHORIZED", message, 401);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.") {
    super("FORBIDDEN", message, 403);
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends AppError {
  constructor(message = "The requested resource was not found.") {
    super("NOT_FOUND", message, 404);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends AppError {
  constructor(message = "The request conflicts with existing state.") {
    super("CONFLICT", message, 409);
    this.name = "ConflictError";
  }
}

export function toErrorEnvelope(
  err: unknown,
  requestId: string,
): {
  status: number;
  body: ErrorEnvelope;
} {
  if (err instanceof AppError) {
    return {
      status: err.statusCode,
      body: {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details && err.details.length > 0 ? { details: err.details } : {}),
          requestId,
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
        requestId,
      },
    },
  };
}

export function getOrCreateRequestId(headers?: Headers): string {
  const existing = headers?.get("x-request-id")?.trim();
  if (existing && existing.length <= 128 && /^[a-zA-Z0-9._-]+$/.test(existing)) {
    return existing;
  }
  return `req_${crypto.randomUUID()}`;
}
