import { BadRequestException } from '@nestjs/common';
import axios from 'axios';
import { AITaggingProvider } from './ai-tagging.provider';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('AITaggingProvider writing assist', () => {
  const structuredDataService = {
    getSetting: jest.fn(),
    upsertSetting: jest.fn(),
  };
  const articleProvider = {
    getAll: jest.fn(),
    updateById: jest.fn(),
  };

  let provider: AITaggingProvider;

  beforeEach(() => {
    jest.clearAllMocks();
    provider = new AITaggingProvider(
      structuredDataService as any,
      articleProvider as any,
    );
    structuredDataService.getSetting.mockResolvedValue({
      value: {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test-secret-1234',
        model: 'gpt-4o-mini',
        temperature: 0.6,
        topP: 0.9,
      },
    });
  });

  it('rejects unsupported actions and missing config cleanly', async () => {
    await expect(
      provider.assistWriting({ action: 'unknown' as any, content: 'hello' }),
    ).rejects.toThrow(BadRequestException);

    structuredDataService.getSetting.mockResolvedValueOnce({ value: { baseUrl: '', apiKey: '' } });
    await expect(
      provider.assistWriting({ action: 'summary', content: 'hello' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('parses fenced JSON summary and clamps length to 500 characters', async () => {
    const longSummary = 'A'.repeat(600);
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        choices: [{ message: { content: `\`\`\`json\n{"summary": "${longSummary}"}\n\`\`\`` } }],
      },
    } as any);

    const res = await provider.assistWriting({
      action: 'summary',
      title: 'Test Post',
      content: 'Body text here',
    });

    expect(res).toEqual({
      action: 'summary',
      summary: 'A'.repeat(500),
    });
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.example.com/v1/chat/completions',
      expect.objectContaining({ model: 'gpt-4o-mini' }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer sk-test-secret-1234',
        }),
      }),
    );
  });

  it('sanitizes title_slug output and rejects digits-only slugs', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                titles: ['Title One', 'Title One', 'Title Two'],
                slug: '  Hello_World!! 2026  ',
              }),
            },
          },
        ],
      },
    } as any);

    const res = await provider.assistWriting({
      action: 'title_slug',
      content: 'Article content about TypeScript performance.',
    });
    expect(res).toEqual({
      action: 'title_slug',
      titles: ['Title One', 'Title Two'],
      slug: 'hello-world-2026',
    });

    mockedAxios.post.mockResolvedValueOnce({
      data: {
        choices: [{ message: { content: JSON.stringify({ titles: ['Numeric'], slug: '123456' }) } }],
      },
    } as any);
    const digitsOnly = await provider.assistWriting({
      action: 'title_slug',
      content: 'Numeric slug check',
    });
    expect((digitsOnly as any).slug).toBe('');
  });

  it('extracts tags from JSON or plain comma-separated fallback', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        choices: [{ message: { content: 'TypeScript, NestJS, PostgreSQL, TypeScript' } }],
      },
    } as any);

    const res = await provider.assistWriting({
      action: 'tags',
      content: 'Backend refactor notes',
      existingTags: ['TypeScript', 'PostgreSQL'],
    });

    expect(res).toEqual({
      action: 'tags',
      tags: ['TypeScript', 'NestJS', 'PostgreSQL'],
    });
  });

  it('returns rewritten text and notes for rewrite and proofread using selection when provided', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                text: 'Improved paragraph text.',
                notes: ['Tightened phrasing'],
              }),
            },
          },
        ],
      },
    } as any);

    const res = await provider.assistWriting({
      action: 'proofread',
      title: 'Draft',
      content: 'Whole article body',
      selection: 'Original paragraf text.',
    });

    expect(res).toEqual({
      action: 'proofread',
      text: 'Improved paragraph text.',
      notes: ['Tightened phrasing'],
    });
    const sentMessages = (mockedAxios.post.mock.calls[0][1] as any).messages;
    expect(sentMessages[1].content).toContain('Original paragraf text.');
    expect(sentMessages[1].content).not.toContain('Whole article body');
  });
});
