import { NotFoundException } from '@nestjs/common';
import { MomentProvider } from './moment.provider';

describe('MomentProvider', () => {
  it('queries structured storage and projects public vs admin views cleanly', async () => {
    const queryMoments = jest.fn().mockResolvedValue({
      moments: [
        { _id: 'rec-1', id: 1, content: 'hello', deleted: false },
        { _id: 'rec-2', id: 2, content: 'world', deleted: false },
      ],
      total: 2,
    });

    const provider = new MomentProvider({ queryMoments } as any);
    const adminResult = await provider.getByOption({ page: 1, pageSize: -1 }, false);
    const publicResult = await provider.getByOption({ page: 1, pageSize: 10 }, true);

    expect(adminResult.total).toBe(2);
    expect(adminResult.moments[0]).toEqual({ id: 1, content: 'hello', deleted: false });
    expect(publicResult.moments[0]).toEqual({ id: 1, content: 'hello' });
    expect(publicResult.moments[0]).not.toHaveProperty('deleted');
    expect(publicResult.moments[0]).not.toHaveProperty('_id');
  });

  it('returns no moments for blank searches without querying storage', async () => {
    const searchMoments = jest.fn().mockResolvedValue([]);
    const provider = new MomentProvider({ searchMoments } as any);

    const result = await provider.searchByString('   ');

    expect(result).toEqual([]);
    expect(searchMoments).not.toHaveBeenCalled();
  });

  it('creates, updates, and soft-deletes moments through structured storage', async () => {
    const structuredDataService = {
      nextMomentId: jest.fn().mockResolvedValue(7),
      upsertMoment: jest.fn().mockResolvedValue(undefined),
      getMomentById: jest
        .fn()
        .mockResolvedValueOnce({ _id: 'rec-7', id: 7, content: 'init', deleted: false })
        .mockResolvedValueOnce({ _id: 'rec-7', id: 7, content: 'edited', deleted: false })
        .mockResolvedValueOnce(null),
    };
    const provider = new MomentProvider(structuredDataService as any);

    const created = await provider.create({ content: 'init' });
    expect(created).toMatchObject({ id: 7, content: 'init', deleted: false });
    expect(structuredDataService.upsertMoment).toHaveBeenCalledTimes(1);

    const updated = await provider.updateById(7, { content: 'edited' });
    expect(updated).toMatchObject({ id: 7, content: 'edited', deleted: false });

    await provider.deleteById(7);
    expect(structuredDataService.upsertMoment).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 7, deleted: true }),
    );

    await expect(provider.getById(99, 'public')).rejects.toBeInstanceOf(NotFoundException);
  });
});
