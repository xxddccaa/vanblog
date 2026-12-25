import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { PublicReactionController } from './reaction.controller';

describe('PublicReactionController', () => {
  const createResponse = () => {
    const headers = new Map<string, string>();
    const res = {
      setHeader: jest.fn((name: string, value: string) => {
        headers.set(name, value);
      }),
    };
    return { res, headers };
  };

  const createController = () => {
    const reactionProvider = {
      getPublicReactions: jest.fn(),
      setPublicReaction: jest.fn(),
    };
    const controller = new PublicReactionController(reactionProvider as any);
    return { controller, reactionProvider };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getArticleReactions', () => {
    it('sets private no-store cache headers and returns the wrapped reaction summary', async () => {
      const { controller, reactionProvider } = createController();
      const summary = {
        counts: { like: 4, clap: 1 },
        viewerReactions: ['like'],
      };
      reactionProvider.getPublicReactions.mockResolvedValue(summary);
      const req = { headers: { cookie: 'vanblog_reaction_uid=v1.abc.def' } } as any;
      const { res, headers } = createResponse();

      const result = await controller.getArticleReactions('42', req, res as any);

      expect(result).toEqual({ statusCode: 200, data: summary });
      expect(reactionProvider.getPublicReactions).toHaveBeenCalledWith('42', req, res);
      expect(headers.get('Cache-Control')).toBe('private, no-store');
      expect(headers.get('CDN-Cache-Control')).toBe('no-store');
      expect(headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');
      expect(headers.get('Vary')).toBe('Cookie');
    });

    it('handles missing response objects or responses without setHeader safely', async () => {
      const { controller, reactionProvider } = createController();
      reactionProvider.getPublicReactions.mockResolvedValue({ counts: {}, viewerReactions: [] });
      const req = {} as any;

      await expect(controller.getArticleReactions('my-post', req, undefined)).resolves.toEqual({
        statusCode: 200,
        data: { counts: {}, viewerReactions: [] },
      });
      await expect(controller.getArticleReactions('my-post', req, {} as any)).resolves.toEqual({
        statusCode: 200,
        data: { counts: {}, viewerReactions: [] },
      });
    });

    it('applies no-store headers even when provider throws NotFoundException', async () => {
      const { controller, reactionProvider } = createController();
      reactionProvider.getPublicReactions.mockRejectedValue(
        new NotFoundException('Article not found'),
      );
      const { res, headers } = createResponse();

      await expect(controller.getArticleReactions('999', {} as any, res as any)).rejects.toThrow(
        NotFoundException,
      );

      expect(headers.get('Cache-Control')).toBe('private, no-store');
      expect(headers.get('Vary')).toBe('Cookie');
    });
  });

  describe('setArticleReaction', () => {
    it('declares HTTP 200 status metadata on POST handler', () => {
      expect(
        Reflect.getMetadata(
          HTTP_CODE_METADATA,
          PublicReactionController.prototype.setArticleReaction,
        ),
      ).toBe(200);
    });

    it('applies no-store headers, delegates to provider, and wraps the response', async () => {
      const { controller, reactionProvider } = createController();
      const updated = { counts: { like: 5 }, viewerReactions: ['like'] };
      reactionProvider.setPublicReaction.mockResolvedValue(updated);
      const body = { reaction: 'like', active: true };
      const req = { headers: { 'content-type': 'application/json' } } as any;
      const { res, headers } = createResponse();

      const result = await controller.setArticleReaction('42', body, req, res as any);

      expect(result).toEqual({ statusCode: 200, data: updated });
      expect(reactionProvider.setPublicReaction).toHaveBeenCalledWith('42', body, req, res);
      expect(headers.get('Cache-Control')).toBe('private, no-store');
      expect(headers.get('CDN-Cache-Control')).toBe('no-store');
      expect(headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');
      expect(headers.get('Vary')).toBe('Cookie');
      expect(headers.has('Retry-After')).toBe(false);
    });

    it('sets Retry-After header and rethrows when provider rejects with positive retryAfterSeconds', async () => {
      const { controller, reactionProvider } = createController();
      const rateLimitError = new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'REACTION_RATE_LIMITED',
          message: 'Too many requests',
          retryAfterSeconds: 60,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
      reactionProvider.setPublicReaction.mockRejectedValue(rateLimitError);
      const { res, headers } = createResponse();

      await expect(
        controller.setArticleReaction(
          '42',
          { reaction: 'like', active: true },
          {} as any,
          res as any,
        ),
      ).rejects.toBe(rateLimitError);

      expect(headers.get('Retry-After')).toBe('60');
      expect(headers.get('Cache-Control')).toBe('private, no-store');
    });

    it('does not set Retry-After for zero, negative, NaN, or non-rate-limit errors', async () => {
      const { controller, reactionProvider } = createController();
      const errors = [
        new HttpException({ retryAfterSeconds: 0 }, HttpStatus.TOO_MANY_REQUESTS),
        new HttpException({ retryAfterSeconds: -10 }, HttpStatus.TOO_MANY_REQUESTS),
        new HttpException({ retryAfterSeconds: 'not-a-number' }, HttpStatus.TOO_MANY_REQUESTS),
        new BadRequestException('Unsupported reaction type'),
        new ForbiddenException('Cross-site request denied'),
        new Error('unexpected failure'),
      ];

      for (const error of errors) {
        reactionProvider.setPublicReaction.mockRejectedValueOnce(error);
        const { res, headers } = createResponse();

        await expect(controller.setArticleReaction('42', {}, {} as any, res as any)).rejects.toBe(
          error,
        );

        expect(headers.has('Retry-After')).toBe(false);
      }
    });

    it('rethrows rate-limit error safely when response is missing or lacks setHeader', async () => {
      const { controller, reactionProvider } = createController();
      const rateLimitError = new HttpException(
        { retryAfterSeconds: 30 },
        HttpStatus.TOO_MANY_REQUESTS,
      );
      reactionProvider.setPublicReaction.mockRejectedValue(rateLimitError);

      await expect(controller.setArticleReaction('42', {}, {} as any, undefined)).rejects.toBe(
        rateLimitError,
      );
      await expect(controller.setArticleReaction('42', {}, {} as any, {} as any)).rejects.toBe(
        rateLimitError,
      );
    });
  });
});
