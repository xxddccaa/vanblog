import { BadRequestException } from '@nestjs/common';
import { AITaggingController } from './ai-tagging.controller';

describe('AITaggingController', () => {
  const createController = () => {
    const aiTaggingProvider = {
      getMaskedConfig: jest.fn().mockResolvedValue({
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        hasApiKey: true,
        apiKeyMasked: 'sk-****1234',
        model: 'gpt-4o',
      }),
      updateAdminConfig: jest.fn().mockResolvedValue({ message: 'updated' }),
      updateArticleTags: jest.fn().mockResolvedValue({ message: 'tags updated' }),
      getArticlesForTagging: jest.fn(),
      generateTags: jest.fn(),
    };
    const isrProvider = {
      activeAll: jest.fn(),
      activeUrl: jest.fn(),
      activePath: jest.fn(),
    };
    const searchIndexProvider = {
      syncSource: jest.fn().mockResolvedValue(undefined),
    };
    const controller = new AITaggingController(
      aiTaggingProvider as any,
      isrProvider as any,
      searchIndexProvider as any,
    );
    return { controller, aiTaggingProvider, isrProvider, searchIndexProvider };
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns masked config from getConfig without exposing plaintext apiKey', async () => {
    const { controller, aiTaggingProvider } = createController();

    const res = await controller.getConfig();

    expect(aiTaggingProvider.getMaskedConfig).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      statusCode: 200,
      data: {
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        hasApiKey: true,
        apiKeyMasked: 'sk-****1234',
        model: 'gpt-4o',
      },
    });
  });

  it('delegates config updates to updateAdminConfig', async () => {
    const { controller, aiTaggingProvider } = createController();
    const body = { baseUrl: 'https://api.openai.com/v1', apiKey: '' };

    const res = await controller.updateConfig(body);

    expect(aiTaggingProvider.updateAdminConfig).toHaveBeenCalledWith(body);
    expect(res).toEqual({ statusCode: 200, data: { message: 'updated' } });
  });

  it('rejects invalid article ids and invalid tags payloads', async () => {
    const { controller, aiTaggingProvider } = createController();

    for (const invalidId of ['abc', '0', '-5', '12abc', '']) {
      await expect(
        controller.updateArticleTags(invalidId, { tags: ['ts'] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    for (const invalidBody of [null, {}, { tags: 'ts' }, { tags: ['ok', 42] }]) {
      await expect(
        controller.updateArticleTags('7', invalidBody as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    expect(aiTaggingProvider.updateArticleTags).not.toHaveBeenCalled();
  });

  it('skips both full ISR and async tag page refresh when skipISR is true', async () => {
    jest.useFakeTimers();
    const { controller, aiTaggingProvider, isrProvider, searchIndexProvider } =
      createController();

    const res = await controller.updateArticleTags('12', {
      tags: [' ts ', '', 'nestjs'],
      skipISR: true,
    });

    jest.advanceTimersByTime(1000);
    await Promise.resolve();

    expect(res).toEqual({ statusCode: 200, data: { message: 'tags updated' } });
    expect(aiTaggingProvider.updateArticleTags).toHaveBeenCalledWith(12, ['ts', 'nestjs']);
    expect(searchIndexProvider.syncSource).toHaveBeenCalledWith(
      'article',
      12,
      'AI tagging updated',
    );
    expect(isrProvider.activeAll).not.toHaveBeenCalled();
    expect(isrProvider.activeUrl).not.toHaveBeenCalled();
    expect(isrProvider.activePath).not.toHaveBeenCalled();
  });

  it('triggers full ISR and async tag page refresh when skipISR is false', async () => {
    jest.useFakeTimers();
    const { controller, isrProvider } = createController();

    await controller.updateArticleTags('15', {
      tags: ['redis'],
      skipISR: false,
    });

    expect(isrProvider.activeAll).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(600);
    await Promise.resolve();
    expect(isrProvider.activeUrl).toHaveBeenCalledWith('/tag', false);
    expect(isrProvider.activePath).toHaveBeenCalledWith('tag');
  });
});
