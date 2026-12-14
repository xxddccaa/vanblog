import { SettingController } from './setting.controller';
import { defaultAdminThemeSetting } from 'src/types/setting.dto';

describe('SettingController adminTheme', () => {
  const createController = () => {
    const settingProvider = {
      getAdminThemeSetting: jest.fn().mockResolvedValue(defaultAdminThemeSetting),
      updateAdminThemeSetting: jest.fn().mockResolvedValue(defaultAdminThemeSetting),
    };
    const isrProvider = {
      activeAll: jest.fn().mockResolvedValue('ok'),
    };

    return {
      controller: new SettingController(settingProvider as any, isrProvider as any),
      settingProvider,
      isrProvider,
    };
  };

  it('returns the persisted admin theme config', async () => {
    const { controller } = createController();

    await expect(controller.getAdminThemeSetting()).resolves.toEqual({
      statusCode: 200,
      data: defaultAdminThemeSetting,
    });
  });

  it('updates admin theme config and refreshes public site-info cache', async () => {
    const { controller, settingProvider, isrProvider } = createController();
    const payload = {
      lightPrimaryColor: '#123456',
      darkPrimaryColor: '#abcdef',
      lightBackgroundColor: '#f3f6fb',
      darkBackgroundColor: '#101828',
    };

    await expect(controller.updateAdminThemeSetting(payload as any)).resolves.toEqual({
      statusCode: 200,
      data: defaultAdminThemeSetting,
    });
    expect(settingProvider.updateAdminThemeSetting).toHaveBeenCalledWith(payload);
    expect(isrProvider.activeAll).toHaveBeenCalledWith('更新 admin theme 设置');
  });

  it('resets admin theme config without touching admin layout settings', async () => {
    const { controller, settingProvider, isrProvider } = createController();

    await expect(controller.resetAdminThemeToDefault()).resolves.toEqual({
      statusCode: 200,
      data: defaultAdminThemeSetting,
      message: '恢复默认后台主题色设置成功！',
    });
    expect(settingProvider.updateAdminThemeSetting).toHaveBeenCalledWith(defaultAdminThemeSetting);
    expect(isrProvider.activeAll).toHaveBeenCalledWith('恢复默认后台主题色设置触发增量渲染！');
  });
});

describe('SettingController search', () => {
  it('reads masked search setting and updates dimensions + backfill hooks on change', async () => {
    const settingProvider = {
      getAdminSearchSetting: jest.fn().mockResolvedValue({
        semanticEnabled: false,
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        apiKeySet: true,
        model: 'BAAI/bge-m3',
        dimensions: 1024,
      }),
      getSearchSetting: jest.fn().mockResolvedValue({
        semanticEnabled: false,
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'secret',
        model: 'BAAI/bge-m3',
        dimensions: 1024,
      }),
      updateSearchSetting: jest.fn().mockResolvedValue({
        semanticEnabled: true,
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        apiKeySet: true,
        model: 'BAAI/bge-m3',
        dimensions: 1536,
      }),
    };
    const searchIndexProvider = {
      syncVectorDimensions: jest.fn().mockResolvedValue({
        pgvectorAvailable: true,
        dimensionsChanged: true,
        dimensions: 1536,
      }),
      invalidateEmbeddingsForModelChange: jest.fn().mockResolvedValue(undefined),
      invalidateRelatedArticlesCache: jest.fn().mockResolvedValue(undefined),
      scheduleEmbeddingBackfill: jest.fn(),
    };
    const controller = new SettingController(
      settingProvider as any,
      {} as any,
      searchIndexProvider as any,
    );

    const getRes = await controller.getSearchSetting();
    expect(getRes).toEqual({
      statusCode: 200,
      data: expect.objectContaining({ apiKey: '', apiKeySet: true }),
    });

    const putRes = await controller.updateSearchSetting({
      semanticEnabled: true,
      dimensions: 1536,
    });
    expect(putRes.statusCode).toBe(200);
    expect(searchIndexProvider.syncVectorDimensions).toHaveBeenCalledWith(1536);
    expect(searchIndexProvider.invalidateEmbeddingsForModelChange).not.toHaveBeenCalled();
    expect(searchIndexProvider.invalidateRelatedArticlesCache).toHaveBeenCalledTimes(1);
    expect(searchIndexProvider.scheduleEmbeddingBackfill).toHaveBeenCalledWith(
      'search setting updated',
    );

    // Changing model or baseUrl while keeping the same dimensions invalidates stale vectors.
    settingProvider.updateSearchSetting.mockResolvedValueOnce({
      semanticEnabled: true,
      baseUrl: 'https://api.example.com/v1',
      apiKey: '',
      apiKeySet: true,
      model: 'text-embedding-3-large',
      dimensions: 1024,
    });
    await controller.updateSearchSetting({
      semanticEnabled: true,
      model: 'text-embedding-3-large',
      dimensions: 1024,
    });
    expect(searchIndexProvider.invalidateEmbeddingsForModelChange).toHaveBeenCalledTimes(1);
    expect(searchIndexProvider.invalidateRelatedArticlesCache).toHaveBeenCalledTimes(2);
  });
});
