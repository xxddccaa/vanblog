import { Logger } from '@nestjs/common';
import { CountTask } from './count.task';

describe('CountTask', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('updates total words on a normal interval trigger', async () => {
    const updateTotalWords = jest.fn().mockResolvedValue(undefined);
    const task = new CountTask({ updateTotalWords } as any);

    await expect(task.handleCron()).resolves.toBe(true);

    expect(updateTotalWords).toHaveBeenCalledTimes(1);
    expect(updateTotalWords).toHaveBeenCalledWith('定时任务');
  });

  it('skips overlapping triggers while a previous run is still in progress', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    let resolveFirstRun!: () => void;
    const updateTotalWords = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveFirstRun = resolve;
        }),
    );
    const task = new CountTask({ updateTotalWords } as any);

    const firstRun = task.handleCron();
    const overlappingRun = await task.handleCron();

    expect(overlappingRun).toBe(false);
    expect(updateTotalWords).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Previous word count update is still running; skipping overlapping trigger',
    );

    resolveFirstRun();
    await expect(firstRun).resolves.toBe(true);

    updateTotalWords.mockResolvedValueOnce(undefined);
    await expect(task.handleCron()).resolves.toBe(true);
    expect(updateTotalWords).toHaveBeenCalledTimes(2);
  });

  it('releases the reentrancy lock and logs the error when updateTotalWords fails', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const failure = new Error('database timeout');
    const updateTotalWords = jest
      .fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(undefined);
    const task = new CountTask({ updateTotalWords } as any);

    await expect(task.handleCron()).resolves.toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(
      'Scheduled word count update failed: database timeout',
      failure.stack,
    );

    await expect(task.handleCron()).resolves.toBe(true);
    expect(updateTotalWords).toHaveBeenCalledTimes(2);
  });
});
