import { Response } from 'express';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import dayjs from 'dayjs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import {
  getBackupEncryptionSecret,
  writeEncryptedBackupEntries,
} from 'src/utils/backupCrypto';
import {
  sanitizeRawCollectionsForBackup,
  sanitizeTokensForBackup,
} from './backup-payload.helper';
import type { BackupProviderDeps } from './backup-deps.types';

export type FullSiteBackupSourceDeps = Pick<
  BackupProviderDeps,
  | 'logger'
  | 'articleProvider'
  | 'categoryProvider'
  | 'tagProvider'
  | 'metaProvider'
  | 'draftProvider'
  | 'userProvider'
  | 'viewerProvider'
  | 'visitProvider'
  | 'settingProvider'
  | 'staticProvider'
  | 'momentProvider'
  | 'customPageProvider'
  | 'pipelineProvider'
  | 'tokenProvider'
  | 'navToolProvider'
  | 'navCategoryProvider'
  | 'iconProvider'
  | 'aiTaggingProvider'
  | 'documentProvider'
  | 'mindMapProvider'
  | 'mongoBackupProvider'
  | 'statsBufferProvider'
> & {
  structuredDataService?: BackupProviderDeps['structuredDataService'];
};

export interface FullSiteBackupStreamOptions {
  instanceId?: string;
  flushReason?: string;
  snapshotKind?: string;
}

export function createFullSiteBackupEntryStream(
  deps: FullSiteBackupSourceDeps,
  options: FullSiteBackupStreamOptions = {},
) {
  const counts: Record<string, number> = {
    articles: 0,
    drafts: 0,
    moments: 0,
    categories: 0,
    tags: 0,
    customPages: 0,
    pipelines: 0,
    tokens: 0,
    navTools: 0,
    navCategories: 0,
    icons: 0,
    staticItems: 0,
    settings: 0,
    users: 0,
    layoutSetting: 0,
    aiTaggingConfig: 0,
    documents: 0,
    mindMaps: 0,
    series: 0,
    seriesItems: 0,
    articleReactions: 0,
    comments: 0,
    commentLikes: 0,
  };
  let localStaticArtifactCount = 0;
  let customPageFolderArtifactCount = 0;
  let rawCollectionCounts: Record<string, number> = {};

  // Flush buffered stats and yield collections sequentially so full datasets never coexist in heap.
  const entries = async function* (): AsyncGenerator<readonly [string, any]> {
    if (deps.statsBufferProvider) {
      await deps.statsBufferProvider.flushAll(options.flushReason || 'backup-export');
    }

    const articles = await deps.articleProvider.getAll('admin', true);
    counts.articles = articles?.length || 0;
    yield ['articles', articles];

    const tags = await deps.tagProvider.getAllTagRecords();
    counts.tags = tags?.length || 0;
    yield ['tags', tags];

    const meta = await deps.metaProvider.getAll();
    yield ['meta', meta];

    const drafts = await deps.draftProvider.getAll();
    counts.drafts = drafts?.length || 0;
    yield ['drafts', drafts];

    const categories = await deps.categoryProvider.getAllCategories(true);
    counts.categories = categories?.length || 0;
    yield ['categories', categories];

    const [user, users] = await Promise.all([
      deps.userProvider.getUser(),
      deps.userProvider.getAllUsers(),
    ]);
    counts.users = users?.length || 0;
    yield ['user', user];
    yield ['users', users];

    const viewer = await deps.viewerProvider.getAll();
    yield ['viewer', viewer];

    const visit = await deps.visitProvider.getAll();
    yield ['visit', visit];

    const staticItems = await deps.staticProvider.exportAll();
    counts.staticItems = staticItems?.length || 0;
    for (const item of staticItems || []) {
      if ((item as any)?.storageType === 'local') {
        localStaticArtifactCount += 1;
      }
    }
    yield ['static', staticItems];

    const [staticSetting, allSettings] = await Promise.all([
      deps.settingProvider.getStaticSetting(),
      deps.settingProvider.exportAllSettings(),
    ]);
    counts.settings = allSettings?.length || 0;
    yield ['setting', { static: staticSetting }];
    yield ['settings', allSettings];

    const moments = await deps.momentProvider
      .getByOption({ page: 1, pageSize: -1 }, false)
      .then((result) => result.moments);
    counts.moments = moments?.length || 0;
    yield ['moments', moments];

    const customPages = await deps.customPageProvider.getAll(true);
    counts.customPages = customPages?.length || 0;
    for (const page of customPages || []) {
      if ((page as any)?.type === 'folder') {
        customPageFolderArtifactCount += 1;
      }
    }
    yield ['customPages', customPages];

    const pipelines = await deps.pipelineProvider.getAll();
    counts.pipelines = pipelines?.length || 0;
    yield ['pipelines', pipelines];

    const tokens = await deps.tokenProvider.getAllTokens();
    const safeTokens = sanitizeTokensForBackup(tokens);
    counts.tokens = safeTokens?.length || 0;
    yield ['tokens', safeTokens];

    const [navTools, navCategories, icons] = await Promise.all([
      deps.navToolProvider.getAllTools(),
      deps.navCategoryProvider.getAllCategories(),
      deps.iconProvider.getAllIcons(),
    ]);
    counts.navTools = navTools?.length || 0;
    counts.navCategories = navCategories?.length || 0;
    counts.icons = icons?.length || 0;
    yield ['navTools', navTools];
    yield ['navCategories', navCategories];
    yield ['icons', icons];

    const [layoutSetting, aiTaggingConfig] = await Promise.all([
      deps.settingProvider.getLayoutSetting(),
      deps.aiTaggingProvider.getConfig(),
    ]);
    counts.layoutSetting = layoutSetting ? 1 : 0;
    counts.aiTaggingConfig = aiTaggingConfig ? 1 : 0;
    yield ['layoutSetting', layoutSetting];
    yield ['aiTaggingConfig', aiTaggingConfig];

    const documents = await deps.documentProvider
      .getByOption({ page: 1, pageSize: -1 })
      .then((result) => result.documents);
    counts.documents = documents?.length || 0;
    yield ['documents', documents];

    const mindMaps = await deps.mindMapProvider.getAllForBackup();
    counts.mindMaps = mindMaps?.length || 0;
    yield ['mindMaps', mindMaps];

    const seriesExport =
      typeof deps.structuredDataService?.exportAllSeriesForBackup === 'function'
        ? await deps.structuredDataService.exportAllSeriesForBackup()
        : { series: [], seriesItems: [] };
    const series = seriesExport?.series || [];
    const seriesItems = seriesExport?.seriesItems || [];
    counts.series = series.length;
    counts.seriesItems = seriesItems.length;
    yield ['series', series];
    yield ['seriesItems', seriesItems];

    const rawReactions =
      typeof deps.structuredDataService?.exportAllReactionsForBackup === 'function'
        ? await deps.structuredDataService.exportAllReactionsForBackup()
        : [];
    const articleReactions = Array.isArray(rawReactions) ? rawReactions : [];
    counts.articleReactions = articleReactions.length;
    yield ['articleReactions', articleReactions];

    const commentExport =
      typeof deps.structuredDataService?.exportAllCommentsForBackup === 'function'
        ? await deps.structuredDataService.exportAllCommentsForBackup()
        : { comments: [], commentLikes: [] };
    const comments = Array.isArray(commentExport?.comments) ? commentExport.comments : [];
    const commentLikes = Array.isArray(commentExport?.commentLikes)
      ? commentExport.commentLikes
      : [];
    counts.comments = comments.length;
    counts.commentLikes = commentLikes.length;
    yield ['comments', comments];
    yield ['commentLikes', commentLikes];

    const rawCollections = await deps.mongoBackupProvider.exportAllCollections();
    const safeRawCollections = sanitizeRawCollectionsForBackup(rawCollections);
    rawCollectionCounts = Object.fromEntries(
      Object.entries(safeRawCollections).map(([collectionName, docs]) => [
        collectionName,
        Array.isArray(docs) ? docs.length : 0,
      ]),
    );
    yield ['rawCollections', safeRawCollections];
    yield ['mongoCollections', safeRawCollections];

    const hasUnembeddedArtifacts =
      localStaticArtifactCount > 0 || customPageFolderArtifactCount > 0;
    if (hasUnembeddedArtifacts) {
      deps.logger.warn(
        `检测到未内嵌到 JSON 备份中的本地文件资产：static=${localStaticArtifactCount}, customPageFolders=${customPageFolderArtifactCount}`,
      );
    }

    const backupInfo: Record<string, any> = {
      version: '4.1.0',
      formatVersion: '4.1.0',
      timestamp: new Date().toISOString(),
      ...(options.instanceId ? { instanceId: options.instanceId } : {}),
      ...(options.snapshotKind ? { snapshotKind: options.snapshotKind } : {}),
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
        'comments',
        'commentLikes',
        'rawCollections',
        'mongoCollections',
      ],
      counts,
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
    };
    yield ['backupInfo', backupInfo];
  };

  return {
    entries: entries(),
    counts,
  };
}

export async function writeFullSiteBackupSnapshot(
  deps: FullSiteBackupSourceDeps,
  targetPath: string,
  options: FullSiteBackupStreamOptions = {},
) {
  const secret = getBackupEncryptionSecret();
  const { entries, counts } = createFullSiteBackupEntryStream(deps, options);
  await writeEncryptedBackupEntries(targetPath, entries, secret);
  return { counts };
}

/** Serializes, encrypts, and streams full-site JSON backups. */
export class BackupExporter {
  constructor(private readonly deps: BackupProviderDeps) {}

  async exportBackup(res: Response) {
    let temporaryDirectory: string | undefined;
    try {
      this.deps.logger.log('开始导出完整站点 JSON...');
      const name = `vanblog-backup-${dayjs().format('YYYY-MM-DD-HHmmss')}.vbe`;
      // Validate the encryption key before touching the temp directory or flushing buffers.
      getBackupEncryptionSecret();
      temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'vanblog-backup-'));
      await chmod(temporaryDirectory, 0o700);
      const temporaryFile = path.join(temporaryDirectory, name);

      const { counts } = await writeFullSiteBackupSnapshot(this.deps, temporaryFile, {
        flushReason: 'backup-export',
      });

      this.deps.logger.log(
        `数据导出完成，共包含 ${Object.keys(counts).length} 种数据类型`,
      );

      res.download(temporaryFile, async (err) => {
        try {
          await rm(temporaryDirectory!, { recursive: true, force: true });
        } catch (cleanupErr: any) {
          this.deps.logger.warn(
            `Failed to remove temporary backup directory ${temporaryDirectory}: ${
              cleanupErr?.message || cleanupErr
            }`,
          );
        }
        if (!err) {
          this.deps.logger.log('备份文件下载成功');
          return;
        }
        this.deps.logger.error('备份文件下载失败', err.stack);
      });
    } catch (error) {
      if (temporaryDirectory) {
        await rm(temporaryDirectory, { recursive: true, force: true }).catch(() => undefined);
      }
      this.deps.logger.error('导出数据时发生错误', error.stack);
      if (!res.headersSent) {
        res.status(500).json({
          statusCode: 500,
          message: '导出失败：' + error.message,
        });
      }
    }
  }
}
