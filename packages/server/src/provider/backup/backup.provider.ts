import { Injectable, Logger, Optional } from '@nestjs/common';
import { StatsBufferProvider } from 'src/provider/stats-buffer/stats-buffer.provider';
import { Response } from 'express';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { CategoryProvider } from 'src/provider/category/category.provider';
import { DraftProvider } from 'src/provider/draft/draft.provider';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { TagProvider } from 'src/provider/tag/tag.provider';
import { UserProvider } from 'src/provider/user/user.provider';
import { ViewerProvider } from 'src/provider/viewer/viewer.provider';
import { VisitProvider } from 'src/provider/visit/visit.provider';
import { StaticProvider } from 'src/provider/static/static.provider';
import { SettingProvider } from 'src/provider/setting/setting.provider';
import { config } from 'src/config';
import { MomentProvider } from 'src/provider/moment/moment.provider';
import { CustomPageProvider } from 'src/provider/customPage/customPage.provider';
import { PipelineProvider } from 'src/provider/pipeline/pipeline.provider';
import { TokenProvider } from 'src/provider/token/token.provider';
import { NavToolProvider } from 'src/provider/nav-tool/nav-tool.provider';
import { NavCategoryProvider } from 'src/provider/nav-category/nav-category.provider';
import { IconProvider } from 'src/provider/icon/icon.provider';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { AITaggingProvider } from 'src/provider/ai-tagging/ai-tagging.provider';
import { DocumentProvider } from 'src/provider/document/document.provider';
import { MindMapProvider } from 'src/provider/mindmap/mindmap.provider';
import { MongoBackupProvider } from 'src/provider/mongo-backup/mongo-backup.provider';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { BackupImportJobProvider } from 'src/provider/backup-import-job/backup-import-job.provider';
import { CommentProvider } from 'src/provider/comment/comment.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { parseBackupBuffer } from 'src/utils/backupCrypto';
import {
  BackupPayloadValidationError,
  PreparedImportPayload,
  StructuredImportCollection,
  buildImportStages,
  buildImportSummary,
  cloneAdminSnapshot,
  getStructuredCollectionsForImport,
  normalizeBackupPayload,
  parseIncludeAnalyticsFlag,
  sanitizeArray,
  shouldReportProgress,
  validatePreparedImportPayload,
  validateRawBackupPayload,
} from './backup-payload.helper';
import type { BackupProviderDeps } from './backup-deps.types';
import { BackupExporter } from './backup-exporter';
import { BackupRestoreCleaner, type RestoreTrashHandle } from './backup-restore-cleaner';
import { BackupCollectionImporter } from './backup-collection-importer';

@Injectable()
export class BackupProvider {
  private readonly logger = new Logger(BackupProvider.name);
  private readonly exporter: BackupExporter;
  private readonly restoreCleaner: BackupRestoreCleaner;
  private readonly collectionImporter: BackupCollectionImporter;

  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly categoryProvider: CategoryProvider,
    private readonly tagProvider: TagProvider,
    private readonly metaProvider: MetaProvider,
    private readonly draftProvider: DraftProvider,
    private readonly userProvider: UserProvider,
    private readonly viewerProvider: ViewerProvider,
    private readonly visitProvider: VisitProvider,
    private readonly settingProvider: SettingProvider,
    private readonly staticProvider: StaticProvider,
    private readonly momentProvider: MomentProvider,
    private readonly customPageProvider: CustomPageProvider,
    private readonly pipelineProvider: PipelineProvider,
    private readonly tokenProvider: TokenProvider,
    private readonly navToolProvider: NavToolProvider,
    private readonly navCategoryProvider: NavCategoryProvider,
    private readonly iconProvider: IconProvider,
    private readonly isrProvider: ISRProvider,
    private readonly aiTaggingProvider: AITaggingProvider,
    private readonly documentProvider: DocumentProvider,
    private readonly mindMapProvider: MindMapProvider,
    private readonly mongoBackupProvider: MongoBackupProvider,
    private readonly structuredDataService: StructuredDataService,
    private readonly backupImportJobProvider: BackupImportJobProvider,
    private readonly commentProvider: CommentProvider,
    @Optional() private readonly statsBufferProvider?: StatsBufferProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {
    const deps: BackupProviderDeps = {
      logger: this.logger,
      refreshStructuredData: (reason, collections) =>
        this.refreshStructuredData(reason, collections),
      articleProvider: this.articleProvider,
      categoryProvider: this.categoryProvider,
      tagProvider: this.tagProvider,
      metaProvider: this.metaProvider,
      draftProvider: this.draftProvider,
      userProvider: this.userProvider,
      viewerProvider: this.viewerProvider,
      visitProvider: this.visitProvider,
      settingProvider: this.settingProvider,
      staticProvider: this.staticProvider,
      momentProvider: this.momentProvider,
      customPageProvider: this.customPageProvider,
      pipelineProvider: this.pipelineProvider,
      tokenProvider: this.tokenProvider,
      navToolProvider: this.navToolProvider,
      navCategoryProvider: this.navCategoryProvider,
      iconProvider: this.iconProvider,
      isrProvider: this.isrProvider,
      aiTaggingProvider: this.aiTaggingProvider,
      documentProvider: this.documentProvider,
      mindMapProvider: this.mindMapProvider,
      mongoBackupProvider: this.mongoBackupProvider,
      structuredDataService: this.structuredDataService,
      commentProvider: this.commentProvider,
      statsBufferProvider: this.statsBufferProvider,
      searchIndexProvider: this.searchIndexProvider,
    };

    this.exporter = new BackupExporter(deps);
    this.restoreCleaner = new BackupRestoreCleaner(deps);
    this.collectionImporter = new BackupCollectionImporter(deps);
  }

  private async refreshStructuredData(reason: string, collections?: StructuredImportCollection[]) {
    try {
      if (collections?.length) {
        await this.structuredDataService.refreshCollectionsFromRecordStore(collections, reason);
        return;
      }
      await this.structuredDataService.refreshAllFromRecordStore(reason);
    } catch (error) {
      this.logger.error(`Structured data sync failed (${reason}): ${error.message}`);
    }
  }

  private isClientBackupError(error: unknown): boolean {
    if (error instanceof BackupPayloadValidationError || error instanceof SyntaxError) {
      return true;
    }
    const message = String((error as any)?.message || '');
    return (
      message.includes('加密备份文件格式不完整') ||
      message.includes('备份解密失败')
    );
  }

  private async prepareImportPayload(
    file: Express.Multer.File,
    includeAnalytics = false,
  ): Promise<PreparedImportPayload> {
    const rawData = validateRawBackupPayload(await parseBackupBuffer(file.buffer));
    const data = normalizeBackupPayload(rawData);
    const backupVersion = data.backupInfo?.version || '1.0.0';

    const prepared: PreparedImportPayload = {
      backupVersion,
      currentAdmin: undefined,
      canRestoreProtectedData: false,
      includeAnalytics,
      meta: data.meta ? { ...data.meta } : undefined,
      user: data.user ? { ...data.user } : undefined,
      users: sanitizeArray(data.users),
      setting: data.setting ? { ...data.setting } : undefined,
      settings: sanitizeArray(data.settings, false),
      layoutSetting: data.layoutSetting,
      aiTaggingConfig: data.aiTaggingConfig,
      categories: Array.isArray(data.categories)
        ? data.categories.map((item: any) =>
            item && typeof item === 'object' && !Array.isArray(item) ? { ...item } : item,
          )
        : [],
      tags: Array.isArray(data.tags)
        ? data.tags.map((item: any) =>
            item && typeof item === 'object' && !Array.isArray(item) ? { ...item } : item,
          )
        : [],
      articles: sanitizeArray(data.articles),
      drafts: sanitizeArray(data.drafts),
      viewer: includeAnalytics ? sanitizeArray(data.viewer) : [],
      visit: includeAnalytics ? sanitizeArray(data.visit) : [],
      staticItems: sanitizeArray(data.static),
      moments: sanitizeArray(data.moments),
      customPages: sanitizeArray(data.customPages),
      pipelines: sanitizeArray(data.pipelines),
      tokens: [],
      navTools: sanitizeArray(data.navTools),
      navCategories: sanitizeArray(data.navCategories),
      icons: sanitizeArray(data.icons),
      documents: sanitizeArray(data.documents),
      mindMaps: Array.isArray(data.mindMaps)
        ? data.mindMaps.map((item: any) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
              return item;
            }
            const payload = { ...item };
            delete payload.__v;
            return payload;
          })
        : [],
      comments: Array.isArray(data.comments) ? data.comments : [],
      commentLikes:
        Array.isArray(data.comments) && data.comments.length && Array.isArray(data.commentLikes)
          ? data.commentLikes
          : [],
      series: Array.isArray(data.series) ? data.series : [],
      seriesItems: Array.isArray(data.seriesItems) ? data.seriesItems : [],
      articleReactions: Array.isArray(data.articleReactions) ? data.articleReactions : [],
    };

    if (prepared.setting?.static) {
      prepared.setting.static = {
        ...prepared.setting.static,
        _id: undefined,
        __v: undefined,
      };
    }
    if (prepared.user) {
      delete prepared.user._id;
      delete prepared.user.__v;
    }
    if (prepared.meta) {
      delete prepared.meta._id;
      delete prepared.meta.__v;
    }

    // Validate full payload structure before querying target state or mutating anything.
    validatePreparedImportPayload(prepared);

    const currentAdmin = await this.userProvider.getUser();
    const canRestoreProtectedData = await this.restoreCleaner.canRestoreProtectedData();
    prepared.currentAdmin = cloneAdminSnapshot(currentAdmin);
    prepared.canRestoreProtectedData = canRestoreProtectedData;

    if (Array.isArray(data?.tokens) && data.tokens.length > 0) {
      this.logger.warn('Backup payload contains tokens; ignoring credentials for security');
    }
    return prepared;
  }

  async exportBackup(res: Response) {
    return this.exporter.exportBackup(res);
  }

  private buildBusyImportResponse(jobId?: string) {
    return {
      statusCode: 409,
      message: '已有备份导入任务正在执行，请等待当前任务完成',
      ...(jobId ? { data: { jobId } } : {}),
    };
  }

  async importAll(file: Express.Multer.File, body: any) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    if (!file?.buffer?.length) {
      return {
        statusCode: 400,
        message: '未检测到备份文件内容',
      };
    }

    let acquiredJobId: string | undefined;
    try {
      // Acquire the import lock before decrypting or parsing so concurrent uploads cannot double peak memory.
      const created = await this.backupImportJobProvider.createJob(
        [],
        { source: 'async-import', fileSize: file.buffer.length },
        { message: '备份文件已接收，正在校验备份内容' },
      );

      if (!created.created) {
        return this.buildBusyImportResponse(created.job?.id);
      }

      acquiredJobId = created.job.id;
      const includeAnalytics = parseIncludeAnalyticsFlag(body?.includeAnalytics);
      const prepared = await this.prepareImportPayload(file, includeAnalytics);
      this.logger.log(`Detected backup version: ${prepared.backupVersion}`);

      await this.backupImportJobProvider.updateJobPlan(
        acquiredJobId,
        buildImportStages(prepared),
        buildImportSummary(prepared),
      );

      const jobId = acquiredJobId;
      acquiredJobId = undefined;
      void Promise.resolve().then(async () => {
        try {
          await this.executeImport(prepared, jobId);
        } catch (error) {
          const message = error?.message || '未知错误';
          this.logger.error(`Background backup import failed (${jobId}): ${message}`, error?.stack);
          await this.backupImportJobProvider.failJob(jobId, message);
        }
      });

      return {
        statusCode: 202,
        message: '备份文件已接收，正在后台导入',
        data: {
          jobId,
        },
      };
    } catch (error) {
      if (acquiredJobId) {
        await this.backupImportJobProvider.discardJob(acquiredJobId).catch(() => undefined);
      }
      const statusCode = this.isClientBackupError(error) ? 400 : 500;
      this.logger.error('Failed to import backup data', error.stack);
      return {
        statusCode,
        message: '导入失败：' + error.message,
      };
    }
  }

  async getImportStatus(jobId: string) {
    const job = await this.backupImportJobProvider.getJob(jobId);
    if (!job) {
      return {
        statusCode: 404,
        message: '导入任务不存在或已过期',
      };
    }
    return {
      statusCode: 200,
      data: job,
    };
  }

  async importAllSync(file: Express.Multer.File, includeAnalytics = false) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    if (!file?.buffer?.length) {
      return {
        statusCode: 400,
        message: '未检测到备份文件内容',
      };
    }
    let acquiredJobId: string | undefined;
    let importStarted = false;
    try {
      const created = await this.backupImportJobProvider.createJob(
        [],
        { source: 'sync-import', fileSize: file.buffer.length },
        { message: '备份文件已接收，正在校验备份内容' },
      );
      if (!created.created) {
        return this.buildBusyImportResponse(created.job?.id);
      }

      acquiredJobId = created.job.id;
      const prepared = await this.prepareImportPayload(file, includeAnalytics);
      await this.backupImportJobProvider.updateJobPlan(
        acquiredJobId,
        buildImportStages(prepared),
        buildImportSummary(prepared),
      );

      importStarted = true;
      return await this.executeImport(prepared, acquiredJobId);
    } catch (error) {
      if (acquiredJobId) {
        if (importStarted) {
          await this.backupImportJobProvider
            .failJob(acquiredJobId, error?.message || '未知错误')
            .catch(() => undefined);
        } else {
          await this.backupImportJobProvider.discardJob(acquiredJobId).catch(() => undefined);
        }
      }
      const statusCode = this.isClientBackupError(error) ? 400 : 500;
      this.logger.error('Failed to import backup data', error.stack);
      return {
        statusCode,
        message: '导入失败：' + error.message,
      };
    }
  }

  private async executeImport(prepared: PreparedImportPayload, jobId?: string) {
    const startStage = async (key: string, detail?: string) => {
      if (jobId) {
        await this.backupImportJobProvider.startStage(jobId, key, detail);
      }
    };
    const advanceStage = async (key: string, completed: number, detail?: string) => {
      if (jobId) {
        await this.backupImportJobProvider.advanceStage(jobId, key, completed, detail);
      }
    };
    const completeStage = async (key: string, detail?: string) => {
      if (jobId) {
        await this.backupImportJobProvider.completeStage(jobId, key, detail);
      }
    };
    const skipStage = async (key: string, detail?: string) => {
      if (jobId) {
        await this.backupImportJobProvider.skipStage(jobId, key, detail);
      }
    };

    let restoreTrash: RestoreTrashHandle | null = null;
    let wipeStarted = false;
    let preRestoreSnapshotPath: string | null = null;
    try {
      this.logger.log('Starting backup data import...');
      if (jobId) {
        await this.backupImportJobProvider.markRunning(jobId, '开始后台导入备份数据');
      }

      const importResults = {
        articles: 0,
        drafts: 0,
        moments: 0,
        categories: 0,
        tags: 0,
        customPages: 0,
        pipelines: 0,
        tokens: 0,
        navCategories: 0,
        navTools: 0,
        icons: 0,
        staticItems: 0,
        layoutSetting: 0,
        aiTaggingConfig: 0,
        documents: 0,
        users: 0,
        settings: 0,
        mindMaps: 0,
        comments: 0,
        commentLikes: 0,
        series: 0,
        seriesItems: 0,
        articleReactions: 0,
        other: 0,
      };

      const usersToImport = this.restoreCleaner.buildUsersForRestore(
        prepared.users || (prepared.user ? [prepared.user] : []),
        prepared.currentAdmin,
      );
      this.logger.log(
        prepared.canRestoreProtectedData
          ? 'Target site is empty; running full restore directly'
          : 'Target site has existing data; wiping site records while preserving current admin credentials before restore',
      );

      validatePreparedImportPayload(prepared);

      if (!prepared.canRestoreProtectedData) {
        // Re-verify lock ownership atomically before any destructive wipe begins.
        if (
          jobId &&
          typeof this.backupImportJobProvider.ensureLockOwnership === 'function'
        ) {
          const stillOwned = await this.backupImportJobProvider.ensureLockOwnership(jobId);
          if (!stillOwned) {
            throw new Error('Backup import lock lost before destructive restore');
          }
        }
        await startStage('cleanupExisting', '正在清理旧站点数据');
        wipeStarted = true;
        restoreTrash = await this.restoreCleaner.prepareForFullRestore(
          prepared.currentAdmin,
          prepared,
          {
            onSnapshotCreated: async (snapshot) => {
              preRestoreSnapshotPath = snapshot.path;
              this.logger.warn(`Pre-restore backup snapshot saved to: ${snapshot.path}`);
              if (jobId) {
                await this.backupImportJobProvider.updateJobSummary(jobId, {
                  preRestoreSnapshot: snapshot,
                });
              }
            },
          },
        );
        await completeStage('cleanupExisting', '旧站点数据清理完成');
      }

      if (usersToImport?.length) {
        await startStage('users', '正在恢复管理员账号');
        await this.userProvider.importUsers(usersToImport);
        importResults.users = usersToImport.length;
        this.logger.log(
          `Users imported: ${importResults.users} (current admin credentials preserved)`,
        );
        await completeStage('users', `已恢复 ${importResults.users} 个用户记录`);
      } else if (prepared.currentAdmin?.id !== undefined) {
        this.logger.log('No user records found in backup; preserving current admin account');
        await skipStage('users', '备份中没有用户数据，已保留当前管理员');
      }

      if (prepared.meta) {
        await startStage('meta', '正在恢复站点信息');
        await this.restoreCleaner.restoreMeta(prepared.meta);
        this.logger.log('Metadata imported (including site info)');
        await completeStage('meta', '站点信息已恢复');
      }

      if (prepared.settings?.length) {
        await startStage('settings', '正在恢复系统设置');
        await this.settingProvider.importAllSettings(prepared.settings, true);
        importResults.settings = prepared.settings.length;
        this.logger.log(`Full settings imported (overwrite): ${importResults.settings}`);
        await completeStage('settings', `已恢复 ${importResults.settings} 条系统设置`);
      } else if (prepared.setting) {
        await startStage('settings', '正在恢复系统设置');
        await this.settingProvider.importSetting(prepared.setting);
        this.logger.log('Setting data imported');
        await completeStage('settings', '系统设置已恢复');
      }

      if (prepared.categories.length > 0) {
        await startStage('categories', '正在恢复分类');
        importResults.categories = await this.collectionImporter.importCategoriesWithRebuild(
          prepared.categories,
        );
        this.logger.log(`Categories imported: ${importResults.categories}`);
        await completeStage('categories', `已恢复 ${importResults.categories} 个分类`);
      }

      if (prepared.tags.length > 0) {
        importResults.tags = prepared.tags.length;
        this.logger.log(`Tags prepared: ${importResults.tags}`);
      }

      let articleImportResult: {
        idMap: Map<number, number>;
        ambiguousOldIds: Set<number>;
        importedIds: Set<number>;
        count: number;
      } | null = null;

      if (prepared.articles.length > 0) {
        await startStage('articles', `准备恢复 ${prepared.articles.length} 篇文章`);
        await this.collectionImporter.autoCreateCategoriesFromContent(
          prepared.articles,
          'articles',
        );
        articleImportResult = await this.collectionImporter.importArticlesEnhanced(
          prepared.articles,
          async (completed, detail) => {
            if (shouldReportProgress(completed, prepared.articles.length)) {
              await advanceStage('articles', completed, detail);
            }
          },
        );
        importResults.articles = prepared.articles.length;
        this.logger.log(`Articles imported incrementally: ${importResults.articles}`);
        await completeStage('articles', `已恢复 ${importResults.articles} 篇文章`);
      }

      if (prepared.drafts.length > 0) {
        await startStage('drafts', `准备恢复 ${prepared.drafts.length} 个草稿`);
        await this.collectionImporter.autoCreateCategoriesFromContent(prepared.drafts, 'drafts');
        await this.collectionImporter.importDraftsEnhanced(
          prepared.drafts,
          async (completed, detail) => {
            if (shouldReportProgress(completed, prepared.drafts.length)) {
              await advanceStage('drafts', completed, detail);
            }
          },
        );
        importResults.drafts = prepared.drafts.length;
        this.logger.log(`Drafts imported incrementally: ${importResults.drafts}`);
        await completeStage('drafts', `已恢复 ${importResults.drafts} 个草稿`);
      }

      if (prepared.moments.length > 0) {
        await startStage('moments', `准备恢复 ${prepared.moments.length} 条动态`);
        await this.collectionImporter.importMomentsEnhanced(
          prepared.moments,
          async (completed, detail) => {
            if (shouldReportProgress(completed, prepared.moments.length)) {
              await advanceStage('moments', completed, detail);
            }
          },
        );
        importResults.moments = prepared.moments.length;
        this.logger.log(`Moments imported incrementally: ${importResults.moments}`);
        await completeStage('moments', `已恢复 ${importResults.moments} 条动态`);
      }

      if (prepared.customPages.length > 0) {
        await startStage('customPages', '正在恢复自定义页面');
        importResults.customPages = await this.collectionImporter.importCustomPagesEnhanced(
          prepared.customPages,
        );
        this.logger.log(`Custom pages imported: ${importResults.customPages}`);
        await completeStage('customPages', `已恢复 ${importResults.customPages} 个自定义页面`);
      }

      if (prepared.navCategories.length > 0) {
        await startStage('navCategories', '正在恢复导航分类');
        importResults.navCategories = await this.collectionImporter.importNavCategoriesEnhanced(
          prepared.navCategories,
        );
        this.logger.log(`Navigation categories imported: ${importResults.navCategories}`);
        await completeStage('navCategories', `已恢复 ${importResults.navCategories} 个导航分类`);
      }

      if (prepared.navTools.length > 0) {
        await startStage('navTools', '正在恢复导航工具');
        await this.collectionImporter.autoCreateNavCategoriesFromTools(prepared.navTools);
        importResults.navTools = await this.collectionImporter.importNavToolsEnhanced(
          prepared.navTools,
        );
        this.logger.log(`Navigation tools imported: ${importResults.navTools}`);
        await completeStage('navTools', `已恢复 ${importResults.navTools} 个导航工具`);
      }

      if (prepared.icons.length > 0) {
        await startStage('icons', '正在恢复图标');
        importResults.icons = await this.collectionImporter.importIconsEnhanced(prepared.icons);
        this.logger.log(`Icons imported: ${importResults.icons}`);
        await completeStage('icons', `已恢复 ${importResults.icons} 个图标`);
      }

      if (prepared.pipelines.length > 0) {
        await startStage('pipelines', '正在恢复流水线');
        importResults.pipelines = await this.collectionImporter.importPipelinesEnhanced(
          prepared.pipelines,
        );
        this.logger.log(`Pipelines imported: ${importResults.pipelines}`);
        await completeStage('pipelines', `已恢复 ${importResults.pipelines} 条流水线配置`);
      }

      if (prepared.tokens.length > 0) {
        if (!prepared.canRestoreProtectedData) {
          this.logger.warn(
            'Target site has existing data; skipping backup token restore to avoid reactivating old credentials',
          );
          await skipStage('tokens', '目标站点已有数据时不恢复备份 Token，避免旧凭证继续有效');
        } else {
          await startStage('tokens', '正在恢复 Token');
          await this.collectionImporter.importTokensEnhanced(prepared.tokens);
          importResults.tokens = prepared.tokens.length;
          this.logger.log(`Tokens imported: ${importResults.tokens}`);
          await completeStage('tokens', `已恢复 ${importResults.tokens} 条 Token`);
        }
      }

      if (prepared.staticItems.length > 0) {
        await startStage('staticItems', `正在恢复 ${prepared.staticItems.length} 条静态文件记录`);
        this.logger.log(`Importing static asset records: ${prepared.staticItems.length}`);
        await this.staticProvider.importItems(prepared.staticItems, false);
        importResults.staticItems = prepared.staticItems.length;
        this.logger.log(`Static asset records imported: ${importResults.staticItems}`);
        await completeStage('staticItems', `已恢复 ${importResults.staticItems} 条静态文件记录`);
      }

      if (prepared.layoutSetting && Object.keys(prepared.layoutSetting).length > 0) {
        await startStage('layoutSetting', '正在恢复定制化设置');
        try {
          await this.settingProvider.updateLayoutSetting(prepared.layoutSetting);
          importResults.layoutSetting = 1;
          this.logger.log('Layout settings imported');
          this.isrProvider.activeAll('导入定制化设置');
          await completeStage('layoutSetting', '定制化设置已恢复');
        } catch (error) {
          this.logger.warn(`Failed to import layout settings: ${error.message}`);
          await skipStage('layoutSetting', `定制化设置恢复失败：${error.message}`);
        }
      } else {
        this.logger.log('No layout settings found in backup');
      }

      if (prepared.aiTaggingConfig && Object.keys(prepared.aiTaggingConfig).length > 0) {
        await startStage('aiTaggingConfig', '正在恢复 AI 标签配置');
        try {
          await this.aiTaggingProvider.updateConfig(prepared.aiTaggingConfig);
          importResults.aiTaggingConfig = 1;
          this.logger.log('AI tagging config imported (overwrite)');
          await completeStage('aiTaggingConfig', 'AI 标签配置已恢复');
        } catch (error) {
          this.logger.warn(`Failed to import AI tagging config: ${error.message}`);
          await skipStage('aiTaggingConfig', `AI 标签配置恢复失败：${error.message}`);
        }
      } else {
        this.logger.log('No AI tagging config found in backup');
      }

      if (prepared.documents.length > 0) {
        await startStage('documents', `准备恢复 ${prepared.documents.length} 个私密文档`);
        try {
          await this.collectionImporter.importDocumentsEnhanced(
            prepared.documents,
            async (completed, detail) => {
              if (shouldReportProgress(completed, prepared.documents.length)) {
                await advanceStage('documents', completed, detail);
              }
            },
          );
          importResults.documents = prepared.documents.length;
          this.logger.log(`Documents imported: ${importResults.documents}`);
          await completeStage('documents', `已恢复 ${importResults.documents} 个私密文档`);
        } catch (error) {
          this.logger.warn(`Failed to import documents: ${error.message}`);
          throw error;
        }
      } else {
        this.logger.log('No private documents found in backup');
      }

      if (prepared.mindMaps.length > 0) {
        await startStage('mindMaps', '正在恢复思维导图');
        await this.mindMapProvider.importMindMaps(prepared.mindMaps);
        importResults.mindMaps = prepared.mindMaps.length;
        this.logger.log(`Mind maps imported: ${importResults.mindMaps}`);
        await completeStage('mindMaps', `已恢复 ${importResults.mindMaps} 个思维导图`);
      }

      if (prepared.comments.length > 0) {
        await startStage('comments', `正在恢复 ${prepared.comments.length} 条评论`);
        const restored = await this.commentProvider.importRecords(
          prepared.comments,
          prepared.commentLikes,
        );
        importResults.comments = restored.comments;
        importResults.commentLikes = restored.likes;
        if (restored.skipped) {
          this.logger.warn(`Skipped ${restored.skipped} malformed comment or like records`);
        }
        this.logger.log(`Comments restored: ${restored.comments}, likes: ${restored.likes}`);
        await completeStage('comments', `已恢复 ${restored.comments} 条评论`);
      }

      if (!prepared.includeAnalytics) {
        await skipStage(
          'analytics',
          '已默认跳过访问统计（viewer/visit）；这类按日期和页面路径累计的历史数据恢复意义低，且会显著拖慢导入',
        );
      } else {
        await startStage('analytics', '正在恢复访问统计');
        if (prepared.visit.length > 0) {
          await this.visitProvider.import(prepared.visit);
        }
        if (prepared.viewer.length > 0) {
          await this.viewerProvider.import(prepared.viewer);
        }
        this.logger.log('Analytics data imported');
        await completeStage(
          'analytics',
          `已恢复 ${prepared.visit.length + prepared.viewer.length} 条访问统计`,
        );
      }

      await startStage('structuredData', '正在同步结构化数据');
      await this.refreshStructuredData(
        'backup-import',
        getStructuredCollectionsForImport(prepared),
      );
      await completeStage('structuredData', '结构化数据同步完成');

      if (prepared.series.length > 0 || !prepared.canRestoreProtectedData) {
        if (prepared.series.length > 0) {
          await startStage('series', `正在恢复 ${prepared.series.length} 个专栏`);
        }
        if (typeof this.structuredDataService?.restoreSeriesForBackup === 'function') {
          const restoredSeries = await this.structuredDataService.restoreSeriesForBackup(
            prepared.series,
            prepared.seriesItems,
            {
              articleIdMap: articleImportResult?.idMap,
              ambiguousOldIds: articleImportResult?.ambiguousOldIds,
              replaceAll: !prepared.canRestoreProtectedData,
            },
          );
          importResults.series = restoredSeries.seriesCount;
          importResults.seriesItems = restoredSeries.itemCount;
          if (restoredSeries.skippedItems > 0) {
            this.logger.warn(
              `Skipped ${restoredSeries.skippedItems} unmapped or invalid series items during restore`,
            );
          }
          if (prepared.series.length > 0) {
            await completeStage(
              'series',
              `已恢复 ${restoredSeries.seriesCount} 个专栏（${restoredSeries.itemCount} 个章节关联）`,
            );
          }
        } else if (prepared.series.length > 0) {
          await skipStage('series', '当前存储驱动不支持专栏恢复');
        }
      }

      if (prepared.articleReactions.length > 0 || !prepared.canRestoreProtectedData) {
        if (prepared.articleReactions.length > 0) {
          await startStage(
            'articleReactions',
            `正在恢复 ${prepared.articleReactions.length} 条文章表态`,
          );
        }
        if (typeof this.structuredDataService?.restoreReactionsForBackup === 'function') {
          const restoredReactions = await this.structuredDataService.restoreReactionsForBackup(
            prepared.articleReactions,
            {
              articleIdMap: articleImportResult?.idMap,
              ambiguousOldIds: articleImportResult?.ambiguousOldIds,
              replaceAll: !prepared.canRestoreProtectedData,
            },
          );
          importResults.articleReactions = restoredReactions.restoredCount;
          if (restoredReactions.skippedCount > 0) {
            this.logger.warn(
              `Skipped ${restoredReactions.skippedCount} unmapped or invalid article reactions during restore`,
            );
          }
          if (prepared.articleReactions.length > 0) {
            await completeStage(
              'articleReactions',
              `已恢复 ${restoredReactions.restoredCount} 条文章表态`,
            );
          }
        } else if (prepared.articleReactions.length > 0) {
          await skipStage('articleReactions', '当前存储驱动不支持表态恢复');
        }
      }

      await startStage('syncTags', '正在同步标签与前台缓存');
      try {
        this.logger.log('Clearing tag cache and refreshing frontend caches...');
        await this.tagProvider.invalidateCache();
        this.logger.log('Tag cache cleared');
        this.isrProvider.activeUrl('/tag', false);
        this.isrProvider.activePath('tag');
        this.isrProvider.activeUrl('/series', false);
        if (
          (prepared.series.length > 0 || !prepared.canRestoreProtectedData) &&
          typeof (this.isrProvider as any).activeSeries === 'function'
        ) {
          const slugs = prepared.series.map((s: any) => String(s?.slug || '').trim()).filter(Boolean);
          void Promise.resolve((this.isrProvider as any).activeSeries(slugs, [], 'backup-import')).catch(
            () => undefined,
          );
        }
        await completeStage('syncTags', '标签同步完成');
      } catch (error) {
        this.logger.error('Failed to sync tag data:', error.message);
        await skipStage('syncTags', `标签同步失败：${error.message}`);
      }

      if (this.searchIndexProvider) {
        void this.searchIndexProvider.rebuildAll({ backfillEmbeddings: true }).catch((error: any) => {
          this.logger.warn(
            `Search index rebuild after backup import failed: ${error?.message || error}`,
          );
        });
      }

      const skippedNotes = prepared.includeAnalytics
        ? []
        : ['访问统计（viewer/visit）已默认跳过，不会导入这类按日期和路径累计的历史数据。'];

      this.logger.log('Backup data import completed', importResults);
      const result = {
        statusCode: 200,
        data: '导入成功！',
        importResults,
        skippedNotes,
      };
      if (restoreTrash) {
        const trashToCommit = restoreTrash;
        restoreTrash = null;
        void this.restoreCleaner.commitStagedFiles(trashToCommit);
      }
      if (jobId) {
        await this.backupImportJobProvider.completeJob(jobId, result, '导入完成');
      }
      return result;
    } catch (error) {
      if (restoreTrash) {
        await this.restoreCleaner.rollbackStagedFiles(restoreTrash);
        restoreTrash = null;
      }
      if (wipeStarted && preRestoreSnapshotPath) {
        this.logger.error(
          `Backup import failed after destructive wipe began; recover manually using pre-restore snapshot: ${preRestoreSnapshotPath}`,
        );
      }
      const statusCode = this.isClientBackupError(error) ? 400 : 500;
      this.logger.error('Failed to import backup data', error.stack);
      if (jobId) {
        await this.backupImportJobProvider.failJob(jobId, error.message);
      }
      return {
        statusCode,
        message: '导入失败：' + error.message,
      };
    }
  }

  async clearAllData() {
    return this.restoreCleaner.clearAllData();
  }
}
