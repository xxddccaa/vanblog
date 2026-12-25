import { message } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clipboardModule from '@/services/van-blog/clipboard';
import { imgUploadPlugin, uploadImg } from './imgUpload';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createEditorContext() {
  return {
    appendBlock: vi.fn(() => ({ line: 0, ch: 0 })),
    editor: {
      setSelection: vi.fn(),
      focus: vi.fn(),
    },
    codemirror: {
      Pos: vi.fn((line: number) => ({ line, ch: 0 })),
    },
  };
}

describe('imgUploadPlugin', () => {
  const originalFetch = global.fetch;
  let getClipboardSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let warningSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    window.localStorage.setItem('token', 'test-token');
    getClipboardSpy = vi.spyOn(clipboardModule, 'getClipboardContents');
    errorSpy = vi.spyOn(message, 'error').mockImplementation((() => () => {}) as any);
    warningSpy = vi.spyOn(message, 'warning').mockImplementation((() => () => {}) as any);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    window.localStorage.clear();
  });

  it('keeps loading active until clipboard upload settles and encodes spaces, unicode, and parens once', async () => {
    const file = new File(['img-bytes'], 'shot.png', { type: 'image/png' });
    const uploadDeferred = createDeferred<any>();
    getClipboardSpy.mockResolvedValue(file);
    global.fetch = vi.fn(() => uploadDeferred.promise) as any;

    const setLoading = vi.fn();
    const plugin = imgUploadPlugin(setLoading);
    const ctx = createEditorContext();

    const actionPromise = (plugin.actions![0].handler as any).click(ctx);
    await Promise.resolve();
    await Promise.resolve();

    expect(setLoading).toHaveBeenCalledWith(true);
    expect(setLoading).not.toHaveBeenCalledWith(false);

    uploadDeferred.resolve({
      json: async () => ({
        statusCode: 200,
        data: { src: '/static/img/my photo(1) 图片.png' },
      }),
    });
    await actionPromise;

    expect(ctx.appendBlock).toHaveBeenCalledWith(
      '![shot.png](/static/img/my%20photo%281%29%20%E5%9B%BE%E7%89%87.png "shot.png")',
    );
    expect(ctx.editor.focus).toHaveBeenCalledTimes(1);
    expect(setLoading).toHaveBeenLastCalledWith(false);
  });

  it('warns and clears loading when clipboard contains no image or rejects', async () => {
    const setLoading = vi.fn();
    const plugin = imgUploadPlugin(setLoading);
    const ctx = createEditorContext();

    getClipboardSpy.mockResolvedValueOnce(null);
    await (plugin.actions![0].handler as any).click(ctx);
    expect(warningSpy).toHaveBeenCalledWith('剪切板没的图片！');
    expect(setLoading).toHaveBeenLastCalledWith(false);

    getClipboardSpy.mockRejectedValueOnce(new Error('permission denied'));
    await (plugin.actions![0].handler as any).click(ctx);
    expect(warningSpy).toHaveBeenCalledWith('剪切板图片上传失败！');
    expect(setLoading).toHaveBeenLastCalledWith(false);
    expect(ctx.appendBlock).not.toHaveBeenCalled();
  });

  it('shows error and skips insertion when upload fails or returns non-200 status', async () => {
    const file = new File(['img-bytes'], 'broken.png', { type: 'image/png' });
    getClipboardSpy.mockResolvedValue(file);
    global.fetch = vi.fn().mockResolvedValueOnce({
      json: async () => ({ statusCode: 500 }),
    }) as any;

    const setLoading = vi.fn();
    const plugin = imgUploadPlugin(setLoading);
    const ctx = createEditorContext();

    await (plugin.actions![0].handler as any).click(ctx);
    expect(errorSpy).toHaveBeenCalledWith('上传失败！');
    expect(ctx.appendBlock).not.toHaveBeenCalled();
    expect(setLoading).toHaveBeenLastCalledWith(false);

    global.fetch = vi.fn().mockRejectedValueOnce(new Error('network error')) as any;
    await expect(uploadImg(file)).resolves.toBeNull();
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });
});
