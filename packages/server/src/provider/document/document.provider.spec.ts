import { DocumentProvider } from './document.provider';

describe('DocumentProvider', () => {
  it('queries structured storage and projects list view when requested', async () => {
    const queryDocuments = jest.fn().mockResolvedValue({
      documents: [
        { id: 10, title: 'Doc 10', content: 'body 10' },
        { id: 11, title: 'Doc 11', content: 'body 11' },
      ],
      total: 2,
    });

    const provider = new DocumentProvider({} as any, { queryDocuments } as any);
    const result = await provider.getByOption({ page: 1, pageSize: -1, toListView: true });

    expect(result.documents).toHaveLength(2);
    expect(result.documents[0]).not.toHaveProperty('content');
    expect(queryDocuments).toHaveBeenCalledWith({ page: 1, pageSize: -1, toListView: true });
  });

  it('marks the whole document subtree deleted in PG', async () => {
    const structuredDataService = {
      getDocumentById: jest.fn().mockResolvedValue({ id: 1, title: 'root' }),
      getDocumentSubtree: jest.fn().mockResolvedValue([{ id: 1 }, { id: 2 }]),
      markDocumentsDeleted: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new DocumentProvider({} as any, structuredDataService as any);

    await provider.deleteById(1);

    expect(structuredDataService.markDocumentsDeleted).toHaveBeenCalledWith(
      [1, 2],
      expect.any(Date),
    );
  });

  it('moves a document subtree by updating descendant paths in PG', async () => {
    const structuredDataService = {
      getDocumentById: jest.fn().mockResolvedValue({
        id: 3,
        title: 'root',
        type: 'document',
        path: [1],
        parent_id: 1,
        library_id: 1,
        sort_order: 0,
      }),
      getDocumentSubtree: jest.fn().mockResolvedValue([
        {
          id: 3,
          title: 'root',
          type: 'document',
          path: [1],
          parent_id: 1,
          library_id: 1,
          sort_order: 0,
        },
        {
          id: 4,
          title: 'child',
          type: 'document',
          path: [1, 3],
          parent_id: 3,
          library_id: 1,
          sort_order: 0,
        },
        {
          id: 5,
          title: 'grandchild',
          type: 'document',
          path: [1, 3, 4],
          parent_id: 4,
          library_id: 1,
          sort_order: 0,
        },
      ]),
      upsertDocument: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new DocumentProvider({} as any, structuredDataService as any);

    await provider.moveDocument(3, { target_library_id: 9, sort_order: 7 });

    expect(structuredDataService.upsertDocument).toHaveBeenCalledWith(
      expect.objectContaining({ id: 3, path: [9], library_id: 9, sort_order: 7 }),
    );
    expect(structuredDataService.upsertDocument).toHaveBeenCalledWith(
      expect.objectContaining({ id: 4, path: [9, 3] }),
    );
    expect(structuredDataService.upsertDocument).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5, path: [9, 3, 4] }),
    );
  });

  it('rejects moving a document into its own descendant subtree', async () => {
    const structuredDataService = {
      getDocumentById: jest.fn().mockResolvedValue({
        id: 3,
        title: 'root',
        type: 'document',
        path: [1],
        parent_id: 1,
        library_id: 1,
        sort_order: 0,
      }),
      getDocumentSubtree: jest.fn().mockResolvedValue([
        { id: 3, path: [1] },
        { id: 4, path: [1, 3] },
      ]),
      upsertDocument: jest.fn(),
    };
    const provider = new DocumentProvider({} as any, structuredDataService as any);

    await expect(provider.moveDocument(3, { target_parent_id: 4 })).rejects.toThrow(
      '不能将文档移动到自己或子文档下面',
    );
    expect(structuredDataService.upsertDocument).not.toHaveBeenCalled();
  });

  it('rejects location updates through the generic update endpoint', async () => {
    const structuredDataService = {
      getDocumentById: jest.fn(),
      upsertDocument: jest.fn(),
    };
    const provider = new DocumentProvider({} as any, structuredDataService as any);

    await expect(provider.updateById(7, { parent_id: 9 })).rejects.toThrow(
      '文档位置调整请使用移动接口，避免子文档路径不一致',
    );
    expect(structuredDataService.getDocumentById).not.toHaveBeenCalled();
    expect(structuredDataService.upsertDocument).not.toHaveBeenCalled();
  });

  it('returns no document search results for blank queries without querying storage', async () => {
    const searchDocuments = jest.fn().mockResolvedValue([]);
    const provider = new DocumentProvider({} as any, { searchDocuments } as any);

    const result = await provider.searchByString('   ');

    expect(result).toEqual([]);
    expect(searchDocuments).not.toHaveBeenCalled();
  });

  it('builds and sorts a document tree without mutating the source documents', async () => {
    const source = [
      {
        id: 1,
        title: 'Library',
        type: 'library',
        sort_order: 0,
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
      },
      {
        id: 2,
        title: 'Later child',
        type: 'document',
        library_id: 1,
        sort_order: 2,
        createdAt: new Date('2024-03-01T00:00:00.000Z'),
      },
      {
        id: 3,
        title: 'First child',
        type: 'document',
        library_id: 1,
        sort_order: 1,
        createdAt: new Date('2024-02-01T00:00:00.000Z'),
      },
      {
        id: 4,
        title: 'Grandchild',
        type: 'document',
        library_id: 1,
        parent_id: 3,
        sort_order: 0,
        createdAt: new Date('2024-04-01T00:00:00.000Z'),
      },
      {
        id: 5,
        title: 'Orphan',
        type: 'document',
        library_id: 99,
        sort_order: 0,
        createdAt: new Date('2024-05-01T00:00:00.000Z'),
      },
    ];
    const structuredDataService = {
      listDocuments: jest.fn().mockResolvedValue(source),
    };
    const provider = new DocumentProvider({} as any, structuredDataService as any);

    const result = await provider.getDocumentTree();

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 1, title: 'Library' });
    expect((result[0] as any).children.map((item: any) => item.id)).toEqual([3, 2]);
    expect((result[0] as any).children[0].children).toEqual([
      expect.objectContaining({ id: 4 }),
    ]);
    expect((result[0] as any).createdAt).toBeInstanceOf(Date);
    expect(source.every((item) => !Object.prototype.hasOwnProperty.call(item, 'children'))).toBe(
      true,
    );
  });

  it('marks structured search matches and ancestors without JSON roundtrip cloning', async () => {
    const createdAt = new Date('2024-06-01T00:00:00.000Z');
    const structuredDataService = {
      searchDocuments: jest.fn().mockResolvedValue([
        {
          id: 3,
          title: 'Matched',
          library_id: 1,
          parent_id: 2,
          path: [1, 2],
        },
      ]),
      getDocumentsByIds: jest.fn().mockResolvedValue([
        { id: 1, title: 'Library', type: 'library', createdAt },
        { id: 2, title: 'Parent', type: 'document', library_id: 1, createdAt },
        { id: 3, title: 'Matched', type: 'document', library_id: 1, parent_id: 2, createdAt },
      ]),
    };
    const provider = new DocumentProvider({} as any, structuredDataService as any);

    const result = await provider.searchByString('matched');

    expect(result.map((item: any) => [item.id, item.isSearchResult])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);
    expect((result[0] as any).createdAt).toBe(createdAt);
    expect(JSON.parse(JSON.stringify(result))[0].createdAt).toBe(
      '2024-06-01T00:00:00.000Z',
    );
  });

  it('exports library documents and checks children before converting to draft', async () => {
    const draftProvider = {
      create: jest.fn().mockResolvedValue({ id: 99, title: 'Leaf Doc' }),
    };
    const structuredDataService = {
      getDocumentById: jest.fn(async (id: number) =>
        id === 1
          ? { id: 1, title: 'Knowledge Base', type: 'library' }
          : { id: 10, title: 'Leaf Doc', content: 'Body', type: 'document' },
      ),
      listDocuments: jest
        .fn()
        .mockResolvedValue([{ id: 10, title: 'Leaf Doc', content: 'Body', type: 'document' }]),
      queryDocuments: jest
        .fn()
        .mockResolvedValueOnce({ documents: [{ id: 11 }], total: 1 })
        .mockResolvedValueOnce({ documents: [], total: 0 }),
      getDocumentSubtree: jest.fn().mockResolvedValue([{ id: 10 }]),
      markDocumentsDeleted: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new DocumentProvider(draftProvider as any, structuredDataService as any);

    const exported = await provider.exportLibraryDocuments(1);
    expect(exported.libraryTitle).toBe('Knowledge Base');
    expect(exported.documents).toHaveLength(1);
    expect(exported.documents[0].fileName).toBe('Leaf_Doc.md');

    await expect(provider.convertToDraft(10, 'Notes')).rejects.toThrow('该文档有子文档');
    const draft = await provider.convertToDraft(10, 'Notes');
    expect(draft).toEqual({ id: 99, title: 'Leaf Doc' });
    expect(structuredDataService.markDocumentsDeleted).toHaveBeenCalledWith(
      [10],
      expect.any(Date),
    );
  });
});
