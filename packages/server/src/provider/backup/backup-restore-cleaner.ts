import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, rename, rm } from 'node:fs/promises';
import * as path from 'node:path';
import dayjs from 'dayjs';
import { config } from 'src/config';
import { StoragePath } from 'src/types/setting.dto';
import { getSafeUploadFileName } from 'src/utils/uploadFileName';
import type { BackupProviderDeps } from './backup-deps.types';
import { writeFullSiteBackupSnapshot } from './backup-exporter';
import {
  type PreparedImportPayload,
  validatePreparedImportPayload,
} from './backup-payload.helper';

export interface PreRestoreSnapshotInfo {
  name: string;
  path: string;
  createdAt: string;
}

export interface StagedRestoreEntry {
  sourcePath: string;
  stagedPath: string;
}

export interface RestoreTrashHandle {
  restoreId: string;
  trashRoot: string;
  movedEntries: StagedRestoreEntry[];
  snapshot: PreRestoreSnapshotInfo;
}

export interface PrepareForFullRestoreOptions {
  onSnapshotCreated?: (snapshot: PreRestoreSnapshotInfo) => Promise<void> | void;
}

/** Handles pre-restore cleanup, full site wipe, admin account preservation, and meta restore. */
export class BackupRestoreCleaner {
  constructor(private readonly deps: BackupProviderDeps) {}

  async clearAllData() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    try {
      this.deps.logger.warn('开始清空所有数据...');
      if (this.deps.statsBufferProvider) {
        await this.deps.statsBufferProvider.clearAllBuffers();
      }

      const clearResults = {
        articles: 0,
        drafts: 0,
        moments: 0,
        mindMaps: 0,
        categories: 0,
        tags: 0,
        customPages: 0,
        pipelines: 0,
        navTools: 0,
        navCategories: 0,
        icons: 0,
        staticItems: 0,
        viewer: 0,
        visit: 0,
        tokens: 0,
        documents: 0,
        comments: 0,
        series: 0,
        articleReactions: 0,
      };

      try {
        const articles = await this.deps.articleProvider.findAll();
        const articleCount = articles.length;

        if (typeof this.deps.structuredDataService?.deleteAllArticles === 'function') {
          await this.deps.structuredDataService.deleteAllArticles();
        }

        clearResults.articles = articleCount;
        this.deps.logger.log(`清空文章数据完成: ${clearResults.articles} 条`);

        try {
          await this.deps.tagProvider.syncTagsFromArticles();
          const remainingTags = await this.deps.tagProvider.getAllTags(true);
          clearResults.tags = remainingTags.length;
          this.deps.logger.log(`文章清空后标签同步完成，剩余标签: ${remainingTags.length} 条`);
        } catch (tagError) {
          this.deps.logger.warn('标签同步失败，使用强制删除:', tagError.message);
          await this.deps.tagProvider['tagModel'].deleteMany({});
          clearResults.tags = 0;
        }
      } catch (error) {
        this.deps.logger.error('清空文章数据失败:', error.message);
      }

      try {
        const drafts = await this.deps.draftProvider.getAll();
        const draftCount = drafts.length;

        await this.deps.draftProvider['draftModel'].deleteMany({});

        clearResults.drafts = draftCount;
        this.deps.logger.log(`清空草稿数据完成: ${clearResults.drafts} 条`);
      } catch (error) {
        this.deps.logger.error('清空草稿数据失败:', error.message);
      }

      try {
        const momentsResult = await this.deps.momentProvider.getByOption(
          { page: 1, pageSize: -1 },
          false,
        );
        const momentCount = momentsResult.moments.length;

        await this.deps.momentProvider['momentModel'].deleteMany({});

        clearResults.moments = momentCount;
        this.deps.logger.log(`清空动态数据完成: ${clearResults.moments} 条`);
      } catch (error) {
        this.deps.logger.error('清空动态数据失败:', error.message);
      }

      try {
        clearResults.comments = await this.deps.commentProvider.deleteAllRecords();
        this.deps.logger.log(`Comments cleared: ${clearResults.comments}`);
      } catch (error) {
        this.deps.logger.error(`Failed to clear comments: ${error.message}`);
      }

      try {
        const customPages = await this.deps.customPageProvider.getAll(true);
        await this.purgePersistedFiles(customPages, []);
        for (const page of customPages) {
          await this.deps.customPageProvider.deleteByPath(page.path);
        }
        clearResults.customPages = customPages.length;
        this.deps.logger.log(`清空自定义页面完成: ${clearResults.customPages} 条`);
      } catch (error) {
        this.deps.logger.error('清空自定义页面失败:', error.message);
      }

      try {
        const navTools = await this.deps.navToolProvider.getAllTools();
        for (const tool of navTools) {
          await this.deps.navToolProvider.deleteTool(tool._id);
        }
        clearResults.navTools = navTools.length;
        this.deps.logger.log(`清空导航工具完成: ${clearResults.navTools} 条`);
      } catch (error) {
        this.deps.logger.error('清空导航工具失败:', error.message);
      }

      try {
        const navCategories = await this.deps.navCategoryProvider.getAllCategories();
        for (const category of navCategories) {
          await this.deps.navCategoryProvider.deleteCategory(category._id);
        }
        clearResults.navCategories = navCategories.length;
        this.deps.logger.log(`清空导航分类完成: ${clearResults.navCategories} 条`);
      } catch (error) {
        this.deps.logger.error('清空导航分类失败:', error.message);
      }

      try {
        await this.deps.iconProvider.deleteAllIcons();
        this.deps.logger.log('清空图标数据完成');
      } catch (error) {
        this.deps.logger.error('清空图标数据失败:', error.message);
      }

      try {
        const pipelines = await this.deps.pipelineProvider.getAll();
        for (const pipeline of pipelines) {
          await this.deps.pipelineProvider.deletePipelineById(pipeline.id);
        }
        clearResults.pipelines = pipelines.length;
        this.deps.logger.log(`清空流水线完成: ${clearResults.pipelines} 条`);
      } catch (error) {
        this.deps.logger.error('清空流水线失败:', error.message);
      }

      try {
        const documents = await this.deps.documentProvider.getByOption({ page: 1, pageSize: -1 });

        await this.deps.documentProvider['documentModel'].deleteMany({});

        clearResults.documents = documents.documents.length;
        this.deps.logger.log(`清空私密文档库完成: ${clearResults.documents} 条`);
      } catch (error) {
        this.deps.logger.error('清空私密文档库失败:', error.message);
      }

      try {
        const { total } = await this.deps.mindMapProvider.getByOption({ page: 1, pageSize: 1 });
        await this.deps.mindMapProvider['mindMapModel'].deleteMany({});
        clearResults.mindMaps = total || 0;
        this.deps.logger.log(`清空脑图数据完成: ${clearResults.mindMaps} 条`);
      } catch (error) {
        this.deps.logger.error('清空脑图数据失败:', error.message);
      }

      try {
        clearResults.series =
          typeof this.deps.structuredDataService?.clearAllSeries === 'function'
            ? await this.deps.structuredDataService.clearAllSeries()
            : 0;
        this.deps.logger.log(`Series cleared: ${clearResults.series}`);
      } catch (error) {
        this.deps.logger.error(`Failed to clear series: ${error?.message || error}`);
      }

      try {
        clearResults.articleReactions =
          typeof this.deps.structuredDataService?.clearAllReactions === 'function'
            ? await this.deps.structuredDataService.clearAllReactions()
            : 0;
        this.deps.logger.log(`Article reactions cleared: ${clearResults.articleReactions}`);
      } catch (error) {
        this.deps.logger.error(
          `Failed to clear article reactions: ${error?.message || error}`,
        );
      }

      try {
        const categories = (await this.deps.categoryProvider.getAllCategories(true)) as any[];
        for (const category of categories) {
          try {
            await this.deps.categoryProvider.deleteOne(category.name);
          } catch {
            // Skip categories that still have dangling dependencies during teardown.
          }
        }
        clearResults.categories = categories.length;
        this.deps.logger.log(`清空分类数据完成: ${clearResults.categories} 条`);
      } catch (error) {
        this.deps.logger.error('清空分类数据失败:', error.message);
      }

      try {
        const viewers = await this.deps.viewerProvider.getAll();
        if (typeof this.deps.structuredDataService?.deleteAllViewers === 'function') {
          await this.deps.structuredDataService.deleteAllViewers();
        }
        clearResults.viewer = viewers?.length || 0;
        this.deps.logger.log(`清空访客数据完成: ${clearResults.viewer} 条`);
      } catch (error) {
        this.deps.logger.error('清空访客数据失败:', error.message);
      }

      try {
        const visits = await this.deps.visitProvider.getAll();
        if (typeof this.deps.structuredDataService?.deleteAllVisits === 'function') {
          await this.deps.structuredDataService.deleteAllVisits();
        }
        clearResults.visit = visits?.length || 0;
        this.deps.logger.log(`清空访问数据完成: ${clearResults.visit} 条`);
      } catch (error) {
        this.deps.logger.error('清空访问数据失败:', error.message);
      }

      try {
        const staticItems = await this.deps.staticProvider.exportAll();
        await this.purgePersistedFiles([], staticItems);
        await this.deps.staticProvider['staticModel'].deleteMany({});
        await this.deps.structuredDataService.deleteAllStatics();
        clearResults.staticItems = staticItems?.length || 0;
        this.deps.logger.log(`清空静态文件记录完成: ${clearResults.staticItems} 条`);
      } catch (error) {
        this.deps.logger.error('清空静态文件记录失败:', error.message);
      }

      try {
        await this.deps.tokenProvider.disableAll();
        this.deps.logger.log('禁用所有 Token 完成');
      } catch (error) {
        this.deps.logger.error('禁用所有 Token 失败:', error.message);
      }

      try {
        await this.deps.metaProvider['metaModel'].deleteMany({});
        this.deps.logger.log('清空网站元数据完成');

        await this.deps.userProvider['userModel'].deleteMany({});
        await this.deps.structuredDataService.deleteUsersExcept([]);
        this.deps.logger.log('清空用户数据完成');

        await this.deps.settingProvider['settingModel'].deleteMany({});
        await this.deps.structuredDataService.deleteAllSettings();
        this.deps.logger.log('清空网站设置完成，网站已重置为未初始化状态');
      } catch (error) {
        this.deps.logger.error('清空网站数据失败:', error.message);
      }

      try {
        await this.deps.isrProvider.activeAll();
        if (typeof (this.deps.isrProvider as any).activeSeries === 'function') {
          await (this.deps.isrProvider as any).activeSeries([], [], 'clear-all');
        }
        this.deps.logger.log('触发全量渲染完成');
      } catch (error) {
        this.deps.logger.error('触发全量渲染失败:', error.message);
      }

      this.deps.logger.warn('所有数据清空完成！', clearResults);
      await this.deps.refreshStructuredData('clear-all');
      if (this.deps.searchIndexProvider) {
        void this.deps.searchIndexProvider
          .rebuildAll({ backfillEmbeddings: false, forceRestart: true })
          .catch((error: any) => {
            this.deps.logger.warn(
              `Search index reset after clearAllData failed: ${error?.message || error}`,
            );
          });
      }

      return {
        statusCode: 200,
        data: '数据清空成功！',
        clearResults,
      };
    } catch (error) {
      this.deps.logger.error('清空数据时发生错误', error.stack);
      return {
        statusCode: 500,
        message: '清空失败：' + error.message,
      };
    }
  }

  private async purgePersistedFiles(customPages: any[], staticItems: any[]) {
    for (const page of customPages || []) {
      if (page?.type === 'folder' && page?.path) {
        await this.deps.staticProvider.deleteCustomPage(page.path);
      }
    }

    for (const item of staticItems || []) {
      if (item?.sign) {
        await this.deps.staticProvider.deleteOneBySign(item.sign);
      }
    }
  }

  private resolveInsideRoot(root: string, segment: string) {
    const cleaned = String(segment || '').replace(/^\/+/, '');
    const resolved = path.resolve(root, cleaned);
    if (resolved === root || !resolved.startsWith(`${root}${path.sep}`)) {
      throw new Error(`Unsafe restore path outside root: ${segment}`);
    }
    return resolved;
  }

  private async createPreRestoreSnapshot(): Promise<PreRestoreSnapshotInfo> {
    const backupDir = path.join(config.log, 'backups');
    await mkdir(backupDir, { recursive: true, mode: 0o700 });
    await chmod(backupDir, 0o700);
    const createdAt = new Date().toISOString();
    const name = `pre-restore-${dayjs().format('YYYY-MM-DD-HHmmss-SSS')}-${randomBytes(4).toString('hex')}.vbe`;
    const snapshotPath = path.join(backupDir, name);
    await writeFullSiteBackupSnapshot(this.deps, snapshotPath, {
      flushReason: 'pre-restore-snapshot',
      snapshotKind: 'pre-restore',
    });
    return {
      name,
      path: snapshotPath,
      createdAt,
    };
  }

  private async stagePersistedFiles(
    customPages: any[],
    staticItems: any[],
    restoreId: string,
  ): Promise<{ trashRoot: string; movedEntries: StagedRestoreEntry[] }> {
    const staticRoot = path.resolve(config.staticPath);
    // Keep staging inside staticPath as a dotdir so rename stays atomic on one volume and stays unserved.
    const trashRoot = path.join(staticRoot, `.restore-trash-${restoreId}`);
    const movedEntries: StagedRestoreEntry[] = [];
    const customPageRoot = path.resolve(staticRoot, StoragePath.customPage);

    try {
      for (const page of customPages || []) {
        if (page?.type !== 'folder' || !page?.path) {
          continue;
        }
        const sourcePath = this.resolveInsideRoot(customPageRoot, page.path);
        const relPath = path.relative(customPageRoot, sourcePath);
        try {
          await lstat(sourcePath);
        } catch (error: any) {
          if (error?.code === 'ENOENT') {
            continue;
          }
          throw error;
        }
        const stagedPath = path.join(trashRoot, StoragePath.customPage, relPath);
        await mkdir(path.dirname(stagedPath), { recursive: true, mode: 0o700 });
        await rename(sourcePath, stagedPath);
        movedEntries.push({ sourcePath, stagedPath });
      }

      for (const item of staticItems || []) {
        if (item?.storageType !== 'local' || !item?.name) {
          continue;
        }
        const storageSubDir = StoragePath[item.staticType] || StoragePath.img;
        const safeFileName = getSafeUploadFileName(item.name);
        const subDirRoot = path.resolve(staticRoot, storageSubDir);
        const sourcePath = this.resolveInsideRoot(subDirRoot, safeFileName);
        try {
          await lstat(sourcePath);
        } catch (error: any) {
          if (error?.code === 'ENOENT') {
            continue;
          }
          throw error;
        }
        const stagedPath = path.join(trashRoot, storageSubDir, safeFileName);
        await mkdir(path.dirname(stagedPath), { recursive: true, mode: 0o700 });
        await rename(sourcePath, stagedPath);
        movedEntries.push({ sourcePath, stagedPath });
      }

      return { trashRoot, movedEntries };
    } catch (error) {
      await this.restoreMovedEntries(movedEntries, trashRoot);
      throw error;
    }
  }

  private async restoreMovedEntries(
    movedEntries: StagedRestoreEntry[],
    trashRoot: string,
  ): Promise<void> {
    let allRestored = true;
    for (let index = movedEntries.length - 1; index >= 0; index -= 1) {
      const entry = movedEntries[index];
      try {
        await mkdir(path.dirname(entry.sourcePath), { recursive: true });
        await rename(entry.stagedPath, entry.sourcePath);
      } catch (error: any) {
        if (error?.code === 'ENOENT') {
          continue;
        }
        allRestored = false;
        this.deps.logger.error(
          `Failed to roll back staged file ${entry.stagedPath} to ${entry.sourcePath}: ${
            error?.message || error
          }`,
        );
      }
    }
    if (allRestored) {
      await rm(trashRoot, { recursive: true, force: true }).catch((error: any) => {
        this.deps.logger.warn(
          `Failed to remove empty restore staging directory ${trashRoot}: ${
            error?.message || error
          }`,
        );
      });
    }
  }

  async rollbackStagedFiles(handle: RestoreTrashHandle | null | undefined): Promise<void> {
    if (!handle) {
      return;
    }
    await this.restoreMovedEntries(handle.movedEntries, handle.trashRoot);
  }

  async commitStagedFiles(handle: RestoreTrashHandle | null | undefined): Promise<void> {
    if (!handle) {
      return;
    }
    try {
      await rm(handle.trashRoot, { recursive: true, force: true });
    } catch (error: any) {
      this.deps.logger.warn(
        `Failed to delete restore staging directory ${handle.trashRoot}: ${
          error?.message || error
        }`,
      );
    }
  }

  async canRestoreProtectedData() {
    const [
      articles,
      drafts,
      categories,
      customPages,
      moments,
      navTools,
      navCategories,
      documents,
      mindMaps,
      comments,
      seriesCount,
      reactionCount,
    ] = await Promise.all([
      this.deps.articleProvider.getTotalNum(true),
      this.deps.draftProvider.getAll().then((items) => items.length),
      this.deps.categoryProvider.getAllCategories(),
      this.deps.customPageProvider.getAll(),
      this.deps.momentProvider
        .getByOption({ page: 1, pageSize: 1 }, false)
        .then((result) => result.total),
      this.deps.navToolProvider.getAllTools(),
      this.deps.navCategoryProvider.getAllCategories(),
      this.deps.documentProvider.getByOption({ page: 1, pageSize: 1 }).then((result) => result.total),
      this.deps.mindMapProvider.getByOption({ page: 1, pageSize: 1 }).then((result) => result.total),
      this.deps.commentProvider.countAll(),
      typeof this.deps.structuredDataService?.countAllSeries === 'function'
        ? this.deps.structuredDataService.countAllSeries()
        : Promise.resolve(0),
      typeof this.deps.structuredDataService?.countAllReactions === 'function'
        ? this.deps.structuredDataService.countAllReactions()
        : Promise.resolve(0),
    ]);

    return (
      (articles || 0) === 0 &&
      (drafts || 0) === 0 &&
      (categories?.length || 0) === 0 &&
      (customPages?.length || 0) === 0 &&
      (moments || 0) === 0 &&
      (navTools?.length || 0) === 0 &&
      (navCategories?.length || 0) === 0 &&
      (documents || 0) === 0 &&
      (mindMaps || 0) === 0 &&
      (comments || 0) === 0 &&
      (seriesCount || 0) === 0 &&
      (reactionCount || 0) === 0
    );
  }

  async prepareForFullRestore(
    currentAdmin?: any,
    prepared?: PreparedImportPayload,
    options?: PrepareForFullRestoreOptions,
  ): Promise<RestoreTrashHandle> {
    if (prepared !== undefined) {
      // Re-validate before taking a snapshot or mutating files and database records.
      validatePreparedImportPayload(prepared);
    }
    const snapshot = await this.createPreRestoreSnapshot();
    if (options?.onSnapshotCreated) {
      await options.onSnapshotCreated(snapshot);
    }
    if (this.deps.statsBufferProvider) {
      await this.deps.statsBufferProvider.clearAllBuffers();
    }
    const keepAdminId = currentAdmin?.id;
    const [customPages, staticItems] = await Promise.all([
      this.deps.customPageProvider.getAll(true),
      this.deps.staticProvider.exportAll(),
    ]);

    const restoreId = randomUUID();
    const { trashRoot, movedEntries } = await this.stagePersistedFiles(
      customPages,
      staticItems,
      restoreId,
    );
    const handle: RestoreTrashHandle = {
      restoreId,
      trashRoot,
      movedEntries,
      snapshot,
    };

    try {
      await Promise.all([
        this.deps.draftProvider['draftModel']?.deleteMany?.({}),
        this.deps.momentProvider['momentModel']?.deleteMany?.({}),
        this.deps.categoryProvider['categoryModal']?.deleteMany?.({}),
        this.deps.tagProvider['tagModel']?.deleteMany?.({}),
        this.deps.customPageProvider['customPageModal']?.deleteMany?.({}),
        this.deps.pipelineProvider['pipelineModel']?.deleteMany?.({}),
        this.deps.navToolProvider['navToolModel']?.deleteMany?.({}),
        this.deps.navCategoryProvider['navCategoryModel']?.deleteMany?.({}),
        this.deps.iconProvider['iconModel']?.deleteMany?.({}),
        this.deps.staticProvider['staticModel']?.deleteMany?.({}),
        this.deps.tokenProvider['tokenModel']?.deleteMany?.({}),
        this.deps.documentProvider['documentModel']?.deleteMany?.({}),
        this.deps.mindMapProvider['mindMapModel']?.deleteMany?.({}),
        this.deps.commentProvider.deleteAllRecords(),
        this.deps.settingProvider['settingModel']?.deleteMany?.({}),
        this.deps.metaProvider['metaModel']?.deleteMany?.({}),
        keepAdminId === undefined
          ? this.deps.userProvider['userModel']?.deleteMany?.({})
          : this.deps.userProvider['userModel']?.deleteMany?.({ id: { $ne: keepAdminId } }),
      ]);

      await this.deps.structuredDataService.clearStructuredDataForRestore(
        keepAdminId === undefined ? [] : [Number(keepAdminId)],
      );
      return handle;
    } catch (error) {
      await this.rollbackStagedFiles(handle);
      throw error;
    }
  }

  buildUsersForRestore(users: any[], currentAdmin?: any) {
    const normalizedUsers = Array.isArray(users)
      ? users
          .filter((item) => item?.name)
          .map((item) => {
            const { _id, __v, ...rest } = item;
            return rest;
          })
      : [];

    if (!currentAdmin?.name || !currentAdmin?.password || !currentAdmin?.salt) {
      return normalizedUsers;
    }

    const { _id, __v, ...currentAdminPayload } = currentAdmin?.toObject
      ? currentAdmin.toObject()
      : currentAdmin;

    let adminMerged = false;
    const mergedUsers = normalizedUsers.map((item) => {
      const isAdminRecord =
        item?.id === currentAdminPayload.id || item?.id === 0 || item?.type === 'admin';

      if (!isAdminRecord || adminMerged) {
        return item;
      }

      adminMerged = true;
      return {
        ...item,
        id: currentAdminPayload.id ?? item.id ?? 0,
        type: currentAdminPayload.type || item.type || 'admin',
        name: currentAdminPayload.name,
        password: currentAdminPayload.password,
        salt: currentAdminPayload.salt,
      };
    });

    if (!adminMerged) {
      mergedUsers.unshift({
        ...currentAdminPayload,
        id: currentAdminPayload.id ?? 0,
        type: currentAdminPayload.type || 'admin',
      });
    }

    return mergedUsers;
  }

  async restoreMeta(meta: any) {
    const payload = { ...meta };
    delete payload._id;
    delete payload.__v;
    await this.deps.metaProvider['metaModel'].updateOne({}, payload, { upsert: true });
    await this.deps.structuredDataService.upsertMeta(payload);
  }
}
