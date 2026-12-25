import { AuthProvider } from './auth.provider';

describe('AuthProvider', () => {
  const createProvider = () => {
    const usersService = {
      validateUser: jest.fn(),
    };
    const tokenProvider = {
      createToken: jest.fn(),
    };
    const provider = new AuthProvider(usersService as any, tokenProvider as any);
    return { provider, usersService, tokenProvider };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('validateUser', () => {
    it('returns the validated user object without the password field', async () => {
      const { provider, usersService } = createProvider();
      usersService.validateUser.mockResolvedValue({
        id: 0,
        name: 'admin',
        password: 'hashed-password',
        type: 'admin',
        nickname: 'Site Owner',
      });

      const result = await provider.validateUser('admin', 'secret');

      expect(usersService.validateUser).toHaveBeenCalledWith('admin', 'secret');
      expect(result).toEqual({
        id: 0,
        name: 'admin',
        type: 'admin',
        nickname: 'Site Owner',
      });
      expect(result).not.toHaveProperty('password');
    });

    it('returns null when user credentials are invalid', async () => {
      const { provider, usersService } = createProvider();
      usersService.validateUser.mockResolvedValue(null);

      await expect(provider.validateUser('admin', 'wrong')).resolves.toBeNull();
    });

    it('returns null when usersService resolves to undefined', async () => {
      const { provider, usersService } = createProvider();
      usersService.validateUser.mockResolvedValue(undefined);

      await expect(provider.validateUser('', '')).resolves.toBeNull();
    });

    it('propagates errors thrown by usersService.validateUser', async () => {
      const { provider, usersService } = createProvider();
      usersService.validateUser.mockRejectedValue(new Error('db unavailable'));

      await expect(provider.validateUser('admin', 'secret')).rejects.toThrow('db unavailable');
    });
  });

  describe('login', () => {
    it('creates a token and returns normalized user fields for a plain admin user', async () => {
      const { provider, tokenProvider } = createProvider();
      tokenProvider.createToken.mockResolvedValue('signed-jwt-token');

      const result = await provider.login({
        id: 0,
        name: 'admin',
        type: 'admin',
        nickname: 'Owner',
        permissions: ['all'],
      });

      expect(tokenProvider.createToken).toHaveBeenCalledWith({
        username: 'admin',
        sub: 0,
        type: 'admin',
        nickname: 'Owner',
        permissions: ['all'],
      });
      expect(result).toEqual({
        token: 'signed-jwt-token',
        user: {
          name: 'admin',
          id: 0,
          type: 'admin',
          nickname: 'Owner',
          permissions: ['all'],
        },
      });
    });

    it('prefers _doc fields when given a mongoose-style user document', async () => {
      const { provider, tokenProvider } = createProvider();
      tokenProvider.createToken.mockResolvedValue('collab-token');

      const result = await provider.login({
        id: 999,
        name: 'outer-name',
        type: 'admin',
        nickname: 'Outer',
        permissions: ['all'],
        _doc: {
          id: 7,
          name: 'editor',
          type: 'collaborator',
          nickname: 'Editor',
          permissions: ['article:edit'],
        },
      });

      expect(tokenProvider.createToken).toHaveBeenCalledWith({
        username: 'editor',
        sub: 7,
        type: 'collaborator',
        nickname: 'Editor',
        permissions: ['article:edit'],
      });
      expect(result).toEqual({
        token: 'collab-token',
        user: {
          name: 'editor',
          id: 7,
          type: 'collaborator',
          nickname: 'Editor',
          permissions: ['article:edit'],
        },
      });
    });

    it('normalizes missing or empty optional user fields to undefined', async () => {
      const { provider, tokenProvider } = createProvider();
      tokenProvider.createToken.mockResolvedValue('minimal-token');

      const result = await provider.login({
        id: 2,
        name: 'guest',
        type: '',
        nickname: null,
      });

      expect(tokenProvider.createToken).toHaveBeenCalledWith({
        username: 'guest',
        sub: 2,
        type: undefined,
        nickname: undefined,
        permissions: undefined,
      });
      expect(result).toEqual({
        token: 'minimal-token',
        user: {
          name: 'guest',
          id: 2,
          type: undefined,
          nickname: undefined,
          permissions: undefined,
        },
      });
    });

    it('propagates errors when token creation fails', async () => {
      const { provider, tokenProvider } = createProvider();
      tokenProvider.createToken.mockRejectedValue(new Error('token store failure'));

      await expect(provider.login({ id: 0, name: 'admin' })).rejects.toThrow('token store failure');
    });
  });
});
