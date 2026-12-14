import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { ApiTokenAuditInterceptor } from './api-token-audit.interceptor';

const createHttpContext = (overrides: {
  method?: string;
  path?: string;
  routePath?: string;
  params?: Record<string, any>;
  query?: Record<string, any>;
  body?: Record<string, any>;
  user?: Record<string, any>;
  ip?: string;
  resStatusCode?: number;
}) => {
  const req = {
    method: overrides.method ?? 'POST',
    path: overrides.path ?? '/api/admin/article',
    route: overrides.routePath ? { path: overrides.routePath } : undefined,
    params: overrides.params ?? {},
    query: overrides.query ?? {},
    body: overrides.body ?? {},
    user: overrides.user,
    socket: { remoteAddress: overrides.ip ?? '127.0.0.1' },
  };
  const res = {
    statusCode: overrides.resStatusCode ?? 200,
  };
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  } as unknown as ExecutionContext;
};

describe('ApiTokenAuditInterceptor', () => {
  it('logs mutating API token requests with target, statusCode, and ip', async () => {
    const logProvider = { logApiTokenAction: jest.fn() };
    const interceptor = new ApiTokenAuditInterceptor(logProvider as any);
    const context = createHttpContext({
      method: 'PUT',
      path: '/api/admin/article/42',
      routePath: '/api/admin/article/:id',
      params: { id: '42' },
      user: {
        tokenType: 'api',
        tokenName: 'mcp-writer',
        scopes: ['content:write'],
      },
      ip: '10.0.0.5',
    });

    const result = await lastValueFrom(
      interceptor.intercept(context, {
        handle: () => of({ statusCode: 200, data: { id: 42 } }),
      }),
    );

    expect(result).toEqual({ statusCode: 200, data: { id: 42 } });
    expect(logProvider.logApiTokenAction).toHaveBeenCalledWith({
      tokenName: 'mcp-writer',
      method: 'PUT',
      path: '/api/admin/article/42',
      routeKey: 'put-/api/admin/article/:id',
      target: '42',
      statusCode: 200,
      success: true,
      ip: '10.0.0.5',
      error: undefined,
      scopes: ['content:write'],
    });
  });

  it('captures response target id when request has no explicit id param and skips GET or session calls', async () => {
    const logProvider = { logApiTokenAction: jest.fn() };
    const interceptor = new ApiTokenAuditInterceptor(logProvider as any);

    await lastValueFrom(
      interceptor.intercept(
        createHttpContext({
          method: 'POST',
          path: '/api/admin/article',
          routePath: '/api/admin/article',
          user: { tokenType: 'api', tokenName: 'mcp-writer', scopes: ['content:write'] },
        }),
        { handle: () => of({ statusCode: 200, data: { id: 99 } }) },
      ),
    );
    expect(logProvider.logApiTokenAction).toHaveBeenCalledWith(
      expect.objectContaining({ target: '99', success: true }),
    );

    logProvider.logApiTokenAction.mockClear();

    await lastValueFrom(
      interceptor.intercept(
        createHttpContext({
          method: 'GET',
          path: '/api/admin/article',
          user: { tokenType: 'api', tokenName: 'mcp-reader', scopes: ['content:read'] },
        }),
        { handle: () => of({ statusCode: 200 }) },
      ),
    );
    await lastValueFrom(
      interceptor.intercept(
        createHttpContext({
          method: 'POST',
          path: '/api/admin/article',
          user: { tokenType: 'session', name: 'admin' },
        }),
        { handle: () => of({ statusCode: 200 }) },
      ),
    );
    expect(logProvider.logApiTokenAction).not.toHaveBeenCalled();
  });

  it('records failed API token mutations with HTTP exception status and rethrows', async () => {
    const logProvider = { logApiTokenAction: jest.fn() };
    const interceptor = new ApiTokenAuditInterceptor(logProvider as any);
    const context = createHttpContext({
      method: 'POST',
      path: '/api/admin/pipeline',
      routePath: '/api/admin/pipeline',
      body: { name: 'auto-deploy' },
      user: {
        tokenType: 'api',
        tokenName: 'pipeline-bot',
        scopes: ['pipeline:draft'],
      },
    });

    await expect(
      lastValueFrom(
        interceptor.intercept(context, {
          handle: () =>
            throwError(() => new ForbiddenException('Scoped API tokens cannot enable pipelines')),
        }),
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(logProvider.logApiTokenAction).toHaveBeenCalledWith({
      tokenName: 'pipeline-bot',
      method: 'POST',
      path: '/api/admin/pipeline',
      routeKey: 'post-/api/admin/pipeline',
      target: 'auto-deploy',
      statusCode: 403,
      success: false,
      ip: '127.0.0.1',
      error: 'Scoped API tokens cannot enable pipelines',
      scopes: ['pipeline:draft'],
    });
  });
});
