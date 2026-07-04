/**
 * Base error hierarchy distinguishing operational (expected) errors from
 * programmer errors (bugs). Operational errors are safe to expose (sanitized)
 * to clients and don't warrant a process restart. See references/error-handling.md.
 */

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(params: {
    message: string;
    statusCode: number;
    code: string;
    isOperational?: boolean;
    details?: unknown;
  }) {
    super(params.message);
    this.name = this.constructor.name;
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.isOperational = params.isOperational ?? true;
    this.details = params.details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, id?: string | number) {
    super({
      message: id ? `${resource} with id ${id} not found` : `${resource} not found`,
      statusCode: 404,
      code: 'RESOURCE_NOT_FOUND',
    });
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super({ message, statusCode: 400, code: 'VALIDATION_ERROR', details });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super({ message, statusCode: 401, code: 'UNAUTHORIZED' });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super({ message, statusCode: 403, code: 'FORBIDDEN' });
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super({ message, statusCode: 409, code: 'CONFLICT' });
  }
}

export class DownstreamServiceError extends AppError {
  constructor(serviceName: string, cause?: unknown) {
    super({
      message: `Downstream service "${serviceName}" failed`,
      statusCode: 502,
      code: 'DOWNSTREAM_SERVICE_ERROR',
      isOperational: true,
      details: cause instanceof Error ? cause.message : cause,
    });
  }
}
