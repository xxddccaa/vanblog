import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { InjectModel } from 'src/storage/mongoose-compat';
import { Model } from 'src/storage/mongoose-compat';
import { CreateArticleDto } from 'src/types/article.dto';
import {
  CreateDraftDto,
  PublishDraftDto,
  ScheduleDraftDto,
  SearchDraftOption,
  UpdateDraftDto,
} from 'src/types/draft.dto';
import { assertValidContentFormat, normalizeContentFormat } from 'src/types/content-format';
import { Draft, DraftDocument } from 'src/scheme/draft.schema';
import { ArticleProvider } from '../article/article.provider';
import { StructuredDataService } from 'src/storage/structured-data.service';
import type { QueryExecutor } from 'src/storage/structured-data.schema';
import { escapeRegExp } from 'src/utils/escapeRegExp';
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
    @InjectModel('Draft') private draftModel: Model<DraftDocument>,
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
    const normalizedPayload: any = {
      ...scheduleNormalized,
      contentFormat: validatedFormat || 'markdown',
    };
    if (normalizedCoverImage !== undefined) {
      normalizedPayload.coverImage = normalizedCoverImage;
    }
    if (normalizedSummary !== undefined) {
      normalizedPayload.summary = normalizedSummary;
    }
    const createdData = new this.draftModel(normalizedPayload);
    const newId = await this.getNewId();
    createdData.id = newId;
    const saved = await createdData.save();
    await this.structuredDataService.upsertDraft(saved.toObject());
    return saved;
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
    if (pgResult.drafts.length || pgResult.total || this.structuredDataService.isInitialized()) {
      return {
        drafts: pgResult.drafts.map((draft: any) =>
          this.projectDraftForView(draft, option.toListView ? 'list' : 'admin'),
        ),
        total: pgResult.total,
      } as any;
    }
    const query: any = {};
    const $and: any = [
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
    ];
    const and = [];
    const sort: any = { createdAt: -1 };
    if (option.sortCreatedAt) {
      if (option.sortCreatedAt == 'asc') {
        sort.createdAt = 1;
      }
    }
    if (option.tags) {
      const tags = option.tags.split(',');
      const or: any = [];
      tags.forEach((t) => {
        or.push({
          tags: { $regex: `${t}`, $options: 'i' },
        });
      });
      and.push({ $or: or });
    }
    if (option.category) {
      and.push({
        category: { $regex: `${option.category}`, $options: 'i' },
      });
    }
    if (option.title) {
      and.push({
        title: { $regex: `${option.title}`, $options: 'i' },
      });
    }
    if (option.startTime || option.endTime) {
      const obj: any = {};
      if (option.startTime) {
        obj['$gte'] = new Date(option.startTime);
      }
      if (option.endTime) {
        obj['$lte'] = new Date(option.endTime);
      }
      $and.push({ createdAt: obj });
    }

    if (and.length) {
      $and.push({ $and: and });
    }

    query.$and = $and;
    const view = option.toListView ? this.listView : this.adminView;
    const draftQuery = this.draftModel.find(query, view).sort(sort);
    const shouldPaginate = typeof option.pageSize === 'number' ? option.pageSize > 0 : true;
    if (shouldPaginate) {
      const page = option.page && option.page > 0 ? option.page : 1;
      draftQuery.skip(option.pageSize * page - option.pageSize).limit(option.pageSize);
    }
    const drafts = await draftQuery.exec();
    const total = await this.draftModel.countDocuments(query).exec();

    return {
      drafts,
      total,
    };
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
    const drafts = await this.structuredDataService.listDrafts();
    if (drafts.length || this.structuredDataService.isInitialized()) {
      return drafts as any;
    }
    return this.draftModel.find({ deleted: false }).exec();
  }

  async getById(id: number): Promise<Draft> {
    const draft = await this.structuredDataService.getDraftById(id);
    if (draft || this.structuredDataService.isInitialized()) {
      return draft as any;
    }
    return this.draftModel.findOne({ id, deleted: false }).exec();
  }

  async findById(id: number): Promise<Draft> {
    const draft = await this.structuredDataService.getDraftById(id, true);
    if (draft || this.structuredDataService.isInitialized()) {
      return draft as any;
    }
    return this.draftModel.findOne({ id }).exec();
  }

  async findOneByTitle(title: string): Promise<Draft> {
    const draft = await this.structuredDataService.findDraftByTitle(title);
    if (draft || this.structuredDataService.isInitialized()) {
      return draft as any;
    }
    return this.draftModel.findOne({ title }).exec();
  }

  async searchByString(str: string): Promise<Draft[]> {
    const normalizedSearch = String(str || '').trim();
    if (!normalizedSearch) {
      return [];
    }
    const drafts = await this.structuredDataService.searchDrafts(str);
    if (drafts.length || this.structuredDataService.isInitialized()) {
      return drafts as any;
    }
    const safePattern = escapeRegExp(normalizedSearch);
    const $and: any = [
      {
        $or: [
          { content: { $regex: safePattern, $options: 'i' } },
          { title: { $regex: safePattern, $options: 'i' } },
          { category: { $regex: safePattern, $options: 'i' } },
          { tags: { $regex: safePattern, $options: 'i' } },
        ],
      },
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
    ];
    return this.draftModel
      .find({
        $and,
      })
      .exec();
  }

  async findAll(): Promise<Draft[]> {
    const drafts = await this.structuredDataService.listDrafts(true);
    if (drafts.length || this.structuredDataService.isInitialized()) {
      return drafts as any;
    }
    return this.draftModel.find().exec();
  }

  async deleteById(id: number) {
    return await this.withDraftLock(id, async () => {
      const result = await this.draftModel.updateOne(
        { id },
        {
          deleted: true,
          scheduledAt: null,
          scheduledOptions: null,
          scheduleError: null,
          updatedAt: new Date(),
        },
      );
      const latest = await this.draftModel.findOne({ id }).lean().exec();
      if (latest) {
        await this.structuredDataService.upsertDraft(latest);
      }
      return result;
    });
  }

  private async persistDraftUpdate(
    id: number,
    updateFields: Record<string, any>,
    options?: { expectedUpdatedAt?: Date | string },
  ) {
    const hasExpectedUpdatedAt =
      options?.expectedUpdatedAt !== undefined && options?.expectedUpdatedAt !== null;
    const nextUpdatedAt = new Date();
    if (hasExpectedUpdatedAt) {
      const expectedIso = new Date(options!.expectedUpdatedAt!).toISOString();
      if (this.structuredDataService?.isInitialized?.()) {
        const runAtomic = async (txQuery?: QueryExecutor) => {
          const current = await this.findById(id);
          if (!current) {
            throw new ConflictException({
              statusCode: 409,
              message: 'Draft was modified by another session',
              data: { updatedAt: null },
            });
          }
          const merged = {
            ...(current?._doc || current),
            ...updateFields,
            updatedAt: nextUpdatedAt,
          };
          await this.structuredDataService.upsertDraft(
            merged,
            txQuery
              ? { expectedUpdatedAt: options!.expectedUpdatedAt, query: txQuery }
              : { expectedUpdatedAt: options!.expectedUpdatedAt },
          );
          return await this.draftModel.updateOne(
            { id },
            { ...updateFields, updatedAt: nextUpdatedAt },
          );
        };
        if (typeof this.structuredDataService.withTransaction === 'function') {
          return await this.structuredDataService.withTransaction(runAtomic);
        }
        return await runAtomic();
      }

      const result = await this.draftModel.updateOne(
        { id, updatedAt: expectedIso },
        { ...updateFields, updatedAt: nextUpdatedAt },
      );
      if (!result?.matchedCount) {
        const latestRecord = await this.draftModel.findOne({ id }).lean().exec();
        throw new ConflictException({
          statusCode: 409,
          message: 'Draft was modified by another session',
          data: { updatedAt: latestRecord?.updatedAt ?? null },
        });
      }
      const latest = await this.draftModel.findOne({ id }).lean().exec();
      if (latest) {
        await this.structuredDataService.upsertDraft(latest);
      }
      return result;
    }

    const result = await this.draftModel.updateOne(
      { id },
      { ...updateFields, updatedAt: nextUpdatedAt },
    );
    const latest = await this.draftModel.findOne({ id }).lean().exec();
    if (latest) {
      await this.structuredDataService.upsertDraft(latest);
    }
    return result;
  }

  async updateById(
    id: number,
    updateDraftDto: UpdateDraftDto,
    options?: { expectedUpdatedAt?: Date | string },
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
    if (typeof this.structuredDataService?.listDueScheduledDrafts === 'function') {
      const due = await this.structuredDataService.listDueScheduledDrafts(now, limit);
      if (due.length || this.structuredDataService.isInitialized?.()) {
        return due as any;
      }
    }
    const drafts = await this.draftModel.find({ deleted: false }).exec();
    const cutoff = now.getTime();
    return drafts
      .filter((draft: any) => {
        if (!draft?.scheduledAt || draft?.scheduleError) {
          return false;
        }
        const ts = new Date(draft.scheduledAt).getTime();
        return Number.isFinite(ts) && ts <= cutoff;
      })
      .sort(
        (a: any, b: any) =>
          new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime() ||
          Number(a.id) - Number(b.id),
      )
      .slice(0, limit);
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

  async getNewId() {
    return await this.structuredDataService.nextDraftId();
  }
}
