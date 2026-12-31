import {
  Body,
  Controller,
  Get,
  Logger,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { SortOrder } from 'src/types/sort';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { CategoryProvider } from 'src/provider/category/category.provider';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { SettingProvider } from 'src/provider/setting/setting.provider';
import { TagProvider } from 'src/provider/tag/tag.provider';
import { VisitProvider } from 'src/provider/visit/visit.provider';
import { CustomPageProvider } from 'src/provider/customPage/customPage.provider';
import { TokenProvider } from 'src/provider/token/token.provider';
import { IconProvider } from 'src/provider/icon/icon.provider';
import { StaticProvider } from 'src/provider/static/static.provider';
import { CacheProvider } from 'src/provider/cache/cache.provider';
import { CommentProvider } from 'src/provider/comment/comment.provider';
import { PublicMaskProvider } from 'src/provider/public-mask/public-mask.provider';
import { PublicMaskBase64Fields } from 'src/provider/public-mask/public-mask.decorators';
import { PrivateSiteProvider } from 'src/provider/private-site/private-site.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { StatsBufferProvider } from 'src/provider/stats-buffer/stats-buffer.provider';
import { SearchMode } from 'src/types/search.dto';
import { RateLimit, RateLimitGuard } from 'src/provider/rate-limit';
import {
  PUBLIC_ADMIN_TOKEN_MAX_LENGTH,
  PUBLIC_ARTICLE_ADMIN_RATE_LIMITS,
  PUBLIC_ARTICLE_ID_MAX_LENGTH,
  PUBLIC_SEARCH_QUERY_MAX_LENGTH,
  PUBLIC_SEARCH_RATE_LIMITS,
  PUBLIC_VERIFY_ADMIN_TOKEN_RATE_LIMITS,
  PublicControllerSupport,
  isHybridSearchRequest,
} from './public.controller.helpers';
import { PublicArticlesHandler } from './public-articles.handler';
import { PublicSiteHandler } from './public-site.handler';

export {
  PUBLIC_ADMIN_TOKEN_MAX_LENGTH,
  PUBLIC_ARTICLE_ADMIN_RATE_LIMITS,
  PUBLIC_ARTICLE_ID_MAX_LENGTH,
  PUBLIC_SEARCH_QUERY_MAX_LENGTH,
  PUBLIC_SEARCH_RATE_LIMITS,
  PUBLIC_VERIFY_ADMIN_TOKEN_RATE_LIMITS,
  isHybridSearchRequest,
};

@ApiTags('public')
@Controller('/api/public/')
export class PublicController {
  private readonly logger = new Logger(PublicController.name);
  private readonly articlesHandler: PublicArticlesHandler;
  private readonly siteHandler: PublicSiteHandler;

  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly categoryProvider: CategoryProvider,
    private readonly tagProvider: TagProvider,
    private readonly metaProvider: MetaProvider,
    private readonly visitProvider: VisitProvider,
    private readonly settingProvider: SettingProvider,
    private readonly customPageProvider: CustomPageProvider,
    private readonly tokenProvider: TokenProvider,
    private readonly iconProvider: IconProvider,
    private readonly staticProvider: StaticProvider,
    private readonly cacheProvider: CacheProvider,
    private readonly commentProvider: CommentProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
    @Optional() private readonly privateSiteProvider?: PrivateSiteProvider,
    @Optional() private readonly statsBufferProvider?: StatsBufferProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {
    const support = new PublicControllerSupport({
      logger: this.logger,
      articleProvider: this.articleProvider,
      categoryProvider: this.categoryProvider,
      tagProvider: this.tagProvider,
      metaProvider: this.metaProvider,
      visitProvider: this.visitProvider,
      settingProvider: this.settingProvider,
      customPageProvider: this.customPageProvider,
      tokenProvider: this.tokenProvider,
      iconProvider: this.iconProvider,
      staticProvider: this.staticProvider,
      cacheProvider: this.cacheProvider,
      commentProvider: this.commentProvider,
      publicMaskProvider: this.publicMaskProvider,
      privateSiteProvider: this.privateSiteProvider,
      statsBufferProvider: this.statsBufferProvider,
      searchIndexProvider: this.searchIndexProvider,
    });
    this.articlesHandler = new PublicArticlesHandler(support);
    this.siteHandler = new PublicSiteHandler(support);
  }

  @Get('/customPage/all')
  async getAll(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getCustomPages(res);
  }

  @Get('/customPage')
  @PublicMaskBase64Fields(['data.html'])
  async getOneByPath(@Query('path') path: string, @Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getCustomPageByPath(path, res);
  }

  @Get('/article/:id')
  async getArticleByIdOrPathname(
    @Param('id') id: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.articlesHandler.getArticleByIdOrPathname(id, res);
  }

  @Get('/article/:id/markdown')
  async getArticleMarkdown(
    @Param('id') id: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.articlesHandler.getArticleMarkdown(id, res);
  }

  @Get('/article/:id/nav')
  async getArticleNavByIdOrPathname(
    @Param('id') id: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.articlesHandler.getArticleNavByIdOrPathname(id, res);
  }

  @Get('/article/:id/engagement')
  async getArticleEngagement(@Param('id') id: string, @Res({ passthrough: true }) res?: Response) {
    return await this.articlesHandler.getArticleEngagement(id, res);
  }

  @Get('/article/:id/fragments')
  async getArticleFragments(
    @Param('id') id: string,
    @Query('limit') limit = '4',
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.articlesHandler.getArticleFragments(id, limit, res);
  }

  @Get('/works')
  async getPublicWorks(
    @Query('page') page = 1,
    @Query('pageSize') pageSize = 18,
    @Query('tag') tag?: string,
    @Query('category') category?: string,
  ) {
    return await this.articlesHandler.getPublicWorks(page, pageSize, tag, category);
  }

  @Get('/archive/summary')
  async getArchiveSummary(@Res({ passthrough: true }) res?: Response) {
    return await this.articlesHandler.getArchiveSummary(res);
  }

  @Get('/archive/:year/:month/articles')
  async getArchiveMonthArticles(
    @Param('year') year: string,
    @Param('month') month: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.articlesHandler.getArchiveMonthArticles(year, month, res);
  }

  @Post('/article/:id')
  async getArticleByIdOrPathnameWithPassword(
    @Param('id') id: number | string,
    @Body() body: { password: string },
    @Req() req?: Request,
  ) {
    return await this.articlesHandler.getArticleByIdOrPathnameWithPassword(id, body, req);
  }

  @Post('/article/:id/admin')
  @UseGuards(RateLimitGuard)
  @RateLimit(PUBLIC_ARTICLE_ADMIN_RATE_LIMITS)
  async getArticleByIdOrPathnameWithAdminToken(
    @Param('id') id: number | string,
    @Body() body: { token: string },
  ) {
    return await this.articlesHandler.getArticleByIdOrPathnameWithAdminToken(id, body);
  }

  @Post('/verify-admin-token')
  @UseGuards(RateLimitGuard)
  @RateLimit(PUBLIC_VERIFY_ADMIN_TOKEN_RATE_LIMITS)
  async verifyAdminToken(@Body() body: { token: string }) {
    return await this.articlesHandler.verifyAdminToken(body);
  }

  @Get('/search')
  @UseGuards(RateLimitGuard)
  @RateLimit(PUBLIC_SEARCH_RATE_LIMITS)
  async searchArticle(
    @Query('value') search: string,
    @Query('mode') mode?: SearchMode,
    @Query('limit') limit?: string,
    @Req() req?: Request,
  ) {
    return await this.articlesHandler.searchArticle(search, mode, limit, req);
  }

  @Post('/viewer')
  async addViewer(
    @Query('isNew') isNew: boolean | string,
    @Query('isNewByPath') isNewByPath: boolean | string,
    @Req() req: Request,
  ) {
    return await this.articlesHandler.addViewer(isNew, isNewByPath, req);
  }

  @Get('/viewer')
  async getViewer(@Res({ passthrough: true }) res?: Response) {
    return await this.articlesHandler.getViewer(res);
  }

  @Get('/music/setting')
  async getMusicSetting(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getMusicSetting(res);
  }

  @Get('/music/list')
  async getMusicList(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getMusicList(res);
  }

  @Get('/article/viewer/:id')
  async getViewerByArticleIdOrPathname(
    @Param('id') id: number | string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.articlesHandler.getViewerByArticleIdOrPathname(id, res);
  }

  @Get('/tag-articles/:name')
  async getArticlesByTagName(
    @Param('name') name: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.siteHandler.getArticlesByTagName(name, res);
  }

  @Get('article')
  async getByOption(
    @Query('page') page: number,
    @Query('pageSize') pageSize = 5,
    @Query('toListView') toListView = false,
    @Query('withPreviewContent') withPreviewContent = false,
    // Accepted for backward compatibility but ignored: public matching is always exact.
    @Query('regMatch') _regMatch = false,
    @Query('withWordCount') withWordCount = false,
    @Query('category') category?: string,
    @Query('tags') tags?: string,
    @Query('sortCreatedAt') sortCreatedAt?: SortOrder,
    @Query('sortTop') sortTop?: SortOrder,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.articlesHandler.getByOption({
      page,
      pageSize,
      toListView,
      withPreviewContent,
      withWordCount,
      category,
      tags,
      sortCreatedAt,
      sortTop,
      res,
    });
  }

  @Get('timeline/summary')
  async getTimeLineSummary(@Res({ passthrough: true }) res?: Response) {
    return await this.articlesHandler.getTimeLineSummary(res);
  }

  @Get('timeline/:year/articles')
  async getTimeLineArticlesByYear(
    @Param('year') year: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.articlesHandler.getTimeLineArticlesByYear(year, res);
  }

  @Get('timeline')
  async getTimeLineInfo(@Res({ passthrough: true }) res?: Response) {
    return await this.articlesHandler.getTimeLineInfo(res);
  }

  @Get('category/summary')
  async getCategorySummary(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getCategorySummary(res);
  }

  @Get('category/:name/archive/summary')
  async getCategoryArchiveSummary(
    @Param('name') name: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.siteHandler.getCategoryArchiveSummary(name, res);
  }

  @Get('category/:name/archive/:year/:month/articles')
  async getCategoryArchiveMonthArticles(
    @Param('name') name: string,
    @Param('year') year: string,
    @Param('month') month: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.siteHandler.getCategoryArchiveMonthArticles(name, year, month, res);
  }

  @Get('category/:name/articles')
  async getArticlesByCategoryName(
    @Param('name') name: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.siteHandler.getArticlesByCategoryName(name, res);
  }

  @Get('category')
  async getArticlesByCategory(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getArticlesByCategory(res);
  }

  @Get('tags/hot')
  @ApiOperation({ summary: 'Get hot tags' })
  async getHotTags(@Query('limit') limit = '20', @Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getHotTags(limit, res);
  }

  @Get('tags/paginated')
  @ApiOperation({ summary: 'Get paginated public tags' })
  async getTagsPaginated(
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
    @Query('sortBy') sortBy: 'name' | 'articleCount' | 'createdAt' | 'updatedAt' = 'articleCount',
    @Query('sortOrder') sortOrder: 'asc' | 'desc' = 'desc',
    @Query('search') search?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.siteHandler.getTagsPaginated({
      page,
      pageSize,
      sortBy,
      sortOrder,
      search,
      res,
    });
  }

  @Get('tags/all')
  async getArticlesByTag(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getArticlesByTag(res);
  }

  @Get('tag/:name/archive/summary')
  async getTagArchiveSummary(
    @Param('name') name: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.siteHandler.getTagArchiveSummary(name, res);
  }

  @Get('tag/:name/archive/:year/:month/articles')
  async getTagArchiveMonthArticles(
    @Param('name') name: string,
    @Param('year') year: string,
    @Param('month') month: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    return await this.siteHandler.getTagArchiveMonthArticles(name, year, month, res);
  }

  @Get('/meta')
  @PublicMaskBase64Fields(['data.layout.html', 'data.layout.css', 'data.layout.script'])
  async getBuildMeta(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getBuildMeta(res);
  }

  @Get('/icon')
  async getAllIcons(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getAllIcons(res);
  }

  @Get('/icon/:name')
  async getIconByName(@Param('name') name: string, @Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getIconByName(name, res);
  }

  /** Lets the website and the admin login page check private-site access. */
  @Get('/private-site/access')
  async getPrivateSiteAccess(@Req() req: Request, @Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getPrivateSiteAccess(req, res);
  }

  @Get('/site-info')
  async getBasicSiteInfo(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getBasicSiteInfo(res);
  }

  @Get('/site-stats')
  async getSiteStats(@Res({ passthrough: true }) res?: Response) {
    return await this.siteHandler.getSiteStats(res);
  }
}
