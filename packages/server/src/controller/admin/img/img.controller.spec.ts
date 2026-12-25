import { BadRequestException } from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { config } from 'src/config';
import { ADMIN_UPLOAD_LIMITS } from 'src/utils/uploadLimits';
import { ImgController } from './img.controller';

describe('ImgController', () => {
  const originalDemo = config.demo;

  afterEach(() => {
    config.demo = originalDemo;
    jest.clearAllMocks();
  });

  it('clamps oversized admin image pagination before querying the provider', async () => {
    const staticProvider = {
      getByOption: jest.fn().mockResolvedValue({ total: 0, data: [] }),
    };
    const controller = new ImgController(staticProvider as any);

    await controller.getByOption('0' as any, '999' as any);

    expect(staticProvider.getByOption).toHaveBeenCalledWith({
      page: 1,
      pageSize: 100,
      staticType: 'img',
      view: 'public',
    });
  });

  it('blocks image upload and bulk export in demo mode', async () => {
    config.demo = true;
    const staticProvider = {
      upload: jest.fn(),
      exportAllImg: jest.fn(),
    };
    const controller = new ImgController(staticProvider as any);

    await expect(
      controller.upload({ originalname: 'a.png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) }),
    ).resolves.toEqual({
      statusCode: 401,
      message: '演示站禁止上传图片！',
    });
    await expect(controller.exportAllImgs()).resolves.toEqual({
      statusCode: 401,
      message: '演示站禁止修改此项！',
    });
    expect(staticProvider.upload).not.toHaveBeenCalled();
    expect(staticProvider.exportAllImg).not.toHaveBeenCalled();
  });

  it('returns 400 when image upload is missing a file payload', async () => {
    const staticProvider = {
      upload: jest.fn(),
    };
    const controller = new ImgController(staticProvider as any);

    await expect(controller.upload(undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(staticProvider.upload).not.toHaveBeenCalled();
  });

  it('configures explicit multer fileSize and single-file limits on image uploads', () => {
    const interceptors = Reflect.getMetadata(INTERCEPTORS_METADATA, ImgController.prototype.upload);
    expect(Array.isArray(interceptors)).toBe(true);
    const instance = new interceptors[0]();
    expect(instance.multer.limits).toEqual(
      expect.objectContaining({
        fileSize: ADMIN_UPLOAD_LIMITS.img.fileSize,
        files: 1,
      }),
    );
  });
});
