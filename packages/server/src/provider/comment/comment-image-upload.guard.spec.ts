import { CallHandler, HttpException } from '@nestjs/common';
import multer from 'multer';
import { firstValueFrom, of } from 'rxjs';
import { Readable } from 'stream';
import { COMMENT_LIMITS } from 'src/types/comment.dto';
import {
  COMMENT_IMAGE_MULTIPART_LIMITS,
  COMMENT_IMAGE_UPLOADER,
  CommentImageMultipartInterceptor,
  CommentImageUploadGuard,
  mapMultipartError,
} from './comment-image-upload.guard';
import { commentError } from './comment-request.service';

const makeHttpContext = (req: any, res: any = {}) =>
  ({
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  }) as any;

const expectCodedError = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const httpError = error as HttpException;
    return { status: httpError.getStatus(), ...(httpError.getResponse() as any) };
  }
  throw new Error('Expected promise to reject with HttpException');
};

const buildMultipartRequest = (
  parts: Array<{ name: string; filename?: string; contentType?: string; data: Buffer | string }>,
  boundary = '----VanBlogTestBoundary1234',
) => {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const disposition = part.filename
      ? `form-data; name="${part.name}"; filename="${part.filename}"`
      : `form-data; name="${part.name}"`;
    const headers = [`--${boundary}`, `Content-Disposition: ${disposition}`];
    if (part.contentType) {
      headers.push(`Content-Type: ${part.contentType}`);
    }
    chunks.push(Buffer.from(`${headers.join('\r\n')}\r\n\r\n`));
    chunks.push(Buffer.isBuffer(part.data) ? part.data : Buffer.from(part.data));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const body = Buffer.concat(chunks);

  const req: any = Readable.from([body]);
  req.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': String(body.length),
  };
  return req;
};

describe('comment-image-upload.guard', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('COMMENT_IMAGE_MULTIPART_LIMITS', () => {
    it('enforces strict single-file and size boundaries matching COMMENT_LIMITS', () => {
      expect(COMMENT_IMAGE_MULTIPART_LIMITS).toEqual({
        fileSize: COMMENT_LIMITS.imageMaxBytes,
        files: 1,
        fields: 4,
        parts: 6,
        fieldNameSize: 32,
        fieldSize: 256,
        headerPairs: 20,
      });
    });
  });

  describe('CommentImageUploadGuard', () => {
    const createGuard = () => {
      const requestService = {
        assertSameOrigin: jest.fn(),
        getSuperAdmin: jest.fn().mockResolvedValue(null),
        visitorKey: jest.fn().mockReturnValue('203.0.113.10'),
        consume: jest.fn().mockResolvedValue(undefined),
      };
      const settingProvider = {
        getCommentSetting: jest.fn().mockResolvedValue({ allowVisitorImage: true }),
      };
      const guard = new CommentImageUploadGuard(requestService as any, settingProvider as any);
      return { guard, requestService, settingProvider };
    };

    it('admits a same-origin visitor, charges hourly and daily rate limits, and tags uploader metadata', async () => {
      const { guard, requestService, settingProvider } = createGuard();
      const req: any = { headers: { host: 'blog.example.com' } };

      await expect(guard.canActivate(makeHttpContext(req))).resolves.toBe(true);

      expect(requestService.assertSameOrigin).toHaveBeenCalledWith(req);
      expect(requestService.getSuperAdmin).toHaveBeenCalledWith(req);
      expect(settingProvider.getCommentSetting).toHaveBeenCalledTimes(1);
      expect(requestService.visitorKey).toHaveBeenCalledWith(req);
      expect(requestService.consume).toHaveBeenNthCalledWith(
        1,
        'imagePerVisitorHour',
        '203.0.113.10',
      );
      expect(requestService.consume).toHaveBeenNthCalledWith(
        2,
        'imagePerVisitorDay',
        '203.0.113.10',
      );
      expect(req[COMMENT_IMAGE_UPLOADER]).toEqual({ admin: false });
    });

    it('allows visitors when allowVisitorImage is undefined (only false disables uploads)', async () => {
      const { guard, settingProvider } = createGuard();
      settingProvider.getCommentSetting.mockResolvedValue({});
      const req: any = {};

      await expect(guard.canActivate(makeHttpContext(req))).resolves.toBe(true);
      expect(req[COMMENT_IMAGE_UPLOADER]).toEqual({ admin: false });
    });

    it('blocks cross-site requests before checking admin session, settings, or rate limits', async () => {
      const { guard, requestService, settingProvider } = createGuard();
      requestService.assertSameOrigin.mockImplementation(() => {
        throw commentError(403, 'COMMENT_CROSS_SITE', 'Cross-site denied');
      });
      const req: any = {};

      const err = await expectCodedError(guard.canActivate(makeHttpContext(req)));

      expect(err).toMatchObject({ status: 403, code: 'COMMENT_CROSS_SITE' });
      expect(requestService.getSuperAdmin).not.toHaveBeenCalled();
      expect(settingProvider.getCommentSetting).not.toHaveBeenCalled();
      expect(requestService.consume).not.toHaveBeenCalled();
      expect(req[COMMENT_IMAGE_UPLOADER]).toBeUndefined();
    });

    it('rejects visitors with 403 COMMENT_IMAGE_DISABLED when visitor image uploads are disabled', async () => {
      const { guard, requestService, settingProvider } = createGuard();
      settingProvider.getCommentSetting.mockResolvedValue({ allowVisitorImage: false });
      const req: any = {};

      const err = await expectCodedError(guard.canActivate(makeHttpContext(req)));

      expect(err).toMatchObject({ status: 403, code: 'COMMENT_IMAGE_DISABLED' });
      expect(requestService.visitorKey).not.toHaveBeenCalled();
      expect(requestService.consume).not.toHaveBeenCalled();
      expect(req[COMMENT_IMAGE_UPLOADER]).toBeUndefined();
    });

    it('stops before charging the daily quota when the hourly rate limit is exceeded', async () => {
      const { guard, requestService } = createGuard();
      requestService.consume.mockRejectedValueOnce(
        commentError(429, 'COMMENT_RATE_LIMITED', 'Hourly limit', { retryAfterSeconds: 3600 }),
      );
      const req: any = {};

      const err = await expectCodedError(guard.canActivate(makeHttpContext(req)));

      expect(err).toMatchObject({
        status: 429,
        code: 'COMMENT_RATE_LIMITED',
        retryAfterSeconds: 3600,
      });
      expect(requestService.consume).toHaveBeenCalledTimes(1);
      expect(requestService.consume).toHaveBeenCalledWith('imagePerVisitorHour', '203.0.113.10');
      expect(req[COMMENT_IMAGE_UPLOADER]).toBeUndefined();
    });

    it('rejects with 429 when the daily rate limit is exceeded', async () => {
      const { guard, requestService } = createGuard();
      requestService.consume
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(
          commentError(429, 'COMMENT_RATE_LIMITED', 'Daily limit', { retryAfterSeconds: 86400 }),
        );
      const req: any = {};

      const err = await expectCodedError(guard.canActivate(makeHttpContext(req)));

      expect(err).toMatchObject({
        status: 429,
        code: 'COMMENT_RATE_LIMITED',
        retryAfterSeconds: 86400,
      });
      expect(requestService.consume).toHaveBeenCalledTimes(2);
      expect(req[COMMENT_IMAGE_UPLOADER]).toBeUndefined();
    });

    it('allows a same-origin super admin to bypass the visitor switch and rate limits', async () => {
      const { guard, requestService, settingProvider } = createGuard();
      requestService.getSuperAdmin.mockResolvedValue({ nick: 'Owner' });
      settingProvider.getCommentSetting.mockResolvedValue({ allowVisitorImage: false });
      const req: any = {};

      await expect(guard.canActivate(makeHttpContext(req))).resolves.toBe(true);

      expect(requestService.assertSameOrigin).toHaveBeenCalledWith(req);
      expect(settingProvider.getCommentSetting).not.toHaveBeenCalled();
      expect(requestService.visitorKey).not.toHaveBeenCalled();
      expect(requestService.consume).not.toHaveBeenCalled();
      expect(req[COMMENT_IMAGE_UPLOADER]).toEqual({ admin: true });
    });

    it('propagates unexpected errors from dependencies', async () => {
      const { guard, requestService } = createGuard();
      requestService.getSuperAdmin.mockRejectedValue(new Error('redis timeout'));

      await expect(guard.canActivate(makeHttpContext({}))).rejects.toThrow('redis timeout');
    });
  });

  describe('mapMultipartError', () => {
    it('returns an existing HttpException unchanged', () => {
      const existing = commentError(429, 'COMMENT_RATE_LIMITED', 'slow down');
      expect(mapMultipartError(existing)).toBe(existing);
    });

    it('maps LIMIT_FILE_SIZE MulterError and plain objects to 413 COMMENT_IMAGE_TOO_LARGE', () => {
      const multerErr = new multer.MulterError('LIMIT_FILE_SIZE');
      const mappedMulter = mapMultipartError(multerErr);
      expect(mappedMulter.getStatus()).toBe(413);
      expect(mappedMulter.getResponse()).toMatchObject({
        statusCode: 413,
        code: 'COMMENT_IMAGE_TOO_LARGE',
      });

      const mappedPlain = mapMultipartError({ code: 'LIMIT_FILE_SIZE' });
      expect(mappedPlain.getStatus()).toBe(413);
      expect(mappedPlain.getResponse()).toMatchObject({ code: 'COMMENT_IMAGE_TOO_LARGE' });
    });

    it.each([
      new multer.MulterError('LIMIT_FILE_COUNT'),
      new multer.MulterError('LIMIT_UNEXPECTED_FILE'),
      new multer.MulterError('LIMIT_FIELD_COUNT'),
      new multer.MulterError('LIMIT_PART_COUNT'),
      new Error('Unexpected end of form'),
      null,
      undefined,
      'corrupt-stream',
    ])('maps non-size upload failure %p to 400 COMMENT_IMAGE_INVALID', (failure) => {
      const mapped = mapMultipartError(failure);
      expect(mapped.getStatus()).toBe(400);
      expect(mapped.getResponse()).toMatchObject({
        statusCode: 400,
        code: 'COMMENT_IMAGE_INVALID',
      });
    });
  });

  describe('CommentImageMultipartInterceptor', () => {
    const interceptor = new CommentImageMultipartInterceptor();

    it('parses a valid single-file multipart upload into req.file and req.body', async () => {
      const fileBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
      const req = buildMultipartRequest([
        { name: 'target', data: 'post:42' },
        { name: 'file', filename: 'photo.png', contentType: 'image/png', data: fileBytes },
      ]);
      const next: CallHandler = { handle: jest.fn(() => of({ ok: true })) };

      const obs = await interceptor.intercept(makeHttpContext(req), next);
      const output = await firstValueFrom(obs);

      expect(output).toEqual({ ok: true });
      expect(next.handle).toHaveBeenCalledTimes(1);
      expect(req.body).toEqual({ target: 'post:42' });
      expect(req.file).toMatchObject({
        fieldname: 'file',
        originalname: 'photo.png',
        mimetype: 'image/png',
        size: fileBytes.length,
      });
      expect(req.file.buffer).toEqual(fileBytes);
    });

    it('passes non-multipart requests through to next.handle without attaching req.file', async () => {
      const req: any = Readable.from([Buffer.from('{}')]);
      req.headers = { 'content-type': 'application/json' };
      const next: CallHandler = { handle: jest.fn(() => of('passed')) };

      const obs = await interceptor.intercept(makeHttpContext(req), next);

      await expect(firstValueFrom(obs)).resolves.toBe('passed');
      expect(next.handle).toHaveBeenCalledTimes(1);
      expect(req.file).toBeUndefined();
    });

    it('rejects files exceeding COMMENT_LIMITS.imageMaxBytes with 413 COMMENT_IMAGE_TOO_LARGE', async () => {
      const oversized = Buffer.alloc(COMMENT_LIMITS.imageMaxBytes + 1, 0x61);
      const req = buildMultipartRequest([
        { name: 'target', data: 'post:1' },
        { name: 'file', filename: 'huge.png', contentType: 'image/png', data: oversized },
      ]);
      const next: CallHandler = { handle: jest.fn() };

      const err = await expectCodedError(interceptor.intercept(makeHttpContext(req), next));

      expect(err).toMatchObject({ status: 413, code: 'COMMENT_IMAGE_TOO_LARGE' });
      expect(next.handle).not.toHaveBeenCalled();
    });

    it('rejects unexpected file field names with 400 COMMENT_IMAGE_INVALID', async () => {
      const req = buildMultipartRequest([
        { name: 'avatar', filename: 'a.png', contentType: 'image/png', data: Buffer.from('abc') },
      ]);
      const next: CallHandler = { handle: jest.fn() };

      const err = await expectCodedError(interceptor.intercept(makeHttpContext(req), next));

      expect(err).toMatchObject({ status: 400, code: 'COMMENT_IMAGE_INVALID' });
      expect(next.handle).not.toHaveBeenCalled();
    });

    it('rejects multiple uploaded files with 400 COMMENT_IMAGE_INVALID', async () => {
      const req = buildMultipartRequest([
        { name: 'file', filename: 'a.png', contentType: 'image/png', data: Buffer.from('a') },
        { name: 'file', filename: 'b.png', contentType: 'image/png', data: Buffer.from('b') },
      ]);
      const next: CallHandler = { handle: jest.fn() };

      const err = await expectCodedError(interceptor.intercept(makeHttpContext(req), next));

      expect(err).toMatchObject({ status: 400, code: 'COMMENT_IMAGE_INVALID' });
      expect(next.handle).not.toHaveBeenCalled();
    });

    it('rejects payloads exceeding the multipart field count limit with 400 COMMENT_IMAGE_INVALID', async () => {
      const parts = Array.from({ length: COMMENT_IMAGE_MULTIPART_LIMITS.fields + 1 }, (_, i) => ({
        name: `field_${i}`,
        data: 'value',
      }));
      const req = buildMultipartRequest(parts);
      const next: CallHandler = { handle: jest.fn() };

      const err = await expectCodedError(interceptor.intercept(makeHttpContext(req), next));

      expect(err).toMatchObject({ status: 400, code: 'COMMENT_IMAGE_INVALID' });
      expect(next.handle).not.toHaveBeenCalled();
    });

    it('rejects truncated or malformed multipart streams with 400 COMMENT_IMAGE_INVALID', async () => {
      const boundary = '----BrokenBoundary';
      const malformed = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n\r\ntruncated`,
      );
      const req: any = Readable.from([malformed]);
      req.headers = {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'content-length': String(malformed.length),
      };
      const next: CallHandler = { handle: jest.fn() };

      const err = await expectCodedError(interceptor.intercept(makeHttpContext(req), next));

      expect(err).toMatchObject({ status: 400, code: 'COMMENT_IMAGE_INVALID' });
      expect(next.handle).not.toHaveBeenCalled();
    });
  });
});
