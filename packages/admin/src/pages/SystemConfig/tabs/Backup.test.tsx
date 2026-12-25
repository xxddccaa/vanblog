import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { message } from 'antd';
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
});
