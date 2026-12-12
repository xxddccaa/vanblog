jest.mock('src/config', () => ({
  config: {
    demo: false,
  },
}));

import { config } from 'src/config';
import { TokenController } from './token.controller';

describe('TokenController', () => {
  afterEach(() => {
    (config as any).demo = false;
    jest.clearAllMocks();
  });

  it('blocks token creation when demo mode is enabled as a boolean flag', async () => {
    (config as any).demo = true;
    const tokenProvider = {
      createAPIToken: jest.fn(),
    };
    const controller = new TokenController(tokenProvider as any);

    const result = await controller.createApiToken({ name: 'demo-token' });

    expect(result).toEqual({
      statusCode: 401,
      message: '演示站禁止修改此项！',
    });
    expect(tokenProvider.createAPIToken).not.toHaveBeenCalled();
  });

  it('blocks token deletion when demo mode is enabled as a boolean flag', async () => {
    (config as any).demo = true;
    const tokenProvider = {
      disableAPITokenById: jest.fn(),
    };
    const controller = new TokenController(tokenProvider as any);

    const result = await controller.deleteApiTokenByName('1');

    expect(result).toEqual({
      statusCode: 401,
      message: '演示站禁止修改此项！',
    });
    expect(tokenProvider.disableAPITokenById).not.toHaveBeenCalled();
  });

  it('returns the granted scopes on token creation and verifies the caller context', async () => {
    const tokenProvider = {
      createAPIToken: jest.fn().mockResolvedValue('issued.jwt.token'),
    };
    const controller = new TokenController(tokenProvider as any);

    const created = await controller.createApiToken({
      name: 'mcp-bot',
      scopes: ['content:read', 'media:upload'],
    });
    expect(tokenProvider.createAPIToken).toHaveBeenCalledWith('mcp-bot', [
      'content:read',
      'media:upload',
    ]);
    expect(created).toEqual({
      statusCode: 200,
      data: 'issued.jwt.token',
      scopes: ['content:read', 'media:upload'],
      expiresIn: 60 * 60 * 24 * 90,
    });

    const verified = await controller.verifyCurrentToken({
      user: {
        name: 'mcp-bot',
        tokenName: 'mcp-bot',
        tokenType: 'api',
        scopes: ['content:read', 'media:upload'],
      },
    } as any);
    expect(verified).toEqual({
      statusCode: 200,
      data: {
        valid: true,
        name: 'mcp-bot',
        tokenType: 'api',
        scopes: ['content:read', 'media:upload'],
      },
    });
  });
});
