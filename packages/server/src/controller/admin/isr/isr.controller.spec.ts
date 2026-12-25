import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AccessGuard } from 'src/provider/access/access.guard';
import { TokenGuard } from 'src/provider/auth/token.guard';
import { ISRController } from './isr.controller';

describe('ISRController', () => {
  const createDeps = () => ({
    isrProvider: {
      activeAll: jest.fn().mockResolvedValue(undefined),
    },
    settingProvider: {
      updateISRSetting: jest.fn().mockResolvedValue(undefined),
      getISRSetting: jest.fn().mockResolvedValue({ mode: 'onDemand', delay: 60 }),
    },
    websiteProvider: {
      restart: jest.fn().mockResolvedValue(undefined),
    },
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('protects all routes with AdminGuard (jwt, TokenGuard, AccessGuard)', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, ISRController);
    expect(guards).toHaveLength(3);
    expect(guards[1]).toBe(TokenGuard);
    expect(guards[2]).toBe(AccessGuard);
  });

  it('triggers a forced full-site ISR run on POST', async () => {
    const { isrProvider, settingProvider, websiteProvider } = createDeps();
    const controller = new ISRController(
      isrProvider as any,
      settingProvider as any,
      websiteProvider as any,
    );

    await expect(controller.activeISR()).resolves.toEqual({
      statusCode: 200,
      data: '触发成功！',
    });
    expect(isrProvider.activeAll).toHaveBeenCalledWith('手动触发 ISR', undefined, {
      forceActice: true,
    });
  });

  it('persists ISR settings before restarting the website on PUT', async () => {
    const order: string[] = [];
    const { isrProvider, settingProvider, websiteProvider } = createDeps();
    settingProvider.updateISRSetting.mockImplementation(async () => {
      order.push('update');
    });
    websiteProvider.restart.mockImplementation(async () => {
      order.push('restart');
    });
    const controller = new ISRController(
      isrProvider as any,
      settingProvider as any,
      websiteProvider as any,
    );

    const dto = { mode: 'delay' as const, delay: 120 };
    await expect(controller.updateISRSetting(dto)).resolves.toEqual({
      statusCode: 200,
      data: '更新成功！',
    });
    expect(settingProvider.updateISRSetting).toHaveBeenCalledWith(dto);
    expect(websiteProvider.restart).toHaveBeenCalledWith('更新 ISR 配置');
    expect(order).toEqual(['update', 'restart']);
  });

  it('does not restart the website when updating ISR settings fails', async () => {
    const { isrProvider, settingProvider, websiteProvider } = createDeps();
    settingProvider.updateISRSetting.mockRejectedValueOnce(new Error('invalid config'));
    const controller = new ISRController(
      isrProvider as any,
      settingProvider as any,
      websiteProvider as any,
    );

    await expect(controller.updateISRSetting({ mode: 'onDemand', delay: 30 })).rejects.toThrow(
      'invalid config',
    );
    expect(websiteProvider.restart).not.toHaveBeenCalled();
  });

  it('returns the current ISR setting on GET and propagates provider errors', async () => {
    const { isrProvider, settingProvider, websiteProvider } = createDeps();
    const controller = new ISRController(
      isrProvider as any,
      settingProvider as any,
      websiteProvider as any,
    );

    await expect(controller.getISRSetting()).resolves.toEqual({
      statusCode: 200,
      data: { mode: 'onDemand', delay: 60 },
    });

    settingProvider.getISRSetting.mockRejectedValueOnce(new Error('storage offline'));
    await expect(controller.getISRSetting()).rejects.toThrow('storage offline');
  });
});
