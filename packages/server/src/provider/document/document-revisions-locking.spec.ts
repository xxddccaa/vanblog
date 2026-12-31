import { ConflictException } from '@nestjs/common';
import { DocumentProvider } from './document.provider';

describe('DocumentProvider optimistic locking and revision history', () => {
  const docs = new Map<number, any>();
  const revisions: any[] = [];
  let revSeq = 1;

  const structuredDataService = {
    getDocumentById: jest.fn(async (id: number) => docs.get(id) || null),
    upsertDocument: jest.fn(async (doc: any, options?: { expectedUpdatedAt?: Date | string }) => {
      const existing = docs.get(doc.id);
      if (options?.expectedUpdatedAt !== undefined) {
        const expectedMs = new Date(options.expectedUpdatedAt).getTime();
        const existingMs = existing?.updatedAt ? new Date(existing.updatedAt).getTime() : NaN;
        if (!existing || existingMs !== expectedMs) {
          throw new ConflictException({
            statusCode: 409,
            message: 'Document was modified by another session',
            data: { updatedAt: existing?.updatedAt ?? null },
          });
        }
      }
      docs.set(doc.id, { ...doc });
    }),
    createContentRevision: jest.fn(async (rev: any) => {
      const created = { id: revSeq++, ...rev, createdAt: new Date().toISOString() };
      revisions.unshift(created);
      return created;
    }),
    listContentRevisions: jest.fn(async (_type: string, entityId: number) =>
      revisions.filter((r) => r.entityId === entityId),
    ),
    getContentRevision: jest.fn(async (_type: string, entityId: number, revId: number) =>
      revisions.find((r) => r.entityId === entityId && r.id === revId) || null,
    ),
  };

  let provider: DocumentProvider;

  beforeEach(() => {
    docs.clear();
    revisions.length = 0;
    revSeq = 1;
    jest.clearAllMocks();
    provider = new DocumentProvider({} as any, structuredDataService as any);

    docs.set(10, {
      id: 10,
      title: 'Runbook v1',
      content: 'Step 1',
      author: 'admin',
      type: 'document',
      path: [1],
      sort_order: 0,
      deleted: false,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  it('rejects stale expectedUpdatedAt with 409 Conflict without creating stray revisions', async () => {
    await expect(
      provider.updateById(
        10,
        { content: 'Stale edit' },
        { expectedUpdatedAt: '2025-12-31T23:59:59.000Z' },
      ),
    ).rejects.toThrow(ConflictException);
    expect(revisions).toHaveLength(0);
    expect(docs.get(10).content).toBe('Step 1');
  });

  it('captures revision snapshot on matching expectedUpdatedAt and restores cleanly', async () => {
    await provider.updateById(
      10,
      { content: 'Step 1 and Step 2' },
      { expectedUpdatedAt: '2026-01-01T00:00:00.000Z' },
    );

    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toEqual(
      expect.objectContaining({
        entityType: 'document',
        entityId: 10,
        content: 'Step 1',
        source: 'update',
      }),
    );

    const restored = await provider.restoreRevision(10, revisions[0].id);
    expect(restored.document.content).toBe('Step 1');
    expect(revisions).toHaveLength(2);
    expect(revisions[0].source).toBe('restore');
    expect(revisions[0].content).toBe('Step 1 and Step 2');
  });
});
