import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { InitProvider } from 'src/provider/init/init.provider';
import { StaticProvider } from 'src/provider/static/static.provider';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { ADMIN_UPLOAD_LIMITS } from 'src/utils/uploadLimits';
import { InitController } from './init.controller';

jest.mock('src/provider/log/utils', () => ({
  getNetIp: jest.fn(),
}));

const { getNetIp } = jest.requireMock('src/provider/log/utils') as {
  getNetIp: jest.Mock;
};

describe('InitController', () => {
  const createController = () => {
    const initProvider = {
      checkHasInited: jest.fn().mockResolvedValue(false),
      init: jest.fn().mockResolvedValue(undefined),
    };
    const staticProvider = {
      upload: jest.fn().mockResolvedValue({ src: '/static/img/test.png', isNew: false }),
    };
    const isrProvider = {
      activeAll: jest.fn(),
    };

    return {
      controller: new InitController(
        initProvider as any,
        staticProvider as any,
        isrProvider as any,
      ),
      initProvider,
      staticProvider,
      isrProvider,
    };
  };

  beforeEach(() => {
    getNetIp.mockReset();
  });

  it('rejects public initialization requests before the site is initialized', async () => {
    const { controller, initProvider, isrProvider } = createController();
    getNetIp.mockResolvedValue({
      ip: '8.8.8.8',
      address: 'public',
      valid: true,
      isPrivate: false,
    });

    await expect(controller.initSystem({} as any, { user: {}, siteInfo: {} } as any)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(initProvider.init).not.toHaveBeenCalled();
    expect(isrProvider.activeAll).not.toHaveBeenCalled();
  });

  it('reports whether the site has already been initialized', async () => {
    const { controller, initProvider } = createController();
    initProvider.checkHasInited.mockResolvedValue(true);

    await expect(controller.checkInitStatus()).resolves.toEqual({
      statusCode: 200,
      data: {
        initialized: true,
      },
    });
  });

  it('allows private initialization requests and triggers the full ISR warmup', async () => {
    const { controller, initProvider, isrProvider } = createController();
    getNetIp.mockResolvedValue({
      ip: '192.168.1.10',
      address: 'private',
      valid: true,
      isPrivate: true,
    });

    const result = await controller.initSystem({} as any, { user: {}, siteInfo: {} } as any);

    expect(initProvider.init).toHaveBeenCalled();
    expect(isrProvider.activeAll).toHaveBeenCalled();
    expect(result).toEqual({
      statusCode: 200,
      message: '初始化成功!',
    });
  });

  it('rejects public initialization uploads before any file is written', async () => {
    const { controller, staticProvider } = createController();
    getNetIp.mockResolvedValue({
      ip: '1.1.1.1',
      address: 'public',
      valid: true,
      isPrivate: false,
    });

    await expect(
      controller.uploadImg({} as any, { originalname: 'favicon.png', buffer: Buffer.from('a') } as any, 'true'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(staticProvider.upload).not.toHaveBeenCalled();
  });

  it('fails closed when the client address cannot be parsed', async () => {
    const { controller, initProvider } = createController();
    getNetIp.mockResolvedValue({
      ip: '',
      address: 'failed',
      valid: false,
      isPrivate: false,
    });

    await expect(
      controller.initSystem({} as any, { user: {}, siteInfo: {} } as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(initProvider.init).not.toHaveBeenCalled();
  });

  it('returns 400 when initialization upload is missing a file payload', async () => {
    const { controller, staticProvider } = createController();
    getNetIp.mockResolvedValue({
      ip: '127.0.0.1',
      address: 'private',
      valid: true,
      isPrivate: true,
    });

    await expect(controller.uploadImg({} as any, undefined, 'false')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(staticProvider.upload).not.toHaveBeenCalled();
  });

  it('configures explicit multer limits and rejects oversized or multi-file uploads', async () => {
    const interceptors = Reflect.getMetadata(
      INTERCEPTORS_METADATA,
      InitController.prototype.uploadImg,
    );
    expect(Array.isArray(interceptors)).toBe(true);
    const instance = new interceptors[0]();
    expect(instance.multer.limits).toEqual(
      expect.objectContaining({
        fileSize: ADMIN_UPLOAD_LIMITS.init.fileSize,
        files: 1,
      }),
    );

    const staticProvider = {
      upload: jest.fn().mockResolvedValue({ src: '/static/img/test.png', isNew: true }),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [InitController],
      providers: [
        {
          provide: InitProvider,
          useValue: { checkHasInited: jest.fn().mockResolvedValue(false), init: jest.fn() },
        },
        { provide: StaticProvider, useValue: staticProvider },
        { provide: ISRProvider, useValue: { activeAll: jest.fn() } },
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    try {
      const oversized = Buffer.alloc(ADMIN_UPLOAD_LIMITS.init.fileSize + 1, 0x61);
      const oversizedRes = await request(app.getHttpServer())
        .post('/api/admin/init/upload')
        .attach('file', oversized, 'too-big.png');
      expect(oversizedRes.status).toBe(413);

      const multiFileRes = await request(app.getHttpServer())
        .post('/api/admin/init/upload')
        .attach('file', Buffer.from('a'), 'first.png')
        .attach('file', Buffer.from('b'), 'second.png');
      expect(multiFileRes.status).toBe(400);
      expect(staticProvider.upload).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
