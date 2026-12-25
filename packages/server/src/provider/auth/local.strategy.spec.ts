import { LocalStrategy } from './local.strategy';

const runPassportAuthenticate = (strategy: LocalStrategy, req: Record<string, any>) =>
  new Promise<{ outcome: 'success' | 'fail' | 'error'; value: any; status?: number }>((resolve) => {
    const context = Object.create(strategy);
    context.success = (user: any) => resolve({ outcome: 'success', value: user });
    context.fail = (challenge: any, status?: number) =>
      resolve({ outcome: 'fail', value: challenge, status });
    context.error = (err: any) => resolve({ outcome: 'error', value: err });
    context.authenticate(req, {});
  });

describe('LocalStrategy', () => {
  const createStrategy = () => {
    const authProvider = {
      validateUser: jest.fn(),
    };
    const strategy = new LocalStrategy(authProvider as any);
    return { strategy, authProvider };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('validate', () => {
    it('returns the authenticated user when credentials are valid', async () => {
      const { strategy, authProvider } = createStrategy();
      const user = { id: 0, name: 'admin', type: 'admin' };
      authProvider.validateUser.mockResolvedValue(user);

      await expect(strategy.validate('admin', 'correct-password')).resolves.toEqual(user);
      expect(authProvider.validateUser).toHaveBeenCalledWith('admin', 'correct-password');
    });

    it('returns the fail sentinel object when credentials are rejected', async () => {
      const { strategy, authProvider } = createStrategy();
      authProvider.validateUser.mockResolvedValue(null);

      await expect(strategy.validate('admin', 'wrong-password')).resolves.toEqual({ fail: true });
    });

    it('returns the fail sentinel object when validateUser resolves to undefined', async () => {
      const { strategy, authProvider } = createStrategy();
      authProvider.validateUser.mockResolvedValue(undefined);

      await expect(strategy.validate('unknown', 'password')).resolves.toEqual({ fail: true });
    });

    it('propagates unexpected errors from authProvider.validateUser', async () => {
      const { strategy, authProvider } = createStrategy();
      authProvider.validateUser.mockRejectedValue(new Error('auth backend down'));

      await expect(strategy.validate('admin', 'secret')).rejects.toThrow('auth backend down');
    });
  });

  describe('passport-local authenticate integration', () => {
    it('succeeds with the user from validate when username and password are present', async () => {
      const { strategy, authProvider } = createStrategy();
      const user = { id: 1, name: 'editor', type: 'collaborator' };
      authProvider.validateUser.mockResolvedValue(user);

      const result = await runPassportAuthenticate(strategy, {
        body: { username: 'editor', password: 'secret' },
      });

      expect(result).toEqual({ outcome: 'success', value: user });
      expect(authProvider.validateUser).toHaveBeenCalledWith('editor', 'secret');
    });

    it('passes the fail sentinel to passport success so AuthController can audit failed logins', async () => {
      const { strategy, authProvider } = createStrategy();
      authProvider.validateUser.mockResolvedValue(null);

      const result = await runPassportAuthenticate(strategy, {
        body: { username: 'admin', password: 'bad' },
      });

      expect(result).toEqual({ outcome: 'success', value: { fail: true } });
    });

    it('fails with 400 when username or password is missing from the request body', async () => {
      const { strategy, authProvider } = createStrategy();

      const missingPassword = await runPassportAuthenticate(strategy, {
        body: { username: 'admin' },
      });
      const missingUsername = await runPassportAuthenticate(strategy, {
        body: { password: 'secret' },
      });
      const emptyBody = await runPassportAuthenticate(strategy, {
        body: {},
      });

      expect(missingPassword.outcome).toBe('fail');
      expect(missingPassword.status).toBe(400);
      expect(missingUsername.outcome).toBe('fail');
      expect(missingUsername.status).toBe(400);
      expect(emptyBody.outcome).toBe('fail');
      expect(emptyBody.status).toBe(400);
      expect(authProvider.validateUser).not.toHaveBeenCalled();
    });

    it('forwards validate exceptions to passport error handler', async () => {
      const { strategy, authProvider } = createStrategy();
      const boom = new Error('database timeout');
      authProvider.validateUser.mockRejectedValue(boom);

      const result = await runPassportAuthenticate(strategy, {
        body: { username: 'admin', password: 'secret' },
      });

      expect(result).toEqual({ outcome: 'error', value: boom });
    });
  });
});
