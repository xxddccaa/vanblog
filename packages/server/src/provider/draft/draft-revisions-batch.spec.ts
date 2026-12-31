import { DraftProvider } from './draft.provider';

describe('DraftProvider revisions and batchUpdate', () => {
  const drafts = new Map<number, any>();
  const revisions: any[] = [];
  let revSeq = 1;

  const structuredDataService = {
    getDraftById: jest.fn(async (id: number) => drafts.get(id) || null),
    upsertDraft: jest.fn(async (draft: any) => {
      drafts.set(draft.id, { ...draft });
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

  let provider: DraftProvider;

  beforeEach(() => {
    drafts.clear();
    revisions.length = 0;
    revSeq = 1;
    jest.clearAllMocks();
    provider = new DraftProvider({} as any, structuredDataService as any);

    drafts.set(1, {
      id: 1,
      title: 'Initial Draft',
      content: 'Version 1',
      contentFormat: 'markdown',
      category: 'Tech',
      tags: ['old'],
      deleted: false,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    drafts.set(2, {
      id: 2,
      title: 'Second Draft',
      content: 'Body 2',
      contentFormat: 'markdown',
      category: 'Notes',
      tags: ['keep', 'remove-me'],
      deleted: false,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  it('captures revision snapshots on substantive draft edits and restores a previous revision', async () => {
    await provider.updateById(1, { content: 'Version 2', title: 'Updated Draft' });
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toEqual(
      expect.objectContaining({
        entityType: 'draft',
        entityId: 1,
        title: 'Initial Draft',
        content: 'Version 1',
        source: 'update',
      }),
    );

    const listed = await provider.listRevisions(1);
    expect(listed).toHaveLength(1);

    const restored = await provider.restoreRevision(1, revisions[0].id);
    expect(restored.draft.title).toBe('Initial Draft');
    expect(restored.draft.content).toBe('Version 1');
    // Restore captures a pre-restore snapshot of Version 2.
    expect(revisions).toHaveLength(2);
    expect(revisions[0].source).toBe('restore');
    expect(revisions[0].content).toBe('Version 2');
  });

  it('supports batch updating categories and tags across add/remove/replace modes', async () => {
    const addRes = await provider.batchUpdate({
      ids: [1, 2, 999],
      category: 'Engineering',
      tags: ['new-tag'],
      tagsMode: 'add',
    });
    expect(addRes.updatedCount).toBe(2);
    expect(addRes.failed).toEqual([{ id: 999, message: 'Draft not found' }]);
    expect(drafts.get(1).category).toBe('Engineering');
    expect(drafts.get(1).tags).toEqual(['old', 'new-tag']);

    await provider.batchUpdate({
      ids: [2],
      tags: ['remove-me'],
      tagsMode: 'remove',
    });
    expect(drafts.get(2).tags).toEqual(['keep', 'new-tag']);
  });
});
