import { HttpException } from '@nestjs/common';
import type { Request } from 'express';

export function readRequestHeader(req: Pick<Request, 'headers'>, name: string): string {
  const value = req?.headers?.[name];
  return String(Array.isArray(value) ? value[0] : value || '').trim();
}

export function extractOriginHost(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.host.toLowerCase();
  } catch {
    return null;
  }
}

export function assertSameOriginRequest(
  req: Pick<Request, 'headers'>,
  buildError: (message: string) => HttpException,
): void {
  const fetchSite = readRequestHeader(req, 'sec-fetch-site').toLowerCase();
  if (fetchSite === 'cross-site' || fetchSite === 'same-site') {
    throw buildError('Cross-site requests are not allowed');
  }
  const host = readRequestHeader(req, 'host').toLowerCase();
  if (!host) {
    throw buildError('A request host is required');
  }
  const origin = readRequestHeader(req, 'origin');
  const referer = readRequestHeader(req, 'referer');
  const claimed = origin && origin !== 'null' ? origin : referer;
  if (!claimed) {
    if (fetchSite === 'same-origin') return;
    throw buildError('The request origin could not be verified');
  }
  if (extractOriginHost(claimed) !== host) {
    throw buildError('Cross-site requests are not allowed');
  }
}

export function assertJsonRequest(
  req: Pick<Request, 'headers'>,
  buildError: (message: string) => HttpException,
): void {
  const contentType = readRequestHeader(req, 'content-type').toLowerCase();
  if (!/^application\/json(?:\s*;|$)/u.test(contentType)) {
    throw buildError('Requests must use application/json');
  }
}
