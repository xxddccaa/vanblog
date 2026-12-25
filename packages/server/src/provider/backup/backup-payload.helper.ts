import { removeID } from './removeId';

export interface PreparedImportPayload {
  backupVersion: string;
  currentAdmin: any;
  canRestoreProtectedData: boolean;
  includeAnalytics: boolean;
  meta: any;
  user: any;
  users: any[];
  setting: any;
  settings: any[];
  layoutSetting: any;
  aiTaggingConfig: any;
  categories: any[];
  tags: any[];
  articles: any[];
  drafts: any[];
  viewer: any[];
  visit: any[];
  staticItems: any[];
  moments: any[];
  customPages: any[];
  pipelines: any[];
  tokens: any[];
  navTools: any[];
  navCategories: any[];
  icons: any[];
  documents: any[];
  mindMaps: any[];
  /** Raw `comments` and `comment_likes` records; only present in backups that contain them. */
  comments: any[];
  commentLikes: any[];
  series: any[];
  seriesItems: any[];
  articleReactions: any[];
}

export type StructuredImportCollection = 'drafts' | 'documents' | 'moments';

export const RETIRED_RAW_BACKUP_COLLECTIONS = [
  'articles',
  'visits',
  'viewers',
  'comments',
  'comment_likes',
] as const;

const RETIRED_RAW_BACKUP_COLLECTION_SET = new Set<string>(RETIRED_RAW_BACKUP_COLLECTIONS);

export function cloneAdminSnapshot(currentAdmin: any) {
  if (!currentAdmin) {
    return currentAdmin;
  }
  if (typeof currentAdmin.toObject === 'function') {
    return currentAdmin.toObject();
  }
  return JSON.parse(JSON.stringify(currentAdmin));
}

export function sanitizeArray(items: any[] | undefined, useRemoveId = true) {
  if (!items?.length) {
    return [];
  }
  if (!useRemoveId) {
    return items.map((item) => (isPlainRecord(item) ? { ...item } : item));
  }
  return items.map((item) => {
    if (!isPlainRecord(item)) {
      return item;
    }
    return removeID([item])[0];
  });
}

export function shouldReportProgress(processed: number, total: number) {
  if (processed <= 1 || processed === total) {
    return true;
  }
  if (total <= 20) {
    return true;
  }
  if (total <= 200) {
    return processed % 5 === 0;
  }
  if (total <= 2000) {
    return processed % 20 === 0;
  }
  return processed % 50 === 0;
}

export function getImportConcurrency(total: number, max = 8) {
  if (total <= 1) {
    return 1;
  }
  return Math.max(1, Math.min(max, total));
}

export async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
) {
  if (!items?.length) {
    return;
  }

  const runnerCount = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;

  await Promise.all(
    Array.from({ length: runnerCount }, async () => {
      while (true) {
        const currentIndex = cursor++;
        if (currentIndex >= items.length) {
          return;
        }
        await worker(items[currentIndex], currentIndex);
      }
    }),
  );
}

export function parseIncludeAnalyticsFlag(value: any) {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return ['true', '1', 'yes', 'on'].includes(value.toLowerCase());
  }
  return false;
}

export function sanitizeTokensForBackup(_tokens: any[]) {
  return [];
}

export function sanitizeRawCollectionsForBackup(
  rawCollections: Record<string, any[]>,
): Record<string, any[]> {
  const sanitized: Record<string, any[]> = {};
  for (const [collectionName, docs] of Object.entries(rawCollections || {})) {
    // High-frequency domains are exported directly from structured tables, never from stale vanblog_records.
    if (RETIRED_RAW_BACKUP_COLLECTION_SET.has(collectionName)) {
      continue;
    }
    sanitized[collectionName] = docs;
  }
  sanitized.tokens = [];
  return sanitized;
}

export function buildImportSummary(prepared: PreparedImportPayload) {
  return {
    backupVersion: prepared.backupVersion,
    includeAnalytics: prepared.includeAnalytics,
    counts: {
      articles: prepared.articles.length,
      drafts: prepared.drafts.length,
      moments: prepared.moments.length,
      documents: prepared.documents.length,
      mindMaps: prepared.mindMaps.length,
      comments: prepared.comments?.length || 0,
      commentLikes: prepared.commentLikes?.length || 0,
      series: prepared.series?.length || 0,
      seriesItems: prepared.seriesItems?.length || 0,
      articleReactions: prepared.articleReactions?.length || 0,
      settings: prepared.settings?.length || 0,
      staticItems: prepared.staticItems.length,
      tokens: prepared.tokens.length,
      visit: prepared.visit.length,
      viewer: prepared.viewer.length,
    },
  };
}

export function buildImportStages(prepared: PreparedImportPayload) {
  const stages: Array<{ key: string; label: string; total?: number }> = [];
  if (!prepared.canRestoreProtectedData) {
    stages.push({ key: 'cleanupExisting', label: '清理现有站点数据', total: 1 });
  }
  if ((prepared.users?.length || 0) > 0 || prepared.currentAdmin?.id !== undefined) {
    stages.push({
      key: 'users',
      label: '恢复管理员账号',
      total: Math.max(prepared.users?.length || 0, 1),
    });
  }
  if (prepared.meta) {
    stages.push({ key: 'meta', label: '恢复站点信息', total: 1 });
  }
  if ((prepared.settings?.length || 0) > 0 || prepared.setting) {
    stages.push({
      key: 'settings',
      label: '恢复系统设置',
      total: Math.max(prepared.settings?.length || 0, 1),
    });
  }
  if (prepared.categories.length > 0) {
    stages.push({ key: 'categories', label: '恢复分类', total: prepared.categories.length });
  }
  if (prepared.articles.length > 0) {
    stages.push({ key: 'articles', label: '恢复文章', total: prepared.articles.length });
  }
  if (prepared.drafts.length > 0) {
    stages.push({ key: 'drafts', label: '恢复草稿', total: prepared.drafts.length });
  }
  if (prepared.moments.length > 0) {
    stages.push({ key: 'moments', label: '恢复动态', total: prepared.moments.length });
  }
  if (prepared.customPages.length > 0) {
    stages.push({
      key: 'customPages',
      label: '恢复自定义页面',
      total: prepared.customPages.length,
    });
  }
  if (prepared.navCategories.length > 0) {
    stages.push({
      key: 'navCategories',
      label: '恢复导航分类',
      total: prepared.navCategories.length,
    });
  }
  if (prepared.navTools.length > 0) {
    stages.push({ key: 'navTools', label: '恢复导航工具', total: prepared.navTools.length });
  }
  if (prepared.icons.length > 0) {
    stages.push({ key: 'icons', label: '恢复图标', total: prepared.icons.length });
  }
  if (prepared.pipelines.length > 0) {
    stages.push({ key: 'pipelines', label: '恢复流水线', total: prepared.pipelines.length });
  }
  if (prepared.tokens.length > 0) {
    stages.push({ key: 'tokens', label: '恢复 Token', total: prepared.tokens.length });
  }
  if (prepared.staticItems.length > 0) {
    stages.push({
      key: 'staticItems',
      label: '恢复静态文件记录',
      total: prepared.staticItems.length,
    });
  }
  stages.push({
    key: 'analytics',
    label: '访问统计数据',
    total: Math.max(prepared.visit.length + prepared.viewer.length, 1),
  });
  if (prepared.layoutSetting && Object.keys(prepared.layoutSetting).length > 0) {
    stages.push({ key: 'layoutSetting', label: '恢复定制化设置', total: 1 });
  }
  if (prepared.aiTaggingConfig && Object.keys(prepared.aiTaggingConfig).length > 0) {
    stages.push({ key: 'aiTaggingConfig', label: '恢复 AI 标签配置', total: 1 });
  }
  if (prepared.documents.length > 0) {
    stages.push({ key: 'documents', label: '恢复私密文档', total: prepared.documents.length });
  }
  if (prepared.mindMaps.length > 0) {
    stages.push({ key: 'mindMaps', label: '恢复思维导图', total: prepared.mindMaps.length });
  }
  if (prepared.comments.length > 0) {
    stages.push({ key: 'comments', label: '恢复评论', total: prepared.comments.length });
  }
  stages.push({ key: 'structuredData', label: '同步结构化数据', total: 1 });
  if ((prepared.series?.length || 0) > 0) {
    stages.push({ key: 'series', label: '恢复专栏合集', total: prepared.series.length });
  }
  if ((prepared.articleReactions?.length || 0) > 0) {
    stages.push({
      key: 'articleReactions',
      label: '恢复文章轻互动表态',
      total: prepared.articleReactions.length,
    });
  }
  stages.push({ key: 'syncTags', label: '同步标签与前台缓存', total: 1 });
  return stages;
}

export function getStructuredCollectionsForImport(prepared: PreparedImportPayload) {
  const collections: StructuredImportCollection[] = [];
  if (prepared.drafts.length > 0) {
    collections.push('drafts');
  }
  if (prepared.moments.length > 0) {
    collections.push('moments');
  }
  if (prepared.documents.length > 0) {
    collections.push('documents');
  }
  return collections;
}

export function throwIfImportFailures(stageLabel: string, failures: string[]) {
  if (!failures.length) {
    return;
  }
  const preview = failures.slice(0, 3).join('；');
  const suffix = failures.length > 3 ? `；另有 ${failures.length - 3} 条失败` : '';
  throw new Error(`${stageLabel} 恢复不完整，失败 ${failures.length} 条：${preview}${suffix}`);
}

export function normalizeBackupPayload(data: any) {
  const mongoCollections = data?.rawCollections || data?.mongoCollections || {};
  const settings = data?.settings || getCollection(mongoCollections, ['settings']);

  return {
    ...data,
    articles: data?.articles ?? getCollection(mongoCollections, ['articles']),
    drafts: data?.drafts ?? getCollection(mongoCollections, ['drafts']),
    meta: data?.meta ?? getFirstDocument(mongoCollections, ['metas', 'meta']),
    categories: data?.categories ?? getCollection(mongoCollections, ['categories']),
    tags: data?.tags ?? getCollection(mongoCollections, ['tags']),
    user:
      data?.user ??
      (Array.isArray(data?.users)
        ? data.users.find((item: any) => item?.id === 0)
        : getAdminUserFromCollection(mongoCollections)),
    users: data?.users ?? getCollection(mongoCollections, ['users']),
    viewer: data?.viewer ?? getCollection(mongoCollections, ['viewers']),
    visit: data?.visit ?? getCollection(mongoCollections, ['visits']),
    static: data?.static ?? getCollection(mongoCollections, ['statics', 'static']),
    setting: data?.setting ?? buildLegacySettingPayload(settings),
    settings,
    moments: data?.moments ?? getCollection(mongoCollections, ['moments']),
    customPages:
      data?.customPages ?? getCollection(mongoCollections, ['custompages', 'customPages']),
    pipelines: data?.pipelines ?? getCollection(mongoCollections, ['pipelines']),
    tokens: data?.tokens ?? getCollection(mongoCollections, ['tokens']),
    navTools: data?.navTools ?? getCollection(mongoCollections, ['navtools', 'navTools']),
    navCategories:
      data?.navCategories ?? getCollection(mongoCollections, ['navcategories', 'navCategories']),
    icons: data?.icons ?? getCollection(mongoCollections, ['icons']),
    layoutSetting: data?.layoutSetting ?? findSettingValue(settings, 'layout'),
    aiTaggingConfig: data?.aiTaggingConfig ?? findSettingValue(settings, 'aiTagging'),
    documents: data?.documents ?? getCollection(mongoCollections, ['documents']),
    mindMaps: data?.mindMaps ?? getCollection(mongoCollections, ['mindmaps', 'mindMaps']),
    comments: data?.comments ?? getCollection(mongoCollections, ['comments']),
    commentLikes:
      data?.commentLikes ?? getCollection(mongoCollections, ['comment_likes', 'commentLikes']),
    series: data?.series ?? getCollection(mongoCollections, ['series']),
    seriesItems:
      data?.seriesItems ?? getCollection(mongoCollections, ['series_items', 'seriesItems']),
    articleReactions:
      data?.articleReactions ??
      getCollection(mongoCollections, ['article_reactions', 'articleReactions']),
  };
}

export function getCollection(collections: Record<string, any[]>, names: string[]) {
  for (const name of names) {
    if (Array.isArray(collections?.[name])) {
      return collections[name];
    }
  }
  return undefined;
}

export function getFirstDocument(collections: Record<string, any[]>, names: string[]) {
  const docs = getCollection(collections, names);
  if (!Array.isArray(docs) || docs.length === 0) {
    return undefined;
  }
  return docs[0];
}

export function getAdminUserFromCollection(collections: Record<string, any[]>) {
  const users = getCollection(collections, ['users']);
  if (!Array.isArray(users)) {
    return undefined;
  }
  return users.find((item: any) => item?.id === 0);
}

export function buildLegacySettingPayload(settings: any[] | undefined) {
  const staticSetting = findSettingValue(settings, 'static');
  if (!staticSetting) {
    return undefined;
  }
  return {
    static: staticSetting,
  };
}

export function findSettingValue(settings: any[] | undefined, type: string) {
  if (!Array.isArray(settings)) {
    return undefined;
  }
  const item = settings.find((setting) => setting?.type === type);
  return item?.value;
}

export class BackupPayloadValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupPayloadValidationError';
  }
}

const isPlainRecord = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const RECOGNIZED_BACKUP_ROOT_KEYS = new Set([
  'backupInfo',
  'rawCollections',
  'mongoCollections',
  'articles',
  'drafts',
  'categories',
  'tags',
  'meta',
  'user',
  'users',
  'setting',
  'settings',
  'layoutSetting',
  'aiTaggingConfig',
  'viewer',
  'visit',
  'static',
  'moments',
  'customPages',
  'pipelines',
  'tokens',
  'navTools',
  'navCategories',
  'icons',
  'documents',
  'mindMaps',
  'comments',
  'commentLikes',
  'series',
  'seriesItems',
  'articleReactions',
]);

const RAW_OBJECT_FIELDS = [
  'meta',
  'user',
  'setting',
  'layoutSetting',
  'aiTaggingConfig',
] as const;

const RAW_ARRAY_FIELDS = [
  'users',
  'settings',
  'categories',
  'tags',
  'articles',
  'drafts',
  'viewer',
  'visit',
  'static',
  'moments',
  'customPages',
  'pipelines',
  'tokens',
  'navTools',
  'navCategories',
  'icons',
  'documents',
  'mindMaps',
  'comments',
  'commentLikes',
  'series',
  'seriesItems',
  'articleReactions',
] as const;

export function validateRawBackupPayload(rawData: unknown): Record<string, any> {
  if (!isPlainRecord(rawData)) {
    throw new BackupPayloadValidationError('Invalid backup payload: root must be a JSON object');
  }

  const hasRecognizedKey = Object.keys(rawData).some((key) => RECOGNIZED_BACKUP_ROOT_KEYS.has(key));
  if (!hasRecognizedKey) {
    throw new BackupPayloadValidationError(
      'Invalid backup payload: missing recognized VanBlog backup fields',
    );
  }

  if (rawData.backupInfo !== undefined && rawData.backupInfo !== null) {
    if (!isPlainRecord(rawData.backupInfo)) {
      throw new BackupPayloadValidationError('Invalid backup payload: backupInfo must be an object');
    }
    if (
      rawData.backupInfo.version !== undefined &&
      rawData.backupInfo.version !== null &&
      !isNonEmptyString(rawData.backupInfo.version)
    ) {
      throw new BackupPayloadValidationError(
        'Invalid backup payload: backupInfo.version must be a non-empty string',
      );
    }
  }

  for (const containerKey of ['rawCollections', 'mongoCollections'] as const) {
    const container = rawData[containerKey];
    if (container === undefined || container === null) {
      continue;
    }
    if (!isPlainRecord(container)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: ${containerKey} must be an object`,
      );
    }
    for (const [collectionName, docs] of Object.entries(container)) {
      if (docs !== undefined && docs !== null && !Array.isArray(docs)) {
        throw new BackupPayloadValidationError(
          `Invalid backup payload: ${containerKey}.${collectionName} must be an array`,
        );
      }
    }
  }

  for (const field of RAW_OBJECT_FIELDS) {
    const value = rawData[field];
    if (value !== undefined && value !== null && !isPlainRecord(value)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: ${field} must be an object`,
      );
    }
  }

  for (const field of RAW_ARRAY_FIELDS) {
    const value = rawData[field];
    if (value !== undefined && value !== null && !Array.isArray(value)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: ${field} must be an array`,
      );
    }
  }

  return rawData;
}

const assertObjectItems = (
  items: unknown,
  fieldName: string,
  validateItem?: (item: Record<string, any>, index: number) => void,
) => {
  if (!Array.isArray(items)) {
    throw new BackupPayloadValidationError(
      `Invalid backup payload: ${fieldName} must be an array`,
    );
  }
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!isPlainRecord(item)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: ${fieldName}[${index}] must be an object`,
      );
    }
    validateItem?.(item, index);
  }
};

export function validatePreparedImportPayload(prepared: PreparedImportPayload): void {
  if (!isPlainRecord(prepared)) {
    throw new BackupPayloadValidationError('Invalid backup payload: prepared data must be an object');
  }

  for (const field of RAW_OBJECT_FIELDS) {
    const value = (prepared as Record<string, any>)[field];
    if (value !== undefined && value !== null && !isPlainRecord(value)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: ${field} must be an object`,
      );
    }
  }

  if (!Array.isArray(prepared.categories)) {
    throw new BackupPayloadValidationError('Invalid backup payload: categories must be an array');
  }
  for (let index = 0; index < prepared.categories.length; index += 1) {
    const category = prepared.categories[index];
    const valid =
      isNonEmptyString(category) || (isPlainRecord(category) && isNonEmptyString(category.name));
    if (!valid) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: categories[${index}] must be a non-empty string or object with name`,
      );
    }
  }

  if (!Array.isArray(prepared.tags)) {
    throw new BackupPayloadValidationError('Invalid backup payload: tags must be an array');
  }
  for (let index = 0; index < prepared.tags.length; index += 1) {
    const tag = prepared.tags[index];
    if (!isNonEmptyString(tag) && !isPlainRecord(tag)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: tags[${index}] must be a non-empty string or object`,
      );
    }
  }

  assertObjectItems(prepared.users, 'users', (user, index) => {
    if (!isNonEmptyString(user.name)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: users[${index}].name must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.settings, 'settings', (setting, index) => {
    if (!isNonEmptyString(setting.type)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: settings[${index}].type must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.articles, 'articles', (article, index) => {
    if (!isNonEmptyString(article.title)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: articles[${index}].title must be a non-empty string`,
      );
    }
    if (article.id !== undefined && article.id !== null && !Number.isFinite(Number(article.id))) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: articles[${index}].id must be a finite number`,
      );
    }
    if (article.content !== undefined && article.content !== null && typeof article.content !== 'string') {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: articles[${index}].content must be a string`,
      );
    }
    if (article.tags !== undefined && article.tags !== null && !Array.isArray(article.tags)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: articles[${index}].tags must be an array`,
      );
    }
    if (
      article.categories !== undefined &&
      article.categories !== null &&
      !Array.isArray(article.categories)
    ) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: articles[${index}].categories must be an array`,
      );
    }
  });

  assertObjectItems(prepared.drafts, 'drafts', (draft, index) => {
    if (!isNonEmptyString(draft.title)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: drafts[${index}].title must be a non-empty string`,
      );
    }
    if (draft.content !== undefined && draft.content !== null && typeof draft.content !== 'string') {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: drafts[${index}].content must be a string`,
      );
    }
  });

  assertObjectItems(prepared.moments, 'moments', (moment, index) => {
    if (typeof moment.content !== 'string') {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: moments[${index}].content must be a string`,
      );
    }
  });

  assertObjectItems(prepared.customPages, 'customPages', (page, index) => {
    if (!isNonEmptyString(page.path)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: customPages[${index}].path must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.navCategories, 'navCategories', (category, index) => {
    if (!isNonEmptyString(category.name)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: navCategories[${index}].name must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.navTools, 'navTools', (tool, index) => {
    if (!isNonEmptyString(tool.name)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: navTools[${index}].name must be a non-empty string`,
      );
    }
    if (tool.url !== undefined && tool.url !== null && typeof tool.url !== 'string') {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: navTools[${index}].url must be a string`,
      );
    }
  });

  assertObjectItems(prepared.icons, 'icons', (icon, index) => {
    if (!isNonEmptyString(icon.name)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: icons[${index}].name must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.pipelines, 'pipelines', (pipeline, index) => {
    if (!isNonEmptyString(pipeline.name)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: pipelines[${index}].name must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.staticItems, 'static', (item, index) => {
    if (!isNonEmptyString(item.sign)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: static[${index}].sign must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.documents, 'documents', (doc, index) => {
    if (!isNonEmptyString(doc.title)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: documents[${index}].title must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.mindMaps, 'mindMaps', (mindMap, index) => {
    if (!isNonEmptyString(mindMap.title)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: mindMaps[${index}].title must be a non-empty string`,
      );
    }
  });

  assertObjectItems(prepared.series, 'series', (series, index) => {
    if (!isNonEmptyString(series.slug) || !isNonEmptyString(series.title)) {
      throw new BackupPayloadValidationError(
        `Invalid backup payload: series[${index}] must include non-empty slug and title`,
      );
    }
  });

  assertObjectItems(prepared.viewer, 'viewer');
  assertObjectItems(prepared.visit, 'visit');
  assertObjectItems(prepared.tokens, 'tokens');
  assertObjectItems(prepared.comments, 'comments');
  assertObjectItems(prepared.commentLikes, 'commentLikes');
  assertObjectItems(prepared.seriesItems, 'seriesItems');
  assertObjectItems(prepared.articleReactions, 'articleReactions');
}
