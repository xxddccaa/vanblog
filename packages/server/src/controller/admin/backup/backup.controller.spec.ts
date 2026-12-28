import * as fs from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { config } from 'src/config';
import { ADMIN_UPLOAD_LIMITS } from 'src/utils/uploadLimits';
import { BackupController } from './backup.controller';
import { BackupProvider } from 'src/provider/backup/backup.provider';
import * as backupCrypto from 'src/utils/backupCrypto';

const { parseBackupBuffer } = backupCrypto;

describe('BackupController import mode', () => {
  const previousBackupKey = process.env.VANBLOG_BACKUP_ENCRYPTION_KEY;
  const originalLogPath = config.log;
  const originalStaticPath = config.staticPath;
  let tempRoot: string;

  beforeAll(() => {
    process.env.VANBLOG_BACKUP_ENCRYPTION_KEY = 'backup-controller-test-key-32-bytes';
  });

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(tmpdir(), 'vanblog-backup-ctrl-spec-'));
    config.log = path.join(tempRoot, 'log');
    config.staticPath = path.join(tempRoot, 'static');
    fs.mkdirSync(config.staticPath, { recursive: true });
  });

  afterEach(() => {
    config.log = originalLogPath;
    config.staticPath = originalStaticPath;
    fs.rmSync(tempRoot, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  afterAll(() => {
    if (previousBackupKey === undefined) {
      delete process.env.VANBLOG_BACKUP_ENCRYPTION_KEY;
    } else {
      process.env.VANBLOG_BACKUP_ENCRYPTION_KEY = previousBackupKey;
    }
  });

  const createController = (overrides: Record<string, any> = {}) => {
    const articleModel = Object.assign(
      jest.fn(() => ({
        save: jest.fn().mockResolvedValue(undefined),
      })),
      {
        deleteMany: jest.fn().mockResolvedValue(undefined),
        findOne: jest.fn().mockResolvedValue(null),
      },
    );
    const momentModel = Object.assign(
      jest.fn(() => ({
        save: jest.fn().mockResolvedValue(undefined),
      })),
      {
        deleteMany: jest.fn().mockResolvedValue(undefined),
        findOne: jest.fn().mockResolvedValue(null),
      },
    );
    const documentModel = Object.assign(
      jest.fn(() => ({
        save: jest.fn().mockResolvedValue(undefined),
      })),
      {
        deleteMany: jest.fn().mockResolvedValue(undefined),
        findOne: jest.fn().mockResolvedValue(null),
        updateOne: jest.fn().mockResolvedValue(undefined),
      },
    );

    const articleProvider = {
      getTotalNum: jest.fn().mockResolvedValue(0),
      getAll: jest.fn().mockResolvedValue([]),
      articleModel,
      getNewId: jest.fn().mockResolvedValue(1),
      findOneByTitle: jest.fn().mockResolvedValue(null),
      updateById: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockResolvedValue(undefined),
      ...overrides.articleProvider,
    };
    const categoryProvider = {
      getAllCategories: jest.fn().mockResolvedValue([]),
      addOne: jest.fn().mockResolvedValue(undefined),
      updateCategoryByName: jest.fn().mockResolvedValue(undefined),
      categoryModal: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.categoryProvider,
    };
    const tagProvider = {
      getAllTagRecords: jest.fn().mockResolvedValue([]),
      syncTagsFromArticles: jest.fn().mockResolvedValue(undefined),
      invalidateCache: jest.fn().mockResolvedValue(undefined),
      tagModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.tagProvider,
    };
    const metaProvider = {
      getAll: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue(undefined),
      updateTotalWords: jest.fn().mockResolvedValue(undefined),
      metaModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
        updateOne: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.metaProvider,
    };
    const draftProvider = {
      getAll: jest.fn().mockResolvedValue([]),
      draftModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.draftProvider,
    };
    const userProvider = {
      getUser: jest.fn().mockResolvedValue({
        id: 0,
        name: 'admin',
        password: 'current-hash',
        salt: 'current-salt',
        type: 'admin',
      }),
      getAllUsers: jest.fn().mockResolvedValue([{ id: 0, name: 'admin' }]),
      importUsers: jest.fn().mockResolvedValue(undefined),
      userModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.userProvider,
    };
    const viewerProvider = {
      getAll: jest.fn().mockResolvedValue([]),
      import: jest.fn().mockResolvedValue(undefined),
      viewerModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.viewerProvider,
    };
    const visitProvider = {
      getAll: jest.fn().mockResolvedValue([]),
      import: jest.fn().mockResolvedValue(undefined),
      visitModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.visitProvider,
    };
    const settingProvider = {
      getStaticSetting: jest.fn().mockResolvedValue({}),
      exportAllSettings: jest.fn().mockResolvedValue([]),
      getLayoutSetting: jest.fn().mockResolvedValue(null),
      importAllSettings: jest.fn().mockResolvedValue(undefined),
      importSetting: jest.fn().mockResolvedValue(undefined),
      updateLayoutSetting: jest.fn().mockResolvedValue(undefined),
      settingModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.settingProvider,
    };
    const staticProvider = {
      exportAll: jest.fn().mockResolvedValue([]),
      importItems: jest.fn().mockResolvedValue(undefined),
      deleteCustomPage: jest.fn().mockResolvedValue(undefined),
      deleteOneBySign: jest.fn().mockResolvedValue(undefined),
      staticModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.staticProvider,
    };
    const momentProvider = {
      getByOption: jest.fn().mockResolvedValue({ total: 0, moments: [] }),
      momentModel,
      getNewId: jest.fn().mockResolvedValue(1),
      ...overrides.momentProvider,
    };
    const customPageProvider = {
      getAll: jest.fn().mockResolvedValue([]),
      getCustomPageByPath: jest.fn().mockResolvedValue(null),
      createCustomPage: jest.fn().mockResolvedValue(undefined),
      updateCustomPage: jest.fn().mockResolvedValue(undefined),
      deleteByPath: jest.fn().mockResolvedValue(undefined),
      customPageModal: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.customPageProvider,
    };
    const pipelineProvider = {
      getAll: jest.fn().mockResolvedValue([]),
      getPipelineById: jest.fn().mockResolvedValue(null),
      createPipeline: jest.fn().mockResolvedValue(undefined),
      updatePipelineById: jest.fn().mockResolvedValue(undefined),
      pipelineModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.pipelineProvider,
    };
    const tokenProvider = {
      getAllTokens: jest.fn().mockResolvedValue([]),
      importTokens: jest.fn().mockResolvedValue(undefined),
      tokenModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.tokenProvider,
    };
    const navToolProvider = {
      getAllTools: jest.fn().mockResolvedValue([]),
      createTool: jest.fn().mockResolvedValue(undefined),
      updateTool: jest.fn().mockResolvedValue(undefined),
      navToolModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.navToolProvider,
    };
    const navCategoryProvider = {
      getAllCategories: jest.fn().mockResolvedValue([]),
      createCategory: jest.fn().mockResolvedValue(undefined),
      updateCategory: jest.fn().mockResolvedValue(undefined),
      navCategoryModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.navCategoryProvider,
    };
    const iconProvider = {
      getAllIcons: jest.fn().mockResolvedValue([]),
      getIconByName: jest.fn().mockResolvedValue(null),
      createIcon: jest.fn().mockResolvedValue(undefined),
      updateIcon: jest.fn().mockResolvedValue(undefined),
      iconModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.iconProvider,
    };
    const isrProvider = {
      activeAll: jest.fn(),
      activeUrl: jest.fn(),
      activePath: jest.fn(),
      ...overrides.isrProvider,
    };
    const aiTaggingProvider = {
      getConfig: jest.fn().mockResolvedValue(null),
      updateConfig: jest.fn().mockResolvedValue(undefined),
      ...overrides.aiTaggingProvider,
    };
    const documentProvider = {
      getByOption: jest.fn().mockResolvedValue({ total: 0, documents: [] }),
      documentModel,
      ...overrides.documentProvider,
    };
    const mindMapProvider = {
      getByOption: jest.fn().mockResolvedValue({ total: 0, mindMaps: [] }),
      getAllForBackup: jest.fn().mockResolvedValue([]),
      importMindMaps: jest.fn().mockResolvedValue(undefined),
      mindMapModel: {
        deleteMany: jest.fn().mockResolvedValue(undefined),
      },
      ...overrides.mindMapProvider,
    };
    const mongoBackupProvider = {
      exportAllCollections: jest.fn().mockResolvedValue({}),
      ...overrides.mongoBackupProvider,
    };
    const structuredDataService = {
      refreshAllFromRecordStore: jest.fn().mockResolvedValue(undefined),
      refreshCollectionsFromRecordStore: jest.fn().mockResolvedValue(undefined),
      clearStructuredDataForRestore: jest.fn().mockResolvedValue(undefined),
      deleteAllArticles: jest.fn().mockResolvedValue(undefined),
      deleteAllViewers: jest.fn().mockResolvedValue(undefined),
      deleteAllVisits: jest.fn().mockResolvedValue(undefined),
      deleteAllSettings: jest.fn().mockResolvedValue(undefined),
      deleteAllStatics: jest.fn().mockResolvedValue(undefined),
      deleteUsersExcept: jest.fn().mockResolvedValue(undefined),
      clearAllSeries: jest.fn().mockResolvedValue(0),
      countAllSeries: jest.fn().mockResolvedValue(0),
      restoreSeriesForBackup: jest.fn().mockResolvedValue({ seriesCount: 0, itemCount: 0, skippedItems: 0 }),
      exportAllCommentsForBackup: jest.fn().mockResolvedValue({ comments: [], commentLikes: [] }),
      upsertArticle: jest.fn().mockResolvedValue(undefined),
      rebuildArticleTagAggregates: jest.fn().mockResolvedValue(undefined),
      upsertMeta: jest.fn().mockResolvedValue(undefined),
      upsertDraft: jest.fn().mockResolvedValue(undefined),
      upsertMoment: jest.fn().mockResolvedValue(undefined),
      upsertDocument: jest.fn().mockResolvedValue(undefined),
      ...overrides.structuredDataService,
    };
    const commentProvider = {
      countAll: jest.fn().mockResolvedValue(0),
      deleteAllRecords: jest.fn().mockResolvedValue(0),
      importRecords: jest.fn().mockResolvedValue({ comments: 0, likes: 0, skipped: 0 }),
      ...overrides.commentProvider,
    };
    const backupImportJobProvider = {
      createJob: jest.fn().mockResolvedValue({
        created: true,
        job: { id: 'job-1' },
      }),
      updateJobPlan: jest.fn().mockResolvedValue(undefined),
      updateJobSummary: jest.fn().mockResolvedValue(undefined),
      discardJob: jest.fn().mockResolvedValue(undefined),
      getJob: jest.fn().mockResolvedValue(null),
      getActiveJob: jest.fn().mockResolvedValue(null),
      markRunning: jest.fn().mockResolvedValue(undefined),
      startStage: jest.fn().mockResolvedValue(undefined),
      advanceStage: jest.fn().mockResolvedValue(undefined),
      completeStage: jest.fn().mockResolvedValue(undefined),
      skipStage: jest.fn().mockResolvedValue(undefined),
      completeJob: jest.fn().mockResolvedValue(undefined),
      failJob: jest.fn().mockResolvedValue(undefined),
      ...overrides.backupImportJobProvider,
    };

    const backupProvider = new BackupProvider(
      articleProvider as any,
      categoryProvider as any,
      tagProvider as any,
      metaProvider as any,
      draftProvider as any,
      userProvider as any,
      viewerProvider as any,
      visitProvider as any,
      settingProvider as any,
      staticProvider as any,
      momentProvider as any,
      customPageProvider as any,
      pipelineProvider as any,
      tokenProvider as any,
      navToolProvider as any,
      navCategoryProvider as any,
      iconProvider as any,
      isrProvider as any,
      aiTaggingProvider as any,
      documentProvider as any,
      mindMapProvider as any,
      mongoBackupProvider as any,
      structuredDataService as any,
      backupImportJobProvider as any,
      commentProvider as any,
    );
    const controller = new BackupController(backupProvider);

    return {
      controller,
      articleProvider,
      categoryProvider,
      tagProvider,
      metaProvider,
      draftProvider,
      userProvider,
      viewerProvider,
      visitProvider,
      settingProvider,
      staticProvider,
      momentProvider,
      customPageProvider,
      tokenProvider,
      navToolProvider,
      navCategoryProvider,
      isrProvider,
      aiTaggingProvider,
      documentProvider,
      mindMapProvider,
      mongoBackupProvider,
      structuredDataService,
      backupImportJobProvider,
      commentProvider,
    };
  };

  it('exports full-site backup data from structured tables and excludes retired collections from rawCollections', async () => {
    let downloadCallback: (() => void) | undefined;
    const download = jest.fn((name, cb) => {
      downloadCallback = cb;
    });
    const {
      controller,
      categoryProvider,
      tagProvider,
      tokenProvider,
      mongoBackupProvider,
      structuredDataService,
    } = createController({
      articleProvider: {
        getAll: jest.fn().mockResolvedValue([{ id: 1, title: 'structured-post' }]),
      },
      viewerProvider: {
        getAll: jest.fn().mockResolvedValue([{ date: '2026-12-25', viewer: 10, visited: 5 }]),
      },
      visitProvider: {
        getAll: jest
          .fn()
          .mockResolvedValue([{ date: '2026-12-25', pathname: '/post/1', viewer: 10, visited: 5 }]),
      },
      structuredDataService: {
        exportAllCommentsForBackup: jest.fn().mockResolvedValue({
          comments: [{ id: 7, targetType: 'post', targetId: '1', content: 'structured comment', status: 'approved' }],
          commentLikes: [{ commentId: 7, actorHash: 'a'.repeat(64) }],
        }),
      },
      categoryProvider: {
        getAllCategories: jest.fn().mockResolvedValue([{ id: 1, name: 'Tech' }]),
      },
      customPageProvider: {
        getAll: jest.fn().mockResolvedValue([{ path: '/landing', type: 'folder' }]),
      },
      tagProvider: {
        getAllTagRecords: jest.fn().mockResolvedValue([{ name: 'cloudflare', articleCount: 3 }]),
      },
      staticProvider: {
        exportAll: jest
          .fn()
          .mockResolvedValue([{ sign: 'img-1', storageType: 'local', staticType: 'img' }]),
      },
      tokenProvider: {
        getAllTokens: jest.fn().mockResolvedValue([
          { token: 'api-token', userId: 666666 },
          { token: 'login-token', userId: 0 },
        ]),
      },
      mongoBackupProvider: {
        exportAllCollections: jest.fn().mockResolvedValue({
          articles: [{ id: 999, title: 'stale-raw-post' }],
          comments: [{ id: 999, content: 'stale-raw-comment' }],
          comment_likes: [{ commentId: 999 }],
          visits: [{ pathname: '/stale' }],
          viewers: [{ date: '1999-01-01' }],
          settings: [{ type: 'site', value: {} }],
          tokens: [{ token: 'login-token', userId: 0 }],
        }),
      },
    });

    await controller.getAll({ download } as any);

    const exportedPath = download.mock.calls[0][0] as string;
    const encryptedBackup = fs.readFileSync(exportedPath);
    expect(encryptedBackup.toString('utf8')).not.toContain('api-token');
    const exportedJson = await parseBackupBuffer(encryptedBackup);

    expect(categoryProvider.getAllCategories).toHaveBeenCalledWith(true);
    expect(tagProvider.getAllTagRecords).toHaveBeenCalled();
    expect(tokenProvider.getAllTokens).toHaveBeenCalled();
    expect(mongoBackupProvider.exportAllCollections).toHaveBeenCalled();
    expect(structuredDataService.exportAllCommentsForBackup).toHaveBeenCalledTimes(1);
    expect(exportedJson.articles).toEqual([{ id: 1, title: 'structured-post' }]);
    expect(exportedJson.viewer).toEqual([{ date: '2026-12-25', viewer: 10, visited: 5 }]);
    expect(exportedJson.visit).toEqual([
      { date: '2026-12-25', pathname: '/post/1', viewer: 10, visited: 5 },
    ]);
    expect(exportedJson.comments).toEqual([
      { id: 7, targetType: 'post', targetId: '1', content: 'structured comment', status: 'approved' },
    ]);
    expect(exportedJson.commentLikes).toEqual([{ commentId: 7, actorHash: 'a'.repeat(64) }]);
    expect(exportedJson.tokens).toEqual([]);
    expect(exportedJson.rawCollections).toEqual({
      settings: [{ type: 'site', value: {} }],
      tokens: [],
    });
    expect(exportedJson.mongoCollections).toEqual(exportedJson.rawCollections);
    expect(exportedJson.backupInfo.counts.articles).toBe(1);
    expect(exportedJson.backupInfo.counts.comments).toBe(1);
    expect(exportedJson.backupInfo.counts.commentLikes).toBe(1);
    expect(exportedJson.backupInfo.rawCollectionCounts).toEqual({
      settings: 1,
      tokens: 0,
    });
    expect(exportedJson.backupInfo.mongoCollectionCounts).toEqual(
      exportedJson.backupInfo.rawCollectionCounts,
    );
    expect(exportedJson.backupInfo.credentialWarnings).toEqual({
      tokensExcluded: true,
      encrypted: true,
      message:
        '备份已使用 AES-256-GCM 加密；登录会话 Token 和 API Token 仍不会导出，恢复后需重新登录并重新创建 API Token。',
    });
    expect(exportedJson.backupInfo.artifactWarnings).toEqual({
      embedded: false,
      localStaticFiles: 1,
      customPageFolders: 1,
      message:
        '当前 JSON 备份不会内嵌本地静态文件和 folder 型自定义页面的实际文件内容；恢复时只会导入数据库记录。',
    });
    expect(download).toHaveBeenCalledWith(
      expect.stringMatching(/\/vanblog-backup-\d{4}-\d{2}-\d{2}-\d{6}\.vbe$/),
      expect.any(Function),
    );
    await downloadCallback?.();
    expect(fs.existsSync(exportedPath)).toBe(false);
  });

  it('removes the private export directory when backup creation fails', async () => {
    const listTemporaryBackups = () =>
      fs
        .readdirSync(tmpdir())
        .filter((name) => name.startsWith('vanblog-backup-'))
        .sort();
    const before = listTemporaryBackups();
    const currentBackupKey = process.env.VANBLOG_BACKUP_ENCRYPTION_KEY;
    const previousWalineToken = process.env.WALINE_JWT_TOKEN;
    const previousGlobalSecret = (global as any).jwtSecret;
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });

    try {
      delete process.env.VANBLOG_BACKUP_ENCRYPTION_KEY;
      delete process.env.WALINE_JWT_TOKEN;
      delete (global as any).jwtSecret;
      const { controller } = createController();
      await controller.getAll({ status } as any);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('备份加密密钥'),
        }),
      );
      expect(listTemporaryBackups()).toEqual(before);
    } finally {
      if (currentBackupKey === undefined) delete process.env.VANBLOG_BACKUP_ENCRYPTION_KEY;
      else process.env.VANBLOG_BACKUP_ENCRYPTION_KEY = currentBackupKey;
      if (previousWalineToken === undefined) delete process.env.WALINE_JWT_TOKEN;
      else process.env.WALINE_JWT_TOKEN = previousWalineToken;
      if (previousGlobalSecret === undefined) delete (global as any).jwtSecret;
      else (global as any).jwtSecret = previousGlobalSecret;
    }
  });

  it('restores users and site info when importing into a fresh instance', async () => {
    const { controller, userProvider, metaProvider, settingProvider, structuredDataService } =
      createController();

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
          users: [{ id: 0, name: 'admin', password: 'hash', salt: 'salt' }],
          meta: { siteInfo: { siteName: 'Migrated Blog' }, links: [] },
          settings: [{ type: 'menu', value: { data: [] } }],
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(200);
    expect(userProvider.importUsers).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 0,
        name: 'admin',
        password: 'current-hash',
        salt: 'current-salt',
      }),
    ]);
    expect(metaProvider.metaModel.updateOne).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ siteInfo: { siteName: 'Migrated Blog' } }),
      { upsert: true },
    );
    expect(settingProvider.importAllSettings).toHaveBeenCalledWith(
      [{ type: 'menu', value: { data: [] } }],
      true,
    );
    expect(structuredDataService.refreshAllFromRecordStore).toHaveBeenCalledWith('backup-import');
    expect(structuredDataService.refreshCollectionsFromRecordStore).not.toHaveBeenCalled();
  });

  it('keeps only the current login credentials when importing into a non-empty instance', async () => {
    const {
      controller,
      userProvider,
      metaProvider,
      settingProvider,
      articleProvider,
      structuredDataService,
      tokenProvider,
      customPageProvider,
      staticProvider,
    } = createController({
      articleProvider: {
        getTotalNum: jest.fn().mockResolvedValue(1),
      },
      customPageProvider: {
        getAll: jest.fn().mockResolvedValue([{ path: '/landing', type: 'folder' }]),
      },
      staticProvider: {
        exportAll: jest.fn().mockResolvedValue([{ sign: 'img-1' }]),
      },
    });

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
          users: [{ id: 0, name: 'admin', password: 'hash', salt: 'salt' }],
          tokens: [{ token: 'stale-admin-token', userId: 0 }],
          meta: {
            siteInfo: { siteName: 'Should Keep Current Site' },
            links: [{ name: 'demo', url: 'https://example.com' }],
          },
          settings: [{ type: 'menu', value: { data: [] } }],
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(200);
    expect(articleProvider.articleModel.deleteMany).not.toHaveBeenCalled();
    expect(staticProvider.deleteCustomPage).not.toHaveBeenCalled();
    expect(staticProvider.deleteOneBySign).not.toHaveBeenCalled();
    expect(userProvider.userModel.deleteMany).toHaveBeenCalledWith({ id: { $ne: 0 } });
    expect(structuredDataService.clearStructuredDataForRestore).toHaveBeenCalledWith([0]);
    expect(userProvider.importUsers).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 0,
        name: 'admin',
        password: 'current-hash',
        salt: 'current-salt',
      }),
    ]);
    expect(metaProvider.metaModel.updateOne).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        siteInfo: { siteName: 'Should Keep Current Site' },
        links: [{ name: 'demo', url: 'https://example.com' }],
      }),
      { upsert: true },
    );
    expect(settingProvider.importAllSettings).toHaveBeenCalledWith(
      [{ type: 'menu', value: { data: [] } }],
      true,
    );
    expect(tokenProvider.importTokens).not.toHaveBeenCalled();
    expect(structuredDataService.refreshAllFromRecordStore).toHaveBeenCalledWith('backup-import');
    expect(structuredDataService.refreshCollectionsFromRecordStore).not.toHaveBeenCalled();
  });

  it('preserves imported admin profile fields while keeping the current login credentials', async () => {
    const { controller, userProvider } = createController({
      articleProvider: {
        getTotalNum: jest.fn().mockResolvedValue(1),
      },
      userProvider: {
        getUser: jest.fn().mockResolvedValue({
          id: 0,
          name: 'current-admin',
          password: 'current-hash',
          salt: 'current-salt',
          nickname: 'Current Nickname',
          avatar: 'current-avatar.png',
          type: 'admin',
        }),
      },
    });

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
          users: [
            {
              id: 0,
              name: 'legacy-admin',
              password: 'legacy-hash',
              salt: 'legacy-salt',
              nickname: 'Legacy Nickname',
              avatar: 'legacy-avatar.png',
              introduction: 'keep-my-profile',
              type: 'admin',
            },
          ],
          meta: { siteInfo: { siteName: 'Restored Blog' } },
          settings: [{ type: 'menu', value: { data: [] } }],
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(200);
    expect(userProvider.importUsers).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 0,
        name: 'current-admin',
        password: 'current-hash',
        salt: 'current-salt',
        nickname: 'Legacy Nickname',
        avatar: 'legacy-avatar.png',
        introduction: 'keep-my-profile',
      }),
    ]);
  });

  it('can hydrate import data from raw mongo collections when logical fields are absent', async () => {
    const { controller, userProvider, metaProvider, settingProvider, tokenProvider } =
      createController();

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
          mongoCollections: {
            users: [{ id: 0, name: 'admin', password: 'hash', salt: 'salt' }],
            metas: [{ siteInfo: { siteName: 'Migrated From Raw Snapshot' } }],
            settings: [
              { type: 'static', value: { title: 'static-setting' } },
              { type: 'menu', value: { data: [] } },
            ],
            tokens: [{ token: 'login-token', userId: 0 }],
          },
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(200);
    expect(userProvider.importUsers).toHaveBeenCalledWith([
      expect.objectContaining({ id: 0, name: 'admin' }),
    ]);
    expect(metaProvider.metaModel.updateOne).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ siteInfo: { siteName: 'Migrated From Raw Snapshot' } }),
      { upsert: true },
    );
    expect(settingProvider.importAllSettings).toHaveBeenCalledWith(
      expect.arrayContaining([{ type: 'menu', value: { data: [] } }]),
      true,
    );
    expect(tokenProvider.importTokens).not.toHaveBeenCalled();
  });

  it('clears existing content and restores moments, documents and mind maps for a full-site import', async () => {
    const saveMock = jest.fn().mockResolvedValue(undefined);
    const documentModel = Object.assign(
      jest.fn(() => ({
        save: saveMock,
      })),
      {
        deleteMany: jest.fn().mockResolvedValue(undefined),
        findOne: jest.fn().mockResolvedValue(null),
        updateOne: jest.fn().mockResolvedValue(undefined),
      },
    );

    const { controller, momentProvider, documentProvider, mindMapProvider, userProvider } =
      createController({
        articleProvider: {
          getTotalNum: jest.fn().mockResolvedValue(2),
        },
        documentProvider: {
          getNewId: jest.fn().mockResolvedValue(999),
          documentModel,
        },
        mindMapProvider: {
          mindMapModel: {
            deleteMany: jest.fn().mockResolvedValue(undefined),
          },
          importMindMaps: jest.fn().mockResolvedValue(undefined),
        },
      });

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
          moments: [{ id: 1, content: 'moment-1', createdAt: '2026-04-01T00:00:00.000Z' }],
          documents: [
            { id: 10, type: 'library', title: 'Docs', path: [], library_id: null, parent_id: null },
            {
              id: 11,
              type: 'document',
              title: 'Secret',
              path: [10],
              library_id: 10,
              parent_id: null,
              content: 'top-secret',
            },
          ],
          mindMaps: [{ _id: 'mind-1', title: 'Mind', content: '{}' }],
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(200);
    expect(momentProvider.momentModel.deleteMany).toHaveBeenCalled();
    expect(documentProvider.documentModel.deleteMany).toHaveBeenCalled();
    expect(mindMapProvider.mindMapModel.deleteMany).toHaveBeenCalled();
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(mindMapProvider.importMindMaps).toHaveBeenCalledWith([
      expect.objectContaining({ _id: 'mind-1', title: 'Mind' }),
    ]);
    expect(userProvider.importUsers).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'admin', password: 'current-hash', salt: 'current-salt' }),
    ]);
  });

  it('clears existing comments and restores comments and likes for a full-site import', async () => {
    const { controller, commentProvider, structuredDataService } = createController({
      articleProvider: {
        getTotalNum: jest.fn().mockResolvedValue(1),
      },
      commentProvider: {
        importRecords: jest.fn().mockResolvedValue({ comments: 2, likes: 1, skipped: 0 }),
      },
    });
    const comments = [
      {
        id: 1,
        targetType: 'page',
        targetId: 'link',
        parentId: null,
        rootId: null,
        status: 'approved',
        content: 'root',
      },
      {
        id: 2,
        targetType: 'page',
        targetId: 'link',
        parentId: 1,
        rootId: 1,
        status: 'approved',
        content: 'reply',
      },
    ];
    const commentLikes = [{ _id: `1:${'a'.repeat(64)}`, commentId: 1, actorHash: 'a'.repeat(64) }];

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
          comments,
          commentLikes,
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(200);
    expect(commentProvider.deleteAllRecords).toHaveBeenCalled();
    expect(commentProvider.importRecords).toHaveBeenCalledWith(comments, commentLikes);
    expect(structuredDataService.refreshAllFromRecordStore).toHaveBeenCalledWith('backup-import');
    expect(structuredDataService.refreshCollectionsFromRecordStore).not.toHaveBeenCalled();
  });

  it('hydrates comments, articles, visits, and viewers from legacy rawCollections and writes them into structured storage', async () => {
    const { controller, commentProvider, structuredDataService, visitProvider, viewerProvider } =
      createController();
    const comments = [
      {
        id: 7,
        targetType: 'post',
        targetId: '3',
        parentId: null,
        rootId: null,
        status: 'pending',
        content: 'raw',
      },
    ];
    const articles = [{ id: 3, title: 'Legacy Raw Article', content: 'body', category: 'Tech' }];
    const visits = [{ date: '2026-01-01', pathname: '/post/3', viewer: 4, visited: 2 }];
    const viewers = [{ date: '2026-01-01', viewer: 4, visited: 2 }];

    const result = await controller.importAllSync(
      {
        buffer: Buffer.from(
          JSON.stringify({
            backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
            mongoCollections: {
              articles,
              comments,
              comment_likes: [],
              visits,
              viewers,
            },
          }),
        ),
      } as any,
      true,
    );

    expect(result.statusCode).toBe(200);
    expect(structuredDataService.upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 3, title: 'Legacy Raw Article' }),
      { skipTagRebuild: true },
    );
    expect(commentProvider.importRecords).toHaveBeenCalledWith(comments, []);
    expect(visitProvider.import).toHaveBeenCalledWith(visits);
    expect(viewerProvider.import).toHaveBeenCalledWith(viewers);
  });

  it('restores articles directly to structured tables instead of articleModel or per-title lookups', async () => {
    const articleSaveMock = jest.fn().mockResolvedValue(undefined);
    const articleModel = Object.assign(
      jest.fn(() => ({
        save: articleSaveMock,
      })),
      {
        deleteMany: jest.fn().mockResolvedValue(undefined),
        findOne: jest.fn().mockResolvedValue(null),
      },
    );

    const { controller, articleProvider, structuredDataService } = createController({
      articleProvider: {
        articleModel,
        findOneByTitle: jest.fn(() => {
          throw new Error('fast restore should not call title merge lookup');
        }),
      },
    });

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
          articles: [
            { id: 1, title: 'Article A', content: 'alpha', category: 'Tech', tags: ['a'] },
            { id: 2, title: 'Article B', content: 'beta', category: 'Tech', tags: ['b'] },
          ],
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(200);
    expect(articleSaveMock).not.toHaveBeenCalled();
    expect(structuredDataService.upsertArticle).toHaveBeenCalledTimes(2);
    expect(structuredDataService.rebuildArticleTagAggregates).toHaveBeenCalledTimes(1);
    expect(articleProvider.findOneByTitle).not.toHaveBeenCalled();
    expect(structuredDataService.refreshAllFromRecordStore).toHaveBeenCalledWith('backup-import');
  });

  it('fails synchronously when required article categories cannot be recreated during restore', async () => {
    const { controller, structuredDataService } = createController({
      categoryProvider: {
        getAllCategories: jest.fn().mockResolvedValue([]),
        addOne: jest.fn().mockRejectedValue(new Error('duplicate key')),
      },
    });

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
          articles: [{ id: 1, title: 'Article A', content: 'alpha', category: 'Tech', tags: [] }],
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(500);
    expect((result as any).message).toContain('articles 分类 恢复不完整');
    expect(structuredDataService.refreshAllFromRecordStore).not.toHaveBeenCalled();
    expect(structuredDataService.refreshCollectionsFromRecordStore).not.toHaveBeenCalled();
  });

  it('fails the restore instead of reporting success when a custom page import is only partially applied', async () => {
    const { controller, customPageProvider, backupImportJobProvider, structuredDataService } =
      createController({
        customPageProvider: {
          getCustomPageByPath: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null),
          createCustomPage: jest
            .fn()
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('disk write failed')),
        },
      });

    const importResult = await controller.importAll(
      {
        buffer: Buffer.from(
          JSON.stringify({
            backupInfo: { version: '4.0.0', formatVersion: '4.0.0' },
            customPages: [
              { path: '/ok', title: 'ok', html: '<p>ok</p>' },
              { path: '/broken', title: 'broken', html: '<p>bad</p>' },
            ],
          }),
        ),
      } as any,
      {},
    );

    expect(importResult.statusCode).toBe(202);

    await new Promise((resolve) => setImmediate(resolve));

    expect(customPageProvider.createCustomPage).toHaveBeenCalledTimes(2);

    const failedJobCall = backupImportJobProvider.failJob.mock.calls[0];
    expect(failedJobCall[0]).toBe('job-1');
    expect(failedJobCall[1]).toContain('自定义页面 恢复不完整');
    expect(failedJobCall[1]).toContain('/broken');

    expect(backupImportJobProvider.completeJob).not.toHaveBeenCalled();
    expect(structuredDataService.refreshAllFromRecordStore).not.toHaveBeenCalled();
    expect(structuredDataService.refreshCollectionsFromRecordStore).not.toHaveBeenCalled();
  });

  it('clears site initialization state, persisted files, and structured data when clear-all is requested', async () => {
    const {
      controller,
      userProvider,
      metaProvider,
      settingProvider,
      structuredDataService,
      tokenProvider,
      customPageProvider,
      staticProvider,
    } = createController({
      articleProvider: {
        findAll: jest.fn().mockResolvedValue([{ id: 1 }, { id: 2 }]),
      },
      draftProvider: {
        getAll: jest.fn().mockResolvedValue([{ id: 3 }]),
      },
      momentProvider: {
        getByOption: jest.fn().mockResolvedValue({ total: 2, moments: [{ id: 4 }, { id: 5 }] }),
      },
      customPageProvider: {
        getAll: jest.fn().mockResolvedValue([{ path: '/landing', type: 'folder' }]),
      },
      navToolProvider: {
        getAllTools: jest.fn().mockResolvedValue([]),
        deleteTool: jest.fn().mockResolvedValue(undefined),
      },
      navCategoryProvider: {
        getAllCategories: jest.fn().mockResolvedValue([]),
        deleteCategory: jest.fn().mockResolvedValue(undefined),
      },
      iconProvider: {
        deleteAllIcons: jest.fn().mockResolvedValue(undefined),
      },
      pipelineProvider: {
        getAll: jest.fn().mockResolvedValue([]),
        deletePipelineById: jest.fn().mockResolvedValue(undefined),
      },
      documentProvider: {
        getByOption: jest.fn().mockResolvedValue({ total: 1, documents: [{ id: 6 }] }),
      },
      mindMapProvider: {
        getByOption: jest.fn().mockResolvedValue({ total: 1, mindMaps: [{ _id: 'mind-1' }] }),
        mindMapModel: {
          deleteMany: jest.fn().mockResolvedValue(undefined),
        },
      },
      viewerProvider: {
        getAll: jest.fn().mockResolvedValue([{ id: 7 }]),
        viewerModel: {
          deleteMany: jest.fn().mockResolvedValue(undefined),
        },
      },
      visitProvider: {
        getAll: jest.fn().mockResolvedValue([{ id: 8 }]),
        visitModel: {
          deleteMany: jest.fn().mockResolvedValue(undefined),
        },
      },
      staticProvider: {
        exportAll: jest.fn().mockResolvedValue([{ id: 9, sign: 'static-1' }]),
        staticModel: {
          deleteMany: jest.fn().mockResolvedValue(undefined),
        },
      },
      tokenProvider: {
        disableAll: jest.fn().mockResolvedValue(undefined),
        tokenModel: {
          deleteMany: jest.fn().mockResolvedValue(undefined),
        },
      },
      categoryProvider: {
        getAllCategories: jest.fn().mockResolvedValue([]),
      },
      tagProvider: {
        syncTagsFromArticles: jest.fn().mockResolvedValue(undefined),
        getAllTags: jest.fn().mockResolvedValue([]),
        tagModel: {
          deleteMany: jest.fn().mockResolvedValue(undefined),
        },
      },
    });

    const result = await controller.clearAllData();

    expect(result.statusCode).toBe(200);
    expect(metaProvider.metaModel.deleteMany).toHaveBeenCalledWith({});
    expect(userProvider.userModel.deleteMany).toHaveBeenCalledWith({});
    expect(settingProvider.settingModel.deleteMany).toHaveBeenCalledWith({});
    expect(staticProvider.deleteCustomPage).toHaveBeenCalledWith('/landing');
    expect(customPageProvider.deleteByPath).toHaveBeenCalledWith('/landing');
    expect(staticProvider.deleteOneBySign).toHaveBeenCalledWith('static-1');
    expect(tokenProvider.disableAll).toHaveBeenCalled();
    expect(structuredDataService.deleteAllArticles).toHaveBeenCalled();
    expect(structuredDataService.deleteAllViewers).toHaveBeenCalled();
    expect(structuredDataService.deleteAllVisits).toHaveBeenCalled();
    expect(structuredDataService.deleteUsersExcept).toHaveBeenCalledWith([]);
    expect(structuredDataService.deleteAllSettings).toHaveBeenCalled();
    expect(structuredDataService.clearAllSeries).toHaveBeenCalled();
    expect(structuredDataService.refreshAllFromRecordStore).toHaveBeenCalledWith('clear-all');
  });

  it('treats targets with existing series only as non-empty and runs full replace series cleanup', async () => {
    const { controller, structuredDataService } = createController({
      structuredDataService: {
        countAllSeries: jest.fn().mockResolvedValue(2),
        restoreSeriesForBackup: jest
          .fn()
          .mockResolvedValue({ seriesCount: 0, itemCount: 0, skippedItems: 0 }),
      },
    });

    const result = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.1.0', formatVersion: '4.1.0' },
          articles: [{ id: 1, title: 'Article A', content: 'alpha', category: 'Tech', tags: [] }],
        }),
      ),
    } as any);

    expect(result.statusCode).toBe(200);
    expect(structuredDataService.clearStructuredDataForRestore).toHaveBeenCalled();
    expect(structuredDataService.restoreSeriesForBackup).toHaveBeenCalledWith(
      [],
      [],
      expect.objectContaining({ replaceAll: true }),
    );
  });

  it('configures explicit multer fileSize and single-file limits on backup imports', () => {
    const interceptors = Reflect.getMetadata(
      INTERCEPTORS_METADATA,
      BackupController.prototype.importAll,
    );
    expect(Array.isArray(interceptors)).toBe(true);
    const instance = new interceptors[0]();
    expect(instance.multer.limits).toEqual(
      expect.objectContaining({
        fileSize: ADMIN_UPLOAD_LIMITS.backup.fileSize,
        files: 1,
      }),
    );
  });

  it('rejects malformed backup payloads before clearing database records or deleting persisted files', async () => {
    const {
      controller,
      articleProvider,
      userProvider,
      customPageProvider,
      staticProvider,
      structuredDataService,
      backupImportJobProvider,
      commentProvider,
    } = createController({
      articleProvider: {
        getTotalNum: jest.fn().mockResolvedValue(3),
      },
      customPageProvider: {
        getAll: jest.fn().mockResolvedValue([{ path: '/landing', type: 'folder' }]),
      },
      staticProvider: {
        exportAll: jest.fn().mockResolvedValue([{ sign: 'img-1', storageType: 'local' }]),
      },
    });

    const malformedCases = [
      Buffer.from('not-valid-json{{{'),
      Buffer.from(JSON.stringify({ unrelated: 'payload' })),
      Buffer.from(JSON.stringify({ backupInfo: { version: '4.1.0' }, articles: 'corrupted' })),
      Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.1.0' },
          articles: [{ id: 1, content: 'missing title' }],
        }),
      ),
      Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.1.0' },
          articles: [null],
        }),
      ),
      Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.1.0' },
          categories: [{ private: true }],
        }),
      ),
    ];

    for (const buffer of malformedCases) {
      const asyncResult = await controller.importAll({ buffer } as any, {});
      expect(asyncResult.statusCode).toBe(400);

      const syncResult = await controller.importAllSync({ buffer } as any);
      expect(syncResult.statusCode).toBe(400);
    }

    expect(backupImportJobProvider.createJob).toHaveBeenCalledTimes(malformedCases.length * 2);
    expect(backupImportJobProvider.discardJob).toHaveBeenCalledTimes(malformedCases.length * 2);
    expect(backupImportJobProvider.updateJobPlan).not.toHaveBeenCalled();
    expect(backupImportJobProvider.markRunning).not.toHaveBeenCalled();
    expect(articleProvider.articleModel.deleteMany).not.toHaveBeenCalled();
    expect(userProvider.userModel.deleteMany).not.toHaveBeenCalled();
    expect(customPageProvider.customPageModal.deleteMany).not.toHaveBeenCalled();
    expect(staticProvider.deleteCustomPage).not.toHaveBeenCalled();
    expect(staticProvider.deleteOneBySign).not.toHaveBeenCalled();
    expect(staticProvider.staticModel.deleteMany).not.toHaveBeenCalled();
    expect(commentProvider.deleteAllRecords).not.toHaveBeenCalled();
    expect(structuredDataService.clearStructuredDataForRestore).not.toHaveBeenCalled();
  });

  it('guards prepareForFullRestore directly against malformed prepared payloads', async () => {
    const {
      controller,
      articleProvider,
      staticProvider,
      structuredDataService,
    } = createController({
      customPageProvider: {
        getAll: jest.fn().mockResolvedValue([{ path: '/landing', type: 'folder' }]),
      },
      staticProvider: {
        exportAll: jest.fn().mockResolvedValue([{ sign: 'img-1', storageType: 'local' }]),
      },
    });
    const cleaner = (controller as any).backupProvider.restoreCleaner;

    await expect(
      cleaner.prepareForFullRestore({ id: 0 }, { articles: [{ id: 1 }] } as any),
    ).rejects.toThrow(/Invalid backup payload/);

    expect(staticProvider.deleteCustomPage).not.toHaveBeenCalled();
    expect(staticProvider.deleteOneBySign).not.toHaveBeenCalled();
    expect(articleProvider.articleModel.deleteMany).not.toHaveBeenCalled();
    expect(structuredDataService.clearStructuredDataForRestore).not.toHaveBeenCalled();
  });

  it('streams typed collections before loading rawCollections during backup export', async () => {
    const fetchOrder: string[] = [];
    let downloadCallback: (() => void) | undefined;
    const download = jest.fn((_name, cb) => {
      downloadCallback = cb;
    });

    const { controller } = createController({
      articleProvider: {
        getAll: jest.fn(async () => {
          fetchOrder.push('articles');
          return [{ id: 1, title: 'Streamed Post', content: 'hello' }];
        }),
      },
      draftProvider: {
        getAll: jest.fn(async () => {
          fetchOrder.push('drafts');
          return [{ id: 2, title: 'Streamed Draft', content: 'wip' }];
        }),
      },
      mongoBackupProvider: {
        exportAllCollections: jest.fn(async () => {
          fetchOrder.push('rawCollections');
          return {
            articles: [{ id: 1, title: 'Streamed Post', content: 'hello' }],
            tokens: [{ token: 'should-strip' }],
          };
        }),
      },
    });

    await controller.getAll({ download } as any);

    expect(fetchOrder.indexOf('articles')).toBeGreaterThanOrEqual(0);
    expect(fetchOrder.indexOf('drafts')).toBeGreaterThan(fetchOrder.indexOf('articles'));
    expect(fetchOrder.indexOf('rawCollections')).toBeGreaterThan(fetchOrder.indexOf('drafts'));

    const exportedPath = download.mock.calls[0][0] as string;
    const exportedJson = await parseBackupBuffer(fs.readFileSync(exportedPath));
    expect(exportedJson.articles).toEqual([{ id: 1, title: 'Streamed Post', content: 'hello' }]);
    expect(exportedJson.rawCollections).toEqual({
      tokens: [],
    });
    expect(exportedJson.mongoCollections).toEqual(exportedJson.rawCollections);
    expect(exportedJson.backupInfo.counts.articles).toBe(1);
    expect(exportedJson.backupInfo.counts.drafts).toBe(1);

    downloadCallback?.();
  });

  it('round-trips structured export into backup restore without writing high-frequency domains to vanblog_records', async () => {
    let exportedBuffer: Buffer | null = null;
    const download = jest.fn((filePath: string, cb: () => void) => {
      exportedBuffer = fs.readFileSync(filePath);
      cb();
    });

    const sourceArticles = [
      { id: 1, title: 'RoundTrip Post', content: 'Hello PG', category: 'Tech', tags: ['pg'] },
    ];
    const sourceComments = [
      {
        id: 11,
        targetType: 'post',
        targetId: '1',
        parentId: null,
        rootId: null,
        status: 'approved',
        content: 'Great article',
      },
    ];
    const sourceCommentLikes = [{ commentId: 11, actorHash: 'a'.repeat(64) }];
    const sourceViewers = [{ date: '2026-12-25', viewer: 9, visited: 4 }];
    const sourceVisits = [{ date: '2026-12-25', pathname: '/post/1', viewer: 9, visited: 4 }];

    const exporterEnv = createController({
      articleProvider: { getAll: jest.fn().mockResolvedValue(sourceArticles) },
      viewerProvider: { getAll: jest.fn().mockResolvedValue(sourceViewers) },
      visitProvider: { getAll: jest.fn().mockResolvedValue(sourceVisits) },
      structuredDataService: {
        exportAllCommentsForBackup: jest.fn().mockResolvedValue({
          comments: sourceComments,
          commentLikes: sourceCommentLikes,
        }),
      },
      mongoBackupProvider: {
        exportAllCollections: jest.fn().mockResolvedValue({
          articles: [{ id: 999, title: 'Stale Record' }],
          comments: [{ id: 999, content: 'Stale Comment' }],
        }),
      },
    });

    await exporterEnv.controller.getAll({ download } as any);
    expect(exportedBuffer).not.toBeNull();

    const restoreEnv = createController({
      commentProvider: {
        importRecords: jest.fn().mockResolvedValue({ comments: 1, likes: 1, skipped: 0 }),
      },
    });
    const restoreRes = await restoreEnv.controller.importAllSync(
      { buffer: exportedBuffer! } as any,
      true,
    );

    expect(restoreRes.statusCode).toBe(200);
    expect(restoreEnv.structuredDataService.upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, title: 'RoundTrip Post', content: 'Hello PG' }),
      { skipTagRebuild: true },
    );
    expect(restoreEnv.commentProvider.importRecords).toHaveBeenCalledWith(
      sourceComments,
      sourceCommentLikes,
    );
    expect(restoreEnv.visitProvider.import).toHaveBeenCalledWith(sourceVisits);
    expect(restoreEnv.viewerProvider.import).toHaveBeenCalledWith(sourceViewers);
    expect(restoreEnv.articleProvider.articleModel).not.toHaveBeenCalled();
  });

  it('rejects concurrent importAll and importAllSync before decrypting or parsing payload and handles null active job safely', async () => {
    const parseSpy = jest.spyOn(backupCrypto, 'parseBackupBuffer');
    const { controller, backupImportJobProvider } = createController({
      backupImportJobProvider: {
        createJob: jest
          .fn()
          .mockResolvedValueOnce({ created: false, job: null })
          .mockResolvedValueOnce({ created: false, job: { id: 'running-job' } }),
      },
    });

    const asyncRes = await controller.importAll({ buffer: Buffer.from('not-even-parsed') } as any, {});
    expect(asyncRes).toEqual({
      statusCode: 409,
      message: '已有备份导入任务正在执行，请等待当前任务完成',
    });

    const syncRes = await controller.importAllSync({ buffer: Buffer.from('not-even-parsed') } as any);
    expect(syncRes).toEqual({
      statusCode: 409,
      message: '已有备份导入任务正在执行，请等待当前任务完成',
      data: { jobId: 'running-job' },
    });

    expect(parseSpy).not.toHaveBeenCalled();
    expect(backupImportJobProvider.updateJobPlan).not.toHaveBeenCalled();
  });

  it('creates a 0600 pre-restore snapshot, records it on job metadata, and rolls back staged files when restore fails', async () => {
    const customPageDir = path.join(config.staticPath, 'customPage', 'landing');
    const customPageFile = path.join(customPageDir, 'index.html');
    const imgDir = path.join(config.staticPath, 'img');
    const imgFile = path.join(imgDir, 'keep-me.png');
    fs.mkdirSync(customPageDir, { recursive: true });
    fs.mkdirSync(imgDir, { recursive: true });
    fs.writeFileSync(customPageFile, '<h1>Landing</h1>', 'utf8');
    fs.writeFileSync(imgFile, 'png-bytes', 'utf8');

    const { controller, backupImportJobProvider, staticProvider } = createController({
      articleProvider: {
        getTotalNum: jest.fn().mockResolvedValue(1),
      },
      customPageProvider: {
        getAll: jest.fn().mockResolvedValue([{ path: '/landing', type: 'folder' }]),
      },
      staticProvider: {
        exportAll: jest
          .fn()
          .mockResolvedValue([
            { sign: 'img-1', storageType: 'local', staticType: 'img', name: 'keep-me.png' },
          ]),
        importItems: jest.fn().mockRejectedValue(new Error('db write failed during restore')),
      },
    });

    const res = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.1.0', formatVersion: '4.1.0' },
          static: [{ sign: 'img-1', storageType: 'local', staticType: 'img', name: 'keep-me.png' }],
        }),
      ),
    } as any);

    expect(res.statusCode).toBe(500);
    expect(staticProvider.deleteCustomPage).not.toHaveBeenCalled();
    expect(staticProvider.deleteOneBySign).not.toHaveBeenCalled();

    // Snapshot file must exist with mode 0600 and be recorded in the import job summary.
    expect(backupImportJobProvider.updateJobSummary).toHaveBeenCalledWith(
      'job-1',
      expect.objectContaining({
        preRestoreSnapshot: expect.objectContaining({
          name: expect.stringMatching(/^pre-restore-.*\.vbe$/),
          path: expect.stringMatching(/\/backups\/pre-restore-.*\.vbe$/),
        }),
      }),
    );
    const recordedSnapshot =
      backupImportJobProvider.updateJobSummary.mock.calls[0][1].preRestoreSnapshot;
    expect(fs.existsSync(recordedSnapshot.path)).toBe(true);
    expect(fs.statSync(recordedSnapshot.path).mode & 0o777).toBe(0o600);

    // Staged files must be restored to their original locations after failure.
    expect(fs.readFileSync(customPageFile, 'utf8')).toBe('<h1>Landing</h1>');
    expect(fs.readFileSync(imgFile, 'utf8')).toBe('png-bytes');
    const leftoverTrash = fs
      .readdirSync(config.staticPath)
      .filter((entry) => entry.startsWith('.restore-trash-'));
    expect(leftoverTrash).toEqual([]);
  });

  it('removes restore staging directory asynchronously after a successful full restore', async () => {
    const imgDir = path.join(config.staticPath, 'img');
    const imgFile = path.join(imgDir, 'old-img.png');
    fs.mkdirSync(imgDir, { recursive: true });
    fs.writeFileSync(imgFile, 'old-bytes', 'utf8');

    const { controller } = createController({
      articleProvider: {
        getTotalNum: jest.fn().mockResolvedValue(1),
      },
      staticProvider: {
        exportAll: jest
          .fn()
          .mockResolvedValue([
            { sign: 'old-1', storageType: 'local', staticType: 'img', name: 'old-img.png' },
          ]),
      },
    });

    const res = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.1.0', formatVersion: '4.1.0' },
          articles: [{ id: 1, title: 'Restored', content: 'body', category: 'Tech', tags: [] }],
        }),
      ),
    } as any);

    expect(res.statusCode).toBe(200);
    const deadline = Date.now() + 2000;
    while (
      Date.now() < deadline &&
      fs.readdirSync(config.staticPath).some((entry) => entry.startsWith('.restore-trash-'))
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(
      fs.readdirSync(config.staticPath).filter((entry) => entry.startsWith('.restore-trash-')),
    ).toEqual([]);
    expect(fs.existsSync(imgFile)).toBe(false);
  });

  it('rejects importAllSync in demo mode before acquiring locks or parsing payload', async () => {
    const originalDemo = config.demo;
    (config as any).demo = true;
    const { controller, backupImportJobProvider } = createController();
    const parseSpy = jest.spyOn(backupCrypto, 'parseBackupBuffer');

    try {
      const res = await controller.importAllSync({ buffer: Buffer.from('{}') } as any);
      expect(res).toEqual({
        statusCode: 401,
        message: '演示站禁止修改此项！',
      });
      expect(backupImportJobProvider.createJob).not.toHaveBeenCalled();
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      (config as any).demo = originalDemo;
    }
  });

  it('aborts before destructive wipe when active backup import lock ownership is lost', async () => {
    const ensureLockOwnership = jest.fn().mockResolvedValue(false);
    const { controller, structuredDataService } = createController({
      articleProvider: {
        getTotalNum: jest.fn().mockResolvedValue(1),
      },
      backupImportJobProvider: {
        ensureLockOwnership,
      },
    });

    const res = await controller.importAllSync({
      buffer: Buffer.from(
        JSON.stringify({
          backupInfo: { version: '4.1.0', formatVersion: '4.1.0' },
          articles: [{ id: 1, title: 'Restored', content: 'body', category: 'Tech', tags: [] }],
        }),
      ),
    } as any);

    expect(ensureLockOwnership).toHaveBeenCalledWith('job-1');
    expect(res.statusCode).toBe(500);
    expect(structuredDataService.clearStructuredDataForRestore).not.toHaveBeenCalled();
  });
});
