import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';

import { ArticleProvider } from '../article/article.provider';
import { Feed } from 'feed';
import { MetaProvider } from '../meta/meta.provider';
import { SettingProvider } from '../setting/setting.provider';
import path from 'path';
import { config } from 'src/config';
import { MarkdownProvider } from '../markdown/markdown.provider';
import { washUrl } from 'src/utils/washUrl';
import { PublicMaskProvider } from '../public-mask/public-mask.provider';
import { recordPublicMaskArtifact, writeFileAtomic } from '../public-mask/public-mask-artifacts';
import { INACTIVE_PUBLIC_MASKER, maskPublicPayload } from 'src/utils/publicMask';
import { normalizeContentFormat } from 'src/types/content-format';
import { stripFencedBlocksWithMarkdownIt } from 'src/utils/htmlPreviewMarkdown';

// User-facing feed copy shown in place of protected article content.
export const RSS_PROTECTED_CONTENT = '此文章已加密';
export const RSS_HTML_ARTICLE_NOTICE =
  '<div class="html-preview-placeholder"><p>本文为单页交互 HTML 作品，RSS 中暂无法运行，请查看原文。</p></div>';

const joinSiteUrl = (baseUrl: string, pathSuffix: string) =>
  `${baseUrl.replace(/\/+$/, '')}/${pathSuffix.replace(/^\/+/, '')}`;

const encodePathSegments = (value: string) =>
  String(value || '')
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');

@Injectable()
export class RssProvider implements OnModuleDestroy {
  logger = new Logger(RssProvider.name);
  timer: NodeJS.Timeout | null = null;
  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly metaProvider: MetaProvider,
    private readonly settingProvider: SettingProvider,
    private readonly markdownProvider: MarkdownProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
  ) {}

  private getArticleCategories(article: any): string[] {
    const source =
      Array.isArray(article?.categories) && article.categories.length
        ? article.categories
        : article?.category
          ? [article.category]
          : [];
    return Array.from(
      new Set(source.map((item: any) => String(item || '').trim()).filter(Boolean)),
    );
  }

  async generateRssFeed(info?: string, delay?: number) {
    // 生成 RSS 订阅需要遍历全部文章数据，所以防抖时间长一点吧。
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.generateRssFeedFn(info);
      },
      delay || 3 * 60 * 1000,
    );
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async generateRssFeedFn(info?: string) {
    this.logger.log(info + '重新生成 RSS 订阅');
    try {
      // Use the public list query: it flags articles that are private by themselves
      // or through a private category, and drops their content and password.
      const publicResult =
        typeof (this.articleProvider as any).getPublicArticlesForRss === 'function'
          ? await (this.articleProvider as any).getPublicArticlesForRss()
          : await this.articleProvider.getByOption(
              { page: 1, pageSize: -1, regMatch: false },
              true,
            );
      const masker = this.publicMaskProvider
        ? await this.publicMaskProvider.getMasker()
        : INACTIVE_PUBLIC_MASKER;
      let articles: any[] = Array.isArray(publicResult) ? publicResult : publicResult?.articles || [];
      articles = articles.map((a: any) => {
        const article = a?._doc || a;
        const contentFormat = normalizeContentFormat(article.contentFormat);
        if (article.private) {
          return { ...article, contentFormat, content: RSS_PROTECTED_CONTENT };
        }
        if (contentFormat === 'html') {
          return { ...article, contentFormat, content: '' };
        }
        // Strip interactive preview fences before applying publicMask so rules
        // matching "html" never hide an html-preview fence language tag.
        const sanitizedMarkdown = stripFencedBlocksWithMarkdownIt(article.content || '', {
          onlyHtmlPreview: true,
          keepPreviewTitle: true,
        });
        if (!masker.active) {
          return { ...article, contentFormat, content: sanitizedMarkdown };
        }
        return {
          ...article,
          contentFormat,
          content: this.publicMaskProvider.maskCached(
            masker,
            `article:${article.id}:${article.updatedAt || article.createdAt || ''}:rss-sanitized`,
            sanitizedMarkdown,
          ),
        };
      });
      articles = articles.map((article: any) => {
        const contentFormat = normalizeContentFormat(article.contentFormat);
        return {
          ...maskPublicPayload({ ...article, content: undefined }, masker, { dropKeysOnHit: [] }),
          contentFormat,
          content: article.content,
          publicPath: this.publicMaskProvider
            ? this.publicMaskProvider.toPublicArticlePath(article, masker)
            : String(article.pathname || article.id),
        };
      });
      const meta = await this.metaProvider.getAll();
      const commentSetting = await this.settingProvider.getCommentSetting();
      let email = commentSetting?.notify?.ownerEmail || process.env.EMAIL;
      email = email ? masker.mask(email) : email;
      const siteInfo: any = maskPublicPayload(meta?.siteInfo || {}, masker);
      const siteUrl = washUrl(siteInfo.baseUrl || '');
      if (!siteUrl) {
        this.logger.warn('站点 baseUrl 未配置，跳过 RSS 生成');
        return;
      }
      const author = {
        name: siteInfo.author,
        email,
        link: siteUrl,
      };
      const favicon =
        siteInfo.favicon || siteInfo.siteLogo || siteInfo.authorLogo || joinSiteUrl(siteUrl, 'logo.svg');
      const siteLogo =
        siteInfo.siteLogo || siteInfo.authorLogo || siteInfo.favicon || joinSiteUrl(siteUrl, 'logo.svg');
      const date = new Date();
      const feed = new Feed({
        title: siteInfo.siteName,
        description: siteInfo.siteDesc,
        id: siteUrl,
        link: siteUrl,
        language: 'zh-cn',
        image: siteLogo,
        favicon: favicon,
        copyright: `All rights reserved ${date.getFullYear()}, ${siteInfo.author}`,
        updated: date,
        generator: 'Feed for VanBlog',
        feedLinks: {
          rss2: joinSiteUrl(siteUrl, 'feed.xml'),
          atom: joinSiteUrl(siteUrl, 'atom.xml'),
          json: joinSiteUrl(siteUrl, 'feed.json'),
        },
        author,
      });
      for (const article of articles) {
        const encodedPublicPath = encodePathSegments(String(article.publicPath || ''));
        const url = joinSiteUrl(siteUrl, `post/${encodedPublicPath}`);
        const categories = this.getArticleCategories(article);
        const isHtmlArticle =
          !article.private && normalizeContentFormat(article.contentFormat) === 'html';
        const renderedContent = isHtmlArticle
          ? RSS_HTML_ARTICLE_NOTICE
          : this.markdownProvider.renderMarkdown(article.content);
        const descriptionHtml = isHtmlArticle
          ? RSS_HTML_ARTICLE_NOTICE
          : this.markdownProvider.renderMarkdown(
              this.markdownProvider.getDescription(article.content),
            );
        const html = `<div class="markdown-body rss">
      <link rel="stylesheet" href="${joinSiteUrl(siteUrl, 'markdown.css')}">
      <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.5.1/katex.min.css">
      <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/highlightjs/cdn-release@11.6.0/build/styles/default.min.css">
      ${renderedContent.replace(
        /<div class="mermaid">/g,
        `<div class="mermaid" style="background: #f3f3f3; padding: 8px;"> <p>Mermaid 图表 RSS 暂无法显示，具体请查看原文</p>`,
      )}</div>`;
        const rawCreatedAt = new Date(article.createdAt);
        const rawUpdatedAt = new Date(article.updatedAt || article.createdAt);
        const hasValidCreated = Number.isFinite(rawCreatedAt.getTime());
        const hasValidUpdated = Number.isFinite(rawUpdatedAt.getTime());
        if (!hasValidCreated && !hasValidUpdated) {
          this.logger.warn(
            `Skipping article ${article.id ?? article.publicPath} from RSS feed due to invalid timestamps`,
          );
          continue;
        }
        const publishedAt = hasValidCreated ? rawCreatedAt : rawUpdatedAt;
        const updatedAt = hasValidUpdated ? rawUpdatedAt : publishedAt;
        feed.addItem({
          title: article.title,
          id: url,
          link: url,
          description: descriptionHtml,
          category: categories.map((category) => ({
            name: category,
            domain: joinSiteUrl(siteUrl, `category/${encodeURIComponent(category)}`),
          })),
          content: html,
          author: [author],
          contributor: [author],
          date: updatedAt,
          published: publishedAt,
        });
      }
      const rssPath = path.join(config.staticPath, 'rss');

      writeFileAtomic(path.join(rssPath, 'feed.json'), feed.json1());
      writeFileAtomic(path.join(rssPath, 'feed.xml'), feed.rss2());
      writeFileAtomic(path.join(rssPath, 'atom.xml'), feed.atom1());
      recordPublicMaskArtifact(config.staticPath, 'rss', masker.version);
    } catch (err) {
      this.logger.error('生成订阅源失败！');
      this.logger.error(JSON.stringify(err, null, 2));
    }
  }
}
