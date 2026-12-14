import { BadRequestException } from '@nestjs/common';
import {
  getSafeOutboundAxiosConfig,
  isPublicOutboundIp,
  normalizeAiRequestBaseUrl,
} from './aiRequestUrl';

describe('aiRequestUrl SSRF protections', () => {
  it('blocks loopback, private IPv4, CGNAT, and bracketed IPv6 literals', () => {
    for (const url of [
      'http://localhost:3000/v1',
      'http://127.0.0.1:11434/v1',
      'http://0.1.2.3/v1',
      'http://100.64.0.1/v1',
      'http://[::1]:3011/v1',
      'http://[0:0:0:0:0:0:0:1]/v1',
      'http://[::ffff:127.0.0.1]:5432/v1',
      'http://[fd00:ec2::254]/latest/meta-data',
      'http://[fe80::1]/v1',
    ]) {
      expect(() => normalizeAiRequestBaseUrl(url)).toThrow(BadRequestException);
    }

    expect(normalizeAiRequestBaseUrl('https://api.siliconflow.cn/v1/')).toBe(
      'https://api.siliconflow.cn/v1',
    );
  });

  it('evaluates DNS-resolved IPv4 and IPv6 addresses consistently', () => {
    expect(isPublicOutboundIp('::1')).toBe(false);
    expect(isPublicOutboundIp('::ffff:127.0.0.1')).toBe(false);
    expect(isPublicOutboundIp('::ffff:7f00:1')).toBe(false);
    expect(isPublicOutboundIp('fc00::1')).toBe(false);
    expect(isPublicOutboundIp('100.64.1.2')).toBe(false);
    expect(isPublicOutboundIp('8.8.8.8')).toBe(true);
    expect(isPublicOutboundIp('2606:4700:4700::1111')).toBe(true);
    expect(getSafeOutboundAxiosConfig('https://api.openai.com/v1')).toMatchObject({
      maxRedirects: 0,
      timeout: 10_000,
    });
  });
});
