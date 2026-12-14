import { BadRequestException } from '@nestjs/common';
import { SEARCH_DEFAULT_DIMENSIONS, SEARCH_DEFAULT_MODEL, defaultSearchSetting } from 'src/types/search.dto';
import {
  applySearchSettingUpdate,
  maskSearchSetting,
  normalizeStoredSearchSetting,
} from './searchSetting';

describe('searchSetting', () => {
  it('preserves stored apiKey when omitted or empty and clears it only when null', () => {
    const existing = {
      ...defaultSearchSetting,
      semanticEnabled: true,
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-stored-secret',
      model: 'BAAI/bge-m3',
      dimensions: 1024,
    };

    const keptEmpty = applySearchSettingUpdate(existing, {
      semanticEnabled: true,
      baseUrl: 'https://api.example.com/v1/',
      apiKey: '',
      model: 'BAAI/bge-m3',
      dimensions: 768,
    });
    expect(keptEmpty.apiKey).toBe('sk-stored-secret');
    expect(keptEmpty.baseUrl).toBe('https://api.example.com/v1');
    expect(keptEmpty.dimensions).toBe(768);

    const cleared = applySearchSettingUpdate(existing, {
      semanticEnabled: false,
      apiKey: null,
    });
    expect(cleared.apiKey).toBe('');
    expect(cleared.semanticEnabled).toBe(false);
  });

  it('rejects private or loopback baseUrl and out-of-range vector dimensions', () => {
    expect(() =>
      applySearchSettingUpdate(defaultSearchSetting, {
        baseUrl: 'http://127.0.0.1:11434/v1',
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      applySearchSettingUpdate(defaultSearchSetting, {
        dimensions: 4096,
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      applySearchSettingUpdate(defaultSearchSetting, {
        dimensions: 16,
      }),
    ).toThrow(BadRequestException);
  });

  it('requires baseUrl and apiKey when enabling semantic search', () => {
    expect(() =>
      applySearchSettingUpdate(defaultSearchSetting, {
        semanticEnabled: true,
        baseUrl: 'https://api.example.com/v1',
      }),
    ).toThrow(BadRequestException);
  });

  it('tolerates invalid stored records gracefully and masks secrets on admin output', () => {
    const normalized = normalizeStoredSearchSetting({
      semanticEnabled: true,
      baseUrl: 'http://127.0.0.1/invalid',
      apiKey: 'sk-secret',
      dimensions: 99999,
      model: '',
    });

    expect(normalized).toEqual({
      semanticEnabled: false,
      baseUrl: '',
      apiKey: 'sk-secret',
      model: SEARCH_DEFAULT_MODEL,
      dimensions: SEARCH_DEFAULT_DIMENSIONS,
    });

    expect(maskSearchSetting(normalized)).toEqual({
      semanticEnabled: false,
      baseUrl: '',
      apiKey: '',
      apiKeySet: true,
      model: SEARCH_DEFAULT_MODEL,
      dimensions: SEARCH_DEFAULT_DIMENSIONS,
    });
  });
});
