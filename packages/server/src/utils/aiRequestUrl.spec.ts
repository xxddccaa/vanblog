jest.mock('node:dns', () => {
  const actual = jest.requireActual('node:dns');
  return { ...actual, lookup: jest.fn() };
});

import { BadRequestException } from '@nestjs/common';
import * as dns from 'node:dns';
import {
  assertSafeOutboundHostname,
  getSafeOutboundAxiosConfig,
  isMetadataOutboundIp,
  isPublicOutboundIp,
  normalizeAiRequestBaseUrl,
  normalizeSafeOutboundHttpUrl,
} from './aiRequestUrl';

describe('aiRequestUrl SSRF protections', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('blocks loopback, private IPv4, CGNAT, special-use ranges, and bracketed IPv6 literals', () => {
    for (const url of [
      'http://localhost:3000/v1',
      'http://localhost.:3000/v1',
      'http://127.0.0.1:11434/v1',
      'http://0.1.2.3/v1',
      'http://100.64.0.1/v1',
      'http://192.0.0.1/v1',
      'http://198.18.0.1/v1',
      'http://198.19.255.254/v1',
      'http://224.0.0.1/v1',
      'http://240.0.0.1/v1',
      'http://255.255.255.255/v1',
      'http://[::1]:3011/v1',
      'http://[0:0:0:0:0:0:0:1]/v1',
      'http://[::ffff:127.0.0.1]:5432/v1',
      'http://[fd00:ec2::254]/latest/meta-data',
      'http://[fe80::1]/v1',
      'http://[ff02::1]/v1',
      'http://[64:ff9b:1::1]/v1',
      'http://[2002:7f00:1::]/v1',
      'http://[2001:0::1]/v1',
    ]) {
      expect(() => normalizeAiRequestBaseUrl(url)).toThrow(BadRequestException);
    }

    expect(() => normalizeAiRequestBaseUrl('')).toThrow('AI base URL must not be empty');
    expect(() => normalizeSafeOutboundHttpUrl('http://127.0.0.1/x')).toThrow(
      'Request URL must not target private or loopback addresses',
    );

    expect(normalizeAiRequestBaseUrl('https://api.siliconflow.cn/v1/')).toBe(
      'https://api.siliconflow.cn/v1',
    );
  });

  it('rejects single-label container hostnames when enabled', () => {
    for (const url of [
      'http://caddy/hook',
      'http://website:3001/hook',
      'http://redis:6379/hook',
      'http://postgres:5432/hook',
    ]) {
      expect(() =>
        normalizeSafeOutboundHttpUrl(url, 'Webhook URL', {
          rejectSingleLabelHostname: true,
        }),
      ).toThrow(BadRequestException);
    }

    expect(
      normalizeSafeOutboundHttpUrl('https://hooks.example.com/comment', 'Webhook URL', {
        rejectSingleLabelHostname: true,
      }),
    ).toBe('https://hooks.example.com/comment');
  });

  it('evaluates DNS-resolved IPv4 and IPv6 addresses consistently and disables axios proxy bypass', () => {
    expect(isPublicOutboundIp('::1')).toBe(false);
    expect(isPublicOutboundIp('0::1')).toBe(false);
    expect(isPublicOutboundIp('0::0')).toBe(false);
    expect(isPublicOutboundIp('::ffff:127.0.0.1')).toBe(false);
    expect(isPublicOutboundIp('::ffff:7f00:1')).toBe(false);
    expect(isPublicOutboundIp('0:0:0:0:0:ffff:127.0.0.1')).toBe(false);
    expect(isPublicOutboundIp('0:0:0:0:0:ffff:169.254.169.254')).toBe(false);
    expect(isPublicOutboundIp('::127.0.0.1')).toBe(false);
    expect(isPublicOutboundIp('::169.254.169.254')).toBe(false);
    expect(isPublicOutboundIp('::ffff:0:127.0.0.1')).toBe(false);
    expect(isPublicOutboundIp('64:ff9b::169.254.169.254')).toBe(false);
    expect(isPublicOutboundIp('64:ff9b::8.8.8.8')).toBe(false);
    expect(isPublicOutboundIp('fc00::1')).toBe(false);
    expect(isPublicOutboundIp('ff02::1')).toBe(false);
    expect(isPublicOutboundIp('64:ff9b:1::1')).toBe(false);
    expect(isPublicOutboundIp('2002:7f00:1::')).toBe(false);
    expect(isPublicOutboundIp('2001:0::1')).toBe(false);
    expect(isPublicOutboundIp('100.64.1.2')).toBe(false);
    expect(isPublicOutboundIp('192.0.0.1')).toBe(false);
    expect(isPublicOutboundIp('198.18.0.1')).toBe(false);
    expect(isPublicOutboundIp('198.19.255.254')).toBe(false);
    expect(isPublicOutboundIp('224.0.0.1')).toBe(false);
    expect(isPublicOutboundIp('239.255.255.255')).toBe(false);
    expect(isPublicOutboundIp('240.0.0.1')).toBe(false);
    expect(isPublicOutboundIp('255.255.255.255')).toBe(false);
    expect(isPublicOutboundIp('8.8.8.8')).toBe(true);
    expect(isPublicOutboundIp('::ffff:8.8.8.8')).toBe(true);
    expect(isPublicOutboundIp('2606:4700:4700::1111')).toBe(true);

    expect(isMetadataOutboundIp('169.254.169.254')).toBe(true);
    expect(isMetadataOutboundIp('100.100.100.200')).toBe(true);
    expect(isMetadataOutboundIp('::ffff:169.254.169.254')).toBe(true);
    expect(isMetadataOutboundIp('0:0:0:0:0:ffff:169.254.169.254')).toBe(true);
    expect(isMetadataOutboundIp('::169.254.169.254')).toBe(true);
    expect(isMetadataOutboundIp('::ffff:0:169.254.169.254')).toBe(true);
    expect(isMetadataOutboundIp('64:ff9b::169.254.169.254')).toBe(true);
    expect(isMetadataOutboundIp('fd00:ec2::254')).toBe(true);
    expect(isMetadataOutboundIp('10.0.0.5')).toBe(false);
    expect(isMetadataOutboundIp('8.8.8.8')).toBe(false);

    const config = getSafeOutboundAxiosConfig('https://api.openai.com/v1');
    expect(config).toMatchObject({
      maxRedirects: 0,
      timeout: 10_000,
      proxy: false,
    });
    expect(config.httpAgent).toBeDefined();
    expect(config.httpsAgent).toBeDefined();
  });

  it('validates outbound hostnames via DNS and keeps cloud metadata blocked even when allowPrivate is true', async () => {
    const lookupMock = dns.lookup as unknown as jest.Mock;
    lookupMock.mockImplementation((hostname: string, _opts: any, cb: any) => {
      if (hostname === 'public.example.com') {
        cb(null, [{ address: '93.184.216.34', family: 4 }]);
        return;
      }
      if (hostname === 'rebind.example.com') {
        cb(null, [
          { address: '93.184.216.34', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ]);
        return;
      }
      if (hostname === 'metadata.example.com') {
        cb(null, [{ address: '169.254.169.254', family: 4 }]);
        return;
      }
      if (hostname === 'mailhog') {
        cb(null, [{ address: '10.0.0.20', family: 4 }]);
        return;
      }
      cb(new Error('unexpected host'));
    });

    await expect(assertSafeOutboundHostname('public.example.com')).resolves.toBe('93.184.216.34');
    await expect(assertSafeOutboundHostname('rebind.example.com')).rejects.toThrow();
    await expect(assertSafeOutboundHostname('127.0.0.1')).rejects.toThrow();
    await expect(assertSafeOutboundHostname('mailhog')).rejects.toThrow();
    await expect(assertSafeOutboundHostname('169.254.169.254', { allowPrivate: true })).rejects.toThrow();
    await expect(
      assertSafeOutboundHostname('[0:0:0:0:0:ffff:169.254.169.254]', { allowPrivate: true }),
    ).rejects.toThrow();
    await expect(assertSafeOutboundHostname('[::169.254.169.254]', { allowPrivate: true })).rejects.toThrow();
    await expect(
      assertSafeOutboundHostname('[64:ff9b::169.254.169.254]', { allowPrivate: true }),
    ).rejects.toThrow();
    await expect(assertSafeOutboundHostname('[0::1]')).rejects.toThrow();
    await expect(assertSafeOutboundHostname('[0::0]')).rejects.toThrow();
    await expect(assertSafeOutboundHostname('[0:0:0:0:0:ffff:127.0.0.1]')).rejects.toThrow();
    await expect(assertSafeOutboundHostname('[::127.0.0.1]')).rejects.toThrow();
    await expect(assertSafeOutboundHostname('[0::1]', { allowPrivate: true })).resolves.toBe('0::1');
    await expect(
      assertSafeOutboundHostname('metadata.example.com', { allowPrivate: true }),
    ).rejects.toThrow();
    await expect(assertSafeOutboundHostname('127.0.0.1', { allowPrivate: true })).resolves.toBe(
      '127.0.0.1',
    );
    await expect(assertSafeOutboundHostname('mailhog', { allowPrivate: true })).resolves.toBe(
      '10.0.0.20',
    );
  });
});
