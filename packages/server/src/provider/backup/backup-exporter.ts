import { Response } from 'express';
import * as fs from 'fs';
import dayjs from 'dayjs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { writeEncryptedBackupFile } from 'src/utils/backupCrypto';
import {
  sanitizeRawCollectionsForBackup,
  sanitizeTokensForBackup,
} from './backup-payload.helper';
import type { BackupProviderDeps } from './backup-deps.types';

/** Serializes, encrypts, and streams full-site JSON backups. */
export class BackupExporter {
  constructor(private readonly deps: BackupProviderDeps) {}

  async exportBackup(res: Response) {
    let temporaryDirectory: string | undefined;
    try {
      this.deps.logger.log('开始导出完整站点 JSON...');
      if (this.deps.statsBufferProvider) {
        await this.deps.statsBufferProvider.flushAll('backup-export');
      }

      const [
        articles,
        categories,
        tags,
        meta,
        drafts,
        user,
        users,
        viewer,
        visit,
        staticSetting,
        allSettings,
        staticItems,
        moments,
        customPages,
        pipelines,
        tokens,
        navTools,
        navCategories,
        icons,
        layoutSetting,
        aiTaggingConfig,
        documents,
        mindMaps,
        rawCollections,
        seriesExport,
        articleReactions,
      ] = await Promise.all([
        this.deps.articleProvider.getAll('admin', true),
        this.deps.categoryProvider.getAllCategories(true),
        this.deps.tagProvider.getAllTagRecords(),
        this.deps.metaProvider.getAll(),
        this.deps.draftProvider.getAll(),
        this.deps.userProvider.getUser(),
        this.deps.userProvider.getAllUsers(),
        this.deps.viewerProvider.getAll(),
        this.deps.visitProvider.getAll(),
        this.deps.settingProvider.getStaticSetting(),
        this.deps.settingProvider.exportAllSettings(),
        this.deps.staticProvider.exportAll(),
        this.deps.momentProvider
          .getByOption({ page: 1, pageSize: -1 }, false)
          .then((result) => result.moments),
        this.deps.customPageProvider.getAll(true),
        this.deps.pipelineProvider.getAll(),
        this.deps.tokenProvider.getAllTokens(),
        this.deps.navToolProvider.getAllTools(),
        this.deps.navCategoryProvider.getAllCategories(),
        this.deps.iconProvider.getAllIcons(),
        this.deps.settingProvider.getLayoutSetting(),
        this.deps.aiTaggingProvider.getConfig(),
        this.deps.documentProvider
          .getByOption({ page: 1, pageSize: -1 })
          .then((result) => result.documents),
        this.deps.mindMapProvider.getAllForBackup(),
        this.deps.mongoBackupProvider.exportAllCollections(),
        typeof this.deps.structuredDataService?.exportAllSeriesForBackup === 'function'
          ? this.deps.structuredDataService.exportAllSeriesForBackup()
          : Promise.resolve({ series: [], seriesItems: [] }),
        typeof this.deps.structuredDataService?.exportAllReactionsForBackup === 'function'
          ? this.deps.structuredDataService.exportAllReactionsForBackup()
          : Promise.resolve([]),
      ]);

      const safeTokens = sanitizeTokensForBackup(tokens);
      const safeRawCollections = sanitizeRawCollectionsForBackup(rawCollections);
      const rawCollectionCounts = Object.fromEntries(
        Object.entries(safeRawCollections).map(([name, docs]) => [
          name,
          Array.isArray(docs) ? docs.length : 0,
        ]),
      );
      const localStaticArtifactCount = (staticItems || []).filter(
        (item: any) => item?.storageType === 'local',
      ).length;
      const customPageFolderArtifactCount = (customPages || []).filter(
        (page: any) => page?.type === 'folder',
      ).length;
      const hasUnembeddedArtifacts =
        localStaticArtifactCount > 0 || customPageFolderArtifactCount > 0;

      const data = {
        articles,
        tags,
        meta,
        drafts,
        categories,
        user,
        users,
        viewer,
        visit,
        static: staticItems,
        setting: { static: staticSetting },
        settings: allSettings,
        moments,
        customPages,
        pipelines,
        tokens: safeTokens,
        navTools,
        navCategories,
        icons,
        layoutSetting,
        aiTaggingConfig,
        documents,
        mindMaps,
        series: seriesExport?.series || [],
        seriesItems: seriesExport?.seriesItems || [],
        articleReactions: Array.isArray(articleReactions) ? articleReactions : [],
        rawCollections: safeRawCollections,
        mongoCollections: safeRawCollections,
        backupInfo: {
          version: '4.1.0',
          formatVersion: '4.1.0',
          timestamp: new Date().toISOString(),
          scope: 'full-site-json',
          contract: 'full-site-backup-json',
          sourceDatabase: 'postgresql',
          dataTypes: [
            'articles',
            'tags',
            'meta',
            'drafts',
            'categories',
            'user',
            'users',
            'viewer',
            'visit',
            'static',
            'setting',
            'settings',
            'moments',
            'customPages',
            'pipelines',
            'tokens',
            'navTools',
            'navCategories',
            'icons',
            'layoutSetting',
            'aiTaggingConfig',
            'documents',
            'mindMaps',
            'series',
            'seriesItems',
            'articleReactions',
            'rawCollections',
            'mongoCollections',
          ],
          counts: {
            articles: articles?.length || 0,
            drafts: drafts?.length || 0,
            moments: moments?.length || 0,
            categories: categories?.length || 0,
            tags: tags?.length || 0,
            customPages: customPages?.length || 0,
            pipelines: pipelines?.length || 0,
            tokens: safeTokens?.length || 0,
            navTools: navTools?.length || 0,
            navCategories: navCategories?.length || 0,
            icons: icons?.length || 0,
            staticItems: staticItems?.length || 0,
            settings: allSettings?.length || 0,
            users: users?.length || 0,
            layoutSetting: layoutSetting ? 1 : 0,
            aiTaggingConfig: aiTaggingConfig ? 1 : 0,
            documents: documents?.length || 0,
            mindMaps: mindMaps?.length || 0,
            series: seriesExport?.series?.length || 0,
            seriesItems: seriesExport?.seriesItems?.length || 0,
            articleReactions: Array.isArray(articleReactions) ? articleReactions.length : 0,
            comments: rawCollectionCounts.comments || 0,
            commentLikes: rawCollectionCounts.comment_likes || 0,
          },
          rawCollectionCounts,
          mongoCollectionCounts: rawCollectionCounts,
          legacyFields: ['mongoCollections'],
          credentialWarnings: {
            tokensExcluded: true,
            encrypted: true,
            message:
              '备份已使用 AES-256-GCM 加密；登录会话 Token 和 API Token 仍不会导出，恢复后需重新登录并重新创建 API Token。',
          },
          artifactWarnings: hasUnembeddedArtifacts
            ? {
                embedded: false,
                localStaticFiles: localStaticArtifactCount,
                customPageFolders: customPageFolderArtifactCount,
                message:
                  '当前 JSON 备份不会内嵌本地静态文件和 folder 型自定义页面的实际文件内容；恢复时只会导入数据库记录。',
              }
            : undefined,
        },
      };

      if (hasUnembeddedArtifacts) {
        this.deps.logger.warn(
          `检测到未内嵌到 JSON 备份中的本地文件资产：static=${localStaticArtifactCount}, customPageFolders=${customPageFolderArtifactCount}`,
        );
      }

      this.deps.logger.log(
        `数据导出完成，共包含 ${Object.keys(data.backupInfo.counts).length} 种数据类型`,
      );

      const name = `vanblog-backup-${dayjs().format('YYYY-MM-DD-HHmmss')}.vbe`;
      temporaryDirectory = fs.mkdtempSync(path.join(tmpdir(), 'vanblog-backup-'));
      fs.chmodSync(temporaryDirectory, 0o700);
      const temporaryFile = path.join(temporaryDirectory, name);
      await writeEncryptedBackupFile(temporaryFile, data);
      res.download(temporaryFile, (err) => {
        fs.rmSync(temporaryDirectory!, { recursive: true, force: true });
        if (!err) {
          this.deps.logger.log('备份文件下载成功');
          return;
        }
        this.deps.logger.error('备份文件下载失败', err.stack);
      });
    } catch (error) {
      if (temporaryDirectory) {
        fs.rmSync(temporaryDirectory, { recursive: true, force: true });
      }
      this.deps.logger.error('导出数据时发生错误', error.stack);
      res.status(500).json({
        statusCode: 500,
        message: '导出失败：' + error.message,
      });
    }
  }
}
