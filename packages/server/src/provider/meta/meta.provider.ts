import { BadRequestException, forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import { normalizeStyleConfig, validateStyleConfigStrict, type StyleConfigV1 } from '@vanblog/style-engine';
import { InjectModel } from 'src/storage/mongoose-compat';
import { Model } from 'src/storage/mongoose-compat';
import { Meta, MetaDocument } from 'src/scheme/meta.schema';
import { UpdateSiteInfoDto } from 'src/types/site.dto';

const normalizeDefaultTheme = (theme?: string | null) => (theme === 'light' ? 'light' : 'dark');
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const normalizeSiteColor = (value: unknown, fallback: string) => {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return '';
  }
  if (!HEX_COLOR_RE.test(raw)) {
    return fallback;
  }
  return raw.toLowerCase();
};
import { RewardItem } from 'src/types/reward.dto';
import { SocialItem, SocialType } from 'src/types/social.dto';
import { LinkItem } from 'src/types/link.dto';
import { UserProvider } from '../user/user.provider';
import { VisitProvider } from '../visit/visit.provider';
import { ArticleProvider } from '../article/article.provider';
import { IconProvider } from '../icon/icon.provider';
import dayjs from 'dayjs';
import { isTrue } from 'src/utils/isTrue';
import { ViewerProvider } from '../viewer/viewer.provider';
import { StructuredDataService } from 'src/storage/structured-data.service';
@Injectable()
export class MetaProvider {
  logger = new Logger(MetaProvider.name);
  timer = null;
  constructor(
    @InjectModel('Meta')
    private metaModel: Model<MetaDocument>,
    private readonly userProvider: UserProvider,
    private readonly visitProvider: VisitProvider,
    private readonly viewProvider: ViewerProvider,
    @Inject(forwardRef(() => ArticleProvider))
    private readonly articleProvider: ArticleProvider,
    private readonly iconProvider: IconProvider,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  private mergeMetaSnapshot(current: any, patch: Partial<Meta>) {
    return {
      ...((current as any)?._doc || current || {}),
      ...(current || {}),
      ...(patch || {}),
    };
  }

  private async syncMetaPatch(patch: Partial<Meta>) {
    await this.ensureMetaDocument();
    const current = await this.getAll();
    const nextMeta = this.mergeMetaSnapshot(current, patch);
    const result = await this.metaModel.updateOne({}, patch);
    await this.structuredDataService.upsertMeta(nextMeta);
    return result;
  }

  private async ensureMetaDocument() {
    const structuredMeta = await this.structuredDataService.getMeta();
    if (structuredMeta) {
      return structuredMeta as any;
    }

    let meta = await this.metaModel.findOne().lean().exec();
    if (meta) {
      if (this.structuredDataService.isInitialized()) {
        await this.structuredDataService.upsertMeta(meta);
      }
      return meta;
    }

    const created = await this.metaModel.create({
      links: [],
      socials: [],
      menus: [],
      rewards: [],
      about: {
        updatedAt: new Date(),
        content: '',
      },
      siteInfo: {},
      viewer: 0,
      visited: 0,
      categories: [],
      totalWordCount: 0,
    });
    const plain = created.toObject ? created.toObject() : created;
    await this.structuredDataService.upsertMeta(plain);
    this.logger.warn('检测到站点缺少 meta 数据，已自动补齐默认记录');
    return plain;
  }

  async updateTotalWords(reason: string) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      try {
        const total = await this.articleProvider.countTotalWords();
        await this.update({ totalWordCount: total });
        this.logger.log(`${reason}触发更新字数缓存：当前文章总字数: ${total}`);
      } catch (error) {
        this.logger.error(
          `${reason}触发更新字数缓存失败`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }, 1000 * 30);
  }

  async getViewer() {
    const old = await this.getAll();
    return {
      visited: Number(old?.visited || 0),
      viewer: Number(old?.viewer || 0),
    };
  }

  async incrementMetaViewerBatch(viewerDelta: number, visitedDelta: number) {
    const safeViewerDelta = Math.max(0, Math.trunc(viewerDelta || 0));
    const safeVisitedDelta = Math.max(0, Math.trunc(visitedDelta || 0));
    if (safeViewerDelta === 0 && safeVisitedDelta === 0) {
      return await this.getViewer();
    }
    await this.ensureMetaDocument();
    let updatedMeta: any;
    if (this.structuredDataService.isInitialized()) {
      updatedMeta = await this.structuredDataService.incrementMetaViewer(
        safeVisitedDelta > 0,
        safeViewerDelta,
        safeVisitedDelta,
      );
    } else {
      await this.metaModel.updateOne(
        {},
        { $inc: { viewer: safeViewerDelta, visited: safeVisitedDelta } },
      );
      updatedMeta = await this.getAll();
    }
    return {
      visited: Number(updatedMeta?.visited || 0),
      viewer: Number(updatedMeta?.viewer || 0),
    };
  }

  async addViewer(isNew: boolean, pathname: string, isNewByPath: boolean) {
    await this.ensureMetaDocument();
    const isNewVisitor = isTrue(isNew);
    const isNewVisitorByArticle = isTrue(isNewByPath);
    const totals = await this.incrementMetaViewerBatch(1, isNewVisitor ? 1 : 0);
    // 更新文章的
    const r = /\/post\//;
    const isArticlePath = r.test(pathname);
    if (isArticlePath) {
      await this.articleProvider.updateViewerByPathname(
        pathname.replace('/post/', ''),
        isNewVisitorByArticle,
      );
    }
    // 还需要增加每天的
    this.viewProvider.createOrUpdate({
      date: dayjs().format('YYYY-MM-DD'),
      viewer: totals.viewer,
      visited: totals.visited,
    });
    //增加每个路径的。
    this.visitProvider.add({
      pathname: pathname,
      isNew: isNewVisitorByArticle,
    });
    return totals;
  }

  async getAll() {
    const meta = await this.structuredDataService.getMeta();
    if (meta) {
      return meta as any;
    }
    return this.ensureMetaDocument();
  }

  async getSocialTypes() {
    return [
      {
        label: '哔哩哔哩',
        value: 'bilibili',
        iconType: 'bilibili',
        linkType: 'link',
        displayName: '哔哩哔哩',
      },
      {
        label: '邮箱',
        value: 'email',
        iconType: 'email',
        linkType: 'email',
        displayName: 'Email',
      },
      {
        label: 'GitHub',
        value: 'github',
        iconType: 'github',
        linkType: 'link',
        displayName: 'GitHub',
      },
      {
        label: 'Gitee',
        value: 'gitee',
        iconType: 'gitee',
        linkType: 'link',
        displayName: 'Gitee',
      },
      {
        label: '微信',
        value: 'wechat',
        iconType: 'wechat',
        linkType: 'qrcode',
        displayName: '微信',
      },
      {
        label: '微信（暗色模式）',
        value: 'wechat-dark',
        iconType: 'wechat-dark',
        linkType: 'qrcode',
        displayName: '微信',
      },
      // 新增的联系方式类型
      {
        label: '微博',
        value: 'weibo',
        iconType: 'weibo',
        linkType: 'link',
        displayName: '微博',
      },
      {
        label: 'Twitter',
        value: 'twitter',
        iconType: 'twitter',
        linkType: 'link',
        displayName: 'Twitter',
      },
      {
        label: 'Facebook',
        value: 'facebook',
        iconType: 'facebook',
        linkType: 'link',
        displayName: 'Facebook',
      },
      {
        label: 'Instagram',
        value: 'instagram',
        iconType: 'instagram',
        linkType: 'link',
        displayName: 'Instagram',
      },
      {
        label: 'LinkedIn',
        value: 'linkedin',
        iconType: 'linkedin',
        linkType: 'link',
        displayName: 'LinkedIn',
      },
      {
        label: 'YouTube',
        value: 'youtube',
        iconType: 'youtube',
        linkType: 'link',
        displayName: 'YouTube',
      },
      {
        label: 'TikTok',
        value: 'tiktok',
        iconType: 'tiktok',
        linkType: 'link',
        displayName: 'TikTok',
      },
      {
        label: '知乎',
        value: 'zhihu',
        iconType: 'zhihu',
        linkType: 'link',
        displayName: '知乎',
      },
      {
        label: 'CSDN',
        value: 'csdn',
        iconType: 'csdn',
        linkType: 'link',
        displayName: 'CSDN',
      },
      {
        label: '掘金',
        value: 'juejin',
        iconType: 'juejin',
        linkType: 'link',
        displayName: '掘金',
      },
      {
        label: '微信公众号',
        value: 'wechat-mp',
        iconType: 'wechat-mp',
        linkType: 'qrcode',
        displayName: '微信公众号',
      },
      {
        label: 'QQ',
        value: 'qq',
        iconType: 'qq',
        linkType: 'link',
        displayName: 'QQ',
      },
      {
        label: 'Telegram',
        value: 'telegram',
        iconType: 'telegram',
        linkType: 'link',
        displayName: 'Telegram',
      },
      {
        label: 'Discord',
        value: 'discord',
        iconType: 'discord',
        linkType: 'link',
        displayName: 'Discord',
      },
      {
        label: '自定义',
        value: 'custom',
        iconType: 'custom',
        linkType: 'link',
        displayName: '自定义',
      },
    ];
  }
  async getTotalWords() {
    return ((await this.getAll()) as any)?.totalWordCount || 0;
  }

  async update(updateMetaDto: Partial<Meta>) {
    return await this.syncMetaPatch(updateMetaDto);
  }
  async getAbout() {
    return (await this.getAll())?.about;
  }
  async getSiteInfo() {
    return (await this.getAll())?.siteInfo;
  }
  async getRewards() {
    return (await this.getAll())?.rewards;
  }
  async getSocials() {
    const socials = (await this.getAll())?.socials || [];

    // 为每个social项目添加图标信息
    const socialsWithIcons = await Promise.all(
      socials.map(async (social) => {
        let iconData = null;

        // 如果有iconName，获取自定义图标数据
        if (social.iconName) {
          try {
            iconData = await this.iconProvider.getIconByName(social.iconName);
          } catch (error) {
            this.logger.warn(`Failed to load icon "${social.iconName}": ${error.message}`);
          }
        }

        return {
          ...social,
          iconData, // 添加图标数据到social对象中
        };
      }),
    );

    return socialsWithIcons;
  }
  async getLinks() {
    return (await this.getAll())?.links;
  }

  async updateAbout(newContent: string) {
    return await this.syncMetaPatch({
      about: {
        updatedAt: new Date(),
        content: newContent,
      },
    });
  }

  async updateSiteInfo(updateSiteInfoDto: UpdateSiteInfoDto) {
    await this.ensureMetaDocument();
    // @ts-ignore eslint-disable-next-line @typescript-eslint/ban-ts-comment
    const { name, password, ...updateDto } = updateSiteInfoDto;
    const oldSiteInfo = await this.getSiteInfo();
    const nextLightFrontCardColor = Object.prototype.hasOwnProperty.call(
      updateDto,
      'frontCardBackgroundColor',
    )
      ? normalizeSiteColor(
          (updateDto as any)?.frontCardBackgroundColor,
          oldSiteInfo?.frontCardBackgroundColor || '#ffffff',
        )
      : oldSiteInfo?.frontCardBackgroundColor;
    const nextDarkFrontCardColor = Object.prototype.hasOwnProperty.call(
      updateDto,
      'frontCardBackgroundColorDark',
    )
      ? normalizeSiteColor(
          (updateDto as any)?.frontCardBackgroundColorDark,
          oldSiteInfo?.frontCardBackgroundColorDark || '#111315',
        )
      : oldSiteInfo?.frontCardBackgroundColorDark;

    let styleConfigPatch:
      | { styleConfig: StyleConfigV1; defaultTheme: 'light' | 'dark' }
      | Record<string, never> = {};
    if (
      Object.prototype.hasOwnProperty.call(updateDto, 'styleConfig') &&
      (updateDto as any).styleConfig !== undefined
    ) {
      const validation = validateStyleConfigStrict((updateDto as any).styleConfig);
      if ('errors' in validation) {
        throw new BadRequestException({
          statusCode: 400,
          message: `Invalid styleConfig: ${validation.errors.join('; ')}`,
          errors: validation.errors,
        });
      }
      styleConfigPatch = {
        styleConfig: validation.config,
        defaultTheme: validation.config.defaultMode,
      };
    } else if (
      Object.prototype.hasOwnProperty.call(updateDto, 'defaultTheme') &&
      oldSiteInfo?.styleConfig
    ) {
      const nextDefaultTheme = normalizeDefaultTheme((updateDto as any)?.defaultTheme);
      styleConfigPatch = {
        defaultTheme: nextDefaultTheme,
        styleConfig: {
          ...normalizeStyleConfig(oldSiteInfo.styleConfig),
          defaultMode: nextDefaultTheme,
        },
      };
    }

    const normalizedUpdateDto = {
      ...updateDto,
      ...(Object.prototype.hasOwnProperty.call(updateDto, 'defaultTheme')
        ? { defaultTheme: normalizeDefaultTheme((updateDto as any)?.defaultTheme) }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(updateDto, 'frontCardBackgroundColor')
        ? { frontCardBackgroundColor: nextLightFrontCardColor }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(updateDto, 'frontCardBackgroundColorDark')
        ? { frontCardBackgroundColorDark: nextDarkFrontCardColor }
        : {}),
      ...styleConfigPatch,
    };
    return await this.syncMetaPatch({
      siteInfo: {
        ...oldSiteInfo,
        ...normalizedUpdateDto,
        updatedAt: new Date(),
      },
    });
  }

  async addOrUpdateReward(addReward: Partial<RewardItem>) {
    const meta = await this.getAll();
    const toAdd: RewardItem = {
      updatedAt: new Date(),
      value: addReward.value,
      name: addReward.name,
    };
    const newRewards = [];
    let pushed = false;

    meta.rewards.forEach((r) => {
      if (r.name === toAdd.name) {
        pushed = true;
        newRewards.push(toAdd);
      } else {
        newRewards.push(r);
      }
    });
    if (!pushed) {
      newRewards.push(toAdd);
    }

    return await this.syncMetaPatch({ rewards: newRewards });
  }

  async deleteReward(name: string) {
    const meta = await this.getAll();
    const newRewards = [];
    meta.rewards.forEach((r) => {
      if (r.name !== name) {
        newRewards.push(r);
      }
    });
    return await this.syncMetaPatch({ rewards: newRewards });
  }

  async deleteSocial(type: SocialType) {
    const meta = await this.getAll();
    const newSocials = [];
    meta.socials.forEach((r, index) => {
      // 如果传入的type包含索引（如：qq-1, qq-2），就按完整type删除
      // 如果没有索引，就删除第一个匹配的类型
      if (
        type.includes('-') ? r.type !== type : r.type !== type && !r.type.startsWith(type + '-')
      ) {
        newSocials.push(r);
      }
    });
    return await this.syncMetaPatch({ socials: newSocials });
  }

  async addOrUpdateSocial(addSocial: Partial<SocialItem>) {
    const meta = await this.getAll();
    const toAdd: SocialItem = {
      updatedAt: new Date(),
      value: addSocial.value,
      type: addSocial.type,
      // 支持新字段
      displayName: addSocial.displayName || addSocial.type,
      iconType: addSocial.iconType || (addSocial.type as any),
      customIconUrl: addSocial.customIconUrl,
      customIconUrlDark: addSocial.customIconUrlDark,
      linkType: addSocial.linkType || 'link',
      darkValue: addSocial.darkValue,
      iconName: addSocial.iconName,
    };

    const newSocials = [...meta.socials];
    let pushed = false;

    // 查找是否有完全匹配的type（用于更新现有记录）
    for (let i = 0; i < newSocials.length; i++) {
      if (newSocials[i].type === toAdd.type) {
        newSocials[i] = toAdd;
        pushed = true;
        break;
      }
    }

    // 如果没有找到完全匹配的，直接添加新记录
    if (!pushed) {
      newSocials.push(toAdd);
    }

    return await this.syncMetaPatch({ socials: newSocials });
  }
  async addOrUpdateLink(addLinkDto: Partial<LinkItem>) {
    const meta = await this.getAll();
    const toAdd: LinkItem = {
      updatedAt: new Date(),
      url: addLinkDto.url,
      name: addLinkDto.name,
      desc: addLinkDto.desc,
      logo: addLinkDto.logo,
    };
    const newLinks = [];
    let pushed = false;

    meta.links.forEach((r) => {
      if (r.name === toAdd.name) {
        pushed = true;
        newLinks.push(toAdd);
      } else {
        newLinks.push(r);
      }
    });
    if (!pushed) {
      newLinks.push(toAdd);
    }

    return await this.syncMetaPatch({ links: newLinks });
  }

  async deleteLink(name: string) {
    const meta = await this.getAll();
    const newLinks = [];
    meta.links.forEach((r) => {
      if (r.name !== name) {
        newLinks.push(r);
      }
    });
    return await this.syncMetaPatch({ links: newLinks });
  }
}
