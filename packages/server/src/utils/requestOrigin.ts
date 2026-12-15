import { HttpException } from '@nestjs/common';
import type { Request } from 'express';
import { isPrivateClientIp } from 'src/provider/log/utils';

export function readRequestHeader(req: Pick<Request, 'headers'>, name: string): string {
  const value = req?.headers?.[name];
  return String(Array.isArray(value) ? value[0] : value || '').trim();
}

export function normalizeAuthority(
  rawHost: string,
  defaultPort: '80' | '443' | '' = '',
): { authority: string; hostname: string; port: string } | null {
  const trimmed = String(rawHost || '').trim();
  if (!trimmed || /[\s/?#@\\]/u.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(`http://${trimmed}`);
    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/u, '');
    if (!hostname) {
      return null;
    }
    const rawPort = parsed.port || '';
    const effectivePort = rawPort && rawPort !== defaultPort ? rawPort : '';
    const formattedHost = hostname.includes(':') ? `[${hostname}]` : hostname;
    return {
      authority: effectivePort ? `${formattedHost}:${effectivePort}` : formattedHost,
      hostname,
      port: rawPort,
    };
  } catch {
    return null;
  }
}

export function extractOriginParts(
  value: string,
): { origin: string; host: string; hostname: string; protocol: 'http:' | 'https:' } | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const defaultPort = url.protocol === 'https:' ? '443' : '80';
    const normalized = normalizeAuthority(url.host, defaultPort);
    if (!normalized) return null;
    return {
      origin: `${url.protocol}//${normalized.authority}`,
      host: normalized.authority,
      hostname: normalized.hostname,
      protocol: url.protocol,
    };
  } catch {
    return null;
  }
}

function isLocalDevHostname(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === 'localhost' || clean.endsWith('.localhost')) {
    return true;
  }
  return isPrivateClientIp(clean);
}

export function resolveTrustedRequestProtocol(
  req: Pick<Request, 'headers'> & { secure?: boolean; protocol?: string },
  trustedBaseUrl?: string | null,
): 'http:' | 'https:' | null {
  if (req?.secure === true || String(req?.protocol || '').toLowerCase() === 'https') {
    return 'https:';
  }
  const rawHost = readRequestHeader(req, 'host');
  const parsedHost = normalizeAuthority(rawHost);
  if (parsedHost && typeof trustedBaseUrl === 'string' && trustedBaseUrl.trim()) {
    const baseParts = extractOriginParts(trustedBaseUrl.trim());
    if (baseParts && baseParts.protocol === 'https:') {
      if (parsedHost.hostname === baseParts.hostname || !isLocalDevHostname(parsedHost.hostname)) {
        return 'https:';
      }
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
  const rawHost = readRequestHeader(req, 'host');
  if (!rawHost) {
    throw buildError('A request host is required');
  }
  const normalizedHost = normalizeAuthority(rawHost);
  if (!normalizedHost) {
    throw buildError('Invalid request host header');
  }
  const expectedProtocol = resolveTrustedRequestProtocol(req, options.trustedBaseUrl);
  const requestIsHttps =
    req?.secure === true || String(req?.protocol || '').toLowerCase() === 'https';

  const origin = readRequestHeader(req, 'origin');
  const referer = readRequestHeader(req, 'referer');
  const claimed = origin && origin !== 'null' ? origin : referer;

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
  if (!parsed) {
    throw buildError('Cross-site requests are not allowed');
  }
  const expectedHost = normalizeAuthority(
    rawHost,
    expectedProtocol === 'https:' ? '443' : expectedProtocol === 'http:' ? '80' : '',
  );
  if (!expectedHost) {
    throw buildError('Cross-site requests are not allowed');
  }
  // Compare normalized authority (hostname without trailing dot + non-default port).
  const candidateHostForParsedScheme = normalizeAuthority(
    rawHost,
    parsed.protocol === 'https:' ? '443' : '80',
  );
  if (
    !candidateHostForParsedScheme ||
    parsed.host !== candidateHostForParsedScheme.authority
  ) {
    throw buildError('Cross-site requests are not allowed');
  }
  if (expectedProtocol) {
    if (parsed.protocol !== expectedProtocol) {
      throw buildError('Cross-scheme requests are not allowed');
    }
    if (parsed.origin !== `${expectedProtocol}//${expectedHost.authority}`) {
      throw buildError('Cross-scheme requests are not allowed');
    }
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
