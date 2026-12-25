import { Injectable, Logger, Optional } from '@nestjs/common';
import { SettingDocument } from 'src/scheme/setting.schema';
import { InjectModel, Model } from 'src/storage/mongoose-compat';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { AdminCommentSetting, CommentSetting } from 'src/types/comment.dto';
import { defaultMenu } from 'src/types/menu.dto';
import { AdminSearchSetting, SearchSetting } from 'src/types/search.dto';
import {
  AdminLayoutSetting,
  AdminThemeSetting,
  AutoBackupSetting,
  FontSetting,
  HttpsSetting,
  ISRSetting,
  LayoutSetting,
  LoginSetting,
  MenuSetting,
  MusicSetting,
  StaticSetting,
  VersionSetting,
  defaultAdminLayoutSetting,
  defaultAdminThemeSetting,
  defaultFontSetting,
  defaultMusicSetting,
  defaultStaticSetting,
} from 'src/types/setting.dto';
import {
  applyCommentSettingUpdate,
  maskCommentSetting,
  normalizeStoredCommentSetting,
} from 'src/utils/commentSetting';
import { normalizeFontSetting, normalizeStoredFontSetting } from 'src/utils/fontSetting';
import {
  PublicMaskSetting,
  PublicMaskValidationError,
  normalizePublicMaskSetting,
  validatePublicMaskSetting,
} from 'src/utils/publicMask';
import {
  applySearchSettingUpdate,
  maskSearchSetting,
  normalizeStoredSearchSetting,
} from 'src/utils/searchSetting';
import { MetaProvider } from '../meta/meta.provider';
import {
  BUILTIN_MENU_VERSION,
  buildInitialMenuData,
  encodeLayoutSettingValue,
  mergeAutoBackupSetting,
  mergeMenuSettingUpdate,
  normalizeAdminLayoutSetting,
  normalizeAdminThemeSetting,
  upgradeStoredMenuData,
} from './setting-normalizers.helper';

export { BUILTIN_MENU_VERSION };

@Injectable()
export class SettingProvider {
  logger = new Logger(SettingProvider.name);

  constructor(
    @InjectModel('Setting')
    private settingModel: Model<SettingDocument>,
    @Optional()
    private readonly metaProvider: MetaProvider,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  private async findSettingRecord(type: string) {
    return await this.structuredDataService.getSetting(type);
  }

  private async createSettingValue(type: string, value: any) {
    const result = await this.settingModel.create({
      type,
      value,
    });
    await this.structuredDataService.upsertSetting(type, value, result?._id);
    return result;
  }

  private async writeSettingValue(type: string, value: any) {
    const result = await this.settingModel.updateOne(
      { type },
      {
        type,
        value,
        updatedAt: new Date(),
      },
      { upsert: true },
    );
    await this.structuredDataService.upsertSetting(type, value);
    return result;
  }

  private async upsertSettingValue(type: string, value: any) {
    const existing = await this.findSettingRecord(type);
    if (!existing) {
      return await this.createSettingValue(type, value);
    }
    return await this.writeSettingValue(type, value);
  }

  async getStaticSetting(): Promise<Partial<StaticSetting>> {
    const res = (await this.findSettingRecord('static')) as {
      value: StaticSetting;
    };
    if (res) {
      return res?.value || defaultStaticSetting;
    }
    await this.createSettingValue('static', defaultStaticSetting);
    return defaultStaticSetting;
  }

  async getVersionSetting(): Promise<any> {
    const res = await this.findSettingRecord('version');
    return res ? res?.value : null;
  }

  async getISRSetting(): Promise<any> {
    const res = await this.findSettingRecord('isr');
    if (res) {
      return res?.value;
    }
    await this.createSettingValue('isr', { mode: 'onDemand' });
    return { mode: 'onDemand' };
  }

  async updateISRSetting(dto: ISRSetting) {
    const oldValue = await this.getISRSetting();
    return await this.upsertSettingValue('isr', { ...oldValue, ...dto });
  }

  async getMenuSetting(): Promise<any> {
    const res = await this.findSettingRecord('menu');
    return res ? res?.value : null;
  }

  async updateMenuSetting(dto: MenuSetting) {
    const oldValue = await this.getMenuSetting();
    return await this.upsertSettingValue('menu', mergeMenuSettingUpdate(oldValue, dto));
  }

  async importSetting(setting: any) {
    for (const [k, v] of Object.entries(setting)) {
      if (k == 'static') {
        await this.importStaticSetting(v as any);
      }
    }
  }

  async importStaticSetting(dto: StaticSetting) {
    await this.updateStaticSetting(dto);
  }

  async exportAllSettings() {
    const settings = await this.structuredDataService.listSettings();
    if (settings.length) {
      return settings;
    }
    return await this.settingModel.find({}).lean().exec();
  }

  async importAllSettings(settings: Array<{ type: string; value: any }>, overwrite = false) {
    for (const setting of settings || []) {
      if (!setting?.type) {
        continue;
      }

      if (setting.type === 'publicMask') {
        // Restore masking rules as a whole; invalid rules stay persisted so public output fails closed.
        await this.upsertSettingValue('publicMask', normalizePublicMaskSetting(setting.value));
        continue;
      }

      if (setting.type === 'search') {
        const normalizedSearch = normalizeStoredSearchSetting(setting.value);
        await this.upsertSettingValue('search', normalizedSearch);
        if (this.structuredDataService?.syncSearchVectorDimensions) {
          await this.structuredDataService
            .syncSearchVectorDimensions(normalizedSearch.dimensions)
            .catch(() => undefined);
        }
        continue;
      }

      const payload = {
        type: setting.type,
        value: setting.value,
        updatedAt: new Date(),
      };

      if (overwrite) {
        await this.settingModel.updateOne({ type: setting.type }, payload, { upsert: true });
        await this.structuredDataService.upsertSetting(setting.type, setting.value);
        continue;
      }

      const existing = await this.findSettingRecord(setting.type);
      if (!existing) {
        await this.settingModel.create(payload);
        await this.structuredDataService.upsertSetting(setting.type, setting.value);
      } else {
        const mergedValue = { ...(existing.value || {}), ...(setting.value || {}) };
        await this.settingModel.updateOne(
          { type: setting.type },
          { value: mergedValue, updatedAt: new Date() },
        );
        await this.structuredDataService.upsertSetting(setting.type, mergedValue, existing._id);
      }
    }
  }

  async getHttpsSetting(): Promise<HttpsSetting> {
    const res = await this.findSettingRecord('https');
    return res ? ((res?.value as any) || { redirect: false }) : null;
  }

  async getLayoutSetting(): Promise<LayoutSetting> {
    const res = await this.findSettingRecord('layout');
    return res ? (res?.value as any) : null;
  }

  async getAdminLayoutSetting(): Promise<AdminLayoutSetting> {
    const res = await this.findSettingRecord('adminLayout');
    if (res) {
      return normalizeAdminLayoutSetting(res?.value as AdminLayoutSetting);
    }
    await this.createSettingValue('adminLayout', defaultAdminLayoutSetting);
    return defaultAdminLayoutSetting;
  }

  async getAdminThemeSetting(): Promise<AdminThemeSetting> {
    const res = await this.findSettingRecord('adminTheme');
    if (res?.value) {
      return normalizeAdminThemeSetting(res.value as AdminThemeSetting);
    }
    await this.createSettingValue('adminTheme', defaultAdminThemeSetting);
    return defaultAdminThemeSetting;
  }

  async getLoginSetting(): Promise<LoginSetting> {
    const res = await this.findSettingRecord('login');
    if (res) {
      return (
        (res?.value as any) || {
          enableMaxLoginRetry: false,
          maxRetryTimes: 3,
          durationSeconds: 60,
          expiresIn: 3600 * 24 * 7,
        }
      );
    }
    return null;
  }

  encodeLayoutSetting(dto: LayoutSetting) {
    return encodeLayoutSettingValue(dto);
  }

  async updateLoginSetting(dto: LoginSetting) {
    const oldValue = await this.getLoginSetting();
    return await this.upsertSettingValue('login', { ...oldValue, ...dto });
  }

  async updateVersionSetting(dto: VersionSetting) {
    const oldValue = await this.getVersionSetting();
    return await this.upsertSettingValue('version', { ...oldValue, ...dto });
  }

  async updateLayoutSetting(dto: LayoutSetting) {
    const oldValue = await this.getLayoutSetting();
    return await this.upsertSettingValue('layout', { ...(oldValue || {}), ...dto });
  }

  async updateAdminLayoutSetting(dto: AdminLayoutSetting) {
    const oldValue = await this.getAdminLayoutSetting();
    const newValue = normalizeAdminLayoutSetting({ ...oldValue, ...dto });
    return await this.upsertSettingValue('adminLayout', newValue);
  }

  async updateAdminThemeSetting(dto: AdminThemeSetting) {
    const newValue = normalizeAdminThemeSetting(dto);
    await this.upsertSettingValue('adminTheme', newValue);
    return newValue;
  }

  async updateHttpsSetting(dto: HttpsSetting) {
    const oldValue = await this.getHttpsSetting();
    return await this.upsertSettingValue('https', { ...oldValue, ...dto });
  }

  async updateStaticSetting(dto: Partial<StaticSetting>) {
    const oldValue = await this.getStaticSetting();
    return await this.upsertSettingValue('static', { ...oldValue, ...dto });
  }

  async washDefaultMenu() {
    const r = await this.findSettingRecord('menu');
    if (!r) {
      const meta = await this.metaProvider.getAll();
      const oldMenus = Array.isArray(meta?.menus) ? meta.menus : [];
      await this.upsertSettingValue('menu', buildInitialMenuData(defaultMenu, oldMenus));
      this.logger.log('清洗老 menu 数据成功！');
      return;
    }

    const upgraded = upgradeStoredMenuData(r.value as Partial<MenuSetting>, defaultMenu);
    if (!upgraded.changed || !upgraded.value) {
      return;
    }
    await this.upsertSettingValue('menu', upgraded.value);
    this.logger.log('Upgraded navigation menu defaults successfully.');
  }

  async getAutoBackupSetting(): Promise<AutoBackupSetting> {
    const setting = await this.findSettingRecord('autoBackup');
    return mergeAutoBackupSetting(setting?.value as AutoBackupSetting | undefined);
  }

  async updateAutoBackupSetting(setting: AutoBackupSetting): Promise<void> {
    await this.upsertSettingValue('autoBackup', setting);
  }

  async getMusicSetting(): Promise<MusicSetting> {
    const res = await this.findSettingRecord('music');
    if (res) {
      return res?.value as any;
    }
    await this.createSettingValue('music', defaultMusicSetting);
    return defaultMusicSetting;
  }

  async getMusicSettingRecord(): Promise<{
    value: MusicSetting;
    updatedAt?: Date | string;
  } | null> {
    const res = await this.findSettingRecord('music');
    if (res) {
      return {
        value: (res?.value as any) || defaultMusicSetting,
        updatedAt: res?.updatedAt,
      };
    }
    await this.createSettingValue('music', defaultMusicSetting);
    return { value: defaultMusicSetting };
  }

  async updateMusicSetting(dto: Partial<MusicSetting>) {
    const oldValue = await this.getMusicSetting();
    const existingSetting = await this.findSettingRecord('music');
    const res = await this.upsertSettingValue('music', { ...oldValue, ...dto });
    this.logger.log(existingSetting ? '音乐设置已更新' : '音乐设置已创建');
    return res;
  }

  async getFontSetting(): Promise<FontSetting> {
    const res = await this.findSettingRecord('font');
    if (res) {
      return normalizeStoredFontSetting(res?.value);
    }
    await this.createSettingValue('font', defaultFontSetting);
    return defaultFontSetting;
  }

  async updateFontSetting(dto: Partial<FontSetting>) {
    const oldValue = await this.getFontSetting();
    const newValue = normalizeFontSetting(dto, oldValue);
    const existingSetting = await this.findSettingRecord('font');
    const res = await this.upsertSettingValue('font', newValue);
    this.logger.log(existingSetting ? '字体设置已更新' : '字体设置已创建');
    return res;
  }

  async getCommentSetting(): Promise<CommentSetting> {
    const res = await this.findSettingRecord('comment');
    return normalizeStoredCommentSetting(res?.value);
  }

  /** Same as getCommentSetting but safe to return to the admin UI. */
  async getAdminCommentSetting(): Promise<AdminCommentSetting> {
    return maskCommentSetting(await this.getCommentSetting());
  }

  /** Validates and merges a partial update. Throws BadRequestException on invalid input. */
  async updateCommentSetting(input: unknown): Promise<AdminCommentSetting> {
    const next = applyCommentSettingUpdate(await this.getCommentSetting(), input);
    await this.upsertSettingValue('comment', next);
    return maskCommentSetting(next);
  }

  async getSearchSetting(): Promise<SearchSetting> {
    const res = await this.findSettingRecord('search');
    return normalizeStoredSearchSetting(res?.value);
  }

  /** Same as getSearchSetting but safe to return to the admin UI. */
  async getAdminSearchSetting(): Promise<AdminSearchSetting> {
    return maskSearchSetting(await this.getSearchSetting());
  }

  /** Validates and merges a partial update. Throws BadRequestException on invalid input. */
  async updateSearchSetting(input: unknown): Promise<AdminSearchSetting> {
    const next = applySearchSettingUpdate(await this.getSearchSetting(), input);
    await this.upsertSettingValue('search', next);
    return maskSearchSetting(next);
  }

  async getPublicMaskSetting(): Promise<PublicMaskSetting> {
    const res = await this.findSettingRecord('publicMask');
    return normalizePublicMaskSetting(res?.value);
  }

  /** Validates and replaces the whole masking setting. Nothing is saved on errors. */
  async updatePublicMaskSetting(
    input: unknown,
  ): Promise<{ value?: PublicMaskSetting; errors: PublicMaskValidationError[] }> {
    const { value, errors } = validatePublicMaskSetting(input);
    if (errors.length) {
      return { errors };
    }
    const saved: PublicMaskSetting = { ...value, updatedAt: new Date().toISOString() };
    await this.upsertSettingValue('publicMask', saved);
    this.logger.log(`Public mask setting saved (${saved.rules.length} rules)`);
    return { value: saved, errors: [] };
  }
}
