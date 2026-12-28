import { getServerBaseUrl } from "./loadConfig";
import { HTML_SANDBOX_HOST_PATH, HTML_SANDBOX_RUNNER_PATH } from "./htmlSandbox";

/** Cookie the admin writes on login so site pages can see the session. */
export const PRIVATE_SITE_ACCESS_COOKIE = "vanblog_token";

const FLAG_TTL_MS = 5_000;
const ALLOWED_TTL_MS = 30_000;
const DENIED_TTL_MS = 5_000;
const MAX_ALLOW_CACHE_ENTRIES = 256;
const MAX_DENY_CACHE_ENTRIES = 1_000;

const CONTENT_PATH_PREFIXES = [
  "/post",
  "/tag",
  "/category",
  "/series",
  "/archive",
  "/c",
  "/about",
  "/link",
  "/timeline",
  "/moment",
  "/nav",
  "/works",
  "/preview",
  "/search",
];

const STATIC_ASSET_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".css",
  ".map",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".svg",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".txt",
  ".xml",
  ".json",
  ".webmanifest",
]);

export interface PrivateSiteAccess {
  privateSite: boolean;
  allowed: boolean;
  unavailable?: boolean;
}

interface AccessCacheEntry {
  expiresAt: number;
}

let knownPrivateSite: { value: boolean; expiresAt: number } | null = null;
// Split allow/deny caches so invalid-cookie floods cannot evict valid sessions.
const allowedCache = new Map<string, AccessCacheEntry>();
const deniedCache = new Map<string, AccessCacheEntry>();

const normalizePathname = (pathname: string): string | null => {
  try {
    const decoded = decodeURIComponent(pathname);
    // Reject decoded delimiters so percent-encoded tricks fail closed.
    if (decoded.includes("\0") || decoded.includes("?") || decoded.includes("#")) {
      return null;
    }
    // Collapse slashes and backslashes after decoding so //post or /\post never become protocol-relative URLs.
    const slashed = decoded.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
    const candidate = slashed.startsWith("/") ? slashed : `/${slashed}`;
    const url = new URL(candidate, "http://localhost");
    if (url.origin !== "http://localhost") {
      return null;
    }
    return url.pathname.replace(/\/{2,}/g, "/");
  } catch {
    return null;
  }
};

const matchesContentPrefix = (path: string) =>
  CONTENT_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

const isExemptPrefix = (path: string) =>
  path.startsWith("/_next/") ||
  path.startsWith("/api/") ||
  path === "/admin" ||
  path.startsWith("/admin/") ||
  path === "/og" ||
  path.startsWith("/og/") ||
  path === HTML_SANDBOX_RUNNER_PATH ||
  path === HTML_SANDBOX_HOST_PATH;

/** Paths rendered as site pages; assets, API routes and Next internals are skipped. */
export const isPrivateSitePagePath = (pathname: string) => {
  if (!pathname) {
    return false;
  }
  const normalized = normalizePathname(pathname);
  if (!normalized) {
    return true;
  }
  const rawLower = pathname.replace(/\\/g, "/").replace(/\/{2,}/g, "/").toLowerCase();
  const normalizedLower = normalized.toLowerCase();
  // Never exempt content routes even when a slug contains a dot (e.g. /post/node.js, /tag/Next.js).
  if (matchesContentPrefix(rawLower) || matchesContentPrefix(normalizedLower)) {
    return true;
  }
  if (isExemptPrefix(pathname) && isExemptPrefix(normalized)) {
    return false;
  }
  const lastSlash = normalizedLower.lastIndexOf("/");
  const basename = lastSlash >= 0 ? normalizedLower.slice(lastSlash + 1) : normalizedLower;
  const dotIndex = basename.lastIndexOf(".");
  if (dotIndex <= 0) {
    return true;
  }
  const ext = basename.slice(dotIndex);
  return !STATIC_ASSET_EXTENSIONS.has(ext);
};

export const readAccessCookie = (cookieHeader?: string | null) => {
  if (!cookieHeader) {
    return "";
  }
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0 || part.slice(0, separator).trim() !== PRIVATE_SITE_ACCESS_COOKIE) {
      continue;
    }
    const raw = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return "";
};

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

/** Only same-site relative paths are passed to the login page as return targets. */
export const buildPrivateSiteLoginPath = (pathname: string, search = "") => {
  const target = `${pathname}${search}`;
  let safeTarget = "/";
  if (
    target.startsWith("/") &&
    !target.startsWith("//") &&
    !target.includes("\\") &&
    !CONTROL_CHAR_PATTERN.test(target)
  ) {
    try {
      const url = new URL(target, "http://localhost");
      if (
        url.origin === "http://localhost" &&
        url.pathname.startsWith("/") &&
        !url.pathname.startsWith("//")
      ) {
        safeTarget = `${url.pathname}${url.search}${url.hash}`;
      }
    } catch {
      safeTarget = "/";
    }
  }
  return `/admin/user/login?return=${encodeURIComponent(safeTarget)}`;
};

// Hash tokens so raw session credentials are never retained as Map keys in memory.
const hashCacheKey = async (token: string): Promise<string> => {
  if (!token) {
    return "anon";
  }
  const encoded = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return `tok:${hex}`;
};

const getCachedEntry = (cache: Map<string, AccessCacheEntry>, key: string, now: number) => {
  const entry = cache.get(key);
  if (!entry) {
    return null;
  }
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return null;
  }
  // Move hit to the tail so eviction drops the least recently used entry.
  cache.delete(key);
  cache.set(key, entry);
  return entry;
};

const setCachedEntry = (
  cache: Map<string, AccessCacheEntry>,
  key: string,
  expiresAt: number,
  maxEntries: number,
  now: number,
) => {
  cache.delete(key);
  if (cache.size >= maxEntries) {
    for (const [entryKey, entry] of cache) {
      if (entry.expiresAt <= now) {
        cache.delete(entryKey);
      }
    }
  }
  while (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    cache.delete(oldestKey);
  }
  cache.set(key, { expiresAt });
};

const fetchAccess = async (token: string): Promise<PrivateSiteAccess | null> => {
  try {
    const headers: Record<string, string> = {};
    if (token) {
      headers.token = token;
    }
    const response = await fetch(`${getServerBaseUrl()}api/public/private-site/access`, {
      cache: "no-store",
      headers,
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      return null;
    }
    const body = await response.json();
    return {
      privateSite: Boolean(body?.data?.privateSite),
      allowed: Boolean(body?.data?.allowed),
    };
  } catch {
    return null;
  }
};

/**
 * Decides whether a page request may be rendered. The answer is cached briefly
 * so the API server is not asked on every request.
 */
export const checkPrivateSiteAccess = async (token: string): Promise<PrivateSiteAccess> => {
  const now = Date.now();
  if (knownPrivateSite && knownPrivateSite.expiresAt > now && !knownPrivateSite.value) {
    return { privateSite: false, allowed: true };
  }

  const cacheKey = await hashCacheKey(token);
  if (knownPrivateSite && knownPrivateSite.expiresAt > now && knownPrivateSite.value) {
    if (getCachedEntry(allowedCache, cacheKey, now)) {
      return { privateSite: true, allowed: true };
    }
    if (getCachedEntry(deniedCache, cacheKey, now)) {
      return { privateSite: true, allowed: false };
    }
  }

  const access = await fetchAccess(token);
  if (!access) {
    // Fail closed with 503 on cold start rather than exposing private content while the API is unreachable.
    if (knownPrivateSite === null) {
      return { privateSite: true, allowed: false, unavailable: true };
    }
    const privateSite = knownPrivateSite.value;
    if (privateSite) {
      // Preserve valid sessions during transient backend errors instead of bouncing admins to login.
      if (getCachedEntry(allowedCache, cacheKey, now)) {
        return { privateSite: true, allowed: true };
      }
      return { privateSite: true, allowed: false, unavailable: true };
    }
    return { privateSite: false, allowed: true };
  }

  knownPrivateSite = { value: access.privateSite, expiresAt: now + FLAG_TTL_MS };
  if (access.privateSite) {
    if (access.allowed) {
      deniedCache.delete(cacheKey);
      setCachedEntry(allowedCache, cacheKey, now + ALLOWED_TTL_MS, MAX_ALLOW_CACHE_ENTRIES, now);
    } else {
      allowedCache.delete(cacheKey);
      setCachedEntry(deniedCache, cacheKey, now + DENIED_TTL_MS, MAX_DENY_CACHE_ENTRIES, now);
    }
  }
  return access;
};

/** Test hook. */
export const resetPrivateSiteGateCache = () => {
  knownPrivateSite = null;
  allowedCache.clear();
  deniedCache.clear();
};

/** Test hook returning hashed cache keys without exposing session tokens. */
export const getPrivateSiteGateCacheKeys = () => ({
  allowedKeys: Array.from(allowedCache.keys()),
  deniedKeys: Array.from(deniedCache.keys()),
});
