jest.mock('src/config', () => ({
  config: {
    demo: false,
  },
}));

import { BadRequestException } from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { config } from 'src/config';
import { ADMIN_UPLOAD_LIMITS } from 'src/utils/uploadLimits';
import { CustomPageController } from './customPage.controller';

describe('CustomPageController', () => {
  afterEach(() => {
    (config as any).demo = false;
    jest.clearAllMocks();
  });

  it('blocks custom-page uploads in demo mode because they mutate filesystem content', async () => {
    (config as any).demo = true;
    const staticProvider = {
      upload: jest.fn(),
    };
    const controller = new CustomPageController(
      {} as any,
      staticProvider as any,
      {} as any,
    );

    const result = await controller.upload(
      {
        originalname: 'index.html',
        buffer: Buffer.from('demo'),
      },
      '/landing',
      'index.html',
    );

    expect(result).toEqual({
      statusCode: 401,
      message: '演示站禁止修改此项！',
    });
    expect(staticProvider.upload).not.toHaveBeenCalled();
  });

  it('returns 400 when custom-page upload is missing a file payload', async () => {
    const staticProvider = {
      upload: jest.fn(),
    };
    const controller = new CustomPageController(
      {} as any,
      staticProvider as any,
      {} as any,
    );

    await expect(controller.upload(undefined, '/landing', 'index.html')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      controller.upload({ originalname: 'index.html' }, '/landing', 'index.html'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(staticProvider.upload).not.toHaveBeenCalled();
  });

  it('configures explicit multer fileSize and single-file limits on custom-page uploads', () => {
    const interceptors = Reflect.getMetadata(
      INTERCEPTORS_METADATA,
      CustomPageController.prototype.upload,
    );
    expect(Array.isArray(interceptors)).toBe(true);
    const instance = new interceptors[0]();
    expect(instance.multer.limits).toEqual(
      expect.objectContaining({
        fileSize: ADMIN_UPLOAD_LIMITS.customPage.fileSize,
        files: 1,
      }),
    );
  });
});
