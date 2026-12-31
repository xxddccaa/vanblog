import type { Request, Response } from 'express';
import { encode } from 'js-base64';
import { version } from 'src/utils/loadConfig';
import { normalizeCustomPageRoutePath } from 'src/utils/customPagePath';
import { isPublicRssEnabled } from 'src/provider/public-api-guard/public-api-guard.middleware';
import {
  PublicControllerSupport,
  getArchiveSummaryLastModified,
  getLatestTimestampCandidate,
  normalizePositiveInt,
  pickLatestRecord,
  setLastModified,
  toArticleShell,
  toListShell,
  unwrapCachedPayload,
} from './public.controller.helpers';

/** Implements public site metadata, taxonomy, custom pages, icons, music, and stats endpoints. */
export class PublicSiteHandler {
  constructor(private readonly support: PublicControllerSupport) {}

  private get deps() {
    return this.support.deps;
  }

  async getCustomPages(res?: Response) {
    const allPages = await this.support.getCachedPublicPayload(
      'public:customPage:all',
      300,
      async () => this.deps.customPageProvider.getAll(),
    );
    // Pages whose path contains a masked term are not listed at all.
    const masker = await this.support.getPublicMasker();
    const data = masker.active
      ? (allPages || []).filter((page: any) => !masker.hasHit(String(page?.path || '')))
      : allPages;
    const latestPage = pickLatestRecord(data);
    setLastModified(res, latestPage?.updatedAt, latestPage?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  async getCustomPageByPath(path: string, res?: Response) {
    const normalizedPath = normalizeCustomPageRoutePath(path);
    const data = await this.support.getCachedPublicPayload(
      `public:customPage:${normalizedPath}`,
      300,
      async () => this.deps.customPageProvider.getCustomPageByPath(path),
    );
    setLastModified(res, data?.updatedAt, data?.createdAt);

    return {
      statusCode: 200,
      data: {
        ...data,
        html: data?.html ? encode(data?.html) : '',
      },
    };
  }

  async getMusicSetting(res?: Response) {
    const payload = await this.support.getCachedPublicPayload(
      'public:music:setting',
      300,
      async () => this.deps.settingProvider.getMusicSettingRecord(),
    );
    setLastModified(res, (payload as any)?.updatedAt);
    return {
      statusCode: 200,
      data: (payload as any)?.value || payload,
    };
  }

  async getMusicList(res?: Response) {
    const data = await this.support.getCachedPublicPayload('public:music:list', 300, async () =>
      this.deps.staticProvider.getAll('music', 'public'),
    );
    const latestItem = pickLatestRecord(data);
    setLastModified(res, latestItem?.updatedAt, latestItem?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  async getArticlesByTagName(name: string, res?: Response) {
    const tagName = await this.support.resolvePublicTaxonomyName('tag', name);
    const data = await this.deps.tagProvider.getArticlesByTag(tagName, false);
    const latestArticle = pickLatestRecord(data);
    setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data: this.deps.articleProvider
        .toPublic(data)
        .map((article) => toArticleShell(article as any)),
    };
  }

  async getCategorySummary(res?: Response) {
    const [data, categories] = await Promise.all([
      this.support.getCachedPublicPayload('public:category:summary', 300, async () =>
        this.deps.categoryProvider.getCategorySummaries(false),
      ),
      this.deps.categoryProvider.getAllCategories(true),
    ]);
    const categoryList = Array.isArray(categories) ? categories : [];
    const latestCategory = pickLatestRecord(categoryList);
    setLastModified(res, latestCategory?.updatedAt, latestCategory?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  async getCategoryArchiveSummary(name: string, res?: Response) {
    const categoryName = await this.support.resolvePublicTaxonomyName(
      'category',
      decodeURIComponent(name),
    );
    const payload = await this.support.getCachedPublicPayload(
      `public:category:archive:summary:${categoryName}`,
      300,
      async () => {
        const summary = await this.deps.articleProvider.getArchiveSummary({
          category: categoryName,
        });
        return {
          __lastModified: getArchiveSummaryLastModified(summary),
          data: {
            totalArticles: summary.totalArticles,
            years: summary.years,
          },
        };
      },
    );
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getCategoryArchiveMonthArticles(
    name: string,
    year: string,
    month: string,
    res?: Response,
  ) {
    const categoryName = await this.support.resolvePublicTaxonomyName(
      'category',
      decodeURIComponent(name),
    );
    const payload = await this.support.getCachedPublicPayload(
      `public:category:archive:${categoryName}:${year}:${month}`,
      300,
      async () => {
        const result = await this.deps.articleProvider.getArchiveMonthArticles(year, month, {
          category: categoryName,
        });
        return {
          __lastModified: result.latestTimestamp,
          data: result.articles.map((article: any) => toArticleShell(article)),
        };
      },
    );
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getArticlesByCategoryName(name: string, res?: Response) {
    // Go through the public list query so private articles and private categories are
    // projected the same way as every other public list (no content, no password).
    const result = await this.deps.articleProvider.getByOption(
      {
        page: 1,
        pageSize: -1,
        category: await this.support.resolvePublicTaxonomyName(
          'category',
          decodeURIComponent(name),
        ),
        regMatch: false,
        toListView: true,
      },
      true,
    );
    const data = result?.articles || [];
    const latestArticle = pickLatestRecord(data);
    setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data: (data || []).map((article: any) => toListShell(article)),
    };
  }

  async getArticlesByCategory(res?: Response) {
    const payload = await this.support.getCachedPublicPayload(
      'public:category:all',
      300,
      async () => {
        const result = await this.deps.categoryProvider.getCategoriesWithArticlePayload(false);
        return {
          data: result.data,
          __lastModified: result.latestTimestamp,
        };
      },
    );
    const data = unwrapCachedPayload(res, payload);
    return {
      statusCode: 200,
      data,
    };
  }

  async getHotTags(limit = '20', res?: Response) {
    const data = await this.deps.tagProvider.getHotTags(normalizePositiveInt(limit, 20, 50));
    const latestTag = pickLatestRecord(data);
    setLastModified(res, latestTag?.updatedAt, latestTag?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  async getTagsPaginated(params: {
    page: string;
    pageSize: string;
    sortBy: 'name' | 'articleCount' | 'createdAt' | 'updatedAt';
    sortOrder: 'asc' | 'desc';
    search?: string;
    res?: Response;
  }) {
    const safePage = normalizePositiveInt(params.page, 1, 10_000);
    const safePageSize = normalizePositiveInt(params.pageSize, 50, 100);
    const masker = await this.support.getPublicMasker();
    let data: any;
    if (masker.active && (params.search || params.sortBy === 'name')) {
      // Searching or sorting raw names would reveal masked terms (or their prefixes)
      // through hit counts and ordering, so do both on masked names instead.
      const all: any = await this.deps.tagProvider.getTagsPaginated(
        1,
        100_000,
        params.sortBy,
        params.sortOrder,
      );
      let tags = (all?.tags || []).map((tag: any) => ({
        ...tag,
        name: masker.mask(String(tag?.name || '')),
      }));
      const query = String(params.search || '')
        .trim()
        .toLocaleLowerCase();
      if (query) {
        tags = tags.filter((tag: any) => tag.name.toLocaleLowerCase().includes(query));
      }
      if (params.sortBy === 'name') {
        const direction = params.sortOrder === 'asc' ? 1 : -1;
        tags.sort((a: any, b: any) => a.name.localeCompare(b.name) * direction);
      }
      const total = tags.length;
      data = {
        tags: tags.slice((safePage - 1) * safePageSize, safePage * safePageSize),
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages: Math.ceil(total / safePageSize),
      };
    } else {
      data = await this.deps.tagProvider.getTagsPaginated(
        safePage,
        safePageSize,
        params.sortBy,
        params.sortOrder,
        params.search,
      );
    }
    const latestTag = pickLatestRecord(data?.tags);
    setLastModified(params.res, latestTag?.updatedAt, latestTag?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  async getArticlesByTag(res?: Response) {
    const payload = await this.support.getCachedPublicPayload('public:tag:all', 300, async () => {
      const result = await this.deps.tagProvider.getTagsWithArticlePayload(false);
      return {
        data: result.data,
        __lastModified: result.latestTimestamp,
      };
    });
    const data = unwrapCachedPayload(res, payload);
    return {
      statusCode: 200,
      data,
    };
  }

  async getTagArchiveSummary(name: string, res?: Response) {
    const tagName = await this.support.resolvePublicTaxonomyName('tag', decodeURIComponent(name));
    const payload = await this.support.getCachedPublicPayload(
      `public:tag:archive:summary:${tagName}`,
      300,
      async () => {
        const summary = await this.deps.articleProvider.getArchiveSummary({
          tag: tagName,
        });
        return {
          __lastModified: getArchiveSummaryLastModified(summary),
          data: {
            totalArticles: summary.totalArticles,
            years: summary.years,
          },
        };
      },
    );
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getTagArchiveMonthArticles(name: string, year: string, month: string, res?: Response) {
    const tagName = await this.support.resolvePublicTaxonomyName('tag', decodeURIComponent(name));
    const payload = await this.support.getCachedPublicPayload(
      `public:tag:archive:${tagName}:${year}:${month}`,
      300,
      async () => {
        const result = await this.deps.articleProvider.getArchiveMonthArticles(year, month, {
          tag: tagName,
        });
        return {
          __lastModified: result.latestTimestamp,
          data: result.articles.map((article: any) => toArticleShell(article)),
        };
      },
    );
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getBuildMeta(res?: Response) {
    const cacheKey = 'public:meta';
    const data = await this.deps.cacheProvider.getOrSet(cacheKey, 30, async () => {
      const [
        tags,
        meta,
        categories,
        menuSetting,
        totalArticles,
        totalWordCount,
        layoutSetting,
        socialsWithIcons,
        fontSetting,
        musicSetting,
      ] = await Promise.all([
        this.deps.tagProvider.getAllTags(false),
        this.deps.metaProvider.getAll(),
        this.deps.categoryProvider.getAllCategories(false),
        this.deps.settingProvider.getMenuSetting(),
        this.deps.articleProvider.getTotalNum(false),
        this.deps.metaProvider.getTotalWords(),
        this.deps.settingProvider.getLayoutSetting(),
        this.deps.metaProvider.getSocials(),
        this.deps.settingProvider.getFontSetting(),
        typeof this.deps.settingProvider.getMusicSetting === 'function'
          ? this.deps.settingProvider.getMusicSetting()
          : Promise.resolve(null),
      ]);
      const metaDoc = (meta as any)?._doc || meta;
      const layoutRes = layoutSetting
        ? this.deps.settingProvider.encodeLayoutSetting(layoutSetting)
        : null;

      return {
        version,
        rssEnabled: isPublicRssEnabled(),
        musicEnabled: Boolean(musicSetting?.enabled),
        tags,
        meta: {
          ...metaDoc,
          categories,
          socials: socialsWithIcons,
        },
        menus: menuSetting?.data || [],
        totalArticles,
        totalWordCount,
        ...(layoutRes ? { layout: layoutRes } : {}),
        ...(fontSetting && fontSetting.mode !== 'off' ? { font: fontSetting } : {}),
      };
    });
    setLastModified(
      res,
      (data as any)?.meta?.updatedAt,
      (data as any)?.meta?.about?.updatedAt,
      (data as any)?.meta?.siteInfo?.updatedAt,
    );
    return {
      statusCode: 200,
      data: {
        ...(data as any),
        rssEnabled: isPublicRssEnabled(),
      } as any,
    };
  }

  async getAllIcons(res?: Response) {
    const icons = await this.support.getCachedPublicPayload('public:icon:all', 300, async () =>
      this.deps.iconProvider.getAllIcons(),
    );
    const latestIcon = pickLatestRecord(icons);
    setLastModified(res, latestIcon?.updatedAt, latestIcon?.createdAt);
    return {
      statusCode: 200,
      data: icons,
    };
  }

  async getIconByName(name: string, res?: Response) {
    try {
      const icon = await this.support.getCachedPublicPayload(`public:icon:${name}`, 300, async () =>
        this.deps.iconProvider.getIconByName(name),
      );
      if (!icon) {
        return {
          statusCode: 404,
          message: '图标未找到',
        };
      }
      setLastModified(res, (icon as any)?.updatedAt, (icon as any)?.createdAt);
      return {
        statusCode: 200,
        data: icon,
      };
    } catch (error) {
      return {
        statusCode: 500,
        message: error.message,
      };
    }
  }

  async getPrivateSiteAccess(req: Request, res?: Response) {
    res?.setHeader('Cache-Control', 'private, no-store, max-age=0');
    const data = this.deps.privateSiteProvider
      ? await this.deps.privateSiteProvider.getAccess(req)
      : { privateSite: false, allowed: true };
    return {
      statusCode: 200,
      data,
    };
  }

  async getBasicSiteInfo(res?: Response) {
    const payload = await this.support.getCachedPublicPayload('public:site-info', 300, async () => {
      const [meta, adminTheme] = await Promise.all([
        this.deps.metaProvider.getAll(),
        this.deps.settingProvider.getAdminThemeSetting(),
      ]);
      const siteInfo = (meta as any)?.siteInfo || {};
      return {
        __lastModified: (meta as any)?.updatedAt || siteInfo.updatedAt,
        data: {
          siteName: siteInfo.siteName,
          siteDesc: siteInfo.siteDesc,
          siteLogo: siteInfo.siteLogo,
          favicon: siteInfo.favicon,
          adminLogo: siteInfo.adminLogo || '',
          adminFavicon: siteInfo.adminFavicon || '',
          adminTheme,
          beianNumber: siteInfo.beianNumber,
          beianUrl: siteInfo.beianUrl,
          gaBeianNumber: siteInfo.gaBeianNumber,
          gaBeianUrl: siteInfo.gaBeianUrl,
          gaBeianLogoUrl: siteInfo.gaBeianLogoUrl,
          since: siteInfo.since,
          baseUrl: siteInfo.baseUrl,
        },
      };
    });
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getSiteStats(res?: Response) {
    const payload = await this.support.getCachedPublicPayload('public:site-stats', 300, async () => {
      const [postNum, categoryNames, tagNames, totalWordCount, meta] = await Promise.all([
        this.deps.articleProvider.getTotalNum(false),
        this.deps.categoryProvider.getAllCategories(false),
        this.deps.tagProvider.getAllTags(false),
        this.deps.metaProvider.getTotalWords(),
        this.deps.metaProvider.getAll(),
      ]);

      return {
        __lastModified: getLatestTimestampCandidate(
          (meta as any)?.updatedAt,
          (meta as any)?.about?.updatedAt,
        ),
        data: {
          postNum,
          categoryNum: categoryNames.length,
          tagNum: tagNames.length,
          totalWordCount,
        },
      };
    });
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }
}
