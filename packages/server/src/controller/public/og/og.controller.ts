import { Controller, Get, Optional, Param, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { normalizeStyleConfig, type StyleConfigV1 } from '@vanblog/style-engine';
import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { CategoryProvider } from 'src/provider/category/category.provider';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { PrivateSiteProvider } from 'src/provider/private-site/private-site.provider';
import { PublicMaskProvider } from 'src/provider/public-mask/public-mask.provider';
import { SeriesProvider } from 'src/provider/series/series.provider';
import { buildArticlePreview } from 'src/utils/articlePreview';
import {
  extractArticleCategoryNames,
  isArticlePublicDiscoverable,
} from 'src/utils/publicArticlePolicy';

export interface PublicOgFallbackPayload {
  discoverable: false;
  kind: 'fallback';
  siteName: string;
  siteDesc: string;
  styleConfig: StyleConfigV1;
}

export interface PublicOgPostPayload {
  discoverable: true;
  kind: 'post' | 'work';
  id: number;
  pathname: string;
  title: string;
  summary: string;
  category: string;
  tags: string[];
  author: string;
  updatedAt: string;
  siteName: string;
  siteDesc: string;
  styleConfig: StyleConfigV1;
  versionTag: string;
}

export interface PublicOgSeriesPayload {
  discoverable: true;
  kind: 'series';
  slug: string;
  title: string;
  summary: string;
  publishedCount: number;
  updatedAt: string;
  siteName: string;
  siteDesc: string;
  styleConfig: StyleConfigV1;
  versionTag: string;
}

export type PublicOgPayload =
  | PublicOgFallbackPayload
  | PublicOgPostPayload
  | PublicOgSeriesPayload;

const OG_SCHEMA_VERSION = 'og-v2';

function buildStyleDigest(config: StyleConfigV1): string {
  const sortTokenMap = (map?: Record<string, string>) => {
    if (!map) {
      return [];
    }
    return Object.keys(map)
      .sort()
      .map((key) => [key, map[key]]);
  };
  return createHash('sha256')
    .update(
      JSON.stringify({
        v: config.version,
        p: config.presetId,
        m: config.defaultMode,
        s: config.surfaceId,
        sf: config.surface,
        lp: config.lightPaletteId,
        dp: config.darkPaletteId,
        cl: sortTokenMap(config.customTokens?.light),
        cd: sortTokenMap(config.customTokens?.dark),
      }),
    )
    .digest('hex')
    .slice(0, 12);
}

function normalizeOgText(value: unknown, maxLength: number): string {
  const cleaned = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (maxLength > 0 && cleaned.length > maxLength) {
    return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
  }
  return cleaned;
}

function buildVersionTag(parts: Array<string | number | undefined | null>): string {
  return createHash('sha256')
    .update(parts.map((part) => String(part ?? '')).join('\u001f'))
    .digest('hex')
    .slice(0, 12);
}

function applyPrivateNoStoreHeaders(res?: Response) {
  if (!res || typeof res.setHeader !== 'function') {
    return;
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
}

@ApiTags('public-og')
@Controller('/api/public/og')
export class PublicOgController {
  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly categoryProvider: CategoryProvider,
    private readonly seriesProvider: SeriesProvider,
    private readonly metaProvider: MetaProvider,
    private readonly privateSiteProvider: PrivateSiteProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
  ) {}

  private async resolveSiteBranding(): Promise<{
    siteName: string;
    siteDesc: string;
    author: string;
    styleConfig: StyleConfigV1;
    styleDigest: string;
  }> {
    try {
      const siteInfo: any = await this.metaProvider.getSiteInfo();
      const legacyDefaultTheme =
        siteInfo?.defaultTheme === 'light' || siteInfo?.defaultTheme === 'dark'
          ? siteInfo.defaultTheme
          : undefined;
      const styleConfig = normalizeStyleConfig(siteInfo?.styleConfig, {
        defaultTheme: legacyDefaultTheme,
      });
      return {
        siteName: normalizeOgText(siteInfo?.siteName || 'VanBlog', 64) || 'VanBlog',
        siteDesc: normalizeOgText(siteInfo?.siteDesc || '', 120),
        author: normalizeOgText(siteInfo?.author || '', 48),
        styleConfig,
        styleDigest: buildStyleDigest(styleConfig),
      };
    } catch {
      const styleConfig = normalizeStyleConfig(undefined);
      return {
        siteName: 'VanBlog',
        siteDesc: '',
        author: '',
        styleConfig,
        styleDigest: buildStyleDigest(styleConfig),
      };
    }
  }

  private buildFallback(
    siteName: string,
    siteDesc: string,
    styleConfig: StyleConfigV1,
  ): PublicOgFallbackPayload {
    return {
      discoverable: false,
      kind: 'fallback',
      siteName,
      siteDesc,
      styleConfig,
    };
  }

  /**
   * Fails closed on privateSite (even for internal SSR requests) and corrupted mask rules.
   * Returns null when metadata resolution is permitted, or the fallback payload when blocked.
   */
  private async checkPrivacyAndMaskGate(
    siteName: string,
    siteDesc: string,
    styleConfig: StyleConfigV1,
  ): Promise<{ blocked: PublicOgFallbackPayload | null; maskVersion: string }> {
    let privateSite = false;
    try {
      privateSite = Boolean(await this.privateSiteProvider.isPrivateSite());
    } catch {
      return { blocked: this.buildFallback(siteName, siteDesc, styleConfig), maskVersion: 'none' };
    }
    if (privateSite) {
      return { blocked: this.buildFallback(siteName, siteDesc, styleConfig), maskVersion: 'none' };
    }

    let maskVersion = 'none';
    if (this.publicMaskProvider) {
      try {
        const masker = await this.publicMaskProvider.getMasker();
        maskVersion = String(masker?.version || 'none');
      } catch {
        return { blocked: this.buildFallback(siteName, siteDesc, styleConfig), maskVersion: 'none' };
      }
    }

    return { blocked: null, maskVersion };
  }

  @Get('/post/:id')
  async getPostOg(
    @Param('id') id: string,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<{ statusCode: 200; data: PublicOgPayload }> {
    applyPrivateNoStoreHeaders(res);
    const branding = await this.resolveSiteBranding();
    const gate = await this.checkPrivacyAndMaskGate(
      branding.siteName,
      branding.siteDesc,
      branding.styleConfig,
    );
    if (gate.blocked) {
      return { statusCode: 200, data: gate.blocked };
    }

    const trimmed = String(id || '').trim();
    if (!trimmed) {
      return {
        statusCode: 200,
        data: this.buildFallback(branding.siteName, branding.siteDesc, branding.styleConfig),
      };
    }

    let rawCategories: any;
    try {
      rawCategories = await this.categoryProvider.getAllCategories(true);
    } catch {
      return {
        statusCode: 200,
        data: this.buildFallback(branding.siteName, branding.siteDesc, branding.styleConfig),
      };
    }
    if (!Array.isArray(rawCategories)) {
      return {
        statusCode: 200,
        data: this.buildFallback(branding.siteName, branding.siteDesc, branding.styleConfig),
      };
    }
    const privateCategoryNames = new Set<string>(
      rawCategories
        .filter((cat: any) => Boolean(cat?.private))
        .map((cat: any) => String(cat?.name || '').trim())
        .filter(Boolean),
    );

    let article: any = null;
    try {
      article = await this.articleProvider.getByIdOrPathname(trimmed, 'admin');
    } catch {
      article = null;
    }

    if (!article || !isArticlePublicDiscoverable(article, privateCategoryNames)) {
      return {
        statusCode: 200,
        data: this.buildFallback(branding.siteName, branding.siteDesc, branding.styleConfig),
      };
    }

    const numericId = Number(article.id);
    if (!Number.isSafeInteger(numericId) || numericId <= 0) {
      return {
        statusCode: 200,
        data: this.buildFallback(branding.siteName, branding.siteDesc, branding.styleConfig),
      };
    }

    const kind: 'post' | 'work' = article.contentFormat === 'html' ? 'work' : 'post';
    const pathname = normalizeOgText(article.pathname || numericId, 160) || String(numericId);
    const title = normalizeOgText(article.title || pathname, 120) || pathname;
    const explicitSummary = normalizeOgText(article.summary, 180);
    // Never derive fallback excerpts from raw HTML/JS payloads on single-file HTML works.
    const summary =
      kind === 'work'
        ? explicitSummary
        : explicitSummary ||
          normalizeOgText(buildArticlePreview(String(article.content || ''), 180), 180);
    const primaryCategory =
      extractArticleCategoryNames(article).find((name) => !privateCategoryNames.has(name)) || '';
    const category = normalizeOgText(primaryCategory, 40);
    const tags = Array.isArray(article.tags)
      ? article.tags.map((tag: unknown) => normalizeOgText(tag, 32)).filter(Boolean).slice(0, 4)
      : [];
    const author = normalizeOgText(article.author || branding.author, 48);
    const updatedAt = normalizeOgText(article.updatedAt || article.createdAt || '', 64);

    const versionTag = buildVersionTag([
      OG_SCHEMA_VERSION,
      branding.styleDigest,
      gate.maskVersion,
      numericId,
      kind,
      updatedAt,
      title,
      summary,
      category,
      tags.join(','),
      author,
      branding.siteName,
      branding.siteDesc,
    ]);

    return {
      statusCode: 200,
      data: {
        discoverable: true,
        kind,
        id: numericId,
        pathname,
        title,
        summary,
        category,
        tags,
        author,
        updatedAt,
        siteName: branding.siteName,
        siteDesc: branding.siteDesc,
        styleConfig: branding.styleConfig,
        versionTag,
      },
    };
  }

  @Get('/series/:slug')
  async getSeriesOg(
    @Param('slug') slug: string,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<{ statusCode: 200; data: PublicOgPayload }> {
    applyPrivateNoStoreHeaders(res);
    const branding = await this.resolveSiteBranding();
    const gate = await this.checkPrivacyAndMaskGate(
      branding.siteName,
      branding.siteDesc,
      branding.styleConfig,
    );
    if (gate.blocked) {
      return { statusCode: 200, data: gate.blocked };
    }

    const trimmedSlug = String(slug || '').trim();
    if (!trimmedSlug) {
      return {
        statusCode: 200,
        data: this.buildFallback(branding.siteName, branding.siteDesc, branding.styleConfig),
      };
    }

    let series: any = null;
    try {
      series = await this.seriesProvider.getPublicSeriesBySlug(trimmedSlug);
    } catch {
      series = null;
    }

    const publishedCount = Number(series?.publishedCount || 0);
    if (!series || publishedCount <= 0) {
      return {
        statusCode: 200,
        data: this.buildFallback(branding.siteName, branding.siteDesc, branding.styleConfig),
      };
    }

    const normalizedSlug = normalizeOgText(series.slug || trimmedSlug, 160) || trimmedSlug;
    const title = normalizeOgText(series.title || normalizedSlug, 120) || normalizedSlug;
    const summary = normalizeOgText(series.description || '', 180);
    const updatedAt = normalizeOgText(series.updatedAt || series.createdAt || '', 64);

    const versionTag = buildVersionTag([
      OG_SCHEMA_VERSION,
      branding.styleDigest,
      gate.maskVersion,
      normalizedSlug,
      updatedAt,
      title,
      summary,
      publishedCount,
      branding.siteName,
      branding.siteDesc,
    ]);

    return {
      statusCode: 200,
      data: {
        discoverable: true,
        kind: 'series',
        slug: normalizedSlug,
        title,
        summary,
        publishedCount,
        updatedAt,
        siteName: branding.siteName,
        siteDesc: branding.siteDesc,
        styleConfig: branding.styleConfig,
        versionTag,
      },
    };
  }
}
