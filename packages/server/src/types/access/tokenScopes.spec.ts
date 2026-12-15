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
      isRouteAllowedForApiTokenScopes('get-/api/admin/meta/site', ['meta:write']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('put-/api/admin/meta/site', ['meta:write']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('put-/api/admin/meta/site', ['admin:full']),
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

  it('allows scoped public-mask preview for content:write while blocking mask settings and scan', () => {
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/setting/public-mask/preview', [
        'content:write',
      ]),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/setting/public-mask/preview', [
        'content:read',
      ]),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/setting/public-mask', ['content:write']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('put-/api/admin/setting/public-mask', ['content:write']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/setting/public-mask/scan', [
        'content:write',
      ]),
    ).toBe(false);
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/setting/login', ['content:write'])).toBe(
      false,
    );
  });

  it('supports pipeline:read, pipeline:draft, and nav:write without exposing delete/trigger/admin routes', () => {
    expect(normalizeApiTokenScopes(['nav:write', 'pipeline:read', 'pipeline:draft'])).toEqual([
      'pipeline:read',
      'pipeline:draft',
      'nav:write',
    ]);

    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/pipeline', ['pipeline:read']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/pipeline/config', ['pipeline:read']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/pipeline/:id', ['pipeline:read']),
    ).toBe(true);
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/log', ['pipeline:read'])).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/pipeline', ['pipeline:read']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('delete-/api/admin/pipeline/:id', ['pipeline:read']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/pipeline/trigger/:id', ['pipeline:read']),
    ).toBe(false);

    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/pipeline', ['pipeline:draft']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('put-/api/admin/pipeline/:id', ['pipeline:draft']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('delete-/api/admin/pipeline/:id', ['pipeline:draft']),
    ).toBe(false);
    expect(
      isRouteAllowedForApiTokenScopes('post-/api/admin/pipeline/trigger/:id', ['pipeline:draft']),
    ).toBe(false);

    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/nav-category', ['nav:write'])).toBe(
      true,
    );
    expect(isRouteAllowedForApiTokenScopes('post-/api/admin/nav-category', ['nav:write'])).toBe(
      true,
    );
    expect(
      isRouteAllowedForApiTokenScopes('put-/api/admin/nav-category/sort/update', ['nav:write']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('delete-/api/admin/nav-tool/:id', ['nav:write']),
    ).toBe(true);
    expect(
      isRouteAllowedForApiTokenScopes('put-/api/admin/nav-tool/sort/update', ['nav:write']),
    ).toBe(true);
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/icon', ['nav:write'])).toBe(false);
    expect(isRouteAllowedForApiTokenScopes('delete-/api/admin/log', ['pipeline:read'])).toBe(
      false,
    );
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/search/all', ['content:read'])).toBe(
      true,
    );
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/search/status', ['content:read'])).toBe(
      false,
    );
    expect(isRouteAllowedForApiTokenScopes('post-/api/admin/search/reindex', ['content:write'])).toBe(
      false,
    );
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/setting/search', ['content:read'])).toBe(
      false,
    );
    expect(isRouteAllowedForApiTokenScopes('post-/api/admin/search/reindex', ['admin:full'])).toBe(
      true,
    );
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/analysis', ['analytics:read'])).toBe(
      true,
    );
    expect(
      isRouteAllowedForApiTokenScopes('get-/api/admin/welcome/insights', ['analytics:read']),
    ).toBe(true);
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/analysis', ['content:read'])).toBe(
      false,
    );
    expect(isRouteAllowedForApiTokenScopes('post-/api/admin/analysis', ['analytics:read'])).toBe(
      false,
    );
  });
});
