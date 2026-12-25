// @ts-ignore

/* eslint-disable */
import request from '@/services/request';
import { encodeQuerystring } from './encode';

export async function fetchAllMeta(options) {
  return request('/api/admin/meta', {
    method: 'GET',
    ...(options || {}),
  });
}
export async function fetchInitStatus(options) {
  return request('/api/admin/init/check', {
    method: 'GET',
    ...(options || {}),
  });
}
export async function activeISR() {
  return request('/api/admin/isr', {
    method: 'POST',
  });
}
export async function getHttpsConfig() {
  return request('/api/admin/caddy/https', {
    method: 'GET',
  });
}
export async function getLoginConfig() {
  return request('/api/admin/setting/login', {
    method: 'GET',
  });
}
export async function getAdminThemeConfig() {
  return request('/api/admin/setting/adminTheme', {
    method: 'GET',
  });
}
export async function updateAdminThemeConfig(body) {
  return request('/api/admin/setting/adminTheme', {
    method: 'PUT',
    data: body,
  });
}
export async function resetAdminThemeToDefault() {
  return request('/api/admin/setting/adminTheme/reset', {
    method: 'POST',
  });
}
export async function updateLoginConfig(body) {
  return request('/api/admin/setting/login', {
    method: 'PUT',
    data: body,
  });
}
export async function getLayoutConfig() {
  return request('/api/admin/setting/layout', {
    method: 'GET',
  });
}
export async function updateLayoutConfig(body) {
  return request('/api/admin/setting/layout', {
    method: 'PUT',
    data: body,
  });
}
export async function getFontSetting() {
  return request('/api/admin/setting/font', {
    method: 'GET',
  });
}
export async function updateFontSetting(body) {
  return request('/api/admin/setting/font', {
    method: 'PUT',
    data: body,
  });
}
const COMMENT_ADMIN_BASE = '/api/admin/comment';
const commentPath = (id, suffix = '') =>
  `${COMMENT_ADMIN_BASE}/${encodeURIComponent(String(id))}${suffix}`;

export async function getComments(params, options) {
  return request(COMMENT_ADMIN_BASE, {
    method: 'GET',
    params,
    ...(options || {}),
  });
}
export async function getCommentStats(options) {
  return request(`${COMMENT_ADMIN_BASE}/stats`, {
    method: 'GET',
    ...(options || {}),
  });
}
export async function updateComment(id, body) {
  return request(commentPath(id), {
    method: 'PATCH',
    data: body,
  });
}
export async function batchUpdateComments(ids, action) {
  return request(`${COMMENT_ADMIN_BASE}/batch`, {
    method: 'POST',
    data: { ids, action },
  });
}
export async function deleteComment(id) {
  return request(commentPath(id), {
    method: 'DELETE',
  });
}
export async function purgeComment(id) {
  return request(commentPath(id, '/purge'), {
    method: 'DELETE',
  });
}
export async function replyComment(id, content) {
  return request(commentPath(id, '/reply'), {
    method: 'POST',
    data: { content },
  });
}
export async function getCommentSetting() {
  return request(`${COMMENT_ADMIN_BASE}/setting`, {
    method: 'GET',
  });
}
export async function updateCommentSetting(body) {
  return request(`${COMMENT_ADMIN_BASE}/setting`, {
    method: 'PUT',
    data: body,
  });
}
export async function sendCommentTestMail(to) {
  return request(`${COMMENT_ADMIN_BASE}/notify/test`, {
    method: 'POST',
    data: { to },
  });
}
export async function getISRConfig() {
  return request('/api/admin/isr', {
    method: 'GET',
  });
}
export async function updateISRConfig(body) {
  return request('/api/admin/isr', {
    method: 'PUT',
    data: body,
  });
}
export async function clearCaddyLog() {
  return request('/api/admin/caddy/log', {
    method: 'DELETE',
  });
}
export async function getCaddyConfig() {
  return request('/api/admin/caddy/config', {
    method: 'GET',
  });
}
export async function getCaddyLog() {
  return request('/api/admin/caddy/log', {
    method: 'GET',
  });
}
export async function setHttpsConfig(data) {
  return request('/api/admin/caddy/https', {
    method: 'PUT',
    data: data,
  });
}

export async function fetchInit(body) {
  return request('/api/admin/init', {
    method: 'POST',
    data: body,
  });
}
export async function searchArtclesByLink(link) {
  return request('/api/admin/article/searchByLink', {
    method: 'POST',
    data: {
      link,
    },
  });
}
export async function scanImgsOfArticles() {
  return request('/api/admin/img/scan', {
    method: 'POST',
  });
}
export async function exportAllImgs() {
  return request('/api/admin/img/export', {
    method: 'POST',
  });
}
export async function getPublicMaskSetting() {
  return request('/api/admin/setting/public-mask', {
    method: 'GET',
  });
}
export async function updatePublicMaskSetting(data) {
  return request('/api/admin/setting/public-mask', {
    method: 'PUT',
    data,
  });
}
export async function previewPublicMask(data) {
  return request('/api/admin/setting/public-mask/preview', {
    method: 'POST',
    data,
  });
}
export async function scanPublicMask(data) {
  return request('/api/admin/setting/public-mask/scan', {
    method: 'POST',
    data,
  });
}
export async function downloadImgExport(fileName) {
  return request('/api/admin/img/export/download', {
    method: 'GET',
    params: { name: fileName },
    skipErrorHandler: true,
    responseType: 'blob',
  });
}

export async function login(body, options) {
  return request('/api/admin/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    data: body,
    ...(options || {}),
  });
}
export async function logout(options) {
  return request('/api/admin/auth/logout', {
    method: 'POST',
    ...(options || {}),
  });
}
export async function restore(data, options) {
  return request('/api/admin/auth/restore', {
    method: 'POST',
    data,
    ...(options || {}),
  });
}

export async function createArticle(body) {
  return request('/api/admin/article', {
    method: 'POST',
    data: body,
  });
}

export async function deleteArticle(id) {
  return request(`/api/admin/article/${id}`, {
    method: 'DELETE',
  });
}
export async function createCollaborator(body) {
  return request('/api/admin/collaborator', {
    method: 'POST',
    data: body,
  });
}
export async function createCustomPage(body) {
  return request('/api/admin/customPage', {
    method: 'POST',
    data: body,
  });
}
export async function createCustomFile(path, subPath) {
  return request(`/api/admin/customPage/file?path=${path}&subPath=${subPath}`, {
    method: 'POST',
  });
}
export async function createCustomFolder(path, subPath) {
  return request(`/api/admin/customPage/folder?path=${path}&subPath=${subPath}`, {
    method: 'POST',
  });
}
export async function updateCustomPage(body) {
  return request('/api/admin/customPage', {
    method: 'PUT',
    data: body,
  });
}
export async function updateCustomPageFileInFolder(pathname, filePath, content) {
  return request('/api/admin/customPage/file', {
    method: 'PUT',
    data: {
      pathname,
      filePath,
      content,
    },
  });
}
export async function deleteCustomPageByPath(path) {
  return request('/api/admin/customPage?path=' + path, {
    method: 'DELETE',
  });
}
export async function getCustomPages() {
  return request('/api/admin/customPage/all', {
    method: 'GET',
  });
}
export async function getCustomPageByPath(path) {
  return request('/api/admin/customPage?path=' + path, {
    method: 'GET',
  });
}
export async function getCustomPageFolderTreeByPath(path) {
  return request('/api/admin/customPage/folder?path=' + path, {
    method: 'GET',
  });
}
export async function getCustomPageFileDataByPath(path, key) {
  return request('/api/admin/customPage/file?path=' + path + '&key=' + key, {
    method: 'GET',
  });
}
export async function updateCollaborator(body) {
  return request('/api/admin/collaborator', {
    method: 'PUT',
    data: body,
  });
}
export async function deleteCollaborator(id) {
  return request(`/api/admin/collaborator/${id}`, {
    method: 'DELETE',
  });
}
export async function getAllCollaborators() {
  return request(`/api/admin/collaborator`, {
    method: 'GET',
  });
}

export async function getAllCategories(withAllData = false) {
  return request(`/api/admin/category/all?detail=${withAllData ? 'true' : 'false'}`, {
    method: 'GET',
  });
}
export async function getLog(type, page, pageSize = 10, filters = {}) {
  const query = new URLSearchParams({
    event: String(type),
    pageSize: String(pageSize),
    page: String(page),
  });
  if (filters && typeof filters === 'object') {
    const tokenName =
      typeof filters.tokenName === 'string' ? filters.tokenName.trim() : '';
    const method = typeof filters.method === 'string' ? filters.method.trim() : '';
    if (tokenName) {
      query.set('tokenName', tokenName);
    }
    if (method) {
      query.set('method', method);
    }
  }
  return request(`/api/admin/log?${query.toString()}`, {
    method: 'GET',
  });
}
export async function getSystemLogTail(cursor, limit = 1000) {
  const query = new URLSearchParams({
    event: 'system',
    tail: 'true',
    limit: String(limit),
  });
  if (cursor) {
    query.set('cursor', cursor);
  }
  return request(`/api/admin/log?${query.toString()}`, {
    method: 'GET',
  });
}
export async function updateSiteInfo(body) {
  return request(`/api/admin/meta/site`, {
    method: 'PUT',
    data: body,
  });
}
export async function updateUser(body) {
  return request(`/api/admin/auth`, {
    method: 'PUT',
    data: body,
  });
}
export async function createCategory(body) {
  return request(`/api/admin/category/`, {
    method: 'POST',
    data: body,
  });
}
export async function updateCategory(name, value) {
  return request(`/api/admin/category/${encodeQuerystring(name)}`, {
    method: 'PUT',
    data: value,
  });
}
export async function updateTag(name, value) {
  return request(`/api/admin/tag/${encodeQuerystring(name)}?value=${value}`, {
    method: 'PUT',
  });
}
export async function deleteTag(name) {
  return request(`/api/admin/tag/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}
export async function deleteCategory(name) {
  return request(`/api/admin/category/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}
export async function deleteDraft(id) {
  return request(`/api/admin/draft/${id}`, {
    method: 'DELETE',
  });
}
export async function createDraft(body) {
  return request(`/api/admin/draft`, {
    method: 'POST',
    data: body,
  });
}
export async function publishDraft(id, body) {
  return request(`/api/admin/draft/publish?id=${id}`, {
    method: 'POST',
    data: body,
  });
}
export async function scheduleDraft(id, body) {
  return request(`/api/admin/draft/${id}/schedule`, {
    method: 'POST',
    data: body,
  });
}
export async function createDonate(body) {
  return request(`/api/admin/meta/reward`, {
    method: 'POST',
    data: body,
  });
}
export async function updateLink(body) {
  return request(`/api/admin/meta/link`, {
    method: 'PUT',
    data: body,
  });
}
export async function getLink() {
  return request(`/api/admin/meta/link`, {
    method: 'GET',
  });
}
export async function updateMenu(body) {
  return request(`/api/admin/meta/menu`, {
    method: 'PUT',
    data: body,
  });
}
export async function getMenu() {
  return request(`/api/admin/meta/menu`, {
    method: 'GET',
  });
}

export async function resetMenuToDefault() {
  return request(`/api/admin/meta/menu/reset`, {
    method: 'POST',
  });
}
export async function deleteLink(name) {
  return request(`/api/admin/meta/link/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}

export async function createLink(body) {
  return request(`/api/admin/meta/link`, {
    method: 'POST',
    data: body,
  });
}
export async function updateDonate(body) {
  return request(`/api/admin/meta/reward`, {
    method: 'PUT',
    data: body,
  });
}
export async function deleteDonate(name) {
  return request(`/api/admin/meta/reward/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}
export async function getDonate() {
  return request(`/api/admin/meta/reward`, {
    method: 'GET',
  });
}
export async function updateSocial(body) {
  return request(`/api/admin/meta/social`, {
    method: 'PUT',
    data: body,
  });
}
export async function getSocial() {
  return request(`/api/admin/meta/social`, {
    method: 'GET',
  });
}
export async function getSocialTypes() {
  return request(`/api/admin/meta/social/types`, {
    method: 'GET',
  });
}
export async function getTags() {
  return request(`/api/admin/tag/all`, {
    method: 'GET',
  });
}
export async function getAllCollaboratorsList() {
  return request(`/api/admin/collaborator/list`, {
    method: 'GET',
  });
}
export async function importAll() {
  return request(`/api/admin/backup/import`, {
    method: 'POST',
  });
}
export async function getBackupImportStatus(jobId) {
  return request(`/api/admin/backup/import/status/${jobId}`, {
    method: 'GET',
  });
}
export async function exportAll() {
  return request(`/api/admin/backup/export`, {
    method: 'GET',
    skipErrorHandler: true,
    responseType: 'blob',
  });
}
export async function deleteSocial(name) {
  return request(`/api/admin/meta/social/${encodeQuerystring(name)}`, {
    method: 'DELETE',
  });
}
export async function updateArticle(id, body) {
  return request(`/api/admin/article/${id}`, {
    method: 'PUT',
    data: body,
  });
}
export async function updateDraft(id, body) {
  return request(`/api/admin/draft/${id}`, {
    method: 'PUT',
    data: body,
  });
}
export async function updateAbout(body) {
  return request(`/api/admin/meta/about`, {
    method: 'PUT',
    data: body,
  });
}
export async function getAbout() {
  return request(`/api/admin/meta/about`, {
    method: 'GET',
  });
}
export async function getArticleById(id, options = {}) {
  return request(`/api/admin/article/${id}`, {
    method: 'GET',
    ...options,
  });
}
export async function getArticleRevisions(id, limit = 30) {
  return request(`/api/admin/article/${id}/revisions?limit=${limit}`, {
    method: 'GET',
  });
}
export async function getArticleRevisionById(id, revisionId) {
  return request(`/api/admin/article/${id}/revisions/${revisionId}`, {
    method: 'GET',
  });
}
export async function restoreArticleRevision(id, revisionId) {
  return request(`/api/admin/article/${id}/revisions/${revisionId}/restore`, {
    method: 'POST',
  });
}
export async function getDraftById(id) {
  return request(`/api/admin/draft/${id}`, {
    method: 'GET',
  });
}
export async function getSiteInfo() {
  return request(`/api/admin/meta/site`, {
    method: 'GET',
  });
}
export async function getPublicSiteInfo() {
  return request(`/api/public/site-info`, {
    method: 'GET',
  });
}
export async function getPrivateSiteAccess(token) {
  return request(`/api/public/private-site/access`, {
    method: 'GET',
    headers: { token },
    skipErrorHandler: true,
  });
}
export async function getArticlesByOption(option) {
  const searchParams = new URLSearchParams();
  for (const [k, v] of Object.entries(option)) {
    searchParams.set(k, String(v));
  }
  searchParams.set('toListView', 'true');
  return request(`/api/admin/article?${searchParams.toString()}`, {
    method: 'GET',
  });
}
export async function getImgs(page, pageSize = 10) {
  return request(`/api/admin/img?page=${page}&pageSize=${pageSize}`, {
    method: 'GET',
  });
}
export async function deleteImgBySign(sign) {
  return request(`/api/admin/img/${encodeQuerystring(sign)}`, {
    method: 'DELETE',
  });
}
export async function deleteAllIMG() {
  return request(`/api/admin/img/all/delete`, {
    method: 'DELETE',
  });
}
export async function getStaticSetting() {
  return request(`/api/admin/setting/static`, {
    method: 'GET',
  });
}
export async function updateStaticSetting(data) {
  return request(`/api/admin/setting/static`, {
    method: 'PUT',
    data: data,
  });
}
export async function getDraftsByOption(option) {
  const newQuery = {};
  for (const [k, v] of Object.entries(option)) {
    newQuery[k] = v;
  }
  let queryString = '';
  for (const [k, v] of Object.entries(newQuery)) {
    queryString += `${k}=${v}&`;
  }
  queryString = queryString.substring(0, queryString.length - 1);
  return request(`/api/admin/draft?${queryString}&toListView=true`, {
    method: 'GET',
  });
}
export async function getWelcomeData(tab, overviewNum = 5, viewNum = 5, articleTabNum = 5) {
  return request(
    `/api/admin/analysis?tab=${tab}&viewerDataNum=${viewNum}&overviewDataNum=${overviewNum}&articleTabDataNum=${articleTabNum}`,
    {
      method: 'GET',
    },
  );
}
export async function getWelcomeInsights(days = 7, limit = 5, options = {}) {
  return request(`/api/admin/welcome/insights?days=${days}&limit=${limit}`, {
    method: 'GET',
    skipErrorHandler: true,
    ...(options || {}),
  });
}
export async function getPiplelines() {
  return request(`/api/admin/pipeline`, {
    method: 'GET',
  });
}
export async function getPipelineConfig() {
  return request(`/api/admin/pipeline/config`, {
    method: 'GET',
  });
}
export async function getPipelineById(id) {
  return request(`/api/admin/pipeline/${id}`, {
    method: 'GET',
  });
}
export async function updatePipelineById(id, data) {
  return request(`/api/admin/pipeline/${id}`, {
    method: 'PUT',
    data,
  });
}
export async function deletePipelineById(id) {
  return request(`/api/admin/pipeline/${id}`, {
    method: 'DELETE',
  });
}
export async function createPipeline(data) {
  return request(`/api/admin/pipeline`, {
    method: 'POST',
    data,
  });
}
export async function triggerPipelineById(id, input) {
  return request(`/api/admin/pipeline/trigger/${id}`, {
    method: 'POST',
    data: input,
  });
}
export async function createApiToken(data) {
  return request(`/api/admin/token`, {
    method: 'POST',
    data,
  });
}
export async function deleteApiToken(id) {
  return request(`/api/admin/token/${id}`, {
    method: 'DELETE',
  });
}
export async function getAllApiTokens() {
  return request(`/api/admin/token`, {
    method: 'GET',
  });
}

// 动态相关的API函数
export async function getMoments(option) {
  let queryString = '';
  for (const [k, v] of Object.entries(option)) {
    if (v !== undefined) {
      queryString += `${k}=${v}&`;
    }
  }
  queryString = queryString.substring(0, queryString.length - 1);
  queryString = encodeQuerystring(queryString);

  return request(`/api/admin/moment?${queryString}`, {
    method: 'GET',
  });
}

export async function createMoment(body) {
  return request('/api/admin/moment', {
    method: 'POST',
    data: body,
  });
}

export async function updateMoment(id, body) {
  return request(`/api/admin/moment/${id}`, {
    method: 'PUT',
    data: body,
  });
}

export async function deleteMoment(id) {
  return request(`/api/admin/moment/${id}`, {
    method: 'DELETE',
  });
}

export async function getMomentById(id) {
  return request(`/api/admin/moment/${id}`, {
    method: 'GET',
  });
}

export async function updateCategoriesSort(categories) {
  return request(`/api/admin/category/`, {
    method: 'PUT',
    data: { categories },
  });
}

export async function initializeCategoriesSort() {
  return request(`/api/admin/category/init-sort`, {
    method: 'POST',
  });
}

// 图标管理API
export async function getAllIcons(page, pageSize) {
  const params = page && pageSize ? `?page=${page}&pageSize=${pageSize}` : '';
  return request(`/api/admin/icon${params}`, {
    method: 'GET',
  });
}

export async function getIconByName(name) {
  return request(`/api/admin/icon/${name}`, {
    method: 'GET',
  });
}

export async function createIcon(body) {
  return request('/api/admin/icon', {
    method: 'POST',
    data: body,
  });
}

export async function updateIcon(name, body) {
  return request(`/api/admin/icon/${name}`, {
    method: 'PUT',
    data: body,
  });
}

export async function deleteIcon(name) {
  return request(`/api/admin/icon/${name}`, {
    method: 'DELETE',
  });
}

export async function deleteAllIcons() {
  return request('/api/admin/icon', {
    method: 'DELETE',
  });
}

export async function getAdminLayoutConfig() {
  return request('/api/admin/setting/adminLayout', {
    method: 'GET',
  });
}

export async function updateAdminLayoutConfig(body) {
  return request('/api/admin/setting/adminLayout', {
    method: 'PUT',
    data: body,
  });
}

export async function resetAdminLayoutToDefault() {
  return request('/api/admin/setting/adminLayout/reset', {
    method: 'POST',
  });
}

export async function clearAllData() {
  return request(`/api/admin/backup/clear-all`, {
    method: 'POST',
  });
}

// 私密文档相关API
export async function getDocumentsByOption(params) {
  return request('/api/admin/document', {
    method: 'GET',
    params,
  });
}

export async function getDocumentTree(libraryId) {
  return request('/api/admin/document/tree', {
    method: 'GET',
    params: libraryId ? { library_id: libraryId } : {},
  });
}

export async function getLibraries() {
  return request('/api/admin/document/libraries', {
    method: 'GET',
  });
}

export async function getDocumentsByLibrary(libraryId) {
  return request(`/api/admin/document/library/${libraryId}`, {
    method: 'GET',
  });
}

export async function getDocumentById(id) {
  return request(`/api/admin/document/${id}`, {
    method: 'GET',
  });
}

export async function createDocument(data) {
  return request('/api/admin/document', {
    method: 'POST',
    data,
  });
}

export async function updateDocument(id, data) {
  return request(`/api/admin/document/${id}`, {
    method: 'PUT',
    data,
  });
}

export async function deleteDocument(id) {
  return request(`/api/admin/document/${id}`, {
    method: 'DELETE',
  });
}

export async function moveDocument(id, data) {
  return request(`/api/admin/document/${id}/move`, {
    method: 'PUT',
    data,
  });
}

// 自动备份相关API
export async function getAutoBackupSetting() {
  return request(`/api/admin/auto-backup/setting`, {
    method: 'GET',
  });
}

export async function updateAutoBackupSetting(data) {
  return request(`/api/admin/auto-backup/setting`, {
    method: 'PUT',
    data,
  });
}

export async function triggerAutoBackup() {
  return request(`/api/admin/auto-backup/trigger`, {
    method: 'POST',
  });
}

export async function getAutoBackupFiles() {
  return request(`/api/admin/auto-backup/files`, {
    method: 'GET',
  });
}

// 阿里云盘相关API
export async function getAliyunpanStatus() {
  return request(`/api/admin/auto-backup/aliyunpan/status`, {
    method: 'GET',
  });
}

export async function startAliyunpanLogin() {
  return request(`/api/admin/auto-backup/aliyunpan/login`, {
    method: 'POST',
  });
}

export async function completeAliyunpanLogin() {
  return request(`/api/admin/auto-backup/aliyunpan/complete-login`, {
    method: 'POST',
  });
}

export async function checkAliyunpanLogin() {
  return request(`/api/admin/auto-backup/aliyunpan/check-login`, {
    method: 'POST',
  });
}

export async function logoutAliyunpan() {
  return request(`/api/admin/auto-backup/aliyunpan/logout`, {
    method: 'POST',
  });
}

export async function testAliyunpanConnection() {
  return request(`/api/admin/auto-backup/aliyunpan/test`, {
    method: 'POST',
  });
}

export async function triggerAliyunpanSync() {
  return request(`/api/admin/auto-backup/aliyunpan/sync`, {
    method: 'POST',
  });
}

export async function cleanupDuplicatePathnames() {
  return request('/api/admin/article/cleanup-duplicate-pathnames', {
    method: 'POST',
  });
}

// 导出文档库所有文档
export async function exportLibraryDocuments(libraryId) {
  return request(`/api/admin/document/library/${libraryId}/export`, {
    method: 'GET',
  });
}

// 更新文档库信息
export async function updateLibrary(id, data) {
  return request(`/api/admin/document/${id}`, {
    method: 'PUT',
    data,
  });
}

// 删除文档库
export async function deleteLibrary(id) {
  return request(`/api/admin/document/${id}`, {
    method: 'DELETE',
  });
}

// 文档转换为草稿
export async function convertDocumentToDraft(id, category) {
  return request(`/api/admin/document/${id}/convert-to-draft`, {
    method: 'POST',
    data: { category },
  });
}

// 草稿转换为文档
export async function convertDraftToDocument(id, libraryId, parentId) {
  return request(`/api/admin/draft/${id}/convert-to-document`, {
    method: 'POST',
    data: { libraryId, parentId },
  });
}

// MindMap API
export async function getMindMaps(params) {
  return request('/api/admin/mindmap', {
    method: 'GET',
    params,
  });
}

export async function getMindMapById(id) {
  return request(`/api/admin/mindmap/${id}`, {
    method: 'GET',
  });
}

export async function createMindMap(data) {
  return request('/api/admin/mindmap', {
    method: 'POST',
    data,
  });
}

export async function updateMindMap(id, data) {
  return request(`/api/admin/mindmap/${id}`, {
    method: 'PUT',
    data,
  });
}

export async function deleteMindMap(id) {
  return request(`/api/admin/mindmap/${id}`, {
    method: 'DELETE',
  });
}

export async function searchMindMap(value) {
  return request('/api/admin/mindmap/search', {
    method: 'GET',
    params: { value },
  });
}

export async function incrementMindMapView(id) {
  return request(`/api/admin/mindmap/${id}/view`, {
    method: 'POST',
  });
}

// Search & Semantic Vector API
export async function getSearchSetting() {
  return request('/api/admin/setting/search', {
    method: 'GET',
  });
}

export async function updateSearchSetting(body) {
  return request('/api/admin/setting/search', {
    method: 'PUT',
    data: body,
  });
}

export async function testSearchEmbedding(body) {
  return request('/api/admin/search/test', {
    method: 'POST',
    data: body,
  });
}

export async function getSearchStatus() {
  return request('/api/admin/search/status', {
    method: 'GET',
  });
}

export async function getSearchReindexStatus() {
  return request('/api/admin/search/reindex', {
    method: 'GET',
  });
}

export async function triggerSearchReindex(body) {
  return request('/api/admin/search/reindex', {
    method: 'POST',
    data: body,
  });
}

export async function searchAllContent(params) {
  return request('/api/admin/search/all', {
    method: 'GET',
    params,
  });
}

// Series API
export async function getAdminSeries(params) {
  return request('/api/admin/series', {
    method: 'GET',
    params,
  });
}

export async function getAdminSeriesById(id) {
  return request(`/api/admin/series/${id}`, {
    method: 'GET',
  });
}

export async function createAdminSeries(data) {
  return request('/api/admin/series', {
    method: 'POST',
    data,
  });
}

export async function updateAdminSeries(id, data) {
  return request(`/api/admin/series/${id}`, {
    method: 'PATCH',
    data,
  });
}

export async function deleteAdminSeries(id) {
  return request(`/api/admin/series/${id}`, {
    method: 'DELETE',
  });
}

export async function setAdminSeriesItems(id, data) {
  return request(`/api/admin/series/${id}/items`, {
    method: 'PUT',
    data,
  });
}
