import { UnauthorizedException } from '@nestjs/common';
import { config } from 'src/config';
import { AuthController, isTimingSafeStringEqual } from './auth.controller';

jest.mock('src/provider/log/utils', () => ({
  ...jest.requireActual('src/provider/log/utils'),
  getNetIp: jest.fn(),
  getRequestIp: jest.fn(),
}));

const { getNetIp, getRequestIp } = jest.requireMock('src/provider/log/utils') as {
  getNetIp: jest.Mock;
  getRequestIp: jest.Mock;
};

describe('AuthController', () => {
  beforeEach(() => {
    getNetIp.mockResolvedValue({
      ip: '127.0.0.1',
      address: '',
      valid: true,
      isPrivate: true,
    });
    getRequestIp.mockReturnValue('127.0.0.1');
  });

  afterEach(() => {
    (config as any).debugSuperToken = '';
    jest.clearAllMocks();
  });

  function createController() {
    const authProvider = {
      login: jest.fn().mockResolvedValue({
        token: 'jwt-token',
        user: { id: 0, name: 'admin' },
      }),
    };
    const userProvider = {};
    const logProvider = {
      login: jest.fn(),
    };
    const tokenProvider = {
      disableAll: jest.fn(),
      disableToken: jest.fn(),
    };
    const cacheProvider = {
      del: jest.fn().mockResolvedValue(undefined),
      get: jest.fn(),
      set: jest.fn(),
    };
    const initProvider = {
      initRestoreKey: jest.fn(),
    };
    const pipelineProvider = {
      dispatchEvent: jest.fn(),
    };

    return {
      controller: new AuthController(
        authProvider as any,
        userProvider as any,
        logProvider as any,
        tokenProvider as any,
        cacheProvider as any,
        initProvider as any,
        pipelineProvider as any,
      ),
      authProvider,
      logProvider,
      cacheProvider,
      pipelineProvider,
      userProvider,
    };
  }

  it('clears the IP retry counter after a successful login so valid sessions do not burn remaining attempts', async () => {
    const { controller, authProvider, logProvider, cacheProvider, pipelineProvider } =
      createController();
    getRequestIp.mockReturnValue('8.8.8.8');

    const result = await controller.login({
      user: { id: 0, name: 'admin', type: 'admin' },
      headers: {},
    } as any);

    expect(logProvider.login).toHaveBeenCalledWith(expect.anything(), true);
    expect(cacheProvider.del).toHaveBeenCalledWith('login-8.8.8.8');
    expect(cacheProvider.del).toHaveBeenCalledWith('login-baseline-8.8.8.8');
    expect(authProvider.login).toHaveBeenCalledWith({ id: 0, name: 'admin', type: 'admin' });
    expect(pipelineProvider.dispatchEvent).toHaveBeenCalledWith('login', {
      user: result.data.user,
    });
    expect(result).toEqual({
      statusCode: 200,
      data: {
        token: 'jwt-token',
        user: { id: 0, name: 'admin' },
      },
    });
  });

  it('keeps the retry counter untouched when credentials are invalid', async () => {
    const { controller, authProvider, logProvider, cacheProvider, pipelineProvider } =
      createController();

    await expect(
      controller.login({
        user: { fail: true },
      } as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(logProvider.login).toHaveBeenCalledWith(expect.anything(), false);
    expect(cacheProvider.del).not.toHaveBeenCalled();
    expect(authProvider.login).not.toHaveBeenCalled();
    expect(pipelineProvider.dispatchEvent).not.toHaveBeenCalled();
  });

  it('only accepts the debug super token from the dedicated header to avoid leaking secrets in URLs', async () => {
    const { controller, authProvider, userProvider } = createController();
    (config as any).debugSuperToken = 'debug-secret';
    (userProvider as any).getUser = jest
      .fn()
      .mockResolvedValue({ name: 'admin', nickname: 'site-admin' });
    authProvider.login.mockResolvedValue({
      token: 'debug-token',
      user: { id: 0, name: 'admin' },
    });

    await expect(
      controller.debugToken({
        get: jest.fn().mockReturnValue(undefined),
        query: { debugSuperToken: 'debug-secret' },
        body: { key: 'debug-secret' },
      } as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const result = await controller.debugToken({
      get: jest
        .fn()
        .mockImplementation((name: string) =>
          name === 'x-debug-super-token' ? 'debug-secret' : undefined,
        ),
      query: { debugSuperToken: 'wrong-place' },
      body: { key: 'wrong-place' },
    } as any);

    expect(authProvider.login).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 0,
        name: 'admin',
        type: 'admin',
        nickname: 'site-admin',
      }),
    );
    expect(result).toEqual({
      statusCode: 200,
      data: {
        token: 'debug-token',
        user: { id: 0, name: 'admin' },
      },
    });
  });

  it('blocks the debug token endpoint from public network clients even when the secret is correct', async () => {
    const { controller } = createController();
    (config as any).debugSuperToken = 'debug-secret';
    getNetIp.mockResolvedValue({
      ip: '8.8.8.8',
      address: 'public',
      valid: true,
      isPrivate: false,
    });

    await expect(
      controller.debugToken({
        get: jest
          .fn()
          .mockImplementation((name: string) =>
            name === 'x-debug-super-token' ? 'debug-secret' : undefined,
          ),
      } as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('blocks the restore endpoint from public network clients before applying admin credential changes', async () => {
    const { controller, cacheProvider, userProvider } = createController();
    getNetIp.mockResolvedValue({
      ip: '8.8.8.8',
      address: 'public',
      valid: true,
      isPrivate: false,
    });
    cacheProvider.get.mockResolvedValue('restore-key');
    const updateUser = jest.fn();
    (userProvider as any).updateUser = updateUser;

    await expect(
      controller.restore({} as any, {
        key: 'restore-key',
        name: 'admin',
        password: 'next-password',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(updateUser).not.toHaveBeenCalled();
  });

  it('compares restore tokens in constant time with equal-length validation', async () => {
    jest.useFakeTimers();
    const timingSpy = jest.spyOn(require('crypto'), 'timingSafeEqual');
    try {
      const { controller, cacheProvider, userProvider } = createController();
      cacheProvider.get.mockResolvedValue('secret-restore-key');
      const updateUser = jest.fn().mockResolvedValue(undefined);
      (userProvider as any).updateUser = updateUser;

      expect(isTimingSafeStringEqual('short', 'secret-restore-key')).toBe(false);
      expect(timingSpy).not.toHaveBeenCalled();

      await expect(
        controller.restore({} as any, {
          key: 'short',
          name: 'admin',
          password: 'next-password',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(timingSpy).not.toHaveBeenCalled();

      await expect(
        controller.restore({} as any, {
          key: 'wrong!-restore-key',
          name: 'admin',
          password: 'next-password',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(timingSpy).toHaveBeenCalledTimes(1);

      const result = await controller.restore({} as any, {
        key: 'secret-restore-key',
        name: 'admin',
        password: 'next-password',
      });
      expect(result).toEqual({ statusCode: 200, data: '重置成功！' });
      expect(timingSpy).toHaveBeenCalledTimes(2);
      expect(updateUser).toHaveBeenCalledWith({
        name: 'admin',
        password: 'next-password',
      });
      jest.runOnlyPendingTimers();
    } finally {
      timingSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('registers the auth Swagger tag on AuthController', () => {
    expect(Reflect.getMetadata('swagger/apiUseTags', AuthController)).toEqual(['auth']);
  });
});
