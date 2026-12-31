import { Body, ConflictException, Controller, Delete, Get, Optional, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CreateDocumentDto, UpdateDocumentDto, MoveDocumentDto } from 'src/types/document.dto';
import { SortOrder } from 'src/types/sort';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { DocumentProvider } from 'src/provider/document/document.provider';
import { config } from 'src/config';
import { ApiToken } from 'src/provider/swagger/token';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';

@ApiTags('document')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/document')
export class DocumentController {
  constructor(
    private readonly documentProvider: DocumentProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {}

  private normalizePositiveInt(value: string | number | undefined, fallback: number, max: number) {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  @Get('/')
  async getByOption(
    @Query('page') page: number,
    @Query('pageSize') pageSize = 5,
    @Query('toListView') toListView = false,
    @Query('title') title?: string,
    @Query('library_id') library_id?: number,
    @Query('parent_id') parent_id?: number,
    @Query('type') type?: 'library' | 'document',
    @Query('author') author?: string,
    @Query('sortCreatedAt') sortCreatedAt?: SortOrder,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
  ) {
    const option = {
      page: this.normalizePositiveInt(page, 1, 100000),
      pageSize: this.normalizePositiveInt(pageSize, 5, 100),
      title,
      library_id,
      parent_id,
      type,
      author,
      sortCreatedAt,
      startTime,
      endTime,
      toListView,
    };
    const data = await this.documentProvider.getByOption(option);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/search')
  async searchDocument(@Query('value') search: string) {
    const data = await this.documentProvider.searchByString(search);
    return {
      statusCode: 200,
      data: {
        total: data.length,
        data: data,
      },
    };
  }

  @Get('/tree')
  async getDocumentTree(@Query('library_id') libraryId?: number) {
    const data = await this.documentProvider.getDocumentTree(libraryId);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/libraries')
  async getLibraries() {
    const data = await this.documentProvider.getLibraries();
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/library/:id')
  async getDocumentsByLibrary(@Param('id') id: number) {
    const libraryId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!libraryId) {
      return {
        statusCode: 400,
        message: '文档库 ID 无效',
      };
    }
    const data = await this.documentProvider.getDocumentsByLibrary(libraryId);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/library/:id/export')
  async exportLibraryDocuments(@Param('id') id: number) {
    const libraryId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!libraryId) {
      return {
        statusCode: 400,
        message: '文档库 ID 无效',
      };
    }
    const data = await this.documentProvider.exportLibraryDocuments(libraryId);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/:id/revisions')
  async getRevisions(@Param('id') id: number, @Query('limit') limit = 30) {
    const documentId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!documentId) {
      return {
        statusCode: 400,
        message: 'Invalid document id',
      };
    }
    const safeLimit = this.normalizePositiveInt(limit, 30, 100);
    const data = await this.documentProvider.listRevisions(documentId, safeLimit);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/:id/revisions/:revisionId')
  async getRevision(@Param('id') id: number, @Param('revisionId') revisionId: number) {
    const documentId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    const targetRevisionId = this.normalizePositiveInt(revisionId, 0, Number.MAX_SAFE_INTEGER);
    if (!documentId || !targetRevisionId) {
      return {
        statusCode: 400,
        message: 'Invalid document or revision id',
      };
    }
    const data = await this.documentProvider.getRevision(documentId, targetRevisionId);
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/:id/revisions/:revisionId/restore')
  async restoreRevision(@Param('id') id: number, @Param('revisionId') revisionId: number) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止恢复文档版本！',
      };
    }
    const documentId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    const targetRevisionId = this.normalizePositiveInt(revisionId, 0, Number.MAX_SAFE_INTEGER);
    if (!documentId || !targetRevisionId) {
      return {
        statusCode: 400,
        message: 'Invalid document or revision id',
      };
    }
    const data = await this.documentProvider.restoreRevision(documentId, targetRevisionId);
    if (this.searchIndexProvider && typeof this.searchIndexProvider.syncSource === 'function') {
      void this.searchIndexProvider
        .syncSource('document', documentId, 'document revision restore')
        .catch(() => undefined);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/:id')
  async getOne(@Param('id') id: number) {
    const documentId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!documentId) {
      return {
        statusCode: 400,
        message: '文档 ID 无效',
      };
    }
    const data = await this.documentProvider.findById(documentId);
    return {
      statusCode: 200,
      data,
    };
  }

  @Put('/:id')
  async update(
    @Param('id') id: number,
    @Body() updateDto: UpdateDocumentDto,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const documentId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!documentId) {
      return {
        statusCode: 400,
        message: '文档 ID 无效',
      };
    }
    const { expectedUpdatedAt, ...updatePayload } = updateDto || ({} as UpdateDocumentDto);
    const hasExpectedUpdatedAt =
      expectedUpdatedAt !== undefined && expectedUpdatedAt !== null && expectedUpdatedAt !== '';
    let expectedUpdatedAtIso: string | null = null;
    if (hasExpectedUpdatedAt) {
      const expectedUpdatedAtTime = new Date(expectedUpdatedAt).getTime();
      if (Number.isNaN(expectedUpdatedAtTime)) {
        res?.status(400);
        return {
          statusCode: 400,
          message: 'Invalid expectedUpdatedAt timestamp',
        };
      }
      expectedUpdatedAtIso = new Date(expectedUpdatedAtTime).toISOString();
      const existingDoc = await this.documentProvider.findById(documentId);
      const currentUpdatedAt = existingDoc?.updatedAt ?? null;
      const currentUpdatedAtTime = currentUpdatedAt ? new Date(currentUpdatedAt).getTime() : NaN;
      if (
        !existingDoc ||
        Number.isNaN(currentUpdatedAtTime) ||
        currentUpdatedAtTime !== expectedUpdatedAtTime
      ) {
        res?.status(409);
        return {
          statusCode: 409,
          message: 'Document was modified by another session',
          data: {
            updatedAt: currentUpdatedAt,
          },
        };
      }
    }

    let data: any;
    try {
      data =
        expectedUpdatedAtIso !== null
          ? await this.documentProvider.updateById(documentId, updatePayload, {
              expectedUpdatedAt: expectedUpdatedAtIso,
            })
          : await this.documentProvider.updateById(documentId, updatePayload);
    } catch (error) {
      if (error instanceof ConflictException) {
        res?.status(409);
        const body = error.getResponse();
        return typeof body === 'object' && body !== null
          ? body
          : { statusCode: 409, message: 'Document was modified by another session' };
      }
      throw error;
    }

    if (this.searchIndexProvider && typeof this.searchIndexProvider.syncSource === 'function') {
      void this.searchIndexProvider
        .syncSource('document', documentId, 'document update')
        .catch(() => undefined);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Post()
  async create(@Req() req: any, @Body() createDto: CreateDocumentDto) {
    const author = req?.user?.nickname || undefined;
    if (!createDto.author) {
      createDto.author = author;
    }
    const data = await this.documentProvider.create(createDto);
    if (this.searchIndexProvider && typeof this.searchIndexProvider.syncSource === 'function' && data?.id !== undefined) {
      void this.searchIndexProvider
        .syncSource('document', data.id, 'document create')
        .catch(() => undefined);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Put('/:id/move')
  async move(@Param('id') id: number, @Body() moveDto: MoveDocumentDto) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止移动文档！',
      };
    }

    const documentId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!documentId) {
      return {
        statusCode: 400,
        message: '文档 ID 无效',
      };
    }

    const data = await this.documentProvider.moveDocument(documentId, moveDto);
    return {
      statusCode: 200,
      data,
    };
  }

  @Delete('/:id')
  async delete(@Param('id') id: number) {
    const documentId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!documentId) {
      return {
        statusCode: 400,
        message: '文档 ID 无效',
      };
    }
    let deletedIds: number[] = [documentId];
    if (typeof (this.documentProvider as any)?.getDocumentSubtree === 'function') {
      try {
        const subtree = await (this.documentProvider as any).getDocumentSubtree(documentId);
        if (Array.isArray(subtree) && subtree.length > 0) {
          deletedIds = subtree.map((item: any) => item?.id).filter((val: any) => val !== undefined && val !== null);
        }
      } catch {
        // Fallback to target document id when subtree query fails.
      }
    }
    const data = await this.documentProvider.deleteById(documentId);
    if (this.searchIndexProvider && typeof this.searchIndexProvider.deleteSource === 'function') {
      for (const idToDelete of deletedIds) {
        void this.searchIndexProvider.deleteSource('document', idToDelete).catch(() => undefined);
      }
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/:id/convert-to-draft')
  async convertToDraft(@Param('id') id: number, @Body() body: { category: string }) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止此操作！',
      };
    }

    const documentId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!documentId) {
      return {
        statusCode: 400,
        message: '文档 ID 无效',
      };
    }

    const data = await this.documentProvider.convertToDraft(documentId, body.category);
    if (this.searchIndexProvider) {
      if (typeof this.searchIndexProvider.deleteSource === 'function') {
        void this.searchIndexProvider.deleteSource('document', documentId).catch(() => undefined);
      }
      if (typeof this.searchIndexProvider.syncSource === 'function' && data?.id !== undefined) {
        void this.searchIndexProvider
          .syncSource('draft', data.id, 'document convert to draft')
          .catch(() => undefined);
      }
    }
    return {
      statusCode: 200,
      data,
    };
  }
}
