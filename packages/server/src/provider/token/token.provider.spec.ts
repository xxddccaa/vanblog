import { TokenProvider } from './token.provider';

describe('TokenProvider', () => {
  it('stores only a SHA-256 digest for newly issued API tokens and limits them to 90 days', async () => {
    const createdRecord = {
      toObject: jest.fn(function () {
        return this;
      }),
    } as any;
    const tokenModel = {
      create: jest.fn(async (payload) => Object.assign(createdRecord, payload)),
    };
    const jwtService = {
      sign: jest.fn().mockReturnValue('header.payload.signature'),
    };
    const structuredDataService = {
      upsertToken: jest.fn(),
    };
    const provider = new TokenProvider(
      tokenModel as any,
      jwtService as any,
      {} as any,
      structuredDataService as any,
    );

    await expect(provider.createAPIToken('deploy')).resolves.toBe(
      'header.payload.signature',
    );
    expect(jwtService.sign).toHaveBeenCalledWith(
      expect.objectContaining({
        sub: 0,
        username: 'deploy',
        role: 'admin',
        tokenType: 'api',
        scopes: ['content:read', 'content:write', 'media:upload', 'comment:moderate'],
      }),
      { expiresIn: 60 * 60 * 24 * 90 },
    );
    expect(tokenModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        expiresIn: 60 * 60 * 24 * 90,
        token: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
        scopes: ['content:read', 'content:write', 'media:upload', 'comment:moderate'],
      }),
    );
    expect(tokenModel.create.mock.calls[0][0].token).not.toContain(
      'header.payload.signature',
    );
  });

  it('persists explicit scopes and treats unset legacy API token scopes as admin:full', async () => {
    const createdRecord = {
      toObject: jest.fn(function () {
        return this;
      }),
    } as any;
    const tokenModel = {
      create: jest.fn(async (payload) => Object.assign(createdRecord, payload)),
    };
    const jwtService = {
      sign: jest.fn().mockReturnValue('scoped.jwt.token'),
      verifyAsync: jest
        .fn()
        .mockResolvedValueOnce({ sub: 0, username: 'mcp', tokenType: 'api', scopes: ['content:read'] })
        .mockResolvedValueOnce({ sub: 0, username: 'legacy', role: 'admin' }),
    };
    const structuredDataService = {
      upsertToken: jest.fn(),
      getTokenByToken: jest
        .fn()
        .mockResolvedValueOnce({
          token: 'sha256:scoped',
          userId: 666666,
          name: 'mcp',
          disabled: false,
          scopes: ['content:read'],
        })
        .mockResolvedValueOnce({
          token: 'sha256:legacy',
          userId: 666666,
          name: 'legacy',
          disabled: false,
        }),
      isInitialized: jest.fn().mockReturnValue(true),
    };
    const provider = new TokenProvider(
      tokenModel as any,
      jwtService as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.createAPIToken('mcp', ['content:read']);
    expect(tokenModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ scopes: ['content:read'] }),
    );

    const scopedContext = await provider.getActiveTokenContext('scoped-jwt');
    expect(scopedContext?.tokenType).toBe('api');
    expect(scopedContext?.scopes).toEqual(['content:read']);

    const legacyContext = await provider.getActiveTokenContext('legacy-jwt');
    expect(legacyContext?.tokenType).toBe('api');
    expect(legacyContext?.scopes).toEqual(['admin:full']);
  });

  it('keeps token import synchronized with PG incrementally instead of rebuilding all structured tokens', async () => {
    const tokenModel = {
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const structuredDataService = {
      upsertToken: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new TokenProvider(
      tokenModel as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.importTokens([{ token: 'abc', userId: 1, disabled: false }]);

    expect(tokenModel.updateOne).toHaveBeenCalledWith(
      { token: 'abc' },
      { token: 'abc', userId: 1, disabled: false },
      { upsert: true },
    );
    expect(structuredDataService.upsertToken).toHaveBeenCalledWith({
      token: 'abc',
      userId: 1,
      disabled: false,
    });
  });

  it('rejects tokens that exist in storage but fail JWT verification', async () => {
    const provider = new TokenProvider(
      {
        findOne: jest.fn(),
      } as any,
      {
        verifyAsync: jest.fn().mockRejectedValue(new Error('jwt expired')),
      } as any,
      {} as any,
      {
        getTokenByToken: jest.fn().mockResolvedValue({
          token: 'abc',
          disabled: false,
        }),
        isInitialized: jest.fn().mockReturnValue(true),
      } as any,
    );

    await expect(provider.checkToken('abc')).resolves.toBe(false);
  });

  it('accepts only admin-like payloads for admin token checks', async () => {
    const provider = new TokenProvider(
      {
        findOne: jest.fn(),
      } as any,
      {
        verifyAsync: jest
          .fn()
          .mockResolvedValueOnce({ sub: 0, type: 'admin' })
          .mockResolvedValueOnce({ sub: 2, type: 'collaborator' }),
      } as any,
      {} as any,
      {
        getTokenByToken: jest
          .fn()
          .mockResolvedValueOnce({ token: 'admin-token', disabled: false })
          .mockResolvedValueOnce({ token: 'collab-token', disabled: false }),
        isInitialized: jest.fn().mockReturnValue(true),
      } as any,
    );

    await expect(provider.checkAdminToken('admin-token')).resolves.toBe(true);
    await expect(provider.checkAdminToken('collab-token')).resolves.toBe(false);
  });

  it('rejects API tokens for super-admin session checks used by public preview flows', async () => {
    const provider = new TokenProvider(
      {
        findOne: jest.fn(),
      } as any,
      {
        verifyAsync: jest
          .fn()
          .mockResolvedValueOnce({ sub: 0, role: 'admin' })
          .mockResolvedValueOnce({ sub: 0, type: 'admin' }),
      } as any,
      {} as any,
      {
        getTokenByToken: jest
          .fn()
          .mockResolvedValueOnce({ token: 'api-token', userId: 666666, disabled: false })
          .mockResolvedValueOnce({ token: 'session-token', userId: 0, disabled: false })
          .mockResolvedValueOnce({ token: 'session-token', userId: 0, disabled: false }),
        isInitialized: jest.fn().mockReturnValue(true),
      } as any,
    );

    await expect(provider.checkSuperAdminSessionToken('api-token')).resolves.toBe(false);
    await expect(provider.checkSuperAdminSessionToken('session-token')).resolves.toBe(true);
  });

  it('throttles lastUsedAt updates per stored token and swallows persistence errors', async () => {
    const tokenModel = {
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const structuredDataService = {
      updateTokenLastUsedAt: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new TokenProvider(
      tokenModel as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    try {
      await provider.touchTokenLastUsed('sha256:token-1');
      await provider.touchTokenLastUsed('sha256:token-1');
      expect(tokenModel.updateOne).toHaveBeenCalledTimes(1);
      expect(structuredDataService.updateTokenLastUsedAt).toHaveBeenCalledTimes(1);
      expect(structuredDataService.updateTokenLastUsedAt).toHaveBeenCalledWith(
        'sha256:token-1',
        new Date(1_700_000_000_000),
      );

      nowSpy.mockReturnValue(1_700_000_065_000);
      await provider.touchTokenLastUsed('sha256:token-1');
      expect(tokenModel.updateOne).toHaveBeenCalledTimes(2);
      expect(structuredDataService.updateTokenLastUsedAt).toHaveBeenCalledTimes(2);

      structuredDataService.updateTokenLastUsedAt.mockRejectedValueOnce(new Error('db busy'));
      await expect(provider.touchTokenLastUsed('sha256:token-2')).resolves.toBeUndefined();
      await expect(provider.touchTokenLastUsed('sha256:token-2')).resolves.toBeUndefined();
      expect(structuredDataService.updateTokenLastUsedAt).toHaveBeenCalledTimes(4);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
