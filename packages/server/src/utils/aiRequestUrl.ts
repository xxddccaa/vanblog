import { BadRequestException } from '@nestjs/common';
import { isIP } from 'node:net';
import { lookup } from 'node:dns';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';

function parseIpv4Segments(hostname: string): number[] | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const segments = parts.map((item) => (/^\d{1,3}$/.test(item) ? Number(item) : NaN));
  if (segments.some((item) => !Number.isInteger(item) || item < 0 || item > 255)) {
    return null;
  }
  return segments;
}

function isCloudMetadataIpv4Segments(segments: number[]): boolean {
  // AWS/Azure/GCP link-local metadata and Alibaba Cloud metadata endpoint.
  return (
    (segments[0] === 169 && segments[1] === 254) ||
    (segments[0] === 100 && segments[1] === 100 && segments[2] === 100 && segments[3] === 200)
  );
}

function isPrivateIpv4(hostname: string) {
  const segments = parseIpv4Segments(hostname);
  if (!segments) {
    return false;
  }

  // Block 0.0.0.0/8, RFC1918, loopback, CGNAT 100.64.0.0/10, link-local, 192.0.0.0/24, 198.18.0.0/15, and multicast/reserved >= 224.
  if (segments[0] === 0 || segments[0] === 10 || segments[0] === 127 || segments[0] >= 224) {
    return true;
  }
  if (segments[0] === 100 && segments[1] >= 64 && segments[1] <= 127) {
    return true;
  }
  if (segments[0] === 192 && segments[1] === 168) {
    return true;
  }
  if (segments[0] === 192 && segments[1] === 0 && segments[2] === 0) {
    return true;
  }
  if (segments[0] === 169 && segments[1] === 254) {
    return true;
  }
  if (segments[0] === 172 && segments[1] >= 16 && segments[1] <= 31) {
    return true;
  }
  if (segments[0] === 198 && (segments[1] === 18 || segments[1] === 19)) {
    return true;
  }

  return false;
}

export function stripIpv6BracketsAndZone(hostname: string): string {
  const raw = String(hostname || '').trim();
  const unbracketed =
    raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  const zoneIndex = unbracketed.indexOf('%');
  return zoneIndex === -1 ? unbracketed : unbracketed.slice(0, zoneIndex);
}

function parseIpv6ToHextets(hostname: string): number[] | null {
  let candidate = stripIpv6BracketsAndZone(hostname).toLowerCase();
  if (!candidate) {
    return null;
  }

  // Convert trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1, ::169.254.169.254) into two 16-bit hextets.
  const lastColon = candidate.lastIndexOf(':');
  if (lastColon === -1) {
    return null;
  }
  const tailToken = candidate.slice(lastColon + 1);
  if (tailToken.includes('.')) {
    const ipv4Segments = parseIpv4Segments(tailToken);
    if (!ipv4Segments) {
      return null;
    }
    const hi = (ipv4Segments[0] << 8) | ipv4Segments[1];
    const lo = (ipv4Segments[2] << 8) | ipv4Segments[3];
    candidate = `${candidate.slice(0, lastColon + 1)}${hi.toString(16)}:${lo.toString(16)}`;
  }

  const parts = candidate.split('::');
  if (parts.length > 2) {
    return null;
  }
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  if (parts.length === 1 && head.length !== 8) {
    return null;
  }
  const missing = 8 - head.length - tail.length;
  if (parts.length === 2 && missing < 1) {
    return null;
  }
  const groups = parts.length === 2 ? [...head, ...Array(missing).fill('0'), ...tail] : head;
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) {
    return null;
  }
  return groups.map((group) => parseInt(group, 16));
}

function getEmbeddedIpv4(hextets: number[]): { kind: 'mapped' | 'compat' | 'translated' | 'nat64'; segments: number[] } | null {
  const segments = [
    (hextets[6] >> 8) & 0xff,
    hextets[6] & 0xff,
    (hextets[7] >> 8) & 0xff,
    hextets[7] & 0xff,
  ];
  const leadingFourZero =
    hextets[0] === 0 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0;

  if (leadingFourZero && hextets[4] === 0 && hextets[5] === 0xffff) {
    return { kind: 'mapped', segments };
  }
  if (leadingFourZero && hextets[4] === 0xffff && hextets[5] === 0) {
    return { kind: 'translated', segments };
  }
  if (leadingFourZero && hextets[4] === 0 && hextets[5] === 0) {
    return { kind: 'compat', segments };
  }
  if (
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0
  ) {
    return { kind: 'nat64', segments };
  }
  return null;
}

function isCloudMetadataIpv6(normalized: string): boolean {
  const hextets = parseIpv6ToHextets(normalized);
  if (!hextets) {
    return false;
  }
  const embedded = getEmbeddedIpv4(hextets);
  if (embedded) {
    return isCloudMetadataIpv4Segments(embedded.segments);
  }
  // AWS IMDS IPv6 endpoint fd00:ec2::254.
  return (
    hextets[0] === 0xfd00 &&
    hextets[1] === 0x0ec2 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    hextets[6] === 0 &&
    hextets[7] === 0x0254
  );
}

function isPrivateIpv6(hostname: string) {
  const hextets = parseIpv6ToHextets(hostname);
  if (!hextets) {
    return true;
  }

  const allZero = hextets.every((value) => value === 0);
  const isLoopback =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    hextets[6] === 0 &&
    hextets[7] === 1;
  if (allZero || isLoopback) {
    return true;
  }

  const embedded = getEmbeddedIpv4(hextets);
  if (embedded) {
    if (embedded.kind === 'mapped') {
      const [a, b, c, d] = embedded.segments;
      return isPrivateIpv4(`${a}.${b}.${c}.${d}`);
    }
    // Block deprecated IPv4-compatible (::/96), IPv4-translated (::ffff:0:0:0/96), and NAT64 (64:ff9b::/96) prefixes.
    return true;
  }

  const firstValue = hextets[0];
  // Block fc00::/7 (ULA), fe80::/10 (link-local), ff00::/8 (multicast), 64:ff9b:1::/48 (local-use NAT64), 2002::/16 (6to4), and 2001::/32 (Teredo).
  const isLocalNat64 =
    hextets[0] === 0x0064 && hextets[1] === 0xff9b && hextets[2] === 0x0001;
  const is6to4 = hextets[0] === 0x2002;
  const isTeredo = hextets[0] === 0x2001 && hextets[1] === 0x0000;
  return (
    (firstValue & 0xfe00) === 0xfc00 ||
    (firstValue & 0xffc0) === 0xfe80 ||
    (firstValue & 0xff00) === 0xff00 ||
    isLocalNat64 ||
    is6to4 ||
    isTeredo
  );
}

export function isMetadataOutboundIp(address: string) {
  const clean = stripIpv6BracketsAndZone(address).toLowerCase();
  const type = isIP(clean);
  if (type === 4) {
    const segments = parseIpv4Segments(clean);
    return Boolean(segments && isCloudMetadataIpv4Segments(segments));
  }
  if (type === 6) {
    return isCloudMetadataIpv6(clean);
  }
  return false;
}

export function isPublicOutboundIp(address: string) {
  const clean = stripIpv6BracketsAndZone(address);
  const type = isIP(clean);
  if (type === 4) return !isPrivateIpv4(clean);
  if (type === 6) return !isPrivateIpv6(clean);
  return false;
}

function normalizeHostnameForCompare(hostname: string): string {
  return stripIpv6BracketsAndZone(hostname).toLowerCase().replace(/\.+$/, '');
}

function createValidatedLookup(expectedHostname: string) {
  const expected = normalizeHostnameForCompare(expectedHostname);
  return (hostname: string, options: any, callback?: any) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'function' ? undefined : options;
    const actual = normalizeHostnameForCompare(hostname);
    if (actual !== expected) {
      cb(new Error('outbound hostname changed unexpectedly'));
      return;
    }
    lookup(actual, { all: true, verbatim: true }, (error, addresses) => {
      if (error) {
        cb(error);
        return;
      }
      if (!addresses.length || addresses.some(({ address }) => !isPublicOutboundIp(address))) {
        cb(new Error('outbound hostname resolves to a non-public address'));
        return;
      }
      if (opts && typeof opts === 'object' && opts.all) {
        cb(null, addresses);
        return;
      }
      cb(null, addresses[0].address, addresses[0].family);
    });
  };
}

function resolveAllAddresses(hostname: string): Promise<Array<{ address: string; family: number }>> {
  return new Promise((resolve, reject) => {
    lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(addresses || []);
    });
  });
}

/**
 * Validates an outbound hostname or IP literal and returns a pinned IP address
 * to prevent DNS rebinding between validation and socket connect. Cloud metadata
 * endpoints remain blocked even when `allowPrivate` is true.
 */
export async function assertSafeOutboundHostname(
  host: string,
  options: { allowPrivate?: boolean } = {},
): Promise<string> {
  const clean = stripIpv6BracketsAndZone(String(host || '').trim()).toLowerCase();
  if (!clean) {
    throw new Error('outbound hostname is empty');
  }

  const ipType = isIP(clean);
  if (ipType !== 0) {
    if (isMetadataOutboundIp(clean)) {
      throw new Error('outbound address points to cloud metadata');
    }
    if (!options.allowPrivate && !isPublicOutboundIp(clean)) {
      throw new Error('outbound address is not public');
    }
    return clean;
  }

  const hostname = clean.replace(/\.+$/, '');
  if (!hostname) {
    throw new Error('outbound hostname is empty');
  }
  if (!options.allowPrivate) {
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
      throw new Error('outbound hostname must not target localhost');
    }
    if (!hostname.includes('.')) {
      throw new Error('outbound hostname must not be a single-label host');
    }
  }

  const addresses = await resolveAllAddresses(hostname);
  if (!addresses.length) {
    throw new Error('outbound hostname did not resolve to any address');
  }
  for (const { address } of addresses) {
    if (isMetadataOutboundIp(address)) {
      throw new Error('outbound hostname resolves to cloud metadata');
    }
    if (!options.allowPrivate && !isPublicOutboundIp(address)) {
      throw new Error('outbound hostname resolves to a non-public address');
    }
  }
  return addresses[0].address;
}

export function getSafeOutboundAxiosConfig(url: string) {
  const parsed = new URL(url);
  const safeLookup = createValidatedLookup(parsed.hostname);
  return {
    timeout: 10_000,
    maxRedirects: 0,
    maxContentLength: 10 * 1024 * 1024,
    maxBodyLength: 1024 * 1024,
    // Disable env proxy routing so HTTP_PROXY/HTTPS_PROXY cannot bypass the validated DNS lookup.
    proxy: false as const,
    httpAgent: new HttpAgent({ lookup: safeLookup }),
    httpsAgent: new HttpsAgent({ lookup: safeLookup }),
  };
}

export function normalizeSafeOutboundHttpUrl(
  input: string,
  label = 'Request URL',
  options: { rejectSingleLabelHostname?: boolean } = {},
) {
  const raw = String(input || '').trim();
  if (!raw) {
    throw new BadRequestException(`${label} must not be empty`);
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new BadRequestException(`${label} is invalid`);
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new BadRequestException(`${label} must use http or https`);
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException(`${label} must not contain embedded credentials`);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    throw new BadRequestException(`${label} is missing a hostname`);
  }

  const cleanHost = stripIpv6BracketsAndZone(hostname);
  const trimmedHost = cleanHost.replace(/\.+$/, '');
  if (!trimmedHost || trimmedHost === 'localhost' || trimmedHost.endsWith('.localhost')) {
    throw new BadRequestException(`${label} must not target localhost`);
  }

  const ipType = isIP(cleanHost);
  if ((ipType === 4 && isPrivateIpv4(cleanHost)) || (ipType === 6 && isPrivateIpv6(cleanHost))) {
    throw new BadRequestException(`${label} must not target private or loopback addresses`);
  }
  if (options.rejectSingleLabelHostname && ipType === 0 && !trimmedHost.includes('.')) {
    throw new BadRequestException(`${label} must not use a single-label hostname`);
  }

  return parsed.toString().replace(/\/+$/, '');
}

export function normalizeAiRequestBaseUrl(input: string) {
  return normalizeSafeOutboundHttpUrl(input, 'AI base URL');
}
