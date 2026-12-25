import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AllExceptionsFilter } from './filter/all-exceptions.filter';
import { RequestIdMiddleware } from './middleware/request-id.middleware';
import { PublicOutputInterceptor } from './provider/public-mask/public-output.interceptor';
import { ApiTokenAuditInterceptor } from './provider/access/api-token-audit.interceptor';
import { PublicMaskProvider } from './provider/public-mask/public-mask.provider';
import { PublicMaskScanService } from './provider/public-mask/public-mask-scan.service';
import { PublicMaskController } from './controller/admin/public-mask/public-mask.controller';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MongooseModule } from 'src/storage/mongoose-compat';
import { config } from './config/index';
import { Article, ArticleSchema } from './scheme/article.schema';
import { Draft, DraftSchema } from './scheme/draft.schema';
import { Meta, MetaSchema } from './scheme/meta.schema';
import { Tag, TagSchema } from './scheme/tag.schema';
import { ArticleProvider } from './provider/article/article.provider';
import { CategoryProvider } from './provider/category/category.provider';
import { DraftProvider } from './provider/draft/draft.provider';
import { MetaProvider } from './provider/meta/meta.provider';
import { TagProvider } from './provider/tag/tag.provider';
import { PublicController } from './controller/public/public.controller';
import { AboutMetaController } from './controller/admin/about/about.meta.controller';
import { LinkMetaController } from './controller/admin/link/link.meta.controller';
import { RewardMetaController } from './controller/admin/reward/reward.meta.controller';
import { SiteMetaController } from './controller/admin/site/site.meta.controller';
import { SocialMetaController } from './controller/admin/social/social.meta.controller';
import { ViewerMetaController } from './controller/admin/meta/viewer.meta.controller';
import { TagController } from './controller/admin/tag/tag.controller';
import { ArticleController } from './controller/admin/article/article.controller';
import { DraftController } from './controller/admin/draft/draft.controller';
import { CategoryController } from './controller/admin/category/category.controller';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './controller/admin/auth/auth.controller';
import { UserProvider } from './provider/user/user.provider';
import { AuthProvider } from './provider/auth/auth.provider';
import { User, UserSchema } from './scheme/user.schema';
import { LocalStrategy } from './provider/auth/local.strategy';
import { JwtStrategy } from './provider/auth/jwt.strategy';
import { InitController } from './controller/admin/init/init.controller';
import { InitProvider } from './provider/init/init.provider';
import { InitMiddleware } from './provider/auth/init.middleware';
import { BackupController } from './controller/admin/backup/backup.controller';
import { MenuMetaController } from './controller/admin/menu/menu.meta.controller';
import { ScheduleModule } from '@nestjs/schedule';
import { Viewer, ViewerSchema } from './scheme/viewer.schema';
import { ViewerProvider } from './provider/viewer/viewer.provider';
import { Visit, VisitSchema } from './scheme/visit.schema';
import { VisitProvider } from './provider/visit/visit.provider';
import { MetaController } from './controller/admin/meta/meta.controller';
import { AnalysisController } from './controller/admin/analysis/analysis.controller';
import { AnalysisProvider } from './provider/analysis/analysis.provider';
import { Setting, SettingSchema } from './scheme/setting.schema';
import { Static, StaticSchema } from './scheme/static.schema';
import { SettingProvider } from './provider/setting/setting.provider';
import { StaticProvider } from './provider/static/static.provider';
import { ImgController } from './controller/admin/img/img.controller';
import { LocalProvider } from './provider/static/local.provider';
import { SettingController } from './controller/admin/setting/setting.controller';
import { ViewerTask } from './schedule/viewer.task';
import { CaddyController } from './controller/admin/caddy/caddy.controller';
import { CaddyProvider } from './provider/caddy/caddy.provider';
import { LogProvider } from './provider/log/log.provider';
import { LogController } from './controller/admin/log/log.controller';
import { ISRProvider } from './provider/isr/isr.provider';
import { CacheProvider } from './provider/cache/cache.provider';
import { RateLimitGuard } from './provider/rate-limit';
import { LoginGuard } from './provider/auth/login.guard';
import { AccessGuard } from './provider/access/access.guard';
import { CollaboratorController } from './controller/admin/collaborator/collaborator.controller';
import { ISRController } from './controller/admin/isr/isr.controller';
import { ISRTask } from './schedule/isr.task';
import { ScheduledPublishTask } from './schedule/scheduled-publish.task';
import { CustomPage, CustomPageSchema } from './scheme/customPage.schema';
import { CustomPageProvider } from './provider/customPage/customPage.provider';
import { CustomPageController } from './controller/admin/customPage/customPage.controller';
import { RssProvider } from './provider/rss/rss.provider';
import { MarkdownProvider } from './provider/markdown/markdown.provider';
import { SiteMapProvider } from './provider/sitemap/sitemap.provider';
import { TokenProvider } from './provider/token/token.provider';
import { Token, TokenSchema } from './scheme/token.schema';
import { TokenGuard } from './provider/auth/token.guard';
import { WebsiteProvider } from './provider/website/website.provider';
import { Category, CategorySchema } from './scheme/category.schema';
import {
  PublicCustomPageController,
  PublicOldCustomPageRedirectController,
} from './controller/customPage/customPage.controller';
import { Pipeline, PipelineSchema } from './scheme/pipeline.schema';
import { PipelineProvider } from './provider/pipeline/pipeline.provider';
import { PipelineController } from './controller/admin/pipeline/pipeline.controller';
import { TokenController } from './controller/admin/token/token.controller';
import { initJwt } from './utils/initJwt';
import { Moment, MomentSchema } from './scheme/moment.schema';
import { MomentProvider } from './provider/moment/moment.provider';
import { MomentController } from './controller/admin/moment/moment.controller';
import { PublicMomentController } from './controller/public/moment/moment.controller';
import { Comment, CommentSchema } from './scheme/comment.schema';
import { CommentLike, CommentLikeSchema } from './scheme/commentLike.schema';
import { CommentRequestService } from './provider/comment/comment-request.service';
import { CommentProvider } from './provider/comment/comment.provider';
import { CommentController } from './controller/admin/comment/comment.controller';
import { PublicCommentController } from './controller/public/comment/comment.controller';
import { CommentClientInfoProvider } from './provider/comment/client-info.provider';
import { CommentNotifyProvider } from './provider/comment/comment-notify.provider';
import { CommentNotifyController } from './controller/admin/comment/comment-notify.controller';
import { CommentImageProvider } from './provider/comment/comment-image.provider';
import { CommentImageController } from './controller/public/comment/comment-image.controller';
import { CommentImageCleanupTask } from './schedule/comment-image-cleanup.task';
import { Icon, IconSchema } from './scheme/icon.schema';
import { IconProvider } from './provider/icon/icon.provider';
import { IconController } from './controller/admin/icon/icon.controller';
import { NavTool, NavToolSchema } from './scheme/nav-tool.schema';
import { NavCategory, NavCategorySchema } from './scheme/nav-category.schema';
import { NavToolProvider } from './provider/nav-tool/nav-tool.provider';
import { NavCategoryProvider } from './provider/nav-category/nav-category.provider';
import { NavToolController } from './controller/admin/nav-tool/nav-tool.controller';
import { NavCategoryController } from './controller/admin/nav-category/nav-category.controller';
import { NavController } from './controller/public/nav/nav.controller';
import { AITaggingController } from './controller/admin/ai-tagging/ai-tagging.controller';
import { AITaggingProvider } from './provider/ai-tagging/ai-tagging.provider';
import { AutoBackupController } from './controller/admin/auto-backup/auto-backup.controller';
import { AutoBackupTask } from './schedule/auto-backup.task';
import { AliyunpanProvider } from './provider/aliyunpan/aliyunpan.provider';
import { MusicController } from './controller/admin/music/music.controller';
import { FontController } from './controller/admin/font/font.controller';
import { Document, DocumentSchema } from './scheme/document.schema';
import { DocumentProvider } from './provider/document/document.provider';
import { DocumentController } from './controller/admin/document/document.controller';
import { MindMap, MindMapSchema } from './scheme/mindmap.schema';
import { MindMapProvider } from './provider/mindmap/mindmap.provider';
import { MindMapController } from './controller/admin/mindmap/mindmap.controller';
import { SearchEmbeddingService } from './provider/search-index/search-embedding.service';
import { SearchIndexProvider } from './provider/search-index/search-index.provider';
import { PublicCacheMiddleware } from './provider/public-cache/public-cache.middleware';
import { MongoBackupProvider } from './provider/mongo-backup/mongo-backup.provider';
import { PublicDataCacheProvider } from './provider/public-data-cache/public-data-cache.provider';
import { SearchController } from './controller/admin/search/search.controller';
import { SeriesController } from './controller/admin/series/series.controller';
import { PublicSeriesController } from './controller/public/series/series.controller';
import { SeriesProvider } from './provider/series/series.provider';
import { PublicReactionController } from './controller/public/reaction/reaction.controller';
import { WelcomeInsightsController } from './controller/admin/welcome/welcome-insights.controller';
import { PublicOgController } from './controller/public/og/og.controller';
import { ReactionProvider } from './provider/reaction/reaction.provider';
import { BackupImportJobProvider } from './provider/backup-import-job/backup-import-job.provider';
import { BackupProvider } from './provider/backup/backup.provider';
import { CloudflareCacheProvider } from './provider/cloudflare-cache/cloudflare-cache.provider';
import { PrivateSiteProvider } from './provider/private-site/private-site.provider';
import { StatsBufferProvider } from './provider/stats-buffer/stats-buffer.provider';
import {
  COMMENT_CLIENT_INFO,
  COMMENT_LIFECYCLE_HOOKS,
  COMMENT_TARGET_RESOLVER,
} from './types/comment.dto';

@Module({
  imports: [
    MongooseModule.forRoot(config.databaseUrl, {
      autoIndex: true,
    }),
    MongooseModule.forFeature([
      { name: Article.name, schema: ArticleSchema },
      { name: Draft.name, schema: DraftSchema },
      { name: Meta.name, schema: MetaSchema },
      { name: Tag.name, schema: TagSchema },
      { name: User.name, schema: UserSchema },
      { name: Viewer.name, schema: ViewerSchema },
      { name: Visit.name, schema: VisitSchema },
      { name: Setting.name, schema: SettingSchema },
      { name: Static.name, schema: StaticSchema },
      { name: CustomPage.name, schema: CustomPageSchema },
      { name: Token.name, schema: TokenSchema },
      { name: Category.name, schema: CategorySchema },
      { name: Pipeline.name, schema: PipelineSchema },
      { name: Moment.name, schema: MomentSchema },
      { name: Icon.name, schema: IconSchema },
      { name: NavTool.name, schema: NavToolSchema },
      { name: NavCategory.name, schema: NavCategorySchema },
      { name: Document.name, schema: DocumentSchema },
      { name: MindMap.name, schema: MindMapSchema },
      { name: Comment.name, schema: CommentSchema },
      { name: CommentLike.name, schema: CommentLikeSchema },
    ]),
    JwtModule.registerAsync({
      useFactory: async () => {
        return {
          secret: await initJwt(),
          signOptions: {
            expiresIn: 3600 * 24 * 7,
          },
        };
      },
    }),
    MulterModule.register({
      limits: {
        fileSize: 50 * 1024 * 1024,
        files: 1,
      },
    }),
    ScheduleModule.forRoot(),
  ],
  controllers: [
    AppController,
    PublicController,
    AboutMetaController,
    LinkMetaController,
    RewardMetaController,
    SiteMetaController,
    SocialMetaController,
    ViewerMetaController,
    TagController,
    ArticleController,
    DraftController,
    CategoryController,
    AuthController,
    InitController,
    MenuMetaController,
    BackupController,
    MetaController,
    AnalysisController,
    SettingController,
    PublicMaskController,
    ImgController,
    CaddyController,
    LogController,
    CollaboratorController,
    ISRController,
    CustomPageController,
    PublicCustomPageController,
    PublicOldCustomPageRedirectController,
    PipelineController,
    TokenController,
    MomentController,
    PublicMomentController,
    CommentController,
    PublicCommentController,
    IconController,
    NavToolController,
    NavCategoryController,
    NavController,
    AITaggingController,
    AutoBackupController,
    MusicController,
    FontController,
    DocumentController,
    MindMapController,
    SearchController,
    CommentNotifyController,
    CommentImageController,
    SeriesController,
    PublicSeriesController,
    PublicReactionController,
    PublicOgController,
    WelcomeInsightsController,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Applies to every handler; it only acts on /api/public controllers.
    { provide: APP_INTERCEPTOR, useClass: PublicOutputInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ApiTokenAuditInterceptor },
    PublicMaskProvider,
    PublicMaskScanService,
    AppService,
    ArticleProvider,
    CategoryProvider,
    MetaProvider,
    DraftProvider,
    VisitProvider,
    TagProvider,
    UserProvider,
    AuthProvider,
    LocalStrategy,
    ViewerProvider,
    JwtStrategy,
    InitProvider,
    AnalysisProvider,
    SettingProvider,
    StaticProvider,
    LocalProvider,
    ViewerTask,
    CaddyProvider,
    LogProvider,
    ISRProvider,
    CacheProvider,
    RateLimitGuard,
    LoginGuard,
    AccessGuard,
    ISRTask,
    ScheduledPublishTask,
    CustomPageProvider,
    RssProvider,
    MarkdownProvider,
    SiteMapProvider,
    TokenProvider,
    TokenGuard,
    WebsiteProvider,
    PipelineProvider,
    MomentProvider,
    CommentRequestService,
    CommentProvider,
    { provide: COMMENT_TARGET_RESOLVER, useExisting: CommentProvider },
    CommentClientInfoProvider,
    { provide: COMMENT_CLIENT_INFO, useExisting: CommentClientInfoProvider },
    CommentNotifyProvider,
    { provide: COMMENT_LIFECYCLE_HOOKS, useExisting: CommentNotifyProvider },
    CommentImageProvider,
    CommentImageCleanupTask,
    IconProvider,
    NavToolProvider,
    NavCategoryProvider,
    AITaggingProvider,
    AutoBackupTask,
    AliyunpanProvider,
    DocumentProvider,
    MindMapProvider,
    SearchEmbeddingService,
    SearchIndexProvider,
    MongoBackupProvider,
    PublicDataCacheProvider,
    CloudflareCacheProvider,
    PrivateSiteProvider,
    StatsBufferProvider,
    BackupImportJobProvider,
    BackupProvider,
    SeriesProvider,
    ReactionProvider,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*');

    consumer.apply(PublicCacheMiddleware).forRoutes({
      path: '/api/public/*path',
      method: RequestMethod.ALL,
    });

    consumer
      .apply(InitMiddleware)
      .exclude(
        { path: '/api/health', method: RequestMethod.GET },
        { path: '/api/admin/init/check', method: RequestMethod.GET },
        { path: '/api/admin/init', method: RequestMethod.POST },
        { path: '/api/admin/init/upload', method: RequestMethod.POST },
      )
      .forRoutes('*');
  }
}
