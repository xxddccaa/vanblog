import {
  BackupPayloadValidationError,
  buildImportStages,
  buildImportSummary,
  normalizeBackupPayload,
  parseIncludeAnalyticsFlag,
  sanitizeRawCollectionsForBackup,
  throwIfImportFailures,
  validatePreparedImportPayload,
  validateRawBackupPayload,
} from './backup-payload.helper';

describe('backup-payload.helper', () => {
  it('parses analytics include flag values consistently', () => {
    expect(parseIncludeAnalyticsFlag(true)).toBe(true);
    expect(parseIncludeAnalyticsFlag('true')).toBe(true);
    expect(parseIncludeAnalyticsFlag('YES')).toBe(true);
    expect(parseIncludeAnalyticsFlag('1')).toBe(true);
    expect(parseIncludeAnalyticsFlag('false')).toBe(false);
    expect(parseIncludeAnalyticsFlag(undefined)).toBe(false);
  });

  it('strips tokens and retired high-frequency collections from raw collections on export', () => {
    const sanitized = sanitizeRawCollectionsForBackup({
      articles: [{ id: 1 }],
      visits: [{ date: '2026-01-01', pathname: '/post/1' }],
      viewers: [{ date: '2026-01-01', viewer: 1 }],
      comments: [{ id: 1 }],
      comment_likes: [{ commentId: 1 }],
      settings: [{ type: 'site', value: {} }],
      tokens: [{ token: 'secret' }],
    });

    expect(sanitized).toEqual({
      settings: [{ type: 'site', value: {} }],
      tokens: [],
    });
  });

  it('normalizes legacy mongoCollections into top-level fields', () => {
    const normalized = normalizeBackupPayload({
      mongoCollections: {
        articles: [{ id: 1, title: 'A' }],
        metas: [{ siteInfo: { siteName: 'Blog' } }],
        users: [{ id: 0, name: 'admin' }],
        settings: [
          { type: 'static', value: { storageType: 'local' } },
          { type: 'layout', value: { css: '' } },
        ],
        comment_likes: [{ commentId: 1 }],
      },
    });

    expect(normalized.articles).toEqual([{ id: 1, title: 'A' }]);
    expect(normalized.meta).toEqual({ siteInfo: { siteName: 'Blog' } });
    expect(normalized.user).toEqual({ id: 0, name: 'admin' });
    expect(normalized.setting).toEqual({ static: { storageType: 'local' } });
    expect(normalized.layoutSetting).toEqual({ css: '' });
    expect(normalized.commentLikes).toEqual([{ commentId: 1 }]);
  });

  it('builds import summary and ordered stages from prepared payload', () => {
    const prepared: any = {
      backupVersion: '2.0.0',
      currentAdmin: { id: 0 },
      canRestoreProtectedData: false,
      includeAnalytics: false,
      meta: {},
      users: [{ id: 0 }],
      settings: [],
      categories: ['Tech'],
      tags: [],
      articles: [{ id: 1 }],
      drafts: [],
      viewer: [],
      visit: [],
      staticItems: [],
      moments: [],
      customPages: [],
      pipelines: [],
      tokens: [],
      navTools: [],
      navCategories: [],
      icons: [],
      documents: [],
      mindMaps: [],
      comments: [],
      commentLikes: [],
    };

    const summary = buildImportSummary(prepared);
    const stages = buildImportStages(prepared);

    expect(summary.counts.articles).toBe(1);
    expect(stages.map((stage) => stage.key)).toEqual([
      'cleanupExisting',
      'users',
      'meta',
      'categories',
      'articles',
      'analytics',
      'structuredData',
      'syncTags',
    ]);
  });

  it('throws with preview when import failures occur', () => {
    expect(() => throwIfImportFailures('articles', [])).not.toThrow();
    expect(() =>
      throwIfImportFailures('articles', ['a', 'b', 'c', 'd']),
    ).toThrow(/articles.*4.*a；b；c.*1/);
  });

  it('includes series stage when series payload is present and defaults legacy payloads safely', () => {
    const normalized = normalizeBackupPayload({ articles: [] });
    expect(normalized.series).toBeUndefined();

    const preparedWithSeries: any = {
      backupVersion: '4.1.0',
      canRestoreProtectedData: true,
      includeAnalytics: false,
      meta: {},
      users: [],
      settings: [],
      categories: [],
      tags: [],
      articles: [],
      drafts: [],
      viewer: [],
      visit: [],
      staticItems: [],
      moments: [],
      customPages: [],
      pipelines: [],
      tokens: [],
      navTools: [],
      navCategories: [],
      icons: [],
      documents: [],
      mindMaps: [],
      comments: [],
      commentLikes: [],
      series: [{ id: 1, slug: 's1', title: 'S1' }],
      seriesItems: [{ seriesId: 1, articleId: 10, position: 1 }],
    };

    expect(buildImportSummary(preparedWithSeries).counts.series).toBe(1);
    expect(buildImportSummary(preparedWithSeries).counts.seriesItems).toBe(1);
    expect(buildImportStages(preparedWithSeries).map((s) => s.key)).toContain('series');
  });

  it('tracks articleReactions in summary and stages when present', () => {
    const normalizedLegacy = normalizeBackupPayload({ articles: [] });
    expect(normalizedLegacy.articleReactions).toBeUndefined();

    const normalizedWithReactions = normalizeBackupPayload({
      articleReactions: [{ articleId: 10, reaction: 'like', voterHashHex: 'a'.repeat(64) }],
    });
    expect(normalizedWithReactions.articleReactions).toHaveLength(1);

    const preparedWithReactions: any = {
      backupVersion: '4.1.0',
      canRestoreProtectedData: true,
      includeAnalytics: false,
      meta: {},
      users: [],
      settings: [],
      categories: [],
      tags: [],
      articles: [],
      drafts: [],
      viewer: [],
      visit: [],
      staticItems: [],
      moments: [],
      customPages: [],
      pipelines: [],
      tokens: [],
      navTools: [],
      navCategories: [],
      icons: [],
      documents: [],
      mindMaps: [],
      comments: [],
      commentLikes: [],
      series: [],
      seriesItems: [],
      articleReactions: [{ articleId: 10, reaction: 'like', voterHashHex: 'a'.repeat(64) }],
    };

    expect(buildImportSummary(preparedWithReactions).counts.articleReactions).toBe(1);
    expect(buildImportStages(preparedWithReactions).map((s) => s.key)).toContain(
      'articleReactions',
    );
  });

  it('rejects malformed raw and prepared backup payloads with BackupPayloadValidationError', () => {
    expect(() => validateRawBackupPayload(null)).toThrow(BackupPayloadValidationError);
    expect(() => validateRawBackupPayload([])).toThrow(BackupPayloadValidationError);
    expect(() => validateRawBackupPayload({ unrelated: true })).toThrow(
      BackupPayloadValidationError,
    );
    expect(() =>
      validateRawBackupPayload({ backupInfo: { version: '4.1.0' }, articles: 'bad' }),
    ).toThrow(BackupPayloadValidationError);
    expect(() =>
      validateRawBackupPayload({ rawCollections: { articles: 'not-array' } }),
    ).toThrow(BackupPayloadValidationError);

    expect(() =>
      validatePreparedImportPayload({
        backupVersion: '4.1.0',
        currentAdmin: null,
        canRestoreProtectedData: false,
        includeAnalytics: false,
        meta: undefined,
        user: undefined,
        users: [],
        setting: undefined,
        settings: [],
        layoutSetting: undefined,
        aiTaggingConfig: undefined,
        categories: [],
        tags: [],
        articles: [{ id: 1, content: 'missing title' }],
        drafts: [],
        viewer: [],
        visit: [],
        staticItems: [],
        moments: [],
        customPages: [],
        pipelines: [],
        tokens: [],
        navTools: [],
        navCategories: [],
        icons: [],
        documents: [],
        mindMaps: [],
        comments: [],
        commentLikes: [],
        series: [],
        seriesItems: [],
        articleReactions: [],
      }),
    ).toThrow(/articles\[0\]\.title/);
  });
});
