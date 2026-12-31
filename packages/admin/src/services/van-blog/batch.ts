import JSZip from 'jszip';
import { checkDemo } from './check';
import { parseObjToMarkdown } from './markdownExport';
import { getArticleById, deleteArticle, deleteDraft, getDraftById, deleteMoment } from './api';
import { getAdminApiErrorMessage, isAdminApiSuccess, request } from '../request';
import { message, Modal } from 'antd';

const BATCH_CONCURRENCY = 4;

async function runBoundedDelete(
  ids: string[],
  deleteOne: (id: string) => Promise<any>,
): Promise<{ succeeded: number; failed: number; lastError: string }> {
  const queue = [...ids];
  let succeeded = 0;
  let failed = 0;
  let lastError = '';

  const worker = async () => {
    while (queue.length > 0) {
      const id = queue.shift();
      if (id === undefined) {
        break;
      }
      try {
        const res = await deleteOne(id);
        if (isAdminApiSuccess(res)) {
          succeeded += 1;
        } else {
          failed += 1;
          lastError = getAdminApiErrorMessage(res, '删除失败');
        }
      } catch (error) {
        failed += 1;
        lastError = error instanceof Error ? error.message : '删除失败';
      }
    }
  };

  const workers = Array.from({ length: Math.min(BATCH_CONCURRENCY, queue.length) }, () => worker());
  await Promise.all(workers);
  return { succeeded, failed, lastError };
}

function confirmBatchDelete(
  ids: string[],
  title: string,
  content: string,
  deleteOne: (id: string) => Promise<any>,
): Promise<boolean> {
  return new Promise((resolve) => {
    const result = checkDemo();
    if (!result) {
      resolve(false);
      return;
    }
    if (!Array.isArray(ids) || ids.length === 0) {
      resolve(false);
      return;
    }
    Modal.confirm({
      title,
      content,
      onOk: async () => {
        const summary = await runBoundedDelete(ids, deleteOne);
        if (summary.failed > 0) {
          message.error(
            `已删除 ${summary.succeeded} 项，失败 ${summary.failed} 项${summary.lastError ? `：${summary.lastError}` : ''}`,
          );
          resolve(summary.succeeded > 0);
          return;
        }
        if (summary.succeeded > 0) {
          message.success('批量删除成功！');
          resolve(true);
          return;
        }
        resolve(false);
      },
      onCancel: () => {
        resolve(false);
      },
    });
  });
}

export const batchDelete = (ids: string[], isDraft = false) => {
  const fn = isDraft ? deleteDraft : deleteArticle;
  return confirmBatchDelete(ids, '确定要删除选中内容吗？', '删除后无法恢复', fn);
};

export const batchDeleteMoments = (ids: string[]) =>
  confirmBatchDelete(ids, '确定要删除选中的动态吗？', '删除后无法恢复', deleteMoment);

export const batchDeleteNavTools = (ids: string[]) =>
  confirmBatchDelete(ids, '确定要删除选中的工具吗？', '删除后无法恢复', (id) =>
    request(`/api/admin/nav-tool/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  );

export const batchDeleteNavCategories = (ids: string[]) =>
  confirmBatchDelete(
    ids,
    '确定要删除选中的分类吗？',
    '删除前请确保这些分类下没有工具',
    (id) =>
      request(`/api/admin/nav-category/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  );

export function sanitizeExportFilename(rawTitle: string, fallback = 'export'): string {
  const cleaned = String(rawTitle || fallback || 'export')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

function triggerDownloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const batchExport = async (ids: string[], isDraft = false) => {
  if (!Array.isArray(ids) || ids.length === 0) {
    return;
  }
  if (ids.length === 1) {
    await exportEachById(ids[0], isDraft);
    return;
  }

  const fn = isDraft ? getDraftById : getArticleById;
  const zip = new JSZip();
  const usedNames = new Map<string, number>();
  let exportedCount = 0;

  for (const id of ids) {
    try {
      const res = await fn(id);
      const obj = res?.data;
      if (!obj) {
        continue;
      }
      const isHtml = obj?.contentFormat === 'html';
      const ext = isHtml ? 'html' : 'md';
      const baseName = sanitizeExportFilename(obj?.title, String(id));
      const key = `${baseName.toLowerCase()}.${ext}`;
      const seen = usedNames.get(key) || 0;
      usedNames.set(key, seen + 1);
      const fileName = seen === 0 ? `${baseName}.${ext}` : `${baseName}-${seen}.${ext}`;
      const body = isHtml ? String(obj?.content || '') : parseObjToMarkdown(obj);
      zip.file(fileName, body);
      exportedCount += 1;
    } catch {
      // Continue exporting remaining items if one record fails to fetch.
    }
  }

  if (exportedCount === 0) {
    message.error('未能导出任何内容，请重试');
    return;
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const prefix = isDraft ? 'drafts' : 'articles';
  triggerDownloadBlob(blob, `vanblog-${prefix}-${stamp}.zip`);
  message.success(`已打包导出 ${exportedCount} 项内容为 ZIP`);
};

export const downloadContentRecord = (obj: any, fallbackTitle = 'export') => {
  const safeTitle = sanitizeExportFilename(obj?.title, fallbackTitle);
  const isHtml = obj?.contentFormat === 'html';
  const body = isHtml ? String(obj?.content || '') : parseObjToMarkdown(obj);
  const blob = isHtml
    ? new Blob([body], { type: 'text/html;charset=utf-8' })
    : new Blob([body]);
  triggerDownloadBlob(blob, `${safeTitle}.${isHtml ? 'html' : 'md'}`);
};

export const exportEachById = async (id: string, isDraft = false) => {
  const fn = isDraft ? getDraftById : getArticleById;
  const { data: obj } = await fn(id);
  downloadContentRecord(obj, id);
};
