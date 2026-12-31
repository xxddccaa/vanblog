import { message, Modal } from 'antd';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
  deleteArticle: vi.fn(),
  getArticleById: vi.fn(),
  request: vi.fn(),
};

vi.mock('./check', () => ({
  checkDemo: () => true,
}));

vi.mock('./api', () => ({
  deleteArticle: (...args: any[]) => mockState.deleteArticle(...args),
  deleteDraft: vi.fn(),
  deleteMoment: vi.fn(),
  getArticleById: (...args: any[]) => mockState.getArticleById(...args),
  getDraftById: vi.fn(),
}));

vi.mock('../request', () => ({
  request: (...args: any[]) => mockState.request(...args),
  isAdminApiSuccess: (res: any) => !(typeof res?.statusCode === 'number' && res.statusCode >= 400),
  getAdminApiErrorMessage: (res: any, fallback: string) => res?.message || fallback,
}));

let batchDelete: (ids: string[], isDraft?: boolean) => Promise<boolean>;
let batchDeleteNavTools: (ids: string[]) => Promise<boolean>;
let batchExport: (ids: string[], isDraft?: boolean) => Promise<void>;

beforeAll(async () => {
  const mod = await import('./batch');
  batchDelete = mod.batchDelete;
  batchDeleteNavTools = mod.batchDeleteNavTools;
  batchExport = mod.batchExport;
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

  it('bundles multiple exported articles into a single ZIP archive with deduplicated filenames', async () => {
    const JSZip = (await import('jszip')).default;
    let capturedBlob: Blob | null = null;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn((blob: Blob) => {
        capturedBlob = blob;
        return 'blob:mock-zip';
      }),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      mockState.getArticleById
        .mockResolvedValueOnce({
          data: { id: 1, title: 'Same/Title', content: '# One', contentFormat: 'markdown' },
        })
        .mockResolvedValueOnce({
          data: { id: 2, title: 'Same/Title', content: '# Two', contentFormat: 'markdown' },
        })
        .mockResolvedValueOnce({
          data: { id: 3, title: 'Widget', content: '<h1>App</h1>', contentFormat: 'html' },
        });

      await batchExport(['1', '2', '3']);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(capturedBlob).toBeTruthy();

      const zipBuf = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(capturedBlob!);
      });
      const loaded = await JSZip.loadAsync(zipBuf);
      const filenames = Object.keys(loaded.files).sort();
      expect(filenames).toEqual(['Same_Title-1.md', 'Same_Title.md', 'Widget.html']);
      expect(await loaded.file('Widget.html')!.async('string')).toBe('<h1>App</h1>');
      expect(successSpy).toHaveBeenCalledWith('已打包导出 3 项内容为 ZIP');
    } finally {
      anchorClickSpy.mockRestore();
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: originalCreateObjectURL,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: originalRevokeObjectURL,
      });
    }
  });
});
