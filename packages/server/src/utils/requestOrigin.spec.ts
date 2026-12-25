import { HttpException } from '@nestjs/common';
import {
  assertJsonRequest,
  assertSameOriginRequest,
  extractOriginParts,
  normalizeAuthority,
  resolveTrustedRequestProtocol,
} from './requestOrigin';

const buildError = (message: string) => new HttpException({ message }, 403);

const makeReq = (
  headers: Record<string, string>,
  extra: { secure?: boolean; protocol?: string } = {},
) => ({ headers, ...extra });

describe('requestOrigin', () => {
  describe('normalizeAuthority', () => {
    it('normalizes domains, trailing dots, default ports, and IPv6 literals without double brackets', () => {
      expect(normalizeAuthority('Blog.Example.COM.:443', '443')).toEqual({
        authority: 'blog.example.com',
        hostname: 'blog.example.com',
        port: '443',
      });
      expect(normalizeAuthority('example.com:8080', '80')).toEqual({
        authority: 'example.com:8080',
        hostname: 'example.com',
        port: '8080',
      });
      expect(normalizeAuthority('[::1]:3000', '80')).toEqual({
        authority: '[::1]:3000',
        hostname: '::1',
        port: '3000',
      });
      expect(normalizeAuthority('[::1]:80', '80')).toEqual({
        authority: '[::1]',
        hostname: '::1',
        port: '80',
      });
      expect(normalizeAuthority('[2001:DB8::1]:443', '443')).toEqual({
        authority: '[2001:db8::1]',
        hostname: '2001:db8::1',
        port: '443',
      });
    });

    it('rejects malformed authorities', () => {
      for (const raw of [
        '',
        '   ',
        'example.com/path',
        'user@example.com',
        '[::1',
        ':8080',
        '::1',
        'example.com:99999',
        'example.com:abc',
      ]) {
        expect(normalizeAuthority(raw)).toBeNull();
      }
    });
  });

  describe('extractOriginParts', () => {
    it('parses http and https origins including IPv6 hosts', () => {
      expect(extractOriginParts('http://[::1]:3000/post/1')).toEqual({
        origin: 'http://[::1]:3000',
        host: '[::1]:3000',
        hostname: '::1',
        protocol: 'http:',
      });
      expect(extractOriginParts('https://blog.example.com:443')).toEqual({
        origin: 'https://blog.example.com',
        host: 'blog.example.com',
        hostname: 'blog.example.com',
        protocol: 'https:',
      });
      expect(extractOriginParts('data:text/html,test')).toBeNull();
      expect(extractOriginParts('javascript:alert(1)')).toBeNull();
    });
  });

  describe('resolveTrustedRequestProtocol', () => {
    it('detects https directly and from trustedBaseUrl except for local dev hosts', () => {
      expect(resolveTrustedRequestProtocol(makeReq({}, { secure: true }))).toBe('https:');
      expect(resolveTrustedRequestProtocol(makeReq({}, { protocol: 'https' }))).toBe('https:');
      expect(
        resolveTrustedRequestProtocol(
          makeReq({ host: 'blog.example.com' }),
          'https://blog.example.com',
        ),
      ).toBe('https:');
      expect(
        resolveTrustedRequestProtocol(makeReq({ host: 'localhost:3000' }), 'https://blog.example.com'),
      ).toBeNull();
      expect(
        resolveTrustedRequestProtocol(makeReq({ host: '[::1]:3000' }), 'https://blog.example.com'),
      ).toBeNull();
    });
  });

  describe('assertSameOriginRequest', () => {
    it('accepts valid same-origin, IPv6, referer fallback, and same-origin fetch-site requests', () => {
      expect(() =>
        assertSameOriginRequest(
          makeReq({ host: 'blog.example.com', origin: 'https://blog.example.com' }, { secure: true }),
          buildError,
        ),
      ).not.toThrow();
      expect(() =>
        assertSameOriginRequest(
          makeReq({ host: '[::1]:3000', origin: 'http://[::1]:3000' }),
          buildError,
        ),
      ).not.toThrow();
      expect(() =>
        assertSameOriginRequest(
          makeReq({ host: 'blog.example.com', referer: 'https://blog.example.com/post/1' }),
          buildError,
        ),
      ).not.toThrow();
      expect(() =>
        assertSameOriginRequest(
          makeReq({ host: 'blog.example.com', 'sec-fetch-site': 'same-origin' }),
          buildError,
        ),
      ).not.toThrow();
    });

    it('rejects explicit Origin: null even when Referer or Sec-Fetch-Site look same-origin', () => {
      for (const headers of [
        { host: 'blog.example.com', origin: 'null' },
        { host: 'blog.example.com', origin: 'null', referer: 'https://blog.example.com/post/1' },
        { host: 'blog.example.com', origin: 'null', 'sec-fetch-site': 'same-origin' },
        { host: 'blog.example.com', origin: 'NULL', referer: 'https://blog.example.com/post/1' },
      ]) {
        expect(() => assertSameOriginRequest(makeReq(headers), buildError)).toThrow(HttpException);
      }
    });

    it('rejects protocol downgrade and cross-site requests', () => {
      expect(() =>
        assertSameOriginRequest(
          makeReq(
            { host: 'blog.example.com', origin: 'http://blog.example.com' },
            { secure: true },
          ),
          buildError,
        ),
      ).toThrow('Cross-scheme requests are not allowed');

      expect(() =>
        assertSameOriginRequest(
          makeReq({ host: 'blog.example.com', 'sec-fetch-site': 'same-origin' }),
          buildError,
          { trustedBaseUrl: 'https://blog.example.com' },
        ),
      ).toThrow('Cross-scheme requests are not allowed');

      expect(() =>
        assertSameOriginRequest(
          makeReq({ host: 'blog.example.com', origin: 'https://evil.example.net' }),
          buildError,
        ),
      ).toThrow('Cross-site requests are not allowed');

      expect(() =>
        assertSameOriginRequest(
          makeReq({ host: 'blog.example.com', 'sec-fetch-site': 'cross-site' }),
          buildError,
        ),
      ).toThrow('Cross-site requests are not allowed');
    });
  });

  describe('assertJsonRequest', () => {
    it('accepts application/json and rejects other content types', () => {
      expect(() =>
        assertJsonRequest(makeReq({ 'content-type': 'application/json; charset=utf-8' }), buildError),
      ).not.toThrow();
      for (const contentType of ['', 'text/plain', 'application/x-www-form-urlencoded', 'application/jsonp']) {
        expect(() => assertJsonRequest(makeReq({ 'content-type': contentType }), buildError)).toThrow(
          HttpException,
        );
      }
    });
  });
});
