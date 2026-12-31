import { message, Modal } from 'antd';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
  deleteArticle: vi.fn(),
  request: vi.fn(),
};

vi.mock('./check', () => ({
  checkDemo: () => true,
}));

vi.mock('./api', () => ({
  deleteArticle: (...args: any[]) => mockState.deleteArticle(...args),
  deleteDraft: vi.fn(),
  deleteMoment: vi.fn(),
  getArticleById: vi.fn(),
  getDraftById: vi.fn(),
}));

vi.mock('../request', () => ({
  request: (...args: any[]) => mockState.request(...args),
  isAdminApiSuccess: (res: any) => !(typeof res?.statusCode === 'number' && res.statusCode >= 400),
  getAdminApiErrorMessage: (res: any, fallback: string) => res?.message || fallback,
}));

let batchDelete: (ids: string[], isDraft?: boolean) => Promise<boolean>;
let batchDeleteNavTools: (ids: string[]) => Promise<boolean>;

beforeAll(async () => {
  const mod = await import('./batch');
  batchDelete = mod.batchDelete;
  batchDeleteNavTools = mod.batchDeleteNavTools;
}, 60000);

describe('batch operations', () => {
  let confirmSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let successSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockState.deleteArticle = vi.fn();
    mockState.request = vi.fn();
    confirmSpy = vi.spyOn(Modal, 'confirm').mockImplementation((() => ({})) as any);
    errorSpy = vi.spyOn(message, 'error').mockImplementation((() => () => {}) as any);
    successSpy = vi.spyOn(message, 'success').mockImplementation((() => () => {}) as any);
  });

  afterEach(() => {
    confirmSpy.mockRestore();
    errorSpy.mockRestore();
    successSpy.mockRestore();
  });

  it('resolves false without showing toasts when ids list is empty', async () => {
    await expect(batchDelete([])).resolves.toBe(false);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(successSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('resolves false without showing toasts when the confirmation modal is cancelled', async () => {
    confirmSpy.mockImplementationOnce(((config: any) => {
      config?.onCancel?.();
      return {} as any;
    }) as any);

    await expect(batchDelete(['1', '2'])).resolves.toBe(false);
    expect(mockState.deleteArticle).not.toHaveBeenCalled();
    expect(successSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('resolves false and shows only an error toast when all deletions fail', async () => {
    mockState.deleteArticle.mockResolvedValue({ statusCode: 500, message: 'Server error' });
    confirmSpy.mockImplementationOnce(((config: any) => {
      void config?.onOk?.();
      return {} as any;
    }) as any);

    await expect(batchDelete(['1'])).resolves.toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('失败 1 项'));
    expect(successSpy).not.toHaveBeenCalled();
  });

  it('resolves true on partial failures while showing only the error summary toast', async () => {
    mockState.deleteArticle
      .mockResolvedValueOnce({ statusCode: 200 })
      .mockResolvedValueOnce({ statusCode: 500, message: 'Locked' });
    confirmSpy.mockImplementationOnce(((config: any) => {
      void config?.onOk?.();
      return {} as any;
    }) as any);

    await expect(batchDelete(['1', '2'])).resolves.toBe(true);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('已删除 1 项，失败 1 项'));
    expect(successSpy).not.toHaveBeenCalled();
  });

  it('uses request() instead of raw fetch and shows success toast when all deletions succeed', async () => {
    mockState.request.mockResolvedValue({ statusCode: 200 });
    confirmSpy.mockImplementationOnce(((config: any) => {
      void config?.onOk?.();
      return {} as any;
    }) as any);

    await expect(batchDeleteNavTools(['tool/1'])).resolves.toBe(true);
    expect(mockState.request).toHaveBeenCalledWith('/api/admin/nav-tool/tool%2F1', {
      method: 'DELETE',
    });
    expect(successSpy).toHaveBeenCalledWith('批量删除成功！');
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
