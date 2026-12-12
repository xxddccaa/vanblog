import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_API_TOKEN_SCOPES,
  isRouteAllowedForApiTokenScopes,
  normalizeApiTokenScopes,
  normalizeRouteKey,
} from './tokenScopes';

describe('tokenScopes', () => {
  it('defaults omitted scopes to least-privilege content/media/comment scopes', () => {
    expect(normalizeApiTokenScopes(undefined)).toEqual(DEFAULT_API_TOKEN_SCOPES);
    expect(normalizeApiTokenScopes(null)).toEqual(DEFAULT_API_TOKEN_SCOPES);
    expect(normalizeApiTokenScopes(['media:upload', 'content:read', 'media:upload'])).toEqual([
      'content:read',
      'media:upload',
    ]);
  });

  it('rejects empty, non-array, or unknown scopes', () => {
    expect(() => normalizeApiTokenScopes([])).toThrow(BadRequestException);
    expect(() => normalizeApiTokenScopes('content:read')).toThrow(BadRequestException);
    expect(() => normalizeApiTokenScopes(['content:read', 'unknown:scope'])).toThrow(
      BadRequestException,
    );
  });

  it('normalizes Nest route keys across repeated and trailing slashes', () => {
    expect(normalizeRouteKey('GET', '/api/admin/token//verify')).toBe('get-/api/admin/token/verify');
    expect(normalizeRouteKey('POST', '/api/admin/category/')).toBe('post-/api/admin/category');
  });

  it('blocks high-risk routes without admin:full while permitting explicit scope allowlists', () => {
    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/token/verify', ['content:read']),
    ).toBe(true);
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/token', ['content:read'])).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/img/upload', ['media:upload']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/img/scan', ['media:upload']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('delete-/api/admin/img/:sign', ['media:upload']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('put-/api/admin/meta/site', ['meta:write']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/comment/setting', ['comment:moderate']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('patch-/api/admin/comment/:id', ['comment:moderate']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/article/:id/revisions', ['content:read']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/article/:id/revisions/:revisionId', [
        'content:read',
      ]),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes(
        'post-/api/admin/article/:id/revisions/:revisionId/restore',
        ['content:read'],
      ),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes(
        'post-/api/admin/article/:id/revisions/:revisionId/restore',
        ['content:write'],
      ),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/draft/:id/schedule', ['content:write']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/draft/:id/schedule', ['content:read']),
    ).toBe(false);
  });
});
