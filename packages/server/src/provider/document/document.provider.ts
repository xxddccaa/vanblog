import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Document } from 'src/types/models';
import { CreateDocumentDto, UpdateDocumentDto, SearchDocumentOption, MoveDocumentDto } from 'src/types/document.dto';
import { DraftProvider } from '../draft/draft.provider';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { wordCount } from 'src/utils/wordCount';

export type DocumentView = 'admin' | 'public' | 'list';

@Injectable()
export class DocumentProvider {
  constructor(
    private readonly draftProvider: DraftProvider,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  private projectDocumentForView(document: any, view: DocumentView) {
    if (!document) {
      return document;
    }
    const payload = this.toPlainDocument(document);
    if (view === 'list') {
      delete payload.content;
    }
    return payload;
  }

  private toPlainDocument(document: any) {
    if (!document) {
      return {};
    }
    return {
      _id: document._id,
      id: document.id,
      title: document.title,
      content: document.content,
      author: document.author,
      parent_id: document.parent_id,
      library_id: document.library_id,
      type: document.type,
      path: Array.isArray(document.path) ? [...document.path] : document.path,
      sort_order: document.sort_order,
      deleted: document.deleted,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
    };
  }

  private isPathPrefixed(path: number[] = [], prefix: number[] = []) {
    if (prefix.length > path.length) {
      return false;
    }
    return prefix.every((item, index) => path[index] === item);
  }

  private replacePathPrefix(path: number[] = [], prefix: number[] = [], replacement: number[] = []) {
    if (!this.isPathPrefixed(path, prefix)) {
      return [...path];
    }
    return [...replacement, ...path.slice(prefix.length)];
  }

  private async getDocumentSubtree(id: number) {
    return (await this.structuredDataService.getDocumentSubtree(id, true)) as any[];
  }

  async create(createDocumentDto: CreateDocumentDto): Promise<Document> {
    const newId = await this.getNewId();
    const path = await this.calculatePath(createDocumentDto.parent_id, createDocumentDto.library_id);
    const now = new Date();
    const payload = {
      _id: randomUUID(),
      content: '',
      deleted: false,
      sort_order: 0,
      ...createDocumentDto,
      id: newId,
      path,
      createdAt: now,
      updatedAt: now,
    };
    await this.structuredDataService.upsertDocument(payload);
    return payload as any;
  }

  async getByOption(option: SearchDocumentOption): Promise<{ documents: Document[]; total: number }> {
    const pgResult = await this.structuredDataService.queryDocuments(option);
    return {
      total: pgResult.total,
      documents: pgResult.documents.map((doc: any) =>
        this.projectDocumentForView(doc, option.toListView ? 'list' : 'admin'),
      ),
    } as any;
  }

  async getById(id: number): Promise<Document> {
    const document = await this.structuredDataService.getDocumentById(id);
    return document ? (this.projectDocumentForView(document, 'admin') as any) : (null as any);
  }

  async findById(id: number): Promise<Document> {
    return this.getById(id);
  }

  async updateById(
    id: number,
    updateDocumentDto: UpdateDocumentDto,
    options?: { expectedUpdatedAt?: Date | string; source?: string; skipRevision?: boolean },
  ) {
    if (
      updateDocumentDto.parent_id !== undefined ||
      updateDocumentDto.library_id !== undefined ||
      updateDocumentDto.path !== undefined
    ) {
      throw new BadRequestException('文档位置调整请使用移动接口，避免子文档路径不一致');
    }

    const { expectedUpdatedAt: dtoExpectedUpdatedAt, ...updateFields } = updateDocumentDto || {};
    const resolvedExpectedUpdatedAt = options?.expectedUpdatedAt ?? dtoExpectedUpdatedAt;
    const hasExpectedUpdatedAt =
      resolvedExpectedUpdatedAt !== undefined &&
      resolvedExpectedUpdatedAt !== null &&
      resolvedExpectedUpdatedAt !== '';

    const current = await this.structuredDataService.getDocumentById(id);
    if (!current) {
      if (hasExpectedUpdatedAt) {
        throw new ConflictException({
          statusCode: 409,
          message: 'Document was modified by another session',
          data: { updatedAt: null },
        });
      }
      return {
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
      };
    }

    const nextDoc = {
      ...current,
      ...updateFields,
      id,
      updatedAt: new Date(),
    };

    if (hasExpectedUpdatedAt) {
      await this.structuredDataService.upsertDocument(nextDoc, {
        expectedUpdatedAt: resolvedExpectedUpdatedAt,
      });
    } else {
      await this.structuredDataService.upsertDocument(nextDoc);
    }

    const hasSubstantiveChange =
      String(current.title || '') !== String(nextDoc.title || '') ||
      String(current.content || '') !== String(nextDoc.content || '');
    if (
      !options?.skipRevision &&
      hasSubstantiveChange &&
      typeof this.structuredDataService?.createContentRevision === 'function'
    ) {
      await this.structuredDataService.createContentRevision({
        entityType: 'document',
        entityId: id,
        title: String(current.title || ''),
        content: String(current.content || ''),
        contentFormat: 'markdown',
        author: current.author,
        source: options?.source || 'update',
        wordCount: wordCount(current.content || ''),
      });
    }

    return {
      acknowledged: true,
      matchedCount: 1,
      modifiedCount: 1,
    };
  }

  async listRevisions(documentId: number, limit = 30) {
    const doc = await this.getById(documentId);
    if (!doc) {
      throw new NotFoundException(`Document ${documentId} not found`);
    }
    if (typeof this.structuredDataService?.listContentRevisions !== 'function') {
      return [];
    }
    return await this.structuredDataService.listContentRevisions('document', documentId, limit);
  }

  async getRevision(documentId: number, revisionId: number) {
    const doc = await this.getById(documentId);
    if (!doc) {
      throw new NotFoundException(`Document ${documentId} not found`);
    }
    if (typeof this.structuredDataService?.getContentRevision !== 'function') {
      throw new NotFoundException(`Revision ${revisionId} not found`);
    }
    const revision = await this.structuredDataService.getContentRevision(
      'document',
      documentId,
      revisionId,
    );
    if (!revision) {
      throw new NotFoundException(`Revision ${revisionId} not found`);
    }
    return revision;
  }

  async restoreRevision(documentId: number, revisionId: number) {
    const currentDoc = await this.getById(documentId);
    if (!currentDoc) {
      throw new NotFoundException(`Document ${documentId} not found`);
    }
    const revision = await this.getRevision(documentId, revisionId);
    await this.updateById(
      documentId,
      {
        title: revision.title,
        content: revision.content || '',
      },
      { source: 'restore' },
    );
    const updatedDocument = await this.getById(documentId);
    return {
      document: updatedDocument,
      restoredFromRevisionId: revisionId,
    };
  }

  async deleteById(id: number) {
    const doc = await this.getById(id);
    if (doc) {
      const subtree = await this.getDocumentSubtree(id);
      const ids = subtree.map((item: any) => item.id);
      const updatedAt = new Date();
      if (ids.length) {
        await this.structuredDataService.markDocumentsDeleted(ids, updatedAt);
      }
    }
    return true;
  }

  async moveDocument(id: number, moveDto: MoveDocumentDto) {
    const currentDoc = await this.getById(id);
    if (!currentDoc) {
      throw new Error('文档不存在');
    }
    const subtree = await this.getDocumentSubtree(id);
    const subtreeIds = new Set(subtree.map((document: any) => document.id));
    if (moveDto.target_parent_id !== undefined && subtreeIds.has(moveDto.target_parent_id)) {
      throw new BadRequestException('不能将文档移动到自己或子文档下面');
    }

    const newPath = await this.calculatePath(moveDto.target_parent_id, moveDto.target_library_id);
    const updatedAt = new Date();
    const updateData: any = {
      updatedAt,
      path: newPath,
    };

    if (moveDto.target_parent_id !== undefined) {
      updateData.parent_id = moveDto.target_parent_id;
    }

    if (moveDto.target_library_id !== undefined) {
      updateData.library_id = moveDto.target_library_id;
    }

    if (moveDto.sort_order !== undefined) {
      updateData.sort_order = moveDto.sort_order;
    }

    const rootPrefix = [...(currentDoc.path || []), currentDoc.id];
    const nextPrefix = [...newPath, currentDoc.id];
    const updates = subtree.map((document: any) => {
      if (document.id === id) {
        return {
          ...document,
          ...updateData,
          parent_id:
            moveDto.target_parent_id !== undefined ? moveDto.target_parent_id : document.parent_id,
          library_id:
            moveDto.target_library_id !== undefined ? moveDto.target_library_id : document.library_id,
          sort_order:
            moveDto.sort_order !== undefined ? moveDto.sort_order : document.sort_order,
          updatedAt,
        };
      }
      return {
        ...document,
        path: this.replacePathPrefix(document.path || [], rootPrefix, nextPrefix),
        updatedAt,
      };
    });

    for (const document of updates) {
      await this.structuredDataService.upsertDocument(document);
    }
    return {
      acknowledged: true,
      modifiedCount: updates.length,
    };
  }

  async getDocumentTree(libraryId?: number): Promise<Document[]> {
    const documents = await this.structuredDataService.listDocuments({
      libraryId,
    });
    return this.buildTree(documents.map((doc: any) => this.projectDocumentForView(doc, 'list')) as any);
  }

  async getLibraries(): Promise<Document[]> {
    const libraries = await this.structuredDataService.listDocuments({ type: 'library' });
    return libraries.map((doc: any) => this.projectDocumentForView(doc, 'list')) as any;
  }

  async getDocumentsByLibrary(libraryId: number): Promise<Document[]> {
    const result = await this.structuredDataService.queryDocuments({
      page: 1,
      pageSize: -1,
      library_id: libraryId,
    });
    return result.documents.map((doc: any) => this.projectDocumentForView(doc, 'list')) as any;
  }

  async exportLibraryDocuments(libraryId: number): Promise<any> {
    const library = await this.structuredDataService.getDocumentById(libraryId);
    if (!library || library.type !== 'library') {
      throw new Error('文档库不存在');
    }

    const documents = await this.structuredDataService.listDocuments({
      libraryId,
      includeContent: true,
    });

    const fileNameMap = new Map<string, number>();
    const processedDocuments = documents.map((doc: any) => {
      let fileName = this.sanitizeFileName(doc.title);

      if (fileNameMap.has(fileName)) {
        const count = fileNameMap.get(fileName) + 1;
        fileNameMap.set(fileName, count);
        fileName = `${fileName}-${count}`;
      } else {
        fileNameMap.set(fileName, 0);
      }

      return {
        fileName: `${fileName}.md`,
        content: this.generateMarkdownContent(doc, library),
        originalTitle: doc.title,
      };
    });

    return {
      libraryTitle: library.title,
      documents: processedDocuments,
    };
  }

  private sanitizeFileName(fileName: string): string {
    return fileName
      .replace(/[<>:"/\\|?*]/g, '')
      .replace(/\s+/g, '_')
      .substring(0, 100);
  }

  private generateMarkdownContent(doc: any, library: any): string {
    let content = '';
    content += `# ${doc.title}\n\n`;
    content += `> **文档库**: ${library.title}\n`;
    content += `> **作者**: ${doc.author || '未知'}\n`;
    content += `> **创建时间**: ${doc.createdAt ? new Date(doc.createdAt).toLocaleString('zh-CN') : '未知'}\n`;
    content += `> **更新时间**: ${doc.updatedAt ? new Date(doc.updatedAt).toLocaleString('zh-CN') : '未知'}\n\n`;
    content += '---\n\n';
    content += doc.content || '';
    return content;
  }

  private async calculatePath(parentId: number, libraryId: number): Promise<number[]> {
    const path: number[] = [];

    if (libraryId) {
      path.push(libraryId);
    }

    if (parentId) {
      const parent = await this.getById(parentId);
      if (parent && parent.path) {
        path.push(...parent.path);
      }
      path.push(parentId);
    }

    return path;
  }

  private buildTree(documents: Document[]): any[] {
    const map = new Map<number, any>();
    const roots: any[] = [];

    documents.forEach(doc => {
      const plainDoc = this.toPlainDocument(doc);
      map.set(plainDoc.id, { ...plainDoc, children: [] });
    });

    documents.forEach(doc => {
      const plainDoc = this.toPlainDocument(doc);
      const node = map.get(plainDoc.id);

      if (plainDoc.type === 'library') {
        roots.push(node);
      } else if (plainDoc.type === 'document') {
        if (plainDoc.parent_id && map.has(plainDoc.parent_id)) {
          const parent = map.get(plainDoc.parent_id);
          parent.children.push(node);
        } else if (plainDoc.library_id && map.has(plainDoc.library_id)) {
          const library = map.get(plainDoc.library_id);
          library.children.push(node);
        }
      }
    });

    const sortNodes = (nodes: any[]) => {
      nodes.sort((a, b) => {
        if (a.sort_order !== b.sort_order) {
          return (a.sort_order || 0) - (b.sort_order || 0);
        }
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      nodes.forEach(node => {
        if (node.children && node.children.length > 0) {
          sortNodes(node.children);
        }
      });
    };

    sortNodes(roots);
    return roots;
  }

  async getNewId(): Promise<number> {
    return await this.structuredDataService.nextDocumentId();
  }

  async convertToDraft(id: number, category: string): Promise<any> {
    const document = await this.getById(id);
    if (!document) {
      throw new Error('文档不存在');
    }

    const children = await this.structuredDataService.queryDocuments({
      page: 1,
      pageSize: 1,
      parent_id: id,
    });
    if (children.total > 0) {
      throw new Error('该文档有子文档，不能转换为草稿');
    }

    const draftData = {
      title: document.title,
      content: document.content,
      author: document.author,
      category: category,
      tags: [],
    };

    const draft = await this.draftProvider.create(draftData);
    await this.deleteById(id);
    return draft;
  }

  async searchByString(str: string): Promise<Document[]> {
    const normalizedSearch = String(str || '').trim();
    if (!normalizedSearch) {
      return [];
    }
    const pgDocuments = await this.structuredDataService.searchDocuments(str);
    const relatedIds = new Set<number>();
    pgDocuments.forEach((doc: any) => {
      relatedIds.add(doc.id);
      if (doc.library_id) relatedIds.add(doc.library_id);
      if (doc.parent_id) relatedIds.add(doc.parent_id);
      if (doc.path && doc.path.length > 0) {
        doc.path.forEach((id: number) => relatedIds.add(id));
      }
    });
    const allRelatedDocs = await this.structuredDataService.getDocumentsByIds(Array.from(relatedIds));
    const searchResultIds = new Set(pgDocuments.map((doc: any) => doc.id));
    return allRelatedDocs.map((doc: any) => {
      const plainDoc = this.toPlainDocument(doc);
      return {
        ...plainDoc,
        isSearchResult: searchResultIds.has(plainDoc.id),
      };
    }) as any;
  }
}
