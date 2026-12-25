import { AccessGuard } from './access.guard';

describe('AccessGuard', () => {
  const createRequest = (key: string, permissions?: string[]) => {
    const [method, ...pathParts] = key.split('-');
    return {
      route: {
        path: pathParts.join('-'),
        methods: {
          [method]: true,
        },
      },
      user: {
        id: 1,
        permissions,
      },
    };
  };

  it('denies zero-permission collaborators from reading private document APIs', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('get-/api/admin/document/:id', [])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/document/library/:id/export', [])),
    ).resolves.toBe(false);
  });

  it('denies zero-permission collaborators from reading article and draft editor data', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('get-/api/admin/article', [])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/article/:id', [])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/article/searchByLink', [])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/draft', [])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/draft/:id', [])),
    ).resolves.toBe(false);
  });

  it('allows document readers when they hold any document write permission', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('get-/api/admin/document/:id', ['document:update'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(
        createRequest('get-/api/admin/document/library/:id/export', ['document:create']),
      ),
    ).resolves.toBe(true);
  });

  it('allows article and draft readers when they hold matching write permissions', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('get-/api/admin/article', ['article:update'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/article/search', ['article:create'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/article/searchByLink', ['article:delete'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/draft', ['draft:update'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/draft/search', ['draft:publish'])),
    ).resolves.toBe(true);
  });

  it('keeps system takeover routes super-admin only even for collaborators with all permission', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('put-/api/admin/auth/', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/token/', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/backup/import', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/caddy/config', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/setting/login', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/search/all', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('put-/api/admin/meta/site', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/meta/social', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('delete-/api/admin/meta/link/:name', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/meta/menu/reset', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/analysis', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/log', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('delete-/api/admin/icon/:name', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('put-/api/admin/nav-category/sort/update', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/nav-tool', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/img/export', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/img/export/download', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('delete-/api/admin/img/all/delete', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/music', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/music/upload', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('delete-/api/admin/music/:sign', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('put-/api/admin/music/setting', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/music/playlist/update', ['all'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/font/upload', ['all'])),
    ).resolves.toBe(false);
  });

  it('keeps single-image upload and scoped image deletion available to collaborators while allowing super admins full access', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('post-/api/admin/img/upload', ['all'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createRequest('delete-/api/admin/img/:sign', ['img:delete'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest({
        route: { path: '/api/admin/img/export', methods: { post: true } },
        user: { id: 0 },
      }),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest({
        route: { path: '/api/admin/img/all/delete', methods: { delete: true } },
        user: { id: 0 },
      }),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest({
        route: { path: '/api/admin/music/upload', methods: { post: true } },
        user: { id: 0 },
      }),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest({
        route: { path: '/api/admin/font/upload', methods: { post: true } },
        user: { id: 0 },
      }),
    ).resolves.toBe(true);
  });

  it('still allows non-system collaborator routes for all-permission users', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('get-/api/admin/article', ['all'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/mindmap', ['all'])),
    ).resolves.toBe(true);
  });

  it('keeps explicitly public collaborator routes available without extra permissions', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('post-/api/admin/img/upload', [])),
    ).resolves.toBe(true);
    await expect(guard.validateRequest(createRequest('get-/api/admin/meta', []))).resolves.toBe(true);
  });

  it('fails closed for malformed permission data and malformed route metadata', async () => {
    const guard = new AccessGuard();
    const malformedPermissions = createRequest('get-/api/admin/article', undefined);
    malformedPermissions.user.permissions = 'all' as any;

    await expect(guard.validateRequest(malformedPermissions)).resolves.toBe(false);
    await expect(
      guard.validateRequest({ user: { id: 1, permissions: ['all'] } }),
    ).resolves.toBe(false);
  });

  it('enforces scopes for API tokens even though their subject id is 0', async () => {
    const guard = new AccessGuard();
    const createApiReq = (key: string, scopes?: string[]) => {
      const [method, ...pathParts] = key.split('-');
      return {
        route: {
          path: pathParts.join('-'),
          methods: {
            [method]: true,
          },
        },
        user: {
          id: 0,
          tokenType: 'api',
          scopes,
        },
      };
    };

    await expect(
      guard.validateRequest(
        createApiReq('post-/api/admin/article', ['content:read', 'content:write']),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createApiReq('get-/api/admin/article/', ['content:read'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createApiReq('get-/api/admin/token/verify', ['content:read'])),
    ).resolves.toBe(true);

    // Default content/media/comment tokens cannot access backup, token, auth, or settings APIs.
    await expect(
      guard.validateRequest(createApiReq('post-/api/admin/backup/clear-all', ['content:read', 'content:write'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createApiReq('get-/api/admin/token/', ['content:read', 'content:write'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createApiReq('put-/api/admin/auth/', ['content:write', 'meta:write'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createApiReq('put-/api/admin/setting/login', ['meta:write'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createApiReq('post-/api/admin/article', ['content:read'])),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest(createApiReq('post-/api/admin/article', [])),
    ).resolves.toBe(false);

    // Legacy or explicitly granted admin:full tokens keep full admin route access.
    await expect(
      guard.validateRequest(createApiReq('post-/api/admin/backup/clear-all', ['admin:full'])),
    ).resolves.toBe(true);
  });

  it('enforces collaborator permissions for article revisions and draft scheduling routes', async () => {
    const guard = new AccessGuard();

    await expect(
      guard.validateRequest(createRequest('get-/api/admin/article/:id/revisions', ['article:update'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(
        createRequest('get-/api/admin/article/:id/revisions/:revisionId', ['article:create']),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createRequest('get-/api/admin/article/:id/revisions', ['draft:publish'])),
    ).resolves.toBe(false);

    await expect(
      guard.validateRequest(
        createRequest('post-/api/admin/article/:id/revisions/:revisionId/restore', ['article:update']),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(
        createRequest('post-/api/admin/article/:id/revisions/:revisionId/restore', ['article:create']),
      ),
    ).resolves.toBe(false);

    await expect(
      guard.validateRequest(createRequest('post-/api/admin/draft/:id/schedule', ['draft:publish'])),
    ).resolves.toBe(true);
    await expect(
      guard.validateRequest(createRequest('post-/api/admin/draft/:id/schedule', ['draft:update'])),
    ).resolves.toBe(false);
  });

  it('restricts high-risk media scan and article maintenance routes to super admins and admin:full tokens', async () => {
    const guard = new AccessGuard();
    const highRiskRoutes = [
      'post-/api/admin/img/scan',
      'post-/api/admin/article/fix-negative-ids',
      'post-/api/admin/article/cleanup-temp-ids',
      'post-/api/admin/article/cleanup-duplicate-pathnames',
      'post-/api/admin/article/reorder',
    ];
    const createApiReq = (key: string, scopes?: string[]) => {
      const [method, ...pathParts] = key.split('-');
      return {
        route: {
          path: pathParts.join('-'),
          methods: { [method]: true },
        },
        user: {
          id: 0,
          tokenType: 'api',
          scopes,
        },
      };
    };

    for (const routeKey of highRiskRoutes) {
      const [method, ...pathParts] = routeKey.split('-');
      const path = pathParts.join('-');

      // Collaborators cannot invoke high-risk maintenance routes even with all permission.
      await expect(guard.validateRequest(createRequest(routeKey, ['all']))).resolves.toBe(false);

      // Scoped API tokens cannot invoke high-risk maintenance routes.
      await expect(
        guard.validateRequest(createApiReq(routeKey, ['content:read', 'content:write', 'media:upload'])),
      ).resolves.toBe(false);

      // Session super admin and admin:full API tokens remain allowed.
      await expect(
        guard.validateRequest({
          route: { path, methods: { [method]: true } },
          user: { id: 0 },
        }),
      ).resolves.toBe(true);
      await expect(
        guard.validateRequest(createApiReq(routeKey, ['admin:full'])),
      ).resolves.toBe(true);
    }
  });
});
