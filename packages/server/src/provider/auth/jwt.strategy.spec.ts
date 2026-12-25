import { JwtService } from '@nestjs/jwt';
import { JwtStrategy } from './jwt.strategy';

const TEST_JWT_SECRET = 'unit-test-jwt-secret-key';

const runPassportAuthenticate = (strategy: JwtStrategy, req: Record<string, any>) =>
  new Promise<{ outcome: 'success' | 'fail' | 'error'; value: any }>((resolve) => {
    const context = Object.create(strategy);
    context.success = (user: any) => resolve({ outcome: 'success', value: user });
    context.fail = (challenge: any) => resolve({ outcome: 'fail', value: challenge });
    context.error = (err: any) => resolve({ outcome: 'error', value: err });
    context.authenticate(req, {});
  });

describe('JwtStrategy', () => {
  let originalJwtSecret: unknown;

  beforeEach(() => {
    originalJwtSecret = (global as any).jwtSecret;
    (global as any).jwtSecret = TEST_JWT_SECRET;
  });

  afterEach(() => {
    if (originalJwtSecret === undefined) {
      delete (global as any).jwtSecret;
    } else {
      (global as any).jwtSecret = originalJwtSecret;
    }
    jest.clearAllMocks();
  });

  const createStrategy = () => {
    const userProvider = {
      getCollaboratorById: jest.fn(),
      getUser: jest.fn(),
    };
    const metaProvider = {
      getSiteInfo: jest.fn(),
    };
    const strategy = new JwtStrategy(userProvider as any, metaProvider as any);
    return { strategy, userProvider, metaProvider };
  };

  describe('constructor', () => {
    it('throws when global.jwtSecret is not initialized', () => {
      delete (global as any).jwtSecret;

      expect(() => new JwtStrategy({} as any, {} as any)).toThrow();
    });
  });

  describe('validate', () => {
    it('resolves super admin nickname from siteInfo.author first when sub is 0', async () => {
      const { strategy, userProvider, metaProvider } = createStrategy();
      userProvider.getUser.mockResolvedValue({ name: 'admin', nickname: 'DB Nick' });
      metaProvider.getSiteInfo.mockResolvedValue({ author: 'Site Author' });

      const payload = {
        username: 'admin',
        sub: 0,
        type: 'admin',
        nickname: 'Payload Nick',
        tokenType: 'session',
      };

      const result = await strategy.validate(payload);

      expect(userProvider.getUser).toHaveBeenCalledTimes(1);
      expect(metaProvider.getSiteInfo).toHaveBeenCalledTimes(1);
      expect(userProvider.getCollaboratorById).not.toHaveBeenCalled();
      expect(result).toEqual({
        name: 'admin',
        id: 0,
        username: 'admin',
        sub: 0,
        type: 'admin',
        nickname: 'Site Author',
        tokenType: 'session',
        scopes: undefined,
      });
      // Ensure the incoming decoded payload is not mutated in place.
      expect(payload.nickname).toBe('Payload Nick');
    });

    it('falls back through user.nickname, payload.nickname, and payload.username for sub 0', async () => {
      const { strategy, userProvider, metaProvider } = createStrategy();

      metaProvider.getSiteInfo.mockResolvedValue({ author: '' });
      userProvider.getUser.mockResolvedValue({ nickname: 'User Nick' });
      await expect(
        strategy.validate({ username: 'admin', sub: 0, nickname: 'Token Nick' }),
      ).resolves.toMatchObject({ nickname: 'User Nick' });

      metaProvider.getSiteInfo.mockResolvedValue(null);
      userProvider.getUser.mockResolvedValue({ nickname: '' });
      await expect(
        strategy.validate({ username: 'admin', sub: '0', nickname: 'Token Nick' }),
      ).resolves.toMatchObject({ nickname: 'Token Nick', id: '0' });

      metaProvider.getSiteInfo.mockResolvedValue({});
      userProvider.getUser.mockResolvedValue(null);
      await expect(strategy.validate({ username: 'admin', sub: 0 })).resolves.toMatchObject({
        nickname: 'admin',
      });
    });

    it('loads fresh collaborator permissions and nickname from DB for non-zero sub', async () => {
      const { strategy, userProvider, metaProvider } = createStrategy();
      userProvider.getCollaboratorById.mockResolvedValue({
        id: 12,
        nickname: 'Fresh Editor',
        permissions: ['article:read'],
      });

      const result = await strategy.validate({
        username: 'editor',
        sub: 12,
        type: 'collaborator',
        nickname: 'Stale Editor',
        permissions: ['all'],
        tokenType: 'session',
      });

      expect(userProvider.getCollaboratorById).toHaveBeenCalledWith(12);
      expect(userProvider.getUser).not.toHaveBeenCalled();
      expect(metaProvider.getSiteInfo).not.toHaveBeenCalled();
      expect(result).toEqual({
        name: 'editor',
        id: 12,
        username: 'editor',
        sub: 12,
        type: 'collaborator',
        nickname: 'Fresh Editor',
        permissions: ['article:read'],
        tokenType: 'session',
        scopes: undefined,
      });
    });

    it('clears stale collaborator permissions when the collaborator record no longer exists', async () => {
      const { strategy, userProvider } = createStrategy();
      userProvider.getCollaboratorById.mockResolvedValue(null);

      const result = await strategy.validate({
        username: 'removed-editor',
        sub: 42,
        nickname: 'Old Nick',
        permissions: ['article:write'],
      });

      expect(result.permissions).toBeUndefined();
      expect(result.nickname).toBeUndefined();
      expect(result.id).toBe(42);
      expect(result.name).toBe('removed-editor');
    });

    it('preserves array scopes and drops non-array scopes', async () => {
      const { strategy, userProvider, metaProvider } = createStrategy();
      userProvider.getUser.mockResolvedValue({ nickname: 'Bot' });
      metaProvider.getSiteInfo.mockResolvedValue({});

      const withArrayScopes = await strategy.validate({
        username: 'api-bot',
        sub: 0,
        tokenType: 'api',
        scopes: ['content:read', 'content:write'],
      });
      expect(withArrayScopes.tokenType).toBe('api');
      expect(withArrayScopes.scopes).toEqual(['content:read', 'content:write']);

      const withInvalidScopes = await strategy.validate({
        username: 'api-bot',
        sub: 0,
        tokenType: 'api',
        scopes: 'admin:full',
      });
      expect(withInvalidScopes.scopes).toBeUndefined();
    });

    it('propagates lookup errors from userProvider or metaProvider', async () => {
      const { strategy, userProvider, metaProvider } = createStrategy();
      userProvider.getCollaboratorById.mockRejectedValue(new Error('collaborator query failed'));

      await expect(strategy.validate({ username: 'editor', sub: 3 })).rejects.toThrow(
        'collaborator query failed',
      );

      userProvider.getUser.mockResolvedValue({ nickname: 'Owner' });
      metaProvider.getSiteInfo.mockRejectedValue(new Error('meta query failed'));

      await expect(strategy.validate({ username: 'admin', sub: 0 })).rejects.toThrow(
        'meta query failed',
      );
    });
  });

  describe('passport JWT extraction and verification', () => {
    const jwtService = new JwtService({ secret: TEST_JWT_SECRET });

    it('extracts and verifies a valid token from the token header', async () => {
      const { strategy, userProvider, metaProvider } = createStrategy();
      userProvider.getUser.mockResolvedValue({ nickname: 'Owner' });
      metaProvider.getSiteInfo.mockResolvedValue({ author: 'Blog Owner' });
      const token = jwtService.sign({ username: 'admin', sub: 0, tokenType: 'session' });

      const result = await runPassportAuthenticate(strategy, {
        headers: { token },
      });

      expect(result.outcome).toBe('success');
      expect(result.value).toMatchObject({
        id: 0,
        name: 'admin',
        nickname: 'Blog Owner',
        tokenType: 'session',
      });
    });

    it('fails authentication when the token header is absent even if Authorization Bearer is sent', async () => {
      const { strategy, userProvider } = createStrategy();
      const token = jwtService.sign({ username: 'admin', sub: 0 });

      const result = await runPassportAuthenticate(strategy, {
        headers: { authorization: `Bearer ${token}` },
      });

      expect(result.outcome).toBe('fail');
      expect(userProvider.getUser).not.toHaveBeenCalled();
    });

    it('fails authentication when the token signature is invalid or expired', async () => {
      const { strategy, userProvider } = createStrategy();
      const badSecretJwt = new JwtService({ secret: 'wrong-secret' }).sign({
        username: 'admin',
        sub: 0,
      });
      const expiredJwt = jwtService.sign({ username: 'admin', sub: 0 }, { expiresIn: -10 });

      const invalidResult = await runPassportAuthenticate(strategy, {
        headers: { token: badSecretJwt },
      });
      const expiredResult = await runPassportAuthenticate(strategy, {
        headers: { token: expiredJwt },
      });

      expect(invalidResult.outcome).toBe('fail');
      expect(expiredResult.outcome).toBe('fail');
      expect(userProvider.getUser).not.toHaveBeenCalled();
    });
  });
});
