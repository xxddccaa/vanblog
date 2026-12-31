import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { CreateArticleDto } from 'src/types/article.dto';
import {
  BatchUpdateDraftsDto,
  CreateDraftDto,
  PublishDraftDto,
  ScheduleDraftDto,
  SearchDraftOption,
  UpdateDraftDto,
} from 'src/types/draft.dto';
import { wordCount } from 'src/utils/wordCount';
import { assertValidContentFormat, normalizeContentFormat } from 'src/types/content-format';
import type { Draft } from 'src/types/models';
import { ArticleProvider } from '../article/article.provider';
import { StructuredDataService } from 'src/storage/structured-data.service';
import type { QueryExecutor } from 'src/storage/structured-data.schema';
import { hashPasswordCredential, isArgonPasswordHash } from 'src/utils/crypto';
import {
  normalizeOptionalArticleSummary,
  normalizeOptionalCoverImage,
} from 'src/utils/publicArticlePolicy';

export type DraftView = 'admin' | 'public' | 'list';

@Injectable()
export class DraftProvider {
  private readonly draftLocks = new Map<number, Promise<void>>();
  private readonly activeDraftLockIds = new AsyncLocalStorage<Set<number>>();

  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly structuredDataService: StructuredDataService,
  ) {}

  private async withDraftLock<T>(id: number, task: () => Promise<T>): Promise<T> {
    const numericId = Number(id);
    const activeIds = this.activeDraftLockIds.getStore();
    if (activeIds?.has(numericId)) {
      return await task();
    }

    const previous = this.draftLocks.get(numericId) || Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gate = previous.then(() => current);
    this.draftLocks.set(numericId, gate);

    await previous;
    const nextActive = new Set(activeIds || []);
    nextActive.add(numericId);
    try {
      return await this.activeDraftLockIds.run(nextActive, task);
    } finally {
      release();
      if (this.draftLocks.get(numericId) === gate) {
        this.draftLocks.delete(numericId);
      }
    }
  }

  private async hasActiveCategoryPassword(categoryName?: string): Promise<boolean> {
    const trimmed = String(categoryName || '').trim();
    if (!trimmed) {
      return false;
    }
    if (typeof this.structuredDataService?.getCategoriesByNames === 'function') {
      const categories = await this.structuredDataService.getCategoriesByNames([trimmed]);
      if (
        Array.isArray(categories) &&
        categories.some(
          (cat: any) => Boolean(cat?.private) && Boolean(String(cat?.password || '').trim()),
        )
      ) {
        return true;
      }
    }
    if (typeof this.structuredDataService?.getCategoryByName === 'function') {
      const cat = await this.structuredDataService.getCategoryByName(trimmed);
      if (cat && Boolean((cat as any).private) && Boolean(String((cat as any).password || '').trim())) {
        return true;
      }
    }
    return false;
  }
  publicView = {
    title: 1,
    content: 1,
    contentFormat: 1,
    tags: 1,
    category: 1,
    coverImage: 1,
    summary: 1,
    updatedAt: 1,
    createdAt: 1,
    scheduledAt: 1,
    scheduledOptions: 1,
    scheduleError: 1,
    author: 1,
    id: 1,
    _id: 0,
  };

  adminView = {
    title: 1,
    content: 1,
    contentFormat: 1,
    tags: 1,
    category: 1,
    coverImage: 1,
    summary: 1,
    updatedAt: 1,
    createdAt: 1,
    scheduledAt: 1,
    scheduledOptions: 1,
    scheduleError: 1,
    author: 1,
    id: 1,
    _id: 0,
  };

  listView = {
    title: 1,
    contentFormat: 1,
    tags: 1,
    category: 1,
    coverImage: 1,
    summary: 1,
    updatedAt: 1,
    createdAt: 1,
    scheduledAt: 1,
    scheduledOptions: 1,
    scheduleError: 1,
    author: 1,
    id: 1,
    _id: 0,
  };

  getView(view: DraftView) {
    let thisView: any = this.adminView;
    switch (view) {
      case 'admin':
        thisView = this.adminView;
        break;
      case 'list':
        thisView = this.listView;
        break;
      case 'public':
        thisView = this.publicView;
    }
    return thisView;
  }

  private projectDraftForView(draft: any, view: DraftView) {
    if (!draft) {
      return draft;
    }
    const payload = {
      ...(draft?._doc || draft),
      contentFormat: normalizeContentFormat((draft?._doc || draft)?.contentFormat),
    };
    if (view === 'list') {
      delete payload.content;
    }
    return payload;
  }

  private parseScheduledAtValue(value: string | Date | null | undefined): Date | null | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null || value === '') {
      return null;
    }
    const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(String(value).trim());
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid scheduledAt timestamp');
    }
    return parsed;
  }

  private async normalizeScheduledOptions(
    options: PublishDraftDto | Record<string, any> | null | undefined,
    existingOptions?: Record<string, any> | null,
  ): Promise<Record<string, any> | null | undefined> {
    if (options === undefined) {
      return undefined;
    }
    if (options === null) {
      return null;
    }

    const next: Record<string, any> = {};
    if (existingOptions && typeof existingOptions === 'object') {
      if (existingOptions.hidden !== undefined) {
        next.hidden = Boolean(existingOptions.hidden);
      }
      if (existingOptions.private !== undefined) {
        next.private = Boolean(existingOptions.private);
      }
      if (existingOptions.copyright !== undefined && String(existingOptions.copyright).trim()) {
        next.copyright = String(existingOptions.copyright).trim();
      }
      if (
        existingOptions.top !== undefined &&
        existingOptions.top !== null &&
        String(existingOptions.top).trim() !== ''
      ) {
        const existingTop = Number(existingOptions.top);
        if (Number.isFinite(existingTop)) {
          next.top = existingTop;
        }
      }
      if (existingOptions.pathname !== undefined && String(existingOptions.pathname).trim()) {
        next.pathname = String(existingOptions.pathname).trim();
      }
      if (existingOptions.coverImage !== undefined) {
        next.coverImage =
          existingOptions.coverImage === null
            ? null
            : normalizeOptionalCoverImage(existingOptions.coverImage);
      }
      if (existingOptions.summary !== undefined) {
        next.summary =
          existingOptions.summary === null
            ? null
            : normalizeOptionalArticleSummary(existingOptions.summary);
      }
      if (typeof existingOptions.password === 'string' && existingOptions.password) {
        next.password = existingOptions.password;
      }
    }

    if (options.hidden !== undefined) {
      next.hidden = Boolean(options.hidden);
    }
    if (options.private !== undefined) {
      next.private = Boolean(options.private);
      if (!next.private) {
        delete next.password;
      }
    }
    if (options.copyright !== undefined) {
      const trimmedCopyright = String(options.copyright || '').trim();
      if (trimmedCopyright) {
        next.copyright = trimmedCopyright;
      } else {
        delete next.copyright;
      }
    }
    if (options.top !== undefined) {
      if (options.top === null || String(options.top).trim() === '') {
        delete next.top;
      } else {
        const topNum = Number(options.top);
        if (Number.isFinite(topNum)) {
          next.top = topNum;
        }
      }
    }
    if (options.pathname !== undefined) {
      const trimmedPathname = String(options.pathname || '').trim();
      if (trimmedPathname) {
        if (/^\d+$/.test(trimmedPathname)) {
          throw new BadRequestException(
            'Custom pathname cannot be digits-only to avoid colliding with article IDs',
          );
        }
        next.pathname = trimmedPathname;
      } else {
        delete next.pathname;
      }
    }
    if (options.coverImage !== undefined) {
      next.coverImage = normalizeOptionalCoverImage(options.coverImage);
    }
    if (options.summary !== undefined) {
      next.summary = normalizeOptionalArticleSummary(options.summary);
    }

    const rawPassword = typeof options.password === 'string' ? options.password : '';
    if (rawPassword) {
      next.password = isArgonPasswordHash(rawPassword)
        ? rawPassword
        : await hashPasswordCredential(rawPassword);
    } else if (!next.private) {
      delete next.password;
    }

    return next;
  }

  private async normalizeDraftScheduleMutation(payload: Record<string, any>, existingDraft?: any) {
    const nextPayload: Record<string, any> = { ...payload };
    if (payload.scheduledAt !== undefined) {
      const parsedScheduledAt = this.parseScheduledAtValue(payload.scheduledAt);
      nextPayload.scheduledAt = parsedScheduledAt;
      if (parsedScheduledAt === null) {
        nextPayload.scheduledOptions = null;
        nextPayload.scheduleError = null;
      } else if (parsedScheduledAt instanceof Date) {
        nextPayload.scheduleError = null;
      }
    }
    if (payload.scheduledOptions !== undefined && nextPayload.scheduledAt !== null) {
      nextPayload.scheduledOptions = await this.normalizeScheduledOptions(
        payload.scheduledOptions,
        existingDraft?.scheduledOptions,
      );
    }
    return nextPayload;
  }

  async create(createDraftDto: CreateDraftDto): Promise<Draft> {
    const validatedFormat = assertValidContentFormat(createDraftDto.contentFormat);
    const normalizedCoverImage =
      createDraftDto.coverImage !== undefined
        ? normalizeOptionalCoverImage(createDraftDto.coverImage)
        : undefined;
    const normalizedSummary =
      createDraftDto.summary !== undefined
        ? normalizeOptionalArticleSummary(createDraftDto.summary)
        : undefined;
    const scheduleNormalized =
      createDraftDto.scheduledAt !== undefined || createDraftDto.scheduledOptions !== undefined
        ? await this.normalizeDraftScheduleMutation(createDraftDto as any)
        : createDraftDto;
    const now = new Date();
    const newId = await this.getNewId();
    const normalizedPayload: any = {
      _id: randomUUID(),
      content: '',
      tags: [],
      deleted: false,
      createdAt: (createDraftDto as any).createdAt || now,
      updatedAt: now,
      ...scheduleNormalized,
      id: newId,
      contentFormat: validatedFormat || 'markdown',
    };
    if (normalizedCoverImage !== undefined) {
      normalizedPayload.coverImage = normalizedCoverImage;
    }
    if (normalizedSummary !== undefined) {
      normalizedPayload.summary = normalizedSummary;
    }
    await this.structuredDataService.upsertDraft(normalizedPayload);
    return normalizedPayload;
  }

  async importDrafts(drafts: Draft[]) {
    // 题目相同就合并，以导入的优先
    // for (let i = 0; i < drafts.length; i++) {
    //   const newId = await this.getNewId();
    //   drafts[i].id = newId;
    // }
    for (const draft of drafts) {
      const { id, ...createDto } = draft;
      const title = draft.title;
      const oldDraft = await this.findOneByTitle(title);
      if (oldDraft) {
        await this.updateById(oldDraft.id, { ...createDto, deleted: false });
      } else {
        await this.create(createDto);
      }
    }
  }

  async getByOption(option: SearchDraftOption): Promise<{ drafts: Draft[]; total: number }> {
    const pgResult = await this.structuredDataService.queryDrafts(option);
    return {
      drafts: pgResult.drafts.map((draft: any) =>
        this.projectDraftForView(draft, option.toListView ? 'list' : 'admin'),
      ),
      total: pgResult.total,
    } as any;
  }
  async publish(id: number, options: PublishDraftDto) {
    return await this.withDraftLock(id, async () => {
      const draft = await this.getById(id);
      if (!draft) {
        throw new NotFoundException(`Draft ${id} not found`);
      }
      const createArticleDto: CreateArticleDto = {
        title: draft.title,
        content: draft.content,
        contentFormat: normalizeContentFormat((draft as any).contentFormat),
        tags: draft.tags,
        category: draft.category,
        author: draft.author,
        ...(draft.coverImage !== undefined ? { coverImage: draft.coverImage } : {}),
        ...(draft.summary !== undefined ? { summary: draft.summary } : {}),
      };
      for (const [k, v] of Object.entries(options || {})) {
        if (v !== undefined) {
          createArticleDto[k] = v;
        }
      }
      if (options?.coverImage !== undefined) {
        createArticleDto.coverImage = normalizeOptionalCoverImage(options.coverImage);
      }
      if (options?.summary !== undefined) {
        createArticleDto.summary = normalizeOptionalArticleSummary(options.summary);
      }
      delete (createArticleDto as any).hasPassword;

      if (createArticleDto.private) {
        const explicitPassword =
          typeof options?.password === 'string' ? options.password.trim() : '';
        const savedScheduledPassword =
          typeof (draft as any)?.scheduledOptions?.password === 'string'
            ? (draft as any).scheduledOptions.password
            : '';
        if (explicitPassword) {
          createArticleDto.password = options.password;
        } else if (savedScheduledPassword) {
          createArticleDto.password = savedScheduledPassword;
        } else if (
          !(await this.hasActiveCategoryPassword(createArticleDto.category || draft.category))
        ) {
          throw new BadRequestException(
            'Private publish requires a non-empty article password or a password-protected category',
          );
        } else {
          delete createArticleDto.password;
        }
      } else {
        delete createArticleDto.password;
      }

      const res = await this.articleProvider.create(createArticleDto);
      await this.deleteById(id);
      return res;
    });
  }

  async getAll(): Promise<Draft[]> {
    return (await this.structuredDataService.listDrafts()) as any;
  }

  async getById(id: number): Promise<Draft> {
    return ((await this.structuredDataService.getDraftById(id)) as any) || null;
  }

  async findById(id: number): Promise<Draft> {
    return ((await this.structuredDataService.getDraftById(id, true)) as any) || null;
  }

  async findOneByTitle(title: string): Promise<Draft> {
    return ((await this.structuredDataService.findDraftByTitle(title)) as any) || null;
  }

  async searchByString(str: string): Promise<Draft[]> {
    const normalizedSearch = String(str || '').trim();
    if (!normalizedSearch) {
      return [];
    }
    return (await this.structuredDataService.searchDrafts(str)) as any;
  }

  async findAll(): Promise<Draft[]> {
    return (await this.structuredDataService.listDrafts(true)) as any;
  }

  async deleteById(id: number) {
    return await this.withDraftLock(id, async () => {
      const current = await this.findById(id);
      if (current) {
        await this.structuredDataService.upsertDraft({
          ...(current as any),
          deleted: true,
          scheduledAt: null,
          scheduledOptions: null,
          scheduleError: null,
          updatedAt: new Date(),
        });
      }
      return {
        acknowledged: true,
        matchedCount: current ? 1 : 0,
        modifiedCount: current ? 1 : 0,
      };
    });
  }

  private hasSubstantiveDraftChange(before: any, after: any): boolean {
    const beforeTags = Array.isArray(before?.tags) ? [...before.tags].filter(Boolean).sort() : [];
    const afterTags = Array.isArray(after?.tags) ? [...after.tags].filter(Boolean).sort() : [];
    return (
      String(before?.title || '') !== String(after?.title || '') ||
      String(before?.content || '') !== String(after?.content || '') ||
      normalizeContentFormat(before?.contentFormat) !== normalizeContentFormat(after?.contentFormat) ||
      String(before?.category || '') !== String(after?.category || '') ||
      String(before?.coverImage || '') !== String(after?.coverImage || '') ||
      String(before?.summary || '') !== String(after?.summary || '') ||
      JSON.stringify(beforeTags) !== JSON.stringify(afterTags)
    );
  }

  private async persistDraftUpdate(
    id: number,
    updateFields: Record<string, any>,
    options?: { expectedUpdatedAt?: Date | string; source?: string; skipRevision?: boolean },
  ) {
    const hasExpectedUpdatedAt =
      options?.expectedUpdatedAt !== undefined && options?.expectedUpdatedAt !== null;
    const nextUpdatedAt = new Date();
    let revisionCandidate: any = null;
    const runUpdate = async (txQuery?: QueryExecutor) => {
      const current = await this.findById(id);
      if (!current) {
        if (hasExpectedUpdatedAt) {
          throw new ConflictException({
            statusCode: 409,
            message: 'Draft was modified by another session',
            data: { updatedAt: null },
          });
        }
        return {
          acknowledged: true,
          matchedCount: 0,
          modifiedCount: 0,
        };
      }
      const merged = {
        ...(current as any),
        ...updateFields,
        updatedAt: nextUpdatedAt,
      };
      if (hasExpectedUpdatedAt) {
        await this.structuredDataService.upsertDraft(
          merged,
          txQuery
            ? { expectedUpdatedAt: options!.expectedUpdatedAt, query: txQuery }
            : { expectedUpdatedAt: options!.expectedUpdatedAt },
        );
      } else {
        await this.structuredDataService.upsertDraft(merged);
      }
      if (!options?.skipRevision && this.hasSubstantiveDraftChange(current, merged)) {
        revisionCandidate = current;
      }
      return {
        acknowledged: true,
        matchedCount: 1,
        modifiedCount: 1,
      };
    };

    const result =
      hasExpectedUpdatedAt && typeof this.structuredDataService.withTransaction === 'function'
        ? await this.structuredDataService.withTransaction(runUpdate)
        : await runUpdate();

    // Persist revision only after the update commits so 409 conflicts leave no stray history.
    if (
      revisionCandidate &&
      typeof this.structuredDataService?.createContentRevision === 'function'
    ) {
      const contentFormat = normalizeContentFormat(revisionCandidate.contentFormat);
      await this.structuredDataService.createContentRevision({
        entityType: 'draft',
        entityId: id,
        title: String(revisionCandidate.title || ''),
        content: String(revisionCandidate.content || ''),
        contentFormat,
        category: revisionCandidate.category,
        tags: Array.isArray(revisionCandidate.tags) ? revisionCandidate.tags.filter(Boolean) : [],
        author: revisionCandidate.author,
        coverImage: revisionCandidate.coverImage ?? null,
        summary: revisionCandidate.summary ?? null,
        source: options?.source || 'update',
        wordCount: contentFormat === 'html' ? 0 : wordCount(revisionCandidate.content || ''),
      });
    }

    return result;
  }

  async updateById(
    id: number,
    updateDraftDto: UpdateDraftDto,
    options?: { expectedUpdatedAt?: Date | string; source?: string; skipRevision?: boolean },
  ) {
    const validatedFormat = assertValidContentFormat(updateDraftDto.contentFormat);
    const normalizedCoverImage =
      updateDraftDto.coverImage !== undefined
        ? normalizeOptionalCoverImage(updateDraftDto.coverImage)
        : undefined;
    const normalizedSummary =
      updateDraftDto.summary !== undefined
        ? normalizeOptionalArticleSummary(updateDraftDto.summary)
        : undefined;
    const dtoWithFormat: any =
      validatedFormat !== undefined
        ? { ...updateDraftDto, contentFormat: validatedFormat }
        : { ...updateDraftDto };
    if (normalizedCoverImage !== undefined) {
      dtoWithFormat.coverImage = normalizedCoverImage;
    }
    if (normalizedSummary !== undefined) {
      dtoWithFormat.summary = normalizedSummary;
    }
    return await this.withDraftLock(id, async () => {
      const needsExistingForSchedule =
        dtoWithFormat.scheduledAt !== undefined || dtoWithFormat.scheduledOptions !== undefined;
      const existingDraft = needsExistingForSchedule ? await this.findById(id) : null;
      const normalizedDto = needsExistingForSchedule
        ? await this.normalizeDraftScheduleMutation(dtoWithFormat as any, existingDraft)
        : dtoWithFormat;

      return await this.persistDraftUpdate(id, normalizedDto as Record<string, any>, options);
    });
  }

  async schedulePublish(id: number, dto: ScheduleDraftDto) {
    return await this.withDraftLock(id, async () => {
      const draft = await this.getById(id);
      if (!draft) {
        throw new NotFoundException(`Draft ${id} not found`);
      }

      const parsedScheduledAt = this.parseScheduledAtValue(dto?.scheduledAt ?? null);
      if (parsedScheduledAt === null) {
        await this.persistDraftUpdate(id, {
          scheduledAt: null,
          scheduledOptions: null,
          scheduleError: null,
        });
        return await this.findById(id);
      }
      if (!parsedScheduledAt) {
        throw new BadRequestException('scheduledAt is required');
      }
      if (!String(draft.category || '').trim()) {
        throw new BadRequestException('Draft category is required before scheduling publish');
      }

      const { scheduledAt: _ignored, ...optionFields } = dto || ({} as ScheduleDraftDto);
      const normalizedOptions = await this.normalizeScheduledOptions(
        optionFields,
        (draft as any).scheduledOptions,
      );
      if (normalizedOptions?.private && !String(normalizedOptions.password || '').trim()) {
        if (!(await this.hasActiveCategoryPassword(draft.category))) {
          throw new BadRequestException(
            'Scheduled private publish requires a non-empty article password or a password-protected category',
          );
        }
      }
      if (normalizedOptions?.pathname) {
        const existingArticle = await this.articleProvider?.getByPathName?.(
          normalizedOptions.pathname,
          'admin',
        );
        if (existingArticle) {
          throw new BadRequestException(
            `Custom pathname "${normalizedOptions.pathname}" is already used by another article`,
          );
        }
      }

      await this.persistDraftUpdate(id, {
        scheduledAt: parsedScheduledAt,
        scheduledOptions: normalizedOptions ?? null,
        scheduleError: null,
      });
      return await this.findById(id);
    });
  }

  async publishDueScheduledDraft(
    id: number,
    now: Date = new Date(),
    prepareOptions?: (options: PublishDraftDto) => Promise<PublishDraftDto>,
  ): Promise<{ status: 'published'; article: any } | { status: 'skipped' }> {
    return await this.withDraftLock(id, async () => {
      const latest = await this.getById(id);
      if (!latest || (latest as any).deleted || !latest.scheduledAt || latest.scheduleError) {
        return { status: 'skipped' as const };
      }
      const scheduledTs = new Date(latest.scheduledAt).getTime();
      if (!Number.isFinite(scheduledTs) || scheduledTs > now.getTime()) {
        return { status: 'skipped' as const };
      }

      const rawOptions = { ...((latest as any).scheduledOptions || {}) };
      delete rawOptions.hasPassword;
      try {
        const publishOptions = prepareOptions ? await prepareOptions(rawOptions) : rawOptions;
        const article = await this.publish(id, publishOptions);
        return { status: 'published' as const, article };
      } catch (error: any) {
        await this.markScheduleError(id, error?.message || 'Scheduled publish failed');
        throw error;
      }
    });
  }

  async listDueScheduledDrafts(now: Date = new Date(), limit = 20): Promise<Draft[]> {
    return (await this.structuredDataService.listDueScheduledDrafts(now, limit)) as any;
  }

  async markScheduleError(id: number, errorMessage: string) {
    const trimmed = String(errorMessage || 'Scheduled publish failed')
      .trim()
      .slice(0, 500);
    return await this.withDraftLock(id, async () => {
      return await this.persistDraftUpdate(id, {
        scheduleError: trimmed || 'Scheduled publish failed',
      });
    });
  }

  async listRevisions(draftId: number, limit = 30) {
    const draft = await this.getById(draftId);
    if (!draft) {
      throw new NotFoundException(`Draft ${draftId} not found`);
    }
    if (typeof this.structuredDataService?.listContentRevisions !== 'function') {
      return [];
    }
    return await this.structuredDataService.listContentRevisions('draft', draftId, limit);
  }

  async getRevision(draftId: number, revisionId: number) {
    const draft = await this.getById(draftId);
    if (!draft) {
      throw new NotFoundException(`Draft ${draftId} not found`);
    }
    if (typeof this.structuredDataService?.getContentRevision !== 'function') {
      throw new NotFoundException(`Revision ${revisionId} not found`);
    }
    const revision = await this.structuredDataService.getContentRevision('draft', draftId, revisionId);
    if (!revision) {
      throw new NotFoundException(`Revision ${revisionId} not found`);
    }
    return revision;
  }

  async restoreRevision(draftId: number, revisionId: number) {
    return await this.withDraftLock(draftId, async () => {
      const currentDraft = await this.getById(draftId);
      if (!currentDraft) {
        throw new NotFoundException(`Draft ${draftId} not found`);
      }
      const revision = await this.getRevision(draftId, revisionId);
      const restoredPayload: UpdateDraftDto = {
        title: revision.title,
        content: revision.content || '',
        contentFormat: normalizeContentFormat(revision.contentFormat),
        category: revision.category || currentDraft.category || '',
        tags: Array.isArray(revision.tags) ? revision.tags : [],
        coverImage: revision.coverImage ?? null,
        summary: revision.summary ?? null,
        ...(revision.author ? { author: revision.author } : {}),
      };
      await this.persistDraftUpdate(draftId, restoredPayload as Record<string, any>, {
        source: 'restore',
      });
      const updatedDraft = await this.getById(draftId);
      return {
        draft: updatedDraft,
        restoredFromRevisionId: revisionId,
      };
    });
  }

  async batchUpdate(dto: BatchUpdateDraftsDto) {
    const ids = Array.from(
      new Set(
        (Array.isArray(dto?.ids) ? dto.ids : [])
          .map((id) => Number(id))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    );
    if (!ids.length) {
      throw new BadRequestException('At least one valid draft id is required');
    }

    const updatedIds: number[] = [];
    const failed: Array<{ id: number; message: string }> = [];
    const normalizedCategory =
      typeof dto?.category === 'string' && dto.category.trim() ? dto.category.trim() : undefined;
    const hasTagsInput = Array.isArray(dto?.tags);
    const inputTags = hasTagsInput
      ? Array.from(new Set(dto.tags.map((t) => String(t || '').trim()).filter(Boolean)))
      : [];
    const tagsMode = dto?.tagsMode || 'replace';

    for (const id of ids) {
      try {
        const current = await this.getById(id);
        if (!current) {
          failed.push({ id, message: 'Draft not found' });
          continue;
        }
        const payload: UpdateDraftDto = {};
        if (normalizedCategory !== undefined) {
          payload.category = normalizedCategory;
        }
        if (hasTagsInput) {
          const currentTags = Array.isArray(current.tags) ? current.tags.filter(Boolean) : [];
          if (tagsMode === 'add') {
            payload.tags = Array.from(new Set([...currentTags, ...inputTags]));
          } else if (tagsMode === 'remove') {
            const removeSet = new Set(inputTags);
            payload.tags = currentTags.filter((tag) => !removeSet.has(tag));
          } else {
            payload.tags = inputTags;
          }
        }
        if (Object.keys(payload).length === 0) {
          continue;
        }
        await this.updateById(id, payload);
        updatedIds.push(id);
      } catch (error: any) {
        failed.push({ id, message: error?.message || 'Batch update failed' });
      }
    }

    return {
      updatedCount: updatedIds.length,
      updatedIds,
      failed,
    };
  }

  async getNewId() {
    return await this.structuredDataService.nextDraftId();
  }
}
