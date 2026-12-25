jest.mock('src/config', () => ({
  config: {
    demo: false,
  },
}));

import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { config } from 'src/config';
import { AccessGuard } from 'src/provider/access/access.guard';
import { TokenGuard } from 'src/provider/auth/token.guard';
import { SeriesController } from './series.controller';

describe('SeriesController', () => {
  const createProvider = () => ({
    listAdmin: jest.fn(),
    create: jest.fn(),
    getByIdAdmin: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    replaceItems: jest.fn(),
  });

  afterEach(() => {
    (config as any).demo = false;
    jest.clearAllMocks();
  });

  it('protects all routes with AdminGuard (jwt, TokenGuard, AccessGuard)', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, SeriesController);
    expect(guards).toHaveLength(3);
    expect(guards[1]).toBe(TokenGuard);
    expect(guards[2]).toBe(AccessGuard);
  });

  it('normalizes pagination parameters when listing series', async () => {
    const provider = createProvider();
    provider.listAdmin.mockResolvedValue({ items: [], total: 0 });
    const controller = new SeriesController(provider as any);

    await expect(controller.list('-3', '250', 'published', 'guide')).resolves.toEqual({
      statusCode: 200,
      data: { items: [], total: 0 },
    });
    expect(provider.listAdmin).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 100,
      status: 'published',
      keyword: 'guide',
    });

    await controller.list('2', '-1');
    expect(provider.listAdmin).toHaveBeenLastCalledWith({
      page: 2,
      pageSize: -1,
      status: undefined,
      keyword: undefined,
    });

    await controller.list(undefined, 'not-a-number');
    expect(provider.listAdmin).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 20,
      status: undefined,
      keyword: undefined,
    });
  });

  it('creates, reads, updates, deletes, and replaces items on valid inputs', async () => {
    const provider = createProvider();
    provider.create.mockResolvedValue({ id: 1, slug: 'rust' });
    provider.getByIdAdmin.mockResolvedValue({ id: 1, slug: 'rust' });
    provider.update.mockResolvedValue({ id: 1, title: 'Rust Guide' });
    provider.remove.mockResolvedValue({ deleted: true });
    provider.replaceItems.mockResolvedValue({ version: 2, itemCount: 2 });
    const controller = new SeriesController(provider as any);

    await expect(controller.create({ slug: 'rust', title: 'Rust' })).resolves.toEqual({
      statusCode: 200,
      data: { id: 1, slug: 'rust' },
    });
    await expect(controller.getOne('1')).resolves.toEqual({
      statusCode: 200,
      data: { id: 1, slug: 'rust' },
    });
    await expect(controller.update('1', { title: 'Rust Guide' })).resolves.toEqual({
      statusCode: 200,
      data: { id: 1, title: 'Rust Guide' },
    });
    await expect(controller.remove('1')).resolves.toEqual({
      statusCode: 200,
      data: { deleted: true },
    });
    await expect(
      controller.replaceItems('1', { expectedVersion: 1, articleIds: [10, 20] }),
    ).resolves.toEqual({
      statusCode: 200,
      data: { version: 2, itemCount: 2 },
    });
    expect(provider.replaceItems).toHaveBeenCalledWith(1, 1, [10, 20]);

    await controller.replaceItems('1', { articleIds: undefined as any });
    expect(provider.replaceItems).toHaveBeenLastCalledWith(1, undefined, []);
  });

  it('returns 404 when a requested series does not exist', async () => {
    const provider = createProvider();
    provider.getByIdAdmin.mockResolvedValue(null);
    const controller = new SeriesController(provider as any);

    await expect(controller.getOne('42')).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      message: 'Series 42 not found',
    });
  });

  it.each(['0', '-2', 'abc', '12x', '1.5'])('rejects invalid series id %s with 400', async (rawId) => {
    const provider = createProvider();
    const controller = new SeriesController(provider as any);

    await expect(controller.getOne(rawId)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.update(rawId, { title: 'Next' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.remove(rawId)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.replaceItems(rawId, { articleIds: [1] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('blocks mutating endpoints in demo mode without invoking the provider', async () => {
    (config as any).demo = true;
    const provider = createProvider();
    const controller = new SeriesController(provider as any);

    for (const action of [
      () => controller.create({ slug: 'rust', title: 'Rust' }),
      () => controller.update('1', { title: 'Next' }),
      () => controller.remove('1'),
      () => controller.replaceItems('1', { articleIds: [1] }),
    ]) {
      await expect(action()).rejects.toBeInstanceOf(HttpException);
      await expect(action()).rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });
    }
    expect(provider.create).not.toHaveBeenCalled();
    expect(provider.update).not.toHaveBeenCalled();
    expect(provider.remove).not.toHaveBeenCalled();
    expect(provider.replaceItems).not.toHaveBeenCalled();
  });
});
