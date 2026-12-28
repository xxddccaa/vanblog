import {
  getPlatform,
  getRateLimitBucket,
  getRequestIp,
  isPrivateClientIp,
  normalizeClientIp,
} from './utils';

describe('network IP utilities', () => {
  it('preserves public IPv6 addresses instead of truncating them to the final segment', () => {
    expect(normalizeClientIp('2001:db8::1')).toBe('2001:db8::1');
    expect(isPrivateClientIp('2001:db8::1')).toBe(false);
  });

  it('normalizes only valid mapped IPv4 and socket address forms', () => {
    expect(normalizeClientIp('::ffff:192.168.1.10')).toBe('192.168.1.10');
    expect(normalizeClientIp('::ffff:c0a8:010a')).toBe('192.168.1.10');
    expect(normalizeClientIp('0:0:0:0:0:ffff:192.168.1.10')).toBe('192.168.1.10');
    expect(normalizeClientIp('203.0.113.8:4312')).toBe('203.0.113.8');
    expect(normalizeClientIp('[2001:db8::5]:443')).toBe('2001:db8::5');
    expect(normalizeClientIp('not-an-ip:123')).toBeNull();
  });

  it('recognizes private IPv4 and IPv6 without classifying public IPv6 as trusted', () => {
    expect(isPrivateClientIp('127.0.0.1')).toBe(true);
    expect(isPrivateClientIp('192.168.1.2')).toBe(true);
    expect(isPrivateClientIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateClientIp('fd00::1')).toBe(true);
    expect(isPrivateClientIp('fe80::1')).toBe(true);
    expect(isPrivateClientIp('64:ff9b::8.8.8.8')).toBe(true);
    expect(isPrivateClientIp('64:ff9b:1::1')).toBe(true);
    expect(isPrivateClientIp('2002:7f00:1::1')).toBe(true);
    expect(isPrivateClientIp('2001::1')).toBe(true);
    expect(isPrivateClientIp('ff02::1')).toBe(true);
    expect(isPrivateClientIp('2606:4700:4700::1111')).toBe(false);
  });

  it('uses proxy-derived addresses only when Express trusts the proxy', () => {
    const untrusted = {
      app: { get: () => false },
      ip: '8.8.8.8',
      socket: { remoteAddress: '127.0.0.1' },
    };
    const trusted = {
      ...untrusted,
      app: { get: () => ['loopback'] },
    };

    expect(getRequestIp(untrusted)).toBe('127.0.0.1');
    expect(getRequestIp(trusted)).toBe('8.8.8.8');
  });
});

describe('getPlatform', () => {
  it('does not throw when the user-agent header is missing or malformed', () => {
    expect(getPlatform(undefined)).toBe('desktop');
    expect(getPlatform('')).toBe('desktop');
    expect(getPlatform(['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'])).toBe('mobile');
    expect(getPlatform(123 as any)).toBe('desktop');
  });

  it('still classifies regular user agents', () => {
    expect(getPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile')).toBe('mobile');
    expect(getPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('desktop');
  });
});

describe('getRateLimitBucket', () => {
  it('keeps IPv4 addresses and unwraps IPv4-mapped IPv6', () => {
    expect(getRateLimitBucket('203.0.113.5')).toBe('203.0.113.5');
    expect(getRateLimitBucket('::ffff:203.0.113.5')).toBe('203.0.113.5');
  });

  it('groups IPv6 addresses by /64', () => {
    expect(getRateLimitBucket('2001:db8:0:1::1')).toBe('2001:db8:0:1::/64');
    expect(getRateLimitBucket('2001:0db8:0000:0001:ffff:eeee:dddd:cccc')).toBe('2001:db8:0:1::/64');
    expect(getRateLimitBucket('::1')).toBe('0:0:0:0::/64');
  });

  it('falls back to a shared bucket for unusable input', () => {
    expect(getRateLimitBucket(undefined)).toBe('unknown');
    expect(getRateLimitBucket('not-an-ip')).toBe('unknown');
  });
});
