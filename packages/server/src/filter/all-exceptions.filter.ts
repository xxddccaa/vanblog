import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { assignRequestId, RequestWithId } from '../middleware/request-id.middleware';

export const INTERNAL_SERVER_ERROR_MESSAGE = 'Internal server error';

const SENSITIVE_RESPONSE_KEYS = new Set([
  'stack',
  'cause',
  'detail',
  'hint',
  'where',
  'schema',
  'table',
  'column',
  'constraint',
  'routine',
  'query',
  'parameters',
  'internalQuery',
  'internalPosition',
  'position',
  'dataType',
  'connectionString',
  'sql',
  'file',
  'line',
]);

const SENSITIVE_MESSAGE_PATTERNS: RegExp[] = [
  /\n\s+at\s+/,
  /\bat\s+\S+\s+\([^)]+:\d+:\d+\)/,
  /\bpostgres(?:ql)?:\/\//i,
  /\bredis(?:s)?:\/\//i,
  /\bmongodb(?:\+srv)?:\/\//i,
  /\bsmtps?:\/\//i,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/i,
  /\bsk-[A-Za-z0-9_-]{8,}/,
  /\b(?:api[_-]?key|access[_-]?token|secret)\s*[:=]\s*['"]?[A-Za-z0-9._~+/=-]{8,}/i,
  /\b(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|EPIPE)\b/,
  /password authentication failed/i,
  /\b(?:database|role|relation|column|schema|table)\s+"[^"]+"\s+does not exist/i,
  /duplicate key value violates unique constraint/i,
  /violates (?:foreign key|not-null|check|unique) constraint/i,
  /syntax error at or near/i,
  /invalid input syntax for type/i,
  /permission denied for (?:table|relation|schema|database|sequence)/i,
  /too many clients already/i,
  /remaining connection slots are reserved/i,
  /the database system is starting up/i,
  /pg_hba\.conf/i,
  /\bSQLSTATE\b/i,
];

const CONNECTION_SECRET_PATTERN =
  /((?:postgres(?:ql)?|redis(?:s)?|mongodb(?:\+srv)?|smtps?):\/\/)[^\s/]+@/gi;
const BEARER_SECRET_PATTERN = /(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const API_KEY_PARAM_PATTERN =
  /(\b(?:api[_-]?key|access[_-]?token|secret)\s*[:=]\s*['"]?)[^\s"',&]+/gi;
const SK_TOKEN_PATTERN = /\bsk-[A-Za-z0-9_-]{8,}/g;

export function isSensitiveInternalMessage(value: string): boolean {
  return SENSITIVE_MESSAGE_PATTERNS.some((pattern) => pattern.test(value));
}

export function redactConnectionSecrets(value: string): string {
  return value
    .replace(CONNECTION_SECRET_PATTERN, '$1***@')
    .replace(BEARER_SECRET_PATTERN, '$1***')
    .replace(API_KEY_PARAM_PATTERN, '$1***')
    .replace(SK_TOKEN_PATTERN, 'sk-***');
}

function extractFrameworkClientStatus(exception: unknown): number | null {
  if (!exception || typeof exception !== 'object' || exception instanceof HttpException) {
    return null;
  }
  const candidate = exception as { status?: unknown; statusCode?: unknown };
  const rawStatus =
    typeof candidate.status === 'number'
      ? candidate.status
      : typeof candidate.statusCode === 'number'
        ? candidate.statusCode
        : null;
  if (
    rawStatus !== null &&
    Number.isInteger(rawStatus) &&
    rawStatus >= HttpStatus.BAD_REQUEST &&
    rawStatus < HttpStatus.INTERNAL_SERVER_ERROR
  ) {
    return rawStatus;
  }
  return null;
}

function getSafeClientErrorMessage(exception: unknown, status: number): string {
  const errType =
    exception && typeof exception === 'object' ? (exception as { type?: unknown }).type : undefined;
  if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
    return 'Payload too large';
  }
  if (status === HttpStatus.BAD_REQUEST) {
    if (errType === 'entity.parse.failed' || exception instanceof SyntaxError) {
      return 'Invalid request body';
    }
    return 'Bad request';
  }
  return 'Request failed';
}

function extractSafePath(request: Partial<RequestWithId> | undefined): string {
  const raw = request?.originalUrl || request?.url || '';
  return String(raw).split('?')[0] || '/';
}

function extractErrorCode(exception: unknown): string | undefined {
  if (!exception || typeof exception !== 'object') {
    return undefined;
  }
  const code = (exception as { code?: unknown }).code;
  if (typeof code === 'string' && code.trim()) {
    return code.trim();
  }
  if (typeof code === 'number') {
    return String(code);
  }
  return undefined;
}

function extractErrorMessage(exception: unknown): string {
  if (exception instanceof HttpException) {
    const res = exception.getResponse();
    if (typeof res === 'string') {
      return res;
    }
    if (res && typeof res === 'object' && 'message' in res) {
      const msg = (res as { message?: unknown }).message;
      if (Array.isArray(msg)) {
        return msg.map((item) => String(item)).join('; ');
      }
      if (typeof msg === 'string') {
        return msg;
      }
    }
    return exception.message;
  }
  if (exception instanceof Error) {
    return exception.message || exception.name;
  }
  if (typeof exception === 'string') {
    return exception;
  }
  return 'Unknown exception';
}

function sanitizeHttpMessage(message: unknown, status: number): unknown {
  if (status < HttpStatus.INTERNAL_SERVER_ERROR) {
    return message;
  }
  if (typeof message === 'string') {
    return isSensitiveInternalMessage(message) ? INTERNAL_SERVER_ERROR_MESSAGE : message;
  }
  if (Array.isArray(message)) {
    const hasSensitiveItem = message.some(
      (item) => typeof item === 'string' && isSensitiveInternalMessage(item),
    );
    return hasSensitiveItem ? INTERNAL_SERVER_ERROR_MESSAGE : message;
  }
  return message;
}

function buildSafeHttpExceptionResponse(
  exception: HttpException,
): { status: number; body: Record<string, unknown> } {
  const status = exception.getStatus();
  const rawResponse = exception.getResponse();

  if (typeof rawResponse === 'string') {
    return {
      status,
      body: {
        statusCode: status,
        message: sanitizeHttpMessage(rawResponse, status),
      },
    };
  }

  if (rawResponse && typeof rawResponse === 'object') {
    const body: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rawResponse as Record<string, unknown>)) {
      if (SENSITIVE_RESPONSE_KEYS.has(key)) {
        continue;
      }
      body[key] = value;
    }

    if (typeof body.statusCode !== 'number') {
      body.statusCode = status;
    }

    if ('message' in body) {
      body.message = sanitizeHttpMessage(body.message, status);
    }

    if (
      status >= HttpStatus.INTERNAL_SERVER_ERROR &&
      typeof body.error === 'string' &&
      isSensitiveInternalMessage(body.error)
    ) {
      body.error = INTERNAL_SERVER_ERROR_MESSAGE;
    }

    return { status, body };
  }

  return {
    status,
    body: {
      statusCode: status,
      message:
        status >= HttpStatus.INTERNAL_SERVER_ERROR
          ? INTERNAL_SERVER_ERROR_MESSAGE
          : exception.message || 'Request failed',
    },
  };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') {
      const errorMessage = redactConnectionSecrets(extractErrorMessage(exception));
      const stack =
        exception instanceof Error && exception.stack
          ? redactConnectionSecrets(exception.stack)
          : undefined;
      this.logger.error(
        JSON.stringify({
          contextType: host.getType(),
          errorName: exception instanceof Error ? exception.name : typeof exception,
          errorMessage,
        }),
        stack,
      );
      return;
    }

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithId>();
    const requestId = assignRequestId(request, response);

    const clientStatus = extractFrameworkClientStatus(exception);
    const { status, body } =
      exception instanceof HttpException
        ? buildSafeHttpExceptionResponse(exception)
        : clientStatus !== null
          ? {
              status: clientStatus,
              body: {
                statusCode: clientStatus,
                message: getSafeClientErrorMessage(exception, clientStatus),
              },
            }
          : {
              status: HttpStatus.INTERNAL_SERVER_ERROR,
              body: {
                statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
                message: INTERNAL_SERVER_ERROR_MESSAGE,
              },
            };

    const logEntry: Record<string, unknown> = {
      requestId,
      method: request?.method || 'UNKNOWN',
      path: extractSafePath(request),
      statusCode: status,
      errorName: exception instanceof Error ? exception.name : typeof exception,
      errorMessage: redactConnectionSecrets(extractErrorMessage(exception)),
    };

    const errorCode = extractErrorCode(exception);
    if (errorCode) {
      logEntry.errorCode = errorCode;
    }

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const stack =
        exception instanceof Error && exception.stack
          ? redactConnectionSecrets(exception.stack)
          : undefined;
      this.logger.error(JSON.stringify(logEntry), stack);
    } else {
      this.logger.warn(JSON.stringify(logEntry));
    }

    if (!response.headersSent) {
      response.status(status).json(body);
    }
  }
}
