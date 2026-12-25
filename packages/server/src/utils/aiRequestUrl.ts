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

function extractMappedIpv4(normalizedIpv6: string): string | null {
  const mappedDotted = normalizedIpv6.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted) {
    return mappedDotted[1];
  }

  // Node URL canonicalizes IPv4-mapped IPv6 addresses such as [::ffff:127.0.0.1] into ::ffff:7f00:1.
  const mappedHex = normalizedIpv6.match(
    /^(?:0{0,4}:){0,5}(?:::)?(?:ffff|0):([0-9a-f]{1,4}):([0-9a-f]{1,4})$/,
  );
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }

  return null;
}

function expandIpv6(address: string): string[] | null {
  const parts = address.split('::');
  if (parts.length > 2) {
    return null;
  }
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  if (parts.length === 1 && head.length !== 8) {
    return null;
  }
  const missing = 8 - head.length - tail.length;
  if (parts.length === 2 && missing < 0) {
    return null;
  }
  const groups = parts.length === 2 ? [...head, ...Array(missing).fill('0'), ...tail] : head;
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) {
    return null;
  }
  return groups.map((group) => group.padStart(4, '0'));
}

function isCloudMetadataIpv6(normalized: string): boolean {
  const mappedIpv4 = extractMappedIpv4(normalized);
  if (mappedIpv4) {
    const segments = parseIpv4Segments(mappedIpv4);
    return Boolean(segments && isCloudMetadataIpv4Segments(segments));
  }
  const expanded = expandIpv6(normalized);
  if (!expanded) {
    return false;
  }
  // AWS IMDS IPv6 endpoint fd00:ec2::254.
  return expanded.join(':') === 'fd00:0ec2:0000:0000:0000:0000:0000:0254';
}

function isPrivateIpv6(hostname: string) {
  const normalized = stripIpv6BracketsAndZone(hostname).toLowerCase();
  if (!normalized) {
    return true;
  }

  const mappedIpv4 = extractMappedIpv4(normalized);
  if (mappedIpv4) {
    return isPrivateIpv4(mappedIpv4);
  }

  const normalizedNoZeros = normalized.replace(/(^|:)0+(?=[0-9a-f])/g, '$1');
  if (
    normalized === '::1' ||
    normalized === '::' ||
    /^(?:0+:){7}0*[01]$/.test(normalized) ||
    normalizedNoZeros === '::1' ||
    normalizedNoZeros === '::'
  ) {
    return true;
  }

  const firstHextet = normalized.split(':')[0] || '';
  if (!/^[0-9a-f]{1,4}$/.test(firstHextet)) {
    return false;
  }
  const firstValue = parseInt(firstHextet, 16);
  // Block fc00::/7 (ULA), fe80::/10 (link-local), and ff00::/8 (multicast).
  return (
    (firstValue & 0xfe00) === 0xfc00 ||
    (firstValue & 0xffc0) === 0xfe80 ||
    (firstValue & 0xff00) === 0xff00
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
  return (hostname: string, options: any, callback: any) => {
    const actual = normalizeHostnameForCompare(hostname);
    if (actual !== expected) {
      callback(new Error('outbound hostname changed unexpectedly'));
      return;
    }
    lookup(actual, { all: true, verbatim: true }, (error, addresses) => {
      if (error) {
        callback(error);
        return;
      }
      if (!addresses.length || addresses.some(({ address }) => !isPublicOutboundIp(address))) {
        callback(new Error('outbound hostname resolves to a non-public address'));
        return;
      }
      if (options && typeof options === 'object' && options.all) {
        callback(null, addresses);
        return;
      }
      callback(null, addresses[0].address, addresses[0].family);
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
  label = '请求地址',
  options: { rejectSingleLabelHostname?: boolean } = {},
) {
  const raw = String(input || '').trim();
  if (!raw) {
    throw new BadRequestException(`${label}不能为空`);
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new BadRequestException(`${label}不合法`);
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new BadRequestException(`${label}仅支持 http 或 https`);
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException(`${label}不允许内嵌账号或密码`);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    throw new BadRequestException(`${label}缺少主机名`);
  }

  const cleanHost = stripIpv6BracketsAndZone(hostname);
  const trimmedHost = cleanHost.replace(/\.+$/, '');
  if (!trimmedHost || trimmedHost === 'localhost' || trimmedHost.endsWith('.localhost')) {
    throw new BadRequestException(`${label}不允许使用本地回环地址`);
  }

  const ipType = isIP(cleanHost);
  if ((ipType === 4 && isPrivateIpv4(cleanHost)) || (ipType === 6 && isPrivateIpv6(cleanHost))) {
    throw new BadRequestException(`${label}不允许指向私网或回环地址`);
  }
  if (options.rejectSingleLabelHostname && ipType === 0 && !trimmedHost.includes('.')) {
    throw new BadRequestException(`${label} must not use a single-label hostname`);
  }

  return parsed.toString().replace(/\/+$/, '');
}

export function normalizeAiRequestBaseUrl(input: string) {
  return normalizeSafeOutboundHttpUrl(input, 'AI 接口地址');
}
