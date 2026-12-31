import { SettingProvider } from './setting.provider';
import { defaultFontSetting } from 'src/types/setting.dto';

describe('SettingProvider font', () => {
  const createProvider = () => {
    const structuredDataService = {
      getSetting: jest.fn().mockResolvedValue(null),
      upsertSetting: jest.fn().mockResolvedValue(undefined),
      listSettings: jest.fn().mockResolvedValue([]),
    };
    const provider = new SettingProvider(
      null as any,
      structuredDataService as any,
    );
    return { provider, structuredDataService };
  };

  it('creates the default (off) font setting when missing', async () => {
    const { provider, structuredDataService } = createProvider();
    await expect(provider.getFontSetting()).resolves.toEqual(defaultFontSetting);
    expect(structuredDataService.upsertSetting).toHaveBeenCalledWith('font', defaultFontSetting);
  });

  it('merges persisted font setting over the defaults', async () => {
    const { provider, structuredDataService } = createProvider();
    structuredDataService.getSetting.mockResolvedValue({
      value: { mode: 'preset', scope: 'site', cnFont: 'lxgw', enFont: 'inter' },
    });
    await expect(provider.getFontSetting()).resolves.toEqual({
      mode: 'preset',
      scope: 'site',
      cnFont: 'lxgw',
      enFont: 'inter',
      fontFamily: '',
      faces: [],
    });
  });

  it('updateFontSetting merges the patch and upserts', async () => {
    const { provider, structuredDataService } = createProvider();
    structuredDataService.getSetting.mockResolvedValue({
      value: { mode: 'off', scope: 'body', fontFamily: '', faces: [] },
    });
    await provider.updateFontSetting({
      mode: 'custom',
      fontFamily: '"MyFont", sans-serif',
      faces: [{ family: 'MyFont', src: '/static/font/x.MyFont.woff2' }],
    });
    expect(structuredDataService.upsertSetting).toHaveBeenCalledWith(
      'font',
      expect.objectContaining({
        mode: 'custom',
        scope: 'body',
        fontFamily: '"MyFont", sans-serif',
        faces: [{ family: 'MyFont', src: '/static/font/x.MyFont.woff2' }],
      }),
    );
  });
});
