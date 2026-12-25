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
    let bareHost = trimmed;
    let explicitPort = '';
    if (trimmed.startsWith('[')) {
      const closing = trimmed.indexOf(']');
      if (closing <= 1) {
        return null;
      }
      const rest = trimmed.slice(closing + 1);
      if (rest) {
        const portMatch = rest.match(/^:(\d+)$/);
        if (!portMatch) {
          return null;
        }
        explicitPort = portMatch[1];
        bareHost = trimmed.slice(0, closing + 1);
      }
    } else {
      const colonIdx = trimmed.lastIndexOf(':');
      if (colonIdx === 0) {
        return null;
      }
      if (colonIdx > 0) {
        const maybePort = trimmed.slice(colonIdx + 1);
        if (!/^\d+$/.test(maybePort)) {
          return null;
        }
        explicitPort = maybePort;
        bareHost = trimmed.slice(0, colonIdx);
        if (bareHost.includes(':')) {
          return null;
        }
      }
    }

    if (explicitPort) {
      const portNum = Number(explicitPort);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        return null;
      }
      explicitPort = String(portNum);
    }

    // Canonicalize hostname/IPv6/punycode safely without losing explicit :80/:443 ports first.
    const parsed = new URL(`http://${bareHost}`);
    if (parsed.port) {
      return null;
    }
    const rawHostname = parsed.hostname.toLowerCase().replace(/\.+$/u, '');
    if (!rawHostname) {
      return null;
    }
    // Node's WHATWG URL.hostname keeps brackets around IPv6 literals; strip once before re-formatting.
    const hostname = rawHostname.replace(/^\[|\]$/g, '');
    if (!hostname) {
      return null;
    }
    const effectivePort = explicitPort && explicitPort !== defaultPort ? explicitPort : '';
    const formattedHost = hostname.includes(':') ? `[${hostname}]` : hostname;
    return {
      authority: effectivePort ? `${formattedHost}:${effectivePort}` : formattedHost,
      hostname,
      port: explicitPort,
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
  if (origin.toLowerCase() === 'null') {
    throw buildError('Cross-site requests are not allowed');
  }
  const referer = readRequestHeader(req, 'referer');
  const claimed = origin || referer;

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
