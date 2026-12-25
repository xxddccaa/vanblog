import axios from 'axios';
import { BadRequestException } from '@nestjs/common';
import { AITaggingProvider } from './ai-tagging.provider';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('AITaggingProvider', () => {
  beforeEach(() => {
    mockedAxios.post.mockReset();
  });

  const createProvider = (articleProvider: any = {}, storedConfig: any = null) => {
    const findOne = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(storedConfig ? { value: storedConfig } : null),
    });
    const updateOne = jest.fn().mockResolvedValue(undefined);
    const provider = new AITaggingProvider(
      {
        findOne,
        updateOne,
      } as any,
      articleProvider,
    );
    return { provider, findOne, updateOne };
  };

  it('fetches list-view articles without content for tagging and excludes hidden or deleted items', async () => {
    const getAll = jest.fn().mockResolvedValue([
      { id: 1, title: 'Visible Post', content: 'Huge markdown body', tags: ['ts'], hidden: false, deleted: false },
      { id: 2, title: 'Hidden Post', content: 'Secret', tags: ['draft'], hidden: true, deleted: false },
      { id: 3, title: 'Deleted Post', content: 'Trash', tags: [], hidden: false, deleted: true },
      { id: 4, title: 'Untagged Post', content: 'Body', hidden: false, deleted: false },
    ]);
    const { provider } = createProvider({ getAll });

    const result = await provider.getArticlesForTagging();

    expect(getAll).toHaveBeenCalledWith('list', true);
    expect(result).toEqual([
      { id: 1, title: 'Visible Post', tags: ['ts'] },
      { id: 4, title: 'Untagged Post', tags: [] },
    ]);
    expect(result[0]).not.toHaveProperty('content');
  });

  it('posts tag generation requests to normalized public AI endpoints', async () => {
    mockedAxios.post.mockResolvedValue({
      data: {
        choices: [{ message: { content: 'seo, cache, nextjs' } }],
      },
    } as any);
    const { provider } = createProvider();

    const result = await provider.generateTags({
      baseUrl: 'https://api.openai.com/v1/',
      apiKey: 'secret',
      conversations: [{ role: 'user', content: 'hello' }],
    });

    expect(result).toBe('seo, cache, nextjs');
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.openai.com/v1/chat/completions',
      expect.any(Object),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer secret',
        }),
      }),
    );
  });

  it('rejects localhost and private network AI endpoints before any request is sent', async () => {
    const { provider } = createProvider();

    await expect(
      provider.generateTags({
        baseUrl: 'http://127.0.0.1:11434/v1',
        apiKey: 'secret',
        conversations: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      provider.generateTags({
        baseUrl: 'http://localhost:3000/v1',
        apiKey: 'secret',
        conversations: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('rejects non-http protocols and credentialed base urls', async () => {
    const { provider } = createProvider();

    await expect(
      provider.generateTags({
        baseUrl: 'ftp://example.com/v1',
        apiKey: 'secret',
        conversations: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      provider.generateTags({
        baseUrl: 'https://user:pass@example.com/v1',
        apiKey: 'secret',
        conversations: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('surfaces upstream AI API error messages', async () => {
    mockedAxios.post.mockRejectedValue({
      isAxiosError: true,
      response: {
        data: {
          error: {
            message: 'Incorrect API key provided',
          },
        },
      },
      message: 'Request failed with status code 401',
    });
    const { provider } = createProvider();

    await expect(
      provider.generateTags({
        baseUrl: 'https://api.stepfun.com/v1',
        apiKey: 'secret',
        model: 'step-3',
        conversations: [{ role: 'user', content: 'hello' }],
      }),
    ).rejects.toThrow('AI标签生成失败: Incorrect API key provided');
  });

  it('masks apiKey on admin reads while keeping raw getConfig intact for backups', async () => {
    const stored = {
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-live-secret-1234',
      model: 'gpt-4o',
    };
    const { provider } = createProvider({}, stored);

    await expect(provider.getMaskedConfig()).resolves.toEqual({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      hasApiKey: true,
      apiKeyMasked: 'sk-****1234',
      model: 'gpt-4o',
    });
    await expect(provider.getConfig()).resolves.toEqual(stored);

    const { provider: emptyProvider } = createProvider({}, null);
    await expect(emptyProvider.getMaskedConfig()).resolves.toBeNull();
  });

  it('reuses stored apiKey only when baseUrl matches and enforces security rules on updateAdminConfig', async () => {
    const stored = {
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-saved-key-9876',
      model: 'gpt-4o',
    };
    const { provider, updateOne } = createProvider({}, stored);

    await provider.updateAdminConfig({
      baseUrl: 'https://api.openai.com/v1/',
      apiKey: '',
      hasApiKey: true,
      apiKeyMasked: 'sk-****9876',
      model: 'gpt-4o-mini',
    });
    expect(updateOne).toHaveBeenLastCalledWith(
      { type: 'aiTagging' },
      {
        value: {
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-saved-key-9876',
          model: 'gpt-4o-mini',
        },
      },
      { upsert: true },
    );

    await provider.updateAdminConfig({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: null,
      model: 'gpt-4o-mini',
    });
    expect(updateOne).toHaveBeenLastCalledWith(
      { type: 'aiTagging' },
      {
        value: {
          baseUrl: 'https://api.openai.com/v1',
          apiKey: '',
          model: 'gpt-4o-mini',
        },
      },
      { upsert: true },
    );

    await expect(
      provider.updateAdminConfig({
        baseUrl: 'https://evil.example.com/v1',
        apiKey: '',
        model: 'gpt-4o',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      provider.updateAdminConfig({
        baseUrl: 'http://127.0.0.1:8080/v1',
        apiKey: 'sk-new',
        model: 'gpt-4o',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reuses stored apiKey in generateTags only for the exact saved baseUrl', async () => {
    mockedAxios.post.mockResolvedValue({
      data: {
        choices: [{ message: { content: 'nestjs, testing' } }],
      },
    } as any);
    const { provider } = createProvider({}, {
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-saved-key-9876',
      model: 'gpt-4o',
    });

    await expect(
      provider.generateTags({
        baseUrl: 'https://api.openai.com/v1/',
        apiKey: '',
        conversations: [{ role: 'user', content: 'hi' }],
      }),
    ).resolves.toBe('nestjs, testing');
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.openai.com/v1/chat/completions',
      expect.any(Object),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-saved-key-9876',
        }),
      }),
    );

    mockedAxios.post.mockClear();
    await expect(
      provider.generateTags({
        baseUrl: 'https://other.example.com/v1',
        apiKey: '',
        conversations: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });
});
