import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.fn();

vi.mock('@/services/request', () => ({
  default: request,
}));

describe('getArticlesByOption', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    request.mockResolvedValue({ data: [] });
  });

  it('encodes special characters and forces list view', async () => {
    const { getArticlesByOption } = await import('./api');

    await getArticlesByOption({
      page: 0,
      pageSize: 20,
      hidden: false,
      empty: '',
      nullable: null,
      missing: undefined,
      toListView: false,
      title: 'A&B=C#D 中文/路径',
    });

    const [url, options] = request.mock.calls[0];
    const parsed = new URL(url, 'https://admin.example.com');

    expect(parsed.pathname).toBe('/api/admin/article');
    expect(parsed.searchParams.get('page')).toBe('0');
    expect(parsed.searchParams.get('pageSize')).toBe('20');
    expect(parsed.searchParams.get('hidden')).toBe('false');
    expect(parsed.searchParams.get('empty')).toBe('');
    expect(parsed.searchParams.get('nullable')).toBe('null');
    expect(parsed.searchParams.get('missing')).toBe('undefined');
    expect(parsed.searchParams.get('toListView')).toBe('true');
    expect(parsed.searchParams.getAll('toListView')).toEqual(['true']);
    expect(parsed.searchParams.get('title')).toBe('A&B=C#D 中文/路径');
    expect(url).toContain('A%26B%3DC%23D+%E4%B8%AD%E6%96%87%2F%E8%B7%AF%E5%BE%84');
    expect(options).toEqual({ method: 'GET' });
  });

  it('builds a valid list query for an empty option object', async () => {
    const { getArticlesByOption } = await import('./api');

    await getArticlesByOption({});

    expect(request).toHaveBeenCalledWith('/api/admin/article?toListView=true', {
      method: 'GET',
    });
  });
});

describe('admin comment services', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    request.mockResolvedValue({ statusCode: 200, data: {} });
  });

  it('calls every admin comment route with the contract method and body', async () => {
    const api = await import('./api');

    await api.getComments({ page: 1, pageSize: 20, status: 'pending' });
    await api.getCommentStats({ skipErrorHandler: true });
    await api.updateComment(5, { status: 'approved' });
    await api.batchUpdateComments([1, 2], 'purge');
    await api.deleteComment(5);
    await api.purgeComment(5);
    await api.replyComment(5, 'thanks');
    await api.getCommentSetting();
    await api.updateCommentSetting({ pageSize: 10 });
    await api.sendCommentTestMail('a@b.co');

    expect(request.mock.calls).toEqual([
      [
        '/api/admin/comment',
        { method: 'GET', params: { page: 1, pageSize: 20, status: 'pending' } },
      ],
      ['/api/admin/comment/stats', { method: 'GET', skipErrorHandler: true }],
      ['/api/admin/comment/5', { method: 'PATCH', data: { status: 'approved' } }],
      ['/api/admin/comment/batch', { method: 'POST', data: { ids: [1, 2], action: 'purge' } }],
      ['/api/admin/comment/5', { method: 'DELETE' }],
      ['/api/admin/comment/5/purge', { method: 'DELETE' }],
      ['/api/admin/comment/5/reply', { method: 'POST', data: { content: 'thanks' } }],
      ['/api/admin/comment/setting', { method: 'GET' }],
      ['/api/admin/comment/setting', { method: 'PUT', data: { pageSize: 10 } }],
      ['/api/admin/comment/notify/test', { method: 'POST', data: { to: 'a@b.co' } }],
    ]);
  });

  it('encodes comment ids in the path', async () => {
    const api = await import('./api');
    await api.deleteComment('1/../setting');
    expect(request).toHaveBeenCalledWith('/api/admin/comment/1%2F..%2Fsetting', {
      method: 'DELETE',
    });
  });
});

describe('getLog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    request.mockResolvedValue({ statusCode: 200, data: { data: [], total: 0 } });
  });

  it('keeps backward compatibility without optional filters', async () => {
    const { getLog } = await import('./api');
    await getLog('login', 2, 20);

    const [url, options] = request.mock.calls[0];
    const parsed = new URL(url, 'https://admin.example.com');
    expect(parsed.pathname).toBe('/api/admin/log');
    expect(parsed.searchParams.get('event')).toBe('login');
    expect(parsed.searchParams.get('pageSize')).toBe('20');
    expect(parsed.searchParams.get('page')).toBe('2');
    expect(parsed.searchParams.has('tokenName')).toBe(false);
    expect(parsed.searchParams.has('method')).toBe(false);
    expect(options).toEqual({ method: 'GET' });
  });

  it('includes trimmed tokenName and method filters when provided', async () => {
    const { getLog } = await import('./api');
    await getLog('apiToken', 1, 20, { tokenName: ' mcp-bot ', method: 'POST' });

    const [url] = request.mock.calls[0];
    const parsed = new URL(url, 'https://admin.example.com');
    expect(parsed.searchParams.get('event')).toBe('apiToken');
    expect(parsed.searchParams.get('tokenName')).toBe('mcp-bot');
    expect(parsed.searchParams.get('method')).toBe('POST');
  });

  it('omits blank filter values', async () => {
    const { getLog } = await import('./api');
    await getLog('apiToken', 1, 10, { tokenName: '   ', method: '' });

    const [url] = request.mock.calls[0];
    const parsed = new URL(url, 'https://admin.example.com');
    expect(parsed.searchParams.has('tokenName')).toBe(false);
    expect(parsed.searchParams.has('method')).toBe(false);
  });
});

describe('admin search services', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    request.mockResolvedValue({ statusCode: 200, data: {} });
  });

  it('calls every search setting, test, status, reindex, and query endpoint with expected methods and payloads', async () => {
    const api = await import('./api');

    await api.getSearchSetting();
    await api.updateSearchSetting({
      semanticEnabled: true,
      baseUrl: 'https://api.siliconflow.cn/v1',
      apiKey: 'sk-test-123',
      model: 'BAAI/bge-m3',
      dimensions: 1024,
    });
    await api.testSearchEmbedding({
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'BAAI/bge-m3',
      dimensions: 1024,
    });
    await api.getSearchStatus();
    await api.getSearchReindexStatus();
    await api.triggerSearchReindex({ backfillEmbeddings: true });
    await api.triggerSearchReindex({ onlyMissingEmbeddings: true });
    await api.searchAllContent({ value: 'vector', limit: 20 });

    expect(request.mock.calls).toEqual([
      ['/api/admin/setting/search', { method: 'GET' }],
      [
        '/api/admin/setting/search',
        {
          method: 'PUT',
          data: {
            semanticEnabled: true,
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: 'sk-test-123',
            model: 'BAAI/bge-m3',
            dimensions: 1024,
          },
        },
      ],
      [
        '/api/admin/search/test',
        {
          method: 'POST',
          data: {
            baseUrl: 'https://api.siliconflow.cn/v1',
            model: 'BAAI/bge-m3',
            dimensions: 1024,
          },
        },
      ],
      ['/api/admin/search/status', { method: 'GET' }],
      ['/api/admin/search/reindex', { method: 'GET' }],
      ['/api/admin/search/reindex', { method: 'POST', data: { backfillEmbeddings: true } }],
      ['/api/admin/search/reindex', { method: 'POST', data: { onlyMissingEmbeddings: true } }],
      ['/api/admin/search/all', { method: 'GET', params: { value: 'vector', limit: 20 } }],
    ]);
  });
});

const HISTORICAL_API_EXPORTS = [
  'fetchAllMeta',
  'fetchInitStatus',
  'activeISR',
  'getHttpsConfig',
  'getLoginConfig',
  'getAdminThemeConfig',
  'updateAdminThemeConfig',
  'resetAdminThemeToDefault',
  'updateLoginConfig',
  'getLayoutConfig',
  'updateLayoutConfig',
  'getFontSetting',
  'updateFontSetting',
  'getComments',
  'getCommentStats',
  'updateComment',
  'batchUpdateComments',
  'deleteComment',
  'purgeComment',
  'replyComment',
  'getCommentSetting',
  'updateCommentSetting',
  'sendCommentTestMail',
  'getISRConfig',
  'updateISRConfig',
  'clearCaddyLog',
  'getCaddyConfig',
  'getCaddyLog',
  'setHttpsConfig',
  'fetchInit',
  'searchArtclesByLink',
  'scanImgsOfArticles',
  'exportAllImgs',
  'getPublicMaskSetting',
  'updatePublicMaskSetting',
  'previewPublicMask',
  'scanPublicMask',
  'downloadImgExport',
  'login',
  'logout',
  'restore',
  'createArticle',
  'deleteArticle',
  'createCollaborator',
  'createCustomPage',
  'createCustomFile',
  'createCustomFolder',
  'updateCustomPage',
  'updateCustomPageFileInFolder',
  'deleteCustomPageByPath',
  'getCustomPages',
  'getCustomPageByPath',
  'getCustomPageFolderTreeByPath',
  'getCustomPageFileDataByPath',
  'updateCollaborator',
  'deleteCollaborator',
  'getAllCollaborators',
  'getAllCategories',
  'getLog',
  'getSystemLogTail',
  'updateSiteInfo',
  'updateUser',
  'createCategory',
  'updateCategory',
  'updateTag',
  'deleteTag',
  'deleteCategory',
  'deleteDraft',
  'createDraft',
  'publishDraft',
  'scheduleDraft',
  'createDonate',
  'updateLink',
  'getLink',
  'updateMenu',
  'getMenu',
  'resetMenuToDefault',
  'deleteLink',
  'createLink',
  'updateDonate',
  'deleteDonate',
  'getDonate',
  'updateSocial',
  'getSocial',
  'getSocialTypes',
  'getTags',
  'getAllCollaboratorsList',
  'importAll',
  'getBackupImportStatus',
  'exportAll',
  'deleteSocial',
  'updateArticle',
  'updateDraft',
  'updateAbout',
  'getAbout',
  'getArticleById',
  'getArticleRevisions',
  'getArticleRevisionById',
  'restoreArticleRevision',
  'getDraftById',
  'getSiteInfo',
  'getPublicSiteInfo',
  'getPrivateSiteAccess',
  'getArticlesByOption',
  'getImgs',
  'deleteImgBySign',
  'deleteAllIMG',
  'getStaticSetting',
  'updateStaticSetting',
  'getDraftsByOption',
  'getWelcomeData',
  'getWelcomeInsights',
  'getPiplelines',
  'getPipelineConfig',
  'getPipelineById',
  'updatePipelineById',
  'deletePipelineById',
  'createPipeline',
  'triggerPipelineById',
  'createApiToken',
  'deleteApiToken',
  'getAllApiTokens',
  'getMoments',
  'createMoment',
  'updateMoment',
  'deleteMoment',
  'getMomentById',
  'updateCategoriesSort',
  'initializeCategoriesSort',
  'getAllIcons',
  'getIconByName',
  'createIcon',
  'updateIcon',
  'deleteIcon',
  'deleteAllIcons',
  'getAdminLayoutConfig',
  'updateAdminLayoutConfig',
  'resetAdminLayoutToDefault',
  'clearAllData',
  'getDocumentsByOption',
  'getDocumentTree',
  'getLibraries',
  'getDocumentsByLibrary',
  'getDocumentById',
  'createDocument',
  'updateDocument',
  'deleteDocument',
  'moveDocument',
  'getAutoBackupSetting',
  'updateAutoBackupSetting',
  'triggerAutoBackup',
  'getAutoBackupFiles',
  'getAliyunpanStatus',
  'startAliyunpanLogin',
  'completeAliyunpanLogin',
  'checkAliyunpanLogin',
  'logoutAliyunpan',
  'testAliyunpanConnection',
  'triggerAliyunpanSync',
  'cleanupDuplicatePathnames',
  'exportLibraryDocuments',
  'updateLibrary',
  'deleteLibrary',
  'convertDocumentToDraft',
  'convertDraftToDocument',
  'getMindMaps',
  'getMindMapById',
  'createMindMap',
  'updateMindMap',
  'deleteMindMap',
  'searchMindMap',
  'incrementMindMapView',
  'getSearchSetting',
  'updateSearchSetting',
  'testSearchEmbedding',
  'getSearchStatus',
  'getSearchReindexStatus',
  'triggerSearchReindex',
  'searchAllContent',
  'getAdminSeries',
  'getAdminSeriesById',
  'createAdminSeries',
  'updateAdminSeries',
  'deleteAdminSeries',
  'setAdminSeriesItems',
] as const;

describe('api barrel export completeness and domain contracts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    request.mockResolvedValue({ statusCode: 200, data: {} });
  });

  it('re-exports every historical api function', async () => {
    const api = await import('./api');

    expect(HISTORICAL_API_EXPORTS).toHaveLength(185);
    const missing = HISTORICAL_API_EXPORTS.filter(
      (name) => typeof (api as Record<string, unknown>)[name] !== 'function',
    );
    expect(missing).toEqual([]);
  });

  it('preserves query serialization, headers, blob options, and legacy names', async () => {
    const api = await import('./api');

    await api.getDraftsByOption({ page: 2, pageSize: 15 });
    await api.getMoments({ page: 1, tag: 'a/b#c', skipped: undefined });
    await api.getAllCategories(true);
    await api.updateTag('c++/guide', 'rust');
    await api.getDocumentTree('lib-1');
    await api.getDocumentTree();
    await api.downloadImgExport('images.zip');
    await api.exportAll();
    await api.getPrivateSiteAccess('secret-token');
    await api.getSystemLogTail('cursor-1', 50);
    await api.getWelcomeInsights(14, 3, { signal: undefined });
    await api.searchArtclesByLink('https://example.com/a.png');
    await api.getPiplelines();
    await api.updateAdminSeries(9, { title: 'Guide' });
    await api.getAllIcons(2, 20);
    await api.getAllIcons();
    await api.convertDocumentToDraft(3, 'Tech');
    await api.convertDraftToDocument(4, 'lib-2', 'parent-1');

    expect(request.mock.calls).toEqual([
      ['/api/admin/draft?page=2&pageSize=15&toListView=true', { method: 'GET' }],
      ['/api/admin/moment?page=1&tag=a%2Fb%23c', { method: 'GET' }],
      ['/api/admin/category/all?detail=true', { method: 'GET' }],
      ['/api/admin/tag/c++%2Fguide?value=rust', { method: 'PUT' }],
      ['/api/admin/document/tree', { method: 'GET', params: { library_id: 'lib-1' } }],
      ['/api/admin/document/tree', { method: 'GET', params: {} }],
      [
        '/api/admin/img/export/download',
        {
          method: 'GET',
          params: { name: 'images.zip' },
          skipErrorHandler: true,
          responseType: 'blob',
        },
      ],
      [
        '/api/admin/backup/export',
        { method: 'GET', skipErrorHandler: true, responseType: 'blob' },
      ],
      [
        '/api/public/private-site/access',
        { method: 'GET', headers: { token: 'secret-token' }, skipErrorHandler: true },
      ],
      [
        '/api/admin/log?event=system&tail=true&limit=50&cursor=cursor-1',
        { method: 'GET' },
      ],
      [
        '/api/admin/welcome/insights?days=14&limit=3',
        { method: 'GET', skipErrorHandler: true, signal: undefined },
      ],
      [
        '/api/admin/article/searchByLink',
        { method: 'POST', data: { link: 'https://example.com/a.png' } },
      ],
      ['/api/admin/pipeline', { method: 'GET' }],
      ['/api/admin/series/9', { method: 'PATCH', data: { title: 'Guide' } }],
      ['/api/admin/icon?page=2&pageSize=20', { method: 'GET' }],
      ['/api/admin/icon', { method: 'GET' }],
      ['/api/admin/document/3/convert-to-draft', { method: 'POST', data: { category: 'Tech' } }],
      [
        '/api/admin/draft/4/convert-to-document',
        { method: 'POST', data: { libraryId: 'lib-2', parentId: 'parent-1' } },
      ],
    ]);
  });
});
