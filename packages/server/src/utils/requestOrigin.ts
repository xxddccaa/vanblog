import { HttpException } from '@nestjs/common';
import type { Request } from 'express';

export function readRequestHeader(req: Pick<Request, 'headers'>, name: string): string {
  const value = req?.headers?.[name];
  return String(Array.isArray(value) ? value[0] : value || '').trim();
}

export function extractOriginParts(
  value: string,
): { origin: string; host: string; protocol: 'http:' | 'https:' } | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.host.toLowerCase();
    return {
      origin: `${url.protocol}//${host}`,
      host,
      protocol: url.protocol,
    };
  } catch {
    return null;
  }
}

export function resolveTrustedRequestProtocol(
  req: Pick<Request, 'headers'> & { secure?: boolean; protocol?: string },
  trustedBaseUrl?: string | null,
): 'http:' | 'https:' | null {
  if (req?.secure === true || String(req?.protocol || '').toLowerCase() === 'https') {
    return 'https:';
  }
  const host = readRequestHeader(req, 'host').toLowerCase();
  if (host && typeof trustedBaseUrl === 'string' && trustedBaseUrl.trim()) {
    const baseParts = extractOriginParts(trustedBaseUrl.trim());
    if (baseParts && baseParts.host === host && baseParts.protocol === 'https:') {
      return 'https:';
    }
  }
  return null;
}

export function assertSameOriginRequest(
  req: Pick<Request, 'headers'> & { secure?: boolean; protocol?: string },
  buildError: (message: string) => HttpException,
  options: { trustedBaseUrl?: string | null } = {},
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
  const expectedProtocol = resolveTrustedRequestProtocol(req, options.trustedBaseUrl);
  const requestIsHttps =
    req?.secure === true || String(req?.protocol || '').toLowerCase() === 'https';

  if (!claimed) {
    if (fetchSite === 'same-origin') {
      if (expectedProtocol === 'https:' && !requestIsHttps) {
        throw buildError('Cross-scheme requests are not allowed');
      }
      return;
    }
    throw buildError('The request origin could not be verified');
  }
  const parsed = extractOriginParts(claimed);
  if (!parsed || parsed.host !== host) {
    throw buildError('Cross-site requests are not allowed');
  }
  if (expectedProtocol && parsed.origin !== `${expectedProtocol}//${host}`) {
    throw buildError('Cross-scheme requests are not allowed');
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
