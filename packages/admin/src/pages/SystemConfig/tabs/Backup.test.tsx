import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message, Modal } from 'antd';
import type React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = {
  exportAll: vi.fn(),
  clearAllData: vi.fn(),
  getBackupImportStatus: vi.fn(),
};

vi.mock('@/services/van-blog/api', () => ({
  exportAll: () => mockState.exportAll(),
  clearAllData: () => mockState.clearAllData(),
  getBackupImportStatus: (jobId: string) => mockState.getBackupImportStatus(jobId),
}));

vi.mock('@/components/HelpTip', () => ({
  default: () => null,
}));

let BackupTab: React.ComponentType;

beforeAll(async () => {
  const mod = await import('./Backup');
  BackupTab = mod.default;
}, 60000);

describe('SystemConfig BackupTab', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  let createObjectURLSpy: ReturnType<typeof vi.fn>;
  let revokeObjectURLSpy: ReturnType<typeof vi.fn>;
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    createObjectURLSpy = vi.fn(() => 'blob:vanblog-backup-export');
    revokeObjectURLSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURLSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURLSpy,
    });
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.spyOn(message, 'success').mockImplementation((() => () => {}) as any);
    vi.spyOn(message, 'error').mockImplementation((() => () => {}) as any);
  });

  afterEach(() => {
    cleanup();
    clickSpy.mockRestore();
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
  });

  it('revokes the exported backup blob URL after a delay on success', async () => {
    const originalSetTimeout = window.setTimeout.bind(window);
    const revokeTimers: Array<{ fn: () => void; ms: number }> = [];
    let insideExport = false;
    // Capture only the timer scheduled between createObjectURL and message.success.
    const setTimeoutSpy = vi
      .spyOn(window, 'setTimeout')
      .mockImplementation(((fn: any, ms: any, ...args: any[]) => {
        if (insideExport) {
          revokeTimers.push({ fn: () => fn(...args), ms: Number(ms) });
          return 1 as any;
        }
        return originalSetTimeout(fn, ms, ...args);
      }) as any);
    createObjectURLSpy.mockImplementationOnce(() => {
      insideExport = true;
      return 'blob:vanblog-backup-export';
    });
    vi.spyOn(message, 'success').mockImplementationOnce((() => {
      insideExport = false;
      return () => {};
    }) as any);
    const blob = new Blob([JSON.stringify({ ok: true })], { type: 'application/json' });
    mockState.exportAll.mockResolvedValueOnce(blob);

    try {
      render(<BackupTab />);
      fireEvent.click(screen.getByRole('button', { name: /导出站点 JSON/ }));

      await waitFor(() => {
        expect(createObjectURLSpy).toHaveBeenCalledWith(blob);
        expect(clickSpy).toHaveBeenCalledTimes(1);
        expect(message.success).toHaveBeenCalledWith('备份文件导出成功！');
      });

      expect(revokeObjectURLSpy).not.toHaveBeenCalled();
      expect(revokeTimers).toHaveLength(1);
      expect(revokeTimers[0].ms).toBe(1000);

      revokeTimers[0].fn();
      expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:vanblog-backup-export');
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it('immediately revokes the blob URL when triggering download throws', async () => {
    const blob = new Blob([JSON.stringify({ ok: true })], { type: 'application/json' });
    mockState.exportAll.mockResolvedValueOnce(blob);
    clickSpy.mockImplementationOnce(() => {
      throw new Error('download blocked');
    });

    render(<BackupTab />);
    fireEvent.click(screen.getByRole('button', { name: /导出站点 JSON/ }));

    await waitFor(() => {
      expect(createObjectURLSpy).toHaveBeenCalledWith(blob);
      expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:vanblog-backup-export');
      expect(message.error).toHaveBeenCalledWith('导出失败：download blocked');
    });
  });

  it('does not call revokeObjectURL when exportAll fails before creating a blob URL', async () => {
    mockState.exportAll.mockRejectedValueOnce(new Error('network error'));

    render(<BackupTab />);
    fireEvent.click(screen.getByRole('button', { name: /导出站点 JSON/ }));

    await waitFor(() => {
      expect(message.error).toHaveBeenCalledWith('导出失败：network error');
    });
    expect(createObjectURLSpy).not.toHaveBeenCalled();
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();
  });

  it('serializes backup import polling with chained setTimeout and ignores responses after unmount', async () => {
    vi.useFakeTimers();
    const originalXHR = window.XMLHttpRequest;
    const modalSuccessSpy = vi.spyOn(Modal, 'success').mockImplementation((() => ({})) as any);
    const modalErrorSpy = vi.spyOn(Modal, 'error').mockImplementation((() => ({})) as any);
    const modalConfirmSpy = vi.spyOn(Modal, 'confirm').mockImplementation(((config: any) => {
      config?.onOk?.();
      return {} as any;
    }) as any);

    class FakeXHR {
      status = 200;
      responseText = JSON.stringify({ statusCode: 202, data: { jobId: 'job-1' } });
      response = this.responseText;
      upload: Record<string, any> = {};
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getAllResponseHeaders() {
        return 'content-type: application/json\r\n';
      }
      send() {
        this.onload?.();
      }
      abort() {}
    }

    (window as any).XMLHttpRequest = FakeXHR;

    let resolvePoll1!: (val: any) => void;
    let resolvePoll2!: (val: any) => void;
    mockState.getBackupImportStatus
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePoll1 = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePoll2 = resolve;
          }),
      );

    try {
      const { container, unmount } = render(<BackupTab />);
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      expect(fileInput).toBeTruthy();

      const backupFile = new File(['{}'], 'backup.json', { type: 'application/json' });
      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [backupFile] } });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(modalConfirmSpy).toHaveBeenCalledTimes(1);
      expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(1);
      expect(mockState.getBackupImportStatus).toHaveBeenCalledWith('job-1');

      // Advancing past multiple poll intervals while poll #1 is pending must not overlap requests.
      await act(async () => {
        vi.advanceTimersByTime(5000);
        await Promise.resolve();
      });
      expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(1);

      // Resolving poll #1 as running schedules poll #2 only after 1500ms.
      await act(async () => {
        resolvePoll1({
          statusCode: 200,
          data: { status: 'running', progress: 40, message: 'importing' },
        });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(1);

      await act(async () => {
        vi.advanceTimersByTime(1499);
        await Promise.resolve();
      });
      expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(1);

      await act(async () => {
        vi.advanceTimersByTime(1);
        await Promise.resolve();
      });
      expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(2);

      // Unmounting while poll #2 is in flight must ignore the late completion response.
      unmount();
      await act(async () => {
        resolvePoll2({
          statusCode: 200,
          data: { status: 'completed', progress: 100, result: {} },
        });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(modalSuccessSpy).not.toHaveBeenCalled();
      expect(modalErrorSpy).not.toHaveBeenCalled();
      expect(message.error).not.toHaveBeenCalled();
    } finally {
      (window as any).XMLHttpRequest = originalXHR;
      modalSuccessSpy.mockRestore();
      modalErrorSpy.mockRestore();
      modalConfirmSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('aborts JSON backup upload when the user cancels the overwrite confirmation', async () => {
    const sendSpy = vi.fn();
    const originalXHR = window.XMLHttpRequest;
    const modalConfirmSpy = vi.spyOn(Modal, 'confirm').mockImplementation(((config: any) => {
      config?.onCancel?.();
      return {} as any;
    }) as any);

    class FakeXHR {
      upload: Record<string, any> = {};
      open() {}
      setRequestHeader() {}
      send = sendSpy;
      abort() {}
    }
    (window as any).XMLHttpRequest = FakeXHR;

    try {
      const { container } = render(<BackupTab />);
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const backupFile = new File(['{}'], 'backup.json', { type: 'application/json' });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [backupFile] } });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(modalConfirmSpy).toHaveBeenCalledTimes(1);
      expect(sendSpy).not.toHaveBeenCalled();
    } finally {
      (window as any).XMLHttpRequest = originalXHR;
      modalConfirmSpy.mockRestore();
    }
  });

  it('tolerates up to 3 consecutive polling errors with backoff, resets on recovery, and aborts on the 4th error', async () => {
    vi.useFakeTimers();
    const originalXHR = window.XMLHttpRequest;
    const modalSuccessSpy = vi.spyOn(Modal, 'success').mockImplementation((() => ({})) as any);
    const modalErrorSpy = vi.spyOn(Modal, 'error').mockImplementation((() => ({})) as any);
    const modalConfirmSpy = vi.spyOn(Modal, 'confirm').mockImplementation(((config: any) => {
      config?.onOk?.();
      return {} as any;
    }) as any);

    class FakeXHR {
      status = 200;
      responseText = JSON.stringify({ statusCode: 202, data: { jobId: 'job-retry' } });
      response = this.responseText;
      upload: Record<string, any> = {};
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getAllResponseHeaders() {
        return 'content-type: application/json\r\n';
      }
      send() {
        this.onload?.();
      }
      abort() {}
    }

    (window as any).XMLHttpRequest = FakeXHR;

    mockState.getBackupImportStatus
      .mockRejectedValueOnce(new Error('blip 1'))
      .mockRejectedValueOnce(new Error('blip 2'))
      .mockRejectedValueOnce(new Error('blip 3'))
      .mockResolvedValueOnce({
        statusCode: 200,
        data: { status: 'running', progress: 50, message: 'recovered' },
      })
      .mockRejectedValueOnce(new Error('fail 1'))
      .mockRejectedValueOnce(new Error('fail 2'))
      .mockRejectedValueOnce(new Error('fail 3'))
      .mockRejectedValueOnce(new Error('fail 4'));

    try {
      const { container } = render(<BackupTab />);
      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      const backupFile = new File(['{}'], 'backup.json', { type: 'application/json' });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [backupFile] } });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(1);
      expect(message.error).not.toHaveBeenCalled();

      // Retry delays scale as 1500ms, 3000ms, 4500ms across the 3 tolerated failures.
      for (const [delay, expectedCalls] of [
        [1500, 2],
        [3000, 3],
        [4500, 4],
      ] as const) {
        await act(async () => {
          vi.advanceTimersByTime(delay - 1);
          await Promise.resolve();
        });
        expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(expectedCalls - 1);

        await act(async () => {
          vi.advanceTimersByTime(1);
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(expectedCalls);
        expect(message.error).not.toHaveBeenCalled();
      }

      // Call #4 succeeded and reset the error counter, so the next poll runs after 1500ms.
      for (const [delay, expectedCalls] of [
        [1500, 5],
        [1500, 6],
        [3000, 7],
        [4500, 8],
      ] as const) {
        await act(async () => {
          vi.advanceTimersByTime(delay);
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(expectedCalls);
      }

      expect(message.error).toHaveBeenCalledTimes(1);
      expect(message.error).toHaveBeenCalledWith('fail 4');

      // Polling must stop after the 4th consecutive failure.
      await act(async () => {
        vi.advanceTimersByTime(10000);
        await Promise.resolve();
      });
      expect(mockState.getBackupImportStatus).toHaveBeenCalledTimes(8);
    } finally {
      (window as any).XMLHttpRequest = originalXHR;
      modalSuccessSpy.mockRestore();
      modalErrorSpy.mockRestore();
      modalConfirmSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
