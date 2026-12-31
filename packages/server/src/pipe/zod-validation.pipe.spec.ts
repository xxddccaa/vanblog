import { HttpException, HttpStatus } from '@nestjs/common';
import { ZodValidationPipe } from './zod-validation.pipe';
import {
  aiAssistWritingSchema,
  aiUpdateArticleTagsSchema,
  authRestoreBodySchema,
  batchUpdateArticleSchema,
  deleteOrphanImagesSchema,
  publicCommentModerateSchema,
} from 'src/types/validation.schemas';

describe('ZodValidationPipe and validation schemas', () => {
  it('passes valid payloads and coerces numeric batch ids', () => {
    const pipe = new ZodValidationPipe(batchUpdateArticleSchema);
    const parsed = pipe.transform({
      ids: ['1', 2],
      hidden: true,
      addTags: ['TypeScript'],
    });
    expect(parsed).toEqual({
      ids: [1, 2],
      hidden: true,
      addTags: ['TypeScript'],
    });
  });

  it('rejects malformed payloads with 400 and structured field errors', () => {
    const assistPipe = new ZodValidationPipe(aiAssistWritingSchema);
    try {
      assistPipe.transform({ action: 'unknown', existingTags: [123] });
      fail('Expected HttpException');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const httpError = error as HttpException;
      expect(httpError.getStatus()).toBe(HttpStatus.BAD_REQUEST);
      const response = httpError.getResponse() as { message: string; errors: Array<{ path: string }> };
      expect(response.message).toContain('Invalid request payload');
      expect(response.errors.some((e) => e.path === 'action')).toBe(true);
      expect(response.errors.some((e) => e.path.startsWith('existingTags'))).toBe(true);
    }
  });

  it('validates tags, orphan delete signs, auth restore, and comment moderation schemas', () => {
    expect(new ZodValidationPipe(aiUpdateArticleTagsSchema).transform({ tags: ['a'] })).toEqual({
      tags: ['a'],
    });
    expect(() =>
      new ZodValidationPipe(aiUpdateArticleTagsSchema).transform({ tags: [123] }),
    ).toThrow(HttpException);

    expect(new ZodValidationPipe(deleteOrphanImagesSchema).transform({})).toEqual({ signs: [] });
    expect(() =>
      new ZodValidationPipe(deleteOrphanImagesSchema).transform({ signs: [''] }),
    ).toThrow(HttpException);

    expect(() =>
      new ZodValidationPipe(authRestoreBodySchema).transform({ key: 'k', name: '' }),
    ).toThrow(HttpException);

    expect(new ZodValidationPipe(publicCommentModerateSchema).transform({ action: 'pin' })).toEqual(
      { action: 'pin' },
    );
    expect(() =>
      new ZodValidationPipe(publicCommentModerateSchema).transform({ action: 'purge' }),
    ).toThrow(HttpException);
  });
});
