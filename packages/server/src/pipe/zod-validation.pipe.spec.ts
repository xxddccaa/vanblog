import { HttpException, HttpStatus } from '@nestjs/common';
import { ZodValidationPipe } from './zod-validation.pipe';
import {
  aiAssistWritingSchema,
  aiGenerateTagsSchema,
  aiTaggingConfigSchema,
  aiUpdateArticleTagsSchema,
  authRestoreBodySchema,
  backupImportBodySchema,
  batchUpdateArticleSchema,
  batchUpdateDraftSchema,
  deleteOrphanImagesSchema,
  publicCommentModerateSchema,
} from 'src/types/validation.schemas';

describe('ZodValidationPipe and validation schemas', () => {
  it('preserves full batch article and draft DTO fields including tagsMode and privacy', () => {
    const articlePipe = new ZodValidationPipe(batchUpdateArticleSchema);
    const parsedArticle = articlePipe.transform({
      ids: ['1', 2],
      hidden: true,
      private: true,
      password: 'secret',
      tags: ['TypeScript'],
      tagsMode: 'add',
      top: 5,
    });
    expect(parsedArticle).toEqual({
      ids: [1, 2],
      hidden: true,
      private: true,
      password: 'secret',
      tags: ['TypeScript'],
      tagsMode: 'add',
      top: 5,
    });

    const draftPipe = new ZodValidationPipe(batchUpdateDraftSchema);
    const parsedDraft = draftPipe.transform({
      ids: ['3'],
      category: 'Notes',
      tags: ['DraftTag'],
      tagsMode: 'replace',
    });
    expect(parsedDraft).toEqual({
      ids: [3],
      category: 'Notes',
      tags: ['DraftTag'],
      tagsMode: 'replace',
    });
  });

  it('coerces numeric AI tagging form strings, allows apiKey null, and accepts large tag lists', () => {
    const configPipe = new ZodValidationPipe(aiTaggingConfigSchema);
    expect(configPipe.transform({ baseUrl: 'https://api.example.com/v1', apiKey: null })).toEqual({
      baseUrl: 'https://api.example.com/v1',
      apiKey: null,
    });

    const generatePipe = new ZodValidationPipe(aiGenerateTagsSchema);
    expect(
      generatePipe.transform({
        baseUrl: 'https://api.example.com/v1',
        temperature: '0.7',
        topP: '0.9',
        maxTokens: '200',
        conversations: [{ role: 'user', content: 'hello' }],
      }),
    ).toEqual({
      baseUrl: 'https://api.example.com/v1',
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 200,
      conversations: [{ role: 'user', content: 'hello' }],
    });

    const assistPipe = new ZodValidationPipe(aiAssistWritingSchema);
    const manyTags = Array.from({ length: 300 }, (_, i) => `tag-${i}`);
    expect(assistPipe.transform({ action: 'tags', existingTags: manyTags })).toEqual({
      action: 'tags',
      existingTags: manyTags,
    });

    const backupPipe = new ZodValidationPipe(backupImportBodySchema);
    expect(backupPipe.transform({ includeAnalytics: 'yes' })).toEqual({ includeAnalytics: 'yes' });
    expect(backupPipe.transform({ includeAnalytics: '0' })).toEqual({ includeAnalytics: '0' });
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
