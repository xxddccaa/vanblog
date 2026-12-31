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
  return new Promise((resolve, reject) => {
    const result = checkDemo();
    if (!result) {
      reject(new Error('Demo site does not allow deletion'));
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
          if (summary.succeeded === 0) {
            reject(new Error(summary.lastError || 'Batch delete failed'));
            return;
          }
        }
        resolve(summary.succeeded > 0);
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

export const batchExport = async (ids: string[], isDraft = false) => {
  for (const id of ids) {
    await exportEachById(id, isDraft);
  }
};

export const downloadContentRecord = (obj: any, fallbackTitle = 'export') => {
  const safeTitle = String(obj?.title || fallbackTitle || 'export');
  const isHtml = obj?.contentFormat === 'html';
  const body = isHtml ? String(obj?.content || '') : parseObjToMarkdown(obj);
  const blob = isHtml
    ? new Blob([body], { type: 'text/html;charset=utf-8' })
    : new Blob([body]);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeTitle}.${isHtml ? 'html' : 'md'}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const exportEachById = async (id: string, isDraft = false) => {
  const fn = isDraft ? getDraftById : getArticleById;
  const { data: obj } = await fn(id);
  downloadContentRecord(obj, id);
};
