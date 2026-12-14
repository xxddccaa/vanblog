import { BadRequestException } from '@nestjs/common';
import { isIP } from 'node:net';
import { lookup } from 'node:dns';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';

function isPrivateIpv4(hostname: string) {
  const segments = hostname.split('.').map((item) => Number(item));
  if (segments.length !== 4 || segments.some((item) => !Number.isInteger(item) || item < 0 || item > 255)) {
    return false;
  }

  // Block 0.0.0.0/8 ("this host on this network"), loopback, RFC1918, link-local, and CGNAT 100.64.0.0/10.
  if (segments[0] === 0 || segments[0] === 10 || segments[0] === 127) {
    return true;
  }
  if (segments[0] === 100 && segments[1] >= 64 && segments[1] <= 127) {
    return true;
  }
  if (segments[0] === 192 && segments[1] === 168) {
    return true;
  }
  if (segments[0] === 169 && segments[1] === 254) {
    return true;
  }
  if (segments[0] === 172 && segments[1] >= 16 && segments[1] <= 31) {
    return true;
  }

  return false;
}

function stripIpv6BracketsAndZone(hostname: string): string {
  const raw = String(hostname || '').trim();
  const unbracketed =
    raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  const zoneIndex = unbracketed.indexOf('%');
  return zoneIndex === -1 ? unbracketed : unbracketed.slice(0, zoneIndex);
}

function isPrivateIpv6(hostname: string) {
  const normalized = stripIpv6BracketsAndZone(hostname).toLowerCase();
  if (!normalized) {
    return true;
  }

  const mappedDotted = normalized.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted) {
    return isPrivateIpv4(mappedDotted[1]);
  }

  // Node URL canonicalizes IPv4-mapped IPv6 addresses such as [::ffff:127.0.0.1] into ::ffff:7f00:1.
  const mappedHex = normalized.match(/^(?:0{0,4}:){0,5}(?:::)?(?:ffff|0):([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateIpv4(ipv4);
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
  return (
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    /^fe[89ab]/.test(firstHextet)
  );
}

export function isPublicOutboundIp(address: string) {
  const clean = stripIpv6BracketsAndZone(address);
  const type = isIP(clean);
  if (type === 4) return !isPrivateIpv4(clean);
  if (type === 6) return !isPrivateIpv6(clean);
  return false;
}

function createValidatedLookup(expectedHostname: string) {
  return (hostname: string, _options: any, callback: any) => {
    if (hostname.toLowerCase() !== expectedHostname.toLowerCase()) {
      callback(new Error('outbound hostname changed unexpectedly'));
      return;
    }
    lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) {
        callback(error);
        return;
      }
      if (!addresses.length || addresses.some(({ address }) => !isPublicOutboundIp(address))) {
        callback(new Error('outbound hostname resolves to a non-public address'));
        return;
      }
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

export function getSafeOutboundAxiosConfig(url: string) {
  const parsed = new URL(url);
  const safeLookup = createValidatedLookup(parsed.hostname);
  return {
    timeout: 10_000,
    maxRedirects: 0,
    maxContentLength: 10 * 1024 * 1024,
    maxBodyLength: 1024 * 1024,
    httpAgent: new HttpAgent({ lookup: safeLookup }),
    httpsAgent: new HttpsAgent({ lookup: safeLookup }),
  };
}

export function normalizeSafeOutboundHttpUrl(input: string, label = '请求地址') {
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
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new BadRequestException(`${label}不允许使用本地回环地址`);
  }

  const cleanIp = stripIpv6BracketsAndZone(hostname);
  const ipType = isIP(cleanIp);
  if ((ipType === 4 && isPrivateIpv4(cleanIp)) || (ipType === 6 && isPrivateIpv6(cleanIp))) {
    throw new BadRequestException(`${label}不允许指向私网或回环地址`);
  }

  return parsed.toString().replace(/\/+$/, '');
}

export function normalizeAiRequestBaseUrl(input: string) {
  return normalizeSafeOutboundHttpUrl(input, 'AI 接口地址');
}
