import { Injectable, NestMiddleware } from '@nestjs/common';
import * as crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';

// Restrict inbound IDs to safe header/log tokens to prevent CRLF header splitting and log injection.
const VALID_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export interface RequestWithId extends Request {
  requestId?: string;
}

export function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string' && VALID_REQUEST_ID_PATTERN.test(value.trim());
}

export function resolveRequestId(rawHeader: unknown): string {
  const candidate = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (VALID_REQUEST_ID_PATTERN.test(trimmed)) {
      return trimmed;
    }
  }
  return crypto.randomUUID();
}

export function assignRequestId(
  req: Partial<RequestWithId> | undefined,
  res: Partial<Response> | undefined,
): string {
  const existing = req?.requestId;
  const requestId = isValidRequestId(existing)
    ? existing.trim()
    : resolveRequestId(req?.headers?.[REQUEST_ID_HEADER]);

  if (req) {
    req.requestId = requestId;
    if (req.headers) {
      req.headers[REQUEST_ID_HEADER] = requestId;
    }
  }

  if (res && !res.headersSent && typeof res.setHeader === 'function') {
    res.setHeader(REQUEST_ID_HEADER, requestId);
  }

  return requestId;
}

export function createRequestIdMiddleware() {
  return (req: RequestWithId, res: Response, next: NextFunction) => {
    assignRequestId(req, res);
    next();
  };
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: RequestWithId, res: Response, next: NextFunction) {
    assignRequestId(req, res);
    next();
  }
}
