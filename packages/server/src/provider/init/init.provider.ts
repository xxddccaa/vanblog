import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InitDto } from 'src/types/init.dto';
import { SettingProvider } from '../setting/setting.provider';
import { version } from '../../utils/loadConfig';
import { hashPasswordCredential, makeSalt } from 'src/utils/crypto';
import { defaultMenu } from 'src/types/menu.dto';
import { CacheProvider } from '../cache/cache.provider';
import fs from 'fs';
import path from 'path';
import { WebsiteProvider } from '../website/website.provider';
import { StructuredDataService } from 'src/storage/structured-data.service';

const normalizeDefaultTheme = (
  theme?: string | null,
): 'light' | 'dark' =>
  theme === 'light' ? 'light' : 'dark';

@Injectable()
export class InitProvider {
  logger = new Logger(InitProvider.name);
  constructor(
    private readonly settingProvider: SettingProvider,
    private readonly cacheProvider: CacheProvider,
    private readonly websiteProvider: WebsiteProvider,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  private buildSiteInfoPayload(siteInfo: InitDto['siteInfo']) {
    const safeSiteInfo = siteInfo || ({} as InitDto['siteInfo']);
    const normalized = {
      ...safeSiteInfo,
      author: safeSiteInfo?.author || '',
      authorDesc: (safeSiteInfo as any)?.authorDesc || '',
      authorLogo: safeSiteInfo?.authorLogo || '',
      authorLogoDark: safeSiteInfo?.authorLogoDark || '',
      siteLogo: safeSiteInfo?.siteLogo || '',
      siteLogoDark: safeSiteInfo?.siteLogoDark || '',
      favicon: safeSiteInfo?.favicon || '',
      adminLogo: safeSiteInfo?.adminLogo || '',
      adminFavicon: safeSiteInfo?.adminFavicon || '',
      siteName: safeSiteInfo?.siteName || 'VanBlog',
      siteDesc: safeSiteInfo?.siteDesc || '',
      baseUrl: safeSiteInfo?.baseUrl || '',
      defaultTheme: normalizeDefaultTheme((safeSiteInfo as any)?.defaultTheme),
    };
    if (normalized?.since) {
      return normalized;
    }
    return { ...normalized, since: new Date() };
  }

  private mergeSnapshot<T extends Record<string, any>>(
    current: T | null | undefined,
    next: Partial<T>,
  ) {
    return {
      ...((current as any)?._doc || current || {}),
      ...(current || {}),
      ...(next || {}),
    } as T;
  }

  private async upsertAdminUser(user: InitDto['user']) {
    const existingAdmin = await this.structuredDataService.getUserById(0);
    const salt = makeSalt();
    const payload = {
      id: 0,
      name: user.username,
      password: await hashPasswordCredential(user.password),
      nickname: user?.nickname || user.username,
      type: 'admin' as const,
      salt,
    };
    const nextAdmin = this.mergeSnapshot(existingAdmin as any, payload);
    await this.structuredDataService.upsertUser(nextAdmin);
    return nextAdmin;
  }

  private async upsertMeta(siteInfo: InitDto['siteInfo']) {
    const existingMeta = await this.structuredDataService.getMeta();
    const payload = {
      siteInfo: {
        ...(existingMeta?.siteInfo || {}),
        ...siteInfo,
      },
      links: existingMeta?.links || [],
      socials: existingMeta?.socials || [],
      menus: existingMeta?.menus || [],
      rewards: existingMeta?.rewards || [],
      about: existingMeta?.about || {
        updatedAt: new Date(),
        content: '',
      },
      categories: existingMeta?.categories || [],
      viewer: existingMeta?.viewer || 0,
      visited: existingMeta?.visited || 0,
      totalWordCount: existingMeta?.totalWordCount || 0,
    };
    const nextMeta = this.mergeSnapshot(existingMeta as any, payload);
    await this.structuredDataService.upsertMeta(nextMeta);
    return nextMeta;
  }

  async init(initDto: InitDto) {
    const { user, siteInfo } = initDto;
    const siteInfoPayload = this.buildSiteInfoPayload(siteInfo);
    if (!siteInfoPayload.author) {
      siteInfoPayload.author = user?.nickname || user?.username || 'VanBlog';
    }
    try {
      await this.upsertAdminUser(user);
      await this.upsertMeta(siteInfoPayload);
      await this.settingProvider.updateMenuSetting({ data: defaultMenu });
    } catch (err) {
      this.logger.error(`Failed to initialize core site data: ${err?.message || err}`);
      throw new BadRequestException('初始化失败');
    }

    try {
      await this.websiteProvider.restart('初始化');
    } catch (err) {
      this.logger.warn(`Failed to sync website after initialization: ${err?.message || err}`);
    }

    return '初始化成功!';
  }

  async checkHasInited() {
    const user = await this.structuredDataService.getUserById(0);
    return Boolean(user);
  }

  async initRestoreKey() {
    const key = makeSalt();
    await this.cacheProvider.set('restoreKey', key);
    const filePath = path.join('/var/log/', 'restore.key');
    try {
      fs.writeFileSync(filePath, key, { encoding: 'utf-8' });
    } catch (err) {
      this.logger.error('Failed to write restore key file');
    }
    this.logger.warn(
      'Generated password recovery key in log directory (restore.key); rotates on restart or recovery.',
    );
  }

  async washStaticSetting() {
    const staticSetting = await this.settingProvider.getStaticSetting();
    if (staticSetting && staticSetting.enableWebp === undefined) {
      this.logger.log('Enabling WebP image compression by default');
      await this.settingProvider.updateStaticSetting({
        enableWebp: true,
      });
    }
  }

  async washCustomPage() {
    const all = await this.structuredDataService.listCustomPages(true);
    for (const each of all || []) {
      if (!each.type) {
        this.logger.log(`Normalizing legacy custom page type: ${each.name}`);
        await this.structuredDataService.upsertCustomPage({
          ...each,
          type: 'file',
        });
      }
    }
  }

  async washCategory() {
    const meta = await this.structuredDataService.getMeta();
    const categoryInMeta = meta?.categories || [];
    const data = await this.structuredDataService.listCategories();
    if (!data.length && categoryInMeta.length) {
      this.logger.warn('Migrating legacy category list from meta');
      for (const [index, c] of categoryInMeta.entries()) {
        await this.structuredDataService.upsertCategory({
          id: index + 1,
          name: c,
          type: 'category',
          private: false,
          password: '',
          sort: index,
        });
      }
      this.logger.warn(`Migrated ${categoryInMeta.length} legacy categories`);
    }
  }

  async initVersion() {
    if (!version || version == 'dev') {
      this.logger.debug('Development build detected');
      return;
    }
    try {
      await this.settingProvider.updateVersionSetting({
        version,
      });
    } catch (err) {
      this.logger.error(`Failed to persist version setting: ${JSON.stringify(err, null, 2)}`);
    }
  }
}
