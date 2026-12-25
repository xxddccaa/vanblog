import { StorageQuery } from './query';
import { matchesQuery } from './query-engine';
import { compileStorageQueryPlan } from './postgres-store.service';

const wrapDocument = (value: any) => ({ wrapped: true, ...value });

describe('StorageQuery', () => {
  it('pushes exact filtering, sorting and pagination into PostgreSQL', async () => {
    const store = {
      getRecords: jest.fn().mockResolvedValue([
        { recordId: '2', payload: { _id: '2', id: 2, status: 'active' } },
      ]),
      getAll: jest.fn(),
      countRecords: jest.fn(),
    };
    const query = new StorageQuery(
      store as any,
      'items',
      { status: 'active' },
      wrapDocument,
      'many',
    )
      .sort({ id: 1 })
      .skip(1)
      .limit(1)
      .lean();

    await expect(query.exec()).resolves.toEqual([
      { _id: '2', id: 2, status: 'active' },
    ]);
    expect(store.getRecords).toHaveBeenCalledWith(
      'items',
      expect.objectContaining({ exact: true, hasCandidate: true }),
      expect.objectContaining({
        skip: 1,
        limit: 1,
        sortPlan: expect.objectContaining({ exact: true }),
      }),
    );
    expect(store.getAll).not.toHaveBeenCalled();
  });

  it('uses a partial AND candidate without pushing skip or limit', async () => {
    const store = {
      getRecords: jest.fn().mockResolvedValue([
        { recordId: '1', payload: { _id: '1', id: 1, status: 'active', name: 'keep-a' } },
        { recordId: '2', payload: { _id: '2', id: 2, status: 'active', name: 'drop' } },
        { recordId: '3', payload: { _id: '3', id: 3, status: 'active', name: 'keep-b' } },
      ]),
      getAll: jest.fn(),
      countRecords: jest.fn(),
    };
    const query = new StorageQuery(
      store as any,
      'items',
      {
        $and: [{ status: 'active' }, { name: { $regex: '^keep' } }],
      },
      wrapDocument,
      'many',
    )
      .sort({ id: 1 })
      .skip(1)
      .limit(1)
      .lean();

    await expect(query.exec()).resolves.toEqual([
      { _id: '3', id: 3, status: 'active', name: 'keep-b' },
    ]);
    expect(store.getRecords).toHaveBeenCalledWith(
      'items',
      expect.objectContaining({ exact: false, hasCandidate: true }),
      expect.objectContaining({ skip: undefined, limit: undefined }),
    );
  });

  it('uses the full fallback for an OR with an unsupported branch', async () => {
    const store = {
      getRecords: jest.fn(),
      getAll: jest.fn().mockResolvedValue([
        { _id: '1', status: 'inactive', name: 'keep-me' },
      ]),
      countRecords: jest.fn(),
    };
    const query = new StorageQuery(
      store as any,
      'items',
      {
        $or: [{ status: 'active' }, { name: { $regex: '^keep' } }],
      },
      wrapDocument,
      'many',
    ).lean();

    await expect(query.exec()).resolves.toEqual([
      { _id: '1', status: 'inactive', name: 'keep-me' },
    ]);
    expect(store.getAll).toHaveBeenCalledWith('items');
    expect(store.getRecords).not.toHaveBeenCalled();
  });

  it('uses SQL count only for exact filters', async () => {
    const exactStore = {
      countRecords: jest.fn().mockResolvedValue(4),
      getRecords: jest.fn(),
      getAll: jest.fn(),
    };
    const partialStore = {
      countRecords: jest.fn(),
      getRecords: jest.fn().mockResolvedValue([
        { recordId: '1', payload: { status: 'active', name: 'keep' } },
        { recordId: '2', payload: { status: 'active', name: 'drop' } },
      ]),
      getAll: jest.fn(),
    };

    await expect(
      new StorageQuery(
        exactStore as any,
        'items',
        { status: 'active' },
        wrapDocument,
        'count',
      ).exec(),
    ).resolves.toBe(4);
    await expect(
      new StorageQuery(
        partialStore as any,
        'items',
        { status: 'active', name: { $regex: '^keep' } },
        wrapDocument,
        'count',
      ).exec(),
    ).resolves.toBe(1);

    expect(exactStore.countRecords).toHaveBeenCalledTimes(1);
    expect(partialStore.countRecords).not.toHaveBeenCalled();
  });

  it('preserves projection, lean and wrapped document behavior', async () => {
    const store = {
      getRecords: jest.fn().mockResolvedValue([
        {
          recordId: '1',
          payload: { _id: '1', name: 'alpha', secret: 'hidden' },
        },
      ]),
      getAll: jest.fn(),
      countRecords: jest.fn(),
    };

    const lean = new StorageQuery(
      store as any,
      'items',
      { name: 'alpha' },
      wrapDocument,
      'many',
      { name: 1, _id: 0 },
    ).lean();
    const wrapped = new StorageQuery(
      store as any,
      'items',
      { name: 'alpha' },
      wrapDocument,
      'one',
    );

    await expect(lean.exec()).resolves.toEqual([{ name: 'alpha' }]);
    await expect(wrapped.exec()).resolves.toEqual({
      wrapped: true,
      _id: '1',
      name: 'alpha',
      secret: 'hidden',
    });
  });

  it('pushes $exists, $ne, and comparison range queries directly into PostgreSQL with pagination and count', async () => {
    const store = {
      getRecords: jest.fn().mockResolvedValue([
        { recordId: '2', payload: { _id: '2', id: 2, deleted: false, score: 15, status: 'open' } },
      ]),
      getAll: jest.fn(),
      countRecords: jest.fn().mockResolvedValue(3),
    };
    const filter = {
      $or: [{ deleted: false }, { deleted: { $exists: false } }],
      status: { $ne: 'archived' },
      score: { $gte: 10, $lt: 20 },
    };

    const page = await new StorageQuery(store as any, 'items', filter, wrapDocument, 'many')
      .sort({ id: 1 })
      .skip(1)
      .limit(1)
      .lean()
      .exec();
    const count = await new StorageQuery(store as any, 'items', filter, wrapDocument, 'count').exec();

    expect(page).toEqual([{ _id: '2', id: 2, deleted: false, score: 15, status: 'open' }]);
    expect(count).toBe(3);
    expect(store.getRecords).toHaveBeenCalledWith(
      'items',
      expect.objectContaining({ exact: true, hasCandidate: true }),
      expect.objectContaining({
        skip: 1,
        limit: 1,
        sortPlan: expect.objectContaining({ exact: true }),
      }),
    );
    expect(store.countRecords).toHaveBeenCalledWith(
      'items',
      expect.objectContaining({ exact: true, hasCandidate: true }),
    );
    expect(store.getAll).not.toHaveBeenCalled();
  });

  it('falls back safely without SQL count pushdown for non-exact range bounds like Date or null', async () => {
    const store = {
      getRecords: jest.fn(),
      getAll: jest.fn().mockResolvedValue([
        { _id: '1', createdAt: '2026-04-01T00:00:00.000Z' },
        { _id: '2', createdAt: '2026-05-01T00:00:00.000Z' },
      ]),
      countRecords: jest.fn(),
    };

    const count = await new StorageQuery(
      store as any,
      'items',
      { createdAt: { $gte: new Date('2026-04-15T00:00:00.000Z') } },
      wrapDocument,
      'count',
    ).exec();

    expect(count).toBe(1);
    expect(store.countRecords).not.toHaveBeenCalled();
    expect(store.getRecords).not.toHaveBeenCalled();
    expect(store.getAll).toHaveBeenCalledWith('items');
  });

  it('maintains strict same-type non-null parity between matchesQuery and SQL range pushdown', () => {
    // Rejects null, missing fields, NaN, Infinity, and cross-type coercion on numeric/boolean ranges.
    expect(matchesQuery({ top: null }, { top: { $lte: 0 } })).toBe(false);
    expect(matchesQuery({}, { top: { $lte: 0 } })).toBe(false);
    expect(matchesQuery({ top: false }, { top: { $lte: 0 } })).toBe(false);
    expect(matchesQuery({ top: '' }, { top: { $lte: 0 } })).toBe(false);
    expect(matchesQuery({ score: '5' }, { score: { $gt: 3 } })).toBe(false);
    expect(matchesQuery({ score: 10 }, { score: { $gt: NaN } })).toBe(false);
    expect(matchesQuery({ score: NaN }, { score: { $lte: 10 } })).toBe(false);
    expect(matchesQuery({ score: 0 }, { score: { $gte: null } })).toBe(false);
    expect(matchesQuery({ score: null }, { score: { $gte: null } })).toBe(false);
    expect(matchesQuery({ flag: 1 }, { flag: { $gt: false } })).toBe(false);
    expect(matchesQuery({ flag: 'true' }, { flag: { $gt: false } })).toBe(false);
    expect(matchesQuery({ flag: null }, { flag: { $lte: true } })).toBe(false);

    // Keeps valid same-type comparisons and Date/ISO-8601 timestamp comparisons working.
    expect(matchesQuery({ top: 0 }, { top: { $lte: 0 } })).toBe(true);
    expect(matchesQuery({ top: -1 }, { top: { $lte: 0 } })).toBe(true);
    expect(matchesQuery({ top: 1 }, { top: { $lte: 0 } })).toBe(false);
    expect(matchesQuery({ flag: true }, { flag: { $gt: false } })).toBe(true);
    expect(matchesQuery({ flag: false }, { flag: { $lt: true } })).toBe(true);
    expect(
      matchesQuery(
        { createdAt: '2026-01-15T08:00:00.000Z' },
        { createdAt: { $gte: new Date('2026-01-15T00:00:00.000Z') } },
      ),
    ).toBe(true);
    expect(
      matchesQuery(
        { createdAt: '2026-01-15T08:00:00+08:00' },
        { createdAt: { $lte: '2026-01-15T00:00:00.000Z' } },
      ),
    ).toBe(true);

    // Plain-string ranges exclude ISO-8601 stored strings in both JS and SQL and use C code-point order.
    const stringRange = { date: { $gte: '2026-01-01', $lt: '2026-02-01' } };
    const plan = compileStorageQueryPlan(stringRange);
    expect(plan).toMatchObject({ exact: true, hasCandidate: true });
    expect(plan.whereSql).toContain('COLLATE "C"');
    expect(plan.whereSql).toContain('!~');

    const isoRegexMatch = plan.whereSql.match(/!~ '([^']+)'/);
    expect(isoRegexMatch).not.toBeNull();
    const sqlIsoRegex = new RegExp(isoRegexMatch![1]);

    const stringSamples = [
      { value: '2026-01-15', expectedMatch: true },
      { value: '2026-01-15T08:00:00.000Z', expectedMatch: false },
      { value: '2026-01-15T08:00:00+08:00', expectedMatch: false },
      { value: '2026-01-15T24:00:00Z', expectedMatch: false },
      { value: '2026-01-15Tnot-a-date', expectedMatch: true },
      { value: '2026-02-01', expectedMatch: false },
    ];
    for (const sample of stringSamples) {
      const jsMatch = matchesQuery({ date: sample.value }, stringRange);
      const sqlSimulatedMatch =
        !sqlIsoRegex.test(sample.value) &&
        sample.value >= '2026-01-01' &&
        sample.value < '2026-02-01';
      expect(jsMatch).toBe(sample.expectedMatch);
      expect(sqlSimulatedMatch).toBe(jsMatch);
    }

    expect(matchesQuery({ name: 'B' }, { name: { $lt: 'a' } })).toBe(true);
    expect(matchesQuery({ name: 'a' }, { name: { $lt: 'B' } })).toBe(false);
  });
});
