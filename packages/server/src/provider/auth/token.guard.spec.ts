import { UnauthorizedException } from '@nestjs/common';
import { TokenGuard } from './token.guard';

describe('TokenGuard', () => {
  it('attaches tokenType, DB scopes, and tokenName onto request.user for valid API tokens', async () => {
    const touchTokenLastUsed = jest.fn().mockResolvedValue(undefined);
    const guard = new TokenGuard({
      getActiveTokenContext: jest.fn().mockResolvedValue({
        record: {
          token: 'sha256:mcp',
          name: 'mcp-bot',
          userId: 666666,
          scopes: ['content:read', 'content:write'],
        },
        payload: { sub: 0, username: 'mcp-bot', tokenType: 'api', scopes: ['admin:full'] },
        tokenType: 'api',
        scopes: ['content:read', 'content:write'],
      }),
      touchTokenLastUsed,
    } as any);

    const req: any = {
      headers: { token: 'api-jwt' },
      user: { id: 0, name: 'mcp-bot' },
    };

    await expect(guard.validateRequest(req)).resolves.toBe(true);
    expect(req.user.tokenType).toBe('api');
    expect(req.user.scopes).toEqual(['content:read', 'content:write']);
    expect(req.user.tokenName).toBe('mcp-bot');
    expect(touchTokenLastUsed).toHaveBeenCalledWith('sha256:mcp');
  });

  it('marks regular user tokens as session without overriding admin access', async () => {
    const touchTokenLastUsed = jest.fn().mockResolvedValue(undefined);
    const guard = new TokenGuard({
      getActiveTokenContext: jest.fn().mockResolvedValue({
        record: { token: 'sha256:session', userId: 0 },
        payload: { sub: 0, username: 'admin', type: 'admin' },
        tokenType: 'session',
        scopes: undefined,
      }),
      touchTokenLastUsed,
    } as any);

    const req: any = {
      headers: { token: 'session-jwt' },
      user: { id: 0, name: 'admin' },
    };

    await expect(guard.validateRequest(req)).resolves.toBe(true);
    expect(req.user.tokenType).toBe('session');
    expect(req.user.scopes).toBeUndefined();
    expect(touchTokenLastUsed).not.toHaveBeenCalled();
  });

  it('throws UnauthorizedException when token context is null', async () => {
    const guard = new TokenGuard({
      getActiveTokenContext: jest.fn().mockResolvedValue(null),
    } as any);

    await expect(
      guard.validateRequest({ headers: { token: 'revoked' } } as any),
    ).rejects.toThrow(UnauthorizedException);
  });
});
