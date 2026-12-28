import axios from 'axios';
import { isIP } from 'node:net';

function parseIpv6Hextets(value: string): number[] | null {
  let candidate = value.toLowerCase();
  const lastColon = candidate.lastIndexOf(':');
  if (lastColon === -1) return null;
  const tailToken = candidate.slice(lastColon + 1);
  if (tailToken.includes('.')) {
    if (isIP(tailToken) !== 4) return null;
    const octets = tailToken.split('.').map(Number);
    const hi = (octets[0] << 8) | octets[1];
    const lo = (octets[2] << 8) | octets[3];
    candidate = `${candidate.slice(0, lastColon + 1)}${hi.toString(16)}:${lo.toString(16)}`;
  }
  const halves = candidate.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 && missing < 1) return null;
  const groups = halves.length === 2 ? [...head, ...Array(missing).fill('0'), ...tail] : head;
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

export function normalizeClientIp(input: unknown): string | null {
  let value = String(input || '').trim();
  if (!value) return null;

  const bracketed = value.match(/^\[([^\]]+)](?::\d+)?$/);
  if (bracketed) value = bracketed[1];
  const zoneIndex = value.indexOf('%');
  if (zoneIndex >= 0) value = value.slice(0, zoneIndex);

  const ipv4WithPort = value.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (ipv4WithPort) value = ipv4WithPort[1];

  const ipType = isIP(value);
  if (ipType === 4) return value;
  if (ipType !== 6) return null;

  // Unwrap both dotted (::ffff:192.0.2.1) and hex (::ffff:c000:0201) IPv4-mapped forms.
  const hextets = parseIpv6Hextets(value);
  if (
    hextets &&
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff
  ) {
    return `${(hextets[6] >> 8) & 0xff}.${hextets[6] & 0xff}.${(hextets[7] >> 8) & 0xff}.${hextets[7] & 0xff}`;
  }
  return value.toLowerCase();
}

function ipv4IsPrivate(ip: string) {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

export function isPrivateClientIp(ip: string) {
  const normalized = normalizeClientIp(ip);
  if (!normalized) return false;
  if (isIP(normalized) === 4) return ipv4IsPrivate(normalized);

  const hextets = parseIpv6Hextets(normalized);
  if (!hextets) return false;
  const allZero = hextets.every((v) => v === 0);
  const isLoopback =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    hextets[6] === 0 &&
    hextets[7] === 1;
  if (allZero || isLoopback) return true;

  const isNat64 =
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0;
  // Match aiRequestUrl.ts IPv6 transition ranges: 64:ff9b:1::/48, 2002::/16, and 2001::/32.
  const isLocalNat64 =
    hextets[0] === 0x0064 && hextets[1] === 0xff9b && hextets[2] === 0x0001;
  const is6to4 = hextets[0] === 0x2002;
  const isTeredo = hextets[0] === 0x2001 && hextets[1] === 0x0000;
  const first = hextets[0];
  return (
    isNat64 ||
    isLocalNat64 ||
    is6to4 ||
    isTeredo ||
    (first & 0xfe00) === 0xfc00 ||
    (first & 0xffc0) === 0xfe80 ||
    (first & 0xff00) === 0xff00
  );
}

/**
 * Key used to rate limit a client. IPv4 addresses are used as-is; IPv6
 * addresses are grouped by their /64 prefix because a single host usually
 * controls the whole /64 and could otherwise rotate through 2^64 buckets.
 */
export function getRateLimitBucket(ip: unknown): string {
  const normalized = normalizeClientIp(ip);
  if (!normalized) return 'unknown';
  if (isIP(normalized) === 4) return normalized;

  const [headRaw, tailRaw] = normalized.split('::');
  const head = headRaw ? headRaw.split(':') : [];
  const tail = normalized.includes('::') && tailRaw ? tailRaw.split(':') : [];
  const groups = normalized.includes('::')
    ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]
    : normalized.split(':');
  const prefix = groups
    .slice(0, 4)
    .map((group) => (group || '0').replace(/^0+(?=.)/, ''))
    .join(':');
  return `${prefix}::/64`;
}

export function getRequestIp(req: any): string | null {
  const trustProxy = Boolean(req?.app?.get?.('trust proxy'));
  const candidates = [
    ...(trustProxy ? [req?.ip, ...(req?.ips || [])] : []),
    req?.socket?.remoteAddress,
  ];
  for (const candidate of candidates) {
    const normalized = normalizeClientIp(candidate);
    if (normalized) return normalized;
  }
  return null;
}

export async function getNetIp(req: any) {
  const ip = getRequestIp(req);
  if (!ip) {
    return { address: '获取失败', ip: '', isPrivate: false, valid: false };
  }
  const isPrivate = isPrivateClientIp(ip);
  if (isPrivate) {
    return { address: '私有网络', ip, isPrivate: true, valid: true };
  }

  try {
    const { data } = await axios.get(`https://cip.cc/${encodeURIComponent(ip)}`, {
      timeout: 1500,
      maxContentLength: 64 * 1024,
      maxRedirects: 0,
    });
    const ipRegx = /.*IP\t:(.*)\n/;
    const addrRegx = /.*数据二\t:(.*)\n/;
    if (data && ipRegx.test(data) && addrRegx.test(data)) {
      const address = String(data.match(addrRegx)[1] || '').trim();
      return { address, ip, isPrivate: false, valid: true };
    }
  } catch {
    // Geolocation is best-effort and never participates in access decisions.
  }
  return { address: '获取失败', ip, isPrivate: false, valid: true };
}

export function getPlatform(userAgent: unknown): 'mobile' | 'desktop' {
  // The header is attacker controlled: it can be missing, empty, or an array.
  const rawUserAgent = Array.isArray(userAgent) ? userAgent[0] : userAgent;
  const ua = typeof rawUserAgent === 'string' ? rawUserAgent.toLowerCase() : '';
  const testUa = (regexp: RegExp) => regexp.test(ua);
  const testVs = (regexp: RegExp) =>
    (ua.match(regexp) || [])
      .toString()
      .replace(/[^0-9|_.]/g, '')
      .replace(/_/g, '.');

  // 系统
  let system = 'unknow';
  if (testUa(/windows|win32|win64|wow32|wow64/g)) {
    system = 'windows'; // windows系统
  } else if (testUa(/macintosh|macintel/g)) {
    system = 'macos'; // macos系统
  } else if (testUa(/x11/g)) {
    system = 'linux'; // linux系统
  } else if (testUa(/android|adr/g)) {
    system = 'android'; // android系统
  } else if (testUa(/ios|iphone|ipad|ipod|iwatch/g)) {
    system = 'ios'; // ios系统
  }

  let platform = 'desktop';
  if (system === 'windows' || system === 'macos' || system === 'linux') {
    platform = 'desktop';
  } else if (system === 'android' || system === 'ios' || testUa(/mobile/g)) {
    platform = 'mobile';
  }

  return platform as 'mobile' | 'desktop';
}
