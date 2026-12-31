import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { CacheProvider } from 'src/provider/cache/cache.provider';
import { CloudflareCacheProvider } from 'src/provider/cloudflare-cache/cloudflare-cache.provider';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { SettingProvider } from 'src/provider/setting/setting.provider';
import { commentLikeRecordId } from 'src/types/comment.dto';
import { StructuredDataService } from 'src/storage/structured-data.service';
import {
  AdminComment,
  AdminCommentList,
  AdminCommentStats,
  BatchCommentResult,
  COMMENT_CLIENT_INFO,
  COMMENT_LIFECYCLE_HOOKS,
  COMMENT_LIMITS,
  COMMENT_SORTS,
  CommentBatchAction,
  CommentClientInfo,
  CommentClientInfoResolver,
  CommentHookContext,
  CommentLifecycleHooks,
  CommentLikeResult,
  CommentRecord,
  CommentSort,
  CommentStatus,
  CommentTarget,
  CommentTargetResolver,
  CreateCommentResult,
  PublicComment,
  PublicCommentCounts,
  PublicCommentLiked,
  PublicCommentModerateAction,
  PublicCommentPage,
  PublicCommentRepliesPage,
  ResolvedCommentTarget,
} from 'src/types/comment.dto';
import { hashCommentActor } from 'src/utils/commentActor';
import {
  decideCommentStatus,
  extractCommentImages,
  formatCommentTargetKey,
  invalidCommentInput,
  normalizeCommentContent,
  normalizeCommentLink,
  normalizeCommentMail,
  normalizeCommentNick,
  normalizeCommentParentId,
  parseCommentIdList,
  parseCommentTargetKey,
  parsePositiveInteger,
  splitCommentListParam,
} from 'src/utils/commentInput';
import { sanitizeImportedComment, sanitizeImportedCommentLike } from './comment-backup.helper';
import { NoopCommentLifecycleHooks } from './comment-hooks';
import {
  COMMENT_LIKES_ACTOR_KEY,
  COMMENT_LIKES_DELTA_KEY,
  COMMENT_PAGE_TARGET_INFO,
  CommentTargetInfo,
  MAX_PUBLIC_PAGE,
  StoredComment,
  buildCommentInvalidationPlan,
  buildPublicCommentConfig,
  collectBufferedActorFieldsForIds,
  collectCandidateBufferedLikeIds,
  isCommentRecord,
  parseAdminCommentListQuery,
  parseBufferedActorLikes,
  parseBufferedLikeDeltas,
  toAdminComment,
  toCommentDate,
  toPublicComment,
  toStoredCommentRecord,
  validateBatchCommentBody,
  validateUpdateAdminBody,
  withoutCommentStorageFields,
} from './comment-mapper.helper';
import { CommentRequestService, commentError } from './comment-request.service';

export { COMMENT_LIKES_ACTOR_KEY, COMMENT_LIKES_DELTA_KEY, COMMENT_PAGE_TARGET_INFO };

/** Who is writing, as established by the controller. */
export interface CommentWriteContext {
  /** Set when the request carries a valid super admin session. */
  admin: { nick: string } | null;
  ip: string;
  ua: string;
  /** Rate limit identity, see CommentRequestService.visitorKey. */
  visitorKey: string;
}

interface StatusChange {
  before: StoredComment;
  after: StoredComment;
  /** Direct parent, loaded when the change approved a reply. */
  parent: StoredComment | null;
  /** The public view of the thread may have changed. */
  affectsPublic: boolean;
}

type CommentTargetArticle = Awaited<
  ReturnType<StructuredDataService['getCommentTargetArticles']>
>[number];

/**
 * Core of the native comment system: target resolution, posting, threads,
 * moderation, likes and counts. Structured tables (`vanblog_comments` and
 * `vanblog_comment_likes`) are the single source of truth for all reads and writes.
 */
@Injectable()
export class CommentProvider implements CommentTargetResolver {
  private readonly logger = new Logger(CommentProvider.name);
  private readonly hooks: CommentLifecycleHooks;
  private readonly clientInfo: CommentClientInfoResolver | null;
  private likeFlushGate: Promise<void> | null = null;
  private activeLikeToggles = 0;
  private idleLikeWaiters: Array<() => void> = [];
  /** Serialize comment mutations in-process so threaded state transitions stay ordered. */
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly structuredDataService: StructuredDataService,
    private readonly metaProvider: MetaProvider,
    private readonly settingProvider: SettingProvider,
    private readonly cacheProvider: CacheProvider,
    private readonly requestService: CommentRequestService,
    @Optional() @Inject(COMMENT_LIFECYCLE_HOOKS) hooks?: CommentLifecycleHooks,
    @Optional() @Inject(COMMENT_CLIENT_INFO) clientInfo?: CommentClientInfoResolver,
    @Optional() private readonly cloudflareCacheProvider?: CloudflareCacheProvider,
  ) {
    this.hooks = hooks || new NoopCommentLifecycleHooks();
    this.clientInfo = clientInfo || null;
  }

  private async getSiteInfo(): Promise<Record<string, any>> {
    return ((await this.metaProvider.getSiteInfo()) as any) || {};
  }

  private assertEnabled(siteInfo: Record<string, any>) {
    if (String(siteInfo?.enableComment) !== 'true') {
      throw commentError(403, 'COMMENT_DISABLED', 'Comments are disabled on this site');
    }
  }

  async assertCommentsEnabled() {
    this.assertEnabled(await this.getSiteInfo());
  }

  private unavailableTarget() {
    return commentError(404, 'COMMENT_TARGET_UNAVAILABLE', 'This page does not accept comments');
  }

  private async describeTargets(
    targets: CommentTarget[],
    siteInfo?: Record<string, any>,
  ): Promise<Map<string, CommentTargetInfo>> {
    const result = new Map<string, CommentTargetInfo>();
    const articleIds = [
      ...new Set(
        targets
          .filter((target) => target.type === 'post')
          .map((target) => parsePositiveInteger(target.id))
          .filter((id): id is number => id !== null),
      ),
    ];
    const articles = articleIds.length
      ? await this.structuredDataService.getCommentTargetArticles(articleIds)
      : [];
    const articleById = new Map<number, CommentTargetArticle>(
      articles.map((article) => [article.id, article]),
    );
    const allowHidden =
      articleIds.length > 0 &&
      String((siteInfo || (await this.getSiteInfo()))?.allowOpenHiddenPostByUrl) === 'true';

    for (const target of targets) {
      const key = formatCommentTargetKey(target.type, target.id);
      if (result.has(key)) continue;
      if (target.type === 'page') {
        const page = COMMENT_PAGE_TARGET_INFO[target.id];
        result.set(key, {
          target: {
            type: 'page',
            id: target.id,
            key,
            title: page?.title || target.id,
            url: page?.url || '',
          },
          exists: Boolean(page),
          available: Boolean(page),
        });
        continue;
      }
      const articleId = Number(target.id);
      const article = articleById.get(articleId);
      const exists = Boolean(article) && !article.deleted;
      result.set(key, {
        target: {
          type: 'post',
          id: target.id,
          key,
          articleId,
          title: article?.title || '',
          url: exists ? `/post/${article.pathname || article.id}` : '',
        },
        exists,
        available:
          exists &&
          !article.private &&
          !article.privateCategory &&
          (!article.hidden || allowHidden),
        pathname: article?.pathname || undefined,
      });
    }
    return result;
  }

  async resolvePublicTarget(
    targetKey: unknown,
    siteInfo?: Record<string, any>,
  ): Promise<ResolvedCommentTarget> {
    const site = siteInfo || (await this.getSiteInfo());
    this.assertEnabled(site);
    const parsed = parseCommentTargetKey(targetKey);
    if (!parsed) throw this.unavailableTarget();
    const info = (await this.describeTargets([parsed], site)).get(parsed.key);
    if (!info?.available) throw this.unavailableTarget();
    return info.target;
  }

  private targetOf(comment: Pick<CommentRecord, 'targetType' | 'targetId'>): CommentTarget {
    return { type: comment.targetType, id: String(comment.targetId) };
  }

  private isLikeBufferingEnabled(): boolean {
    return typeof (this.cacheProvider as any)?.toggleCommentLikeState === 'function';
  }

  private async getBufferedLikeDeltas(): Promise<Map<number, number>> {
    if (!this.isLikeBufferingEnabled() || typeof (this.cacheProvider as any)?.hgetall !== 'function') {
      return new Map();
    }
    const raw = await this.cacheProvider.hgetall(COMMENT_LIKES_DELTA_KEY);
    return parseBufferedLikeDeltas(raw);
  }

  private async getBufferedActorLikeMap(
    actorHash: string,
    ids: number[],
  ): Promise<Map<number, boolean>> {
    if (
      !actorHash ||
      !ids.length ||
      !this.isLikeBufferingEnabled() ||
      typeof (this.cacheProvider as any)?.hmget !== 'function'
    ) {
      return new Map();
    }
    const fields = ids.map((id) => `${id}:${actorHash}`);
    const values = await this.cacheProvider.hmget(COMMENT_LIKES_ACTOR_KEY, fields);
    return parseBufferedActorLikes(ids, values);
  }

  async waitForLikeIdle(): Promise<void> {
    while (this.likeFlushGate || this.activeLikeToggles > 0) {
      if (this.likeFlushGate) {
        await this.likeFlushGate;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.idleLikeWaiters.push(resolve);
      });
    }
  }

  private async runUnderLikeGate<T>(task: () => Promise<T>): Promise<T> {
    if (!this.isLikeBufferingEnabled()) {
      return await task();
    }
    while (this.likeFlushGate) {
      await this.likeFlushGate;
    }
    this.activeLikeToggles += 1;
    try {
      return await task();
    } finally {
      this.activeLikeToggles -= 1;
      if (this.activeLikeToggles === 0 && this.idleLikeWaiters.length) {
        const waiters = this.idleLikeWaiters.splice(0, this.idleLikeWaiters.length);
        waiters.forEach((resolve) => resolve());
      }
    }
  }

  async listPublic(query: {
    target?: unknown;
    page?: unknown;
    sort?: unknown;
  }): Promise<PublicCommentPage> {
    const target = await this.resolvePublicTarget(query.target);
    const setting = await this.settingProvider.getCommentSetting();
    const page = Math.min(parsePositiveInteger(query.page) ?? 1, MAX_PUBLIC_PAGE);
    const sort: CommentSort = (COMMENT_SORTS as readonly unknown[]).includes(query.sort)
      ? (query.sort as CommentSort)
      : 'latest';
    const [result, likeDeltas] = await this.runUnderLikeGate(() =>
      Promise.all([
        this.structuredDataService.queryPublicComments({
          targetType: target.type,
          targetId: target.id,
          sort,
          page,
          pageSize: setting.pageSize,
          maxReplies: COMMENT_LIMITS.maxRepliesPerPage,
        }),
        this.getBufferedLikeDeltas(),
      ]),
    );
    const repliesByRoot = new Map<number, PublicComment[]>();
    for (const reply of result.replies as StoredComment[]) {
      const list = repliesByRoot.get(Number(reply.rootId)) || [];
      const delta = likeDeltas.get(Number(reply.id)) || 0;
      list.push(toPublicComment(reply, setting, delta));
      repliesByRoot.set(Number(reply.rootId), list);
    }
    const replyCounts = (result as { replyCounts?: Record<number, number> }).replyCounts || {};
    return {
      items: (result.roots as StoredComment[]).map((root) => {
        const rootReplies = repliesByRoot.get(Number(root.id)) || [];
        const totalReplies = replyCounts[Number(root.id)];
        return {
          ...toPublicComment(root, setting, likeDeltas.get(Number(root.id)) || 0),
          replies: rootReplies,
          replyCount: typeof totalReplies === 'number' ? totalReplies : rootReplies.length,
        };
      }),
      total: result.total,
      count: result.count,
      page,
      pageSize: setting.pageSize,
      sort,
      config: buildPublicCommentConfig(setting),
      repliesTruncated: result.repliesTruncated,
    };
  }

  async listPublicReplies(
    rootIdParam: unknown,
    query: { offset?: unknown; limit?: unknown } = {},
  ): Promise<PublicCommentRepliesPage> {
    const siteInfo = await this.getSiteInfo();
    this.assertEnabled(siteInfo);
    const rootId = parsePositiveInteger(rootIdParam);
    if (rootId === null) {
      throw commentError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    const rawRoot = await this.structuredDataService.getCommentById(rootId);
    if (!rawRoot) {
      throw commentError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    const root = toStoredCommentRecord(rawRoot);
    if (root.rootId !== null || (root.status !== 'approved' && root.status !== 'deleted')) {
      throw commentError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
    }
    const targetKey = formatCommentTargetKey(root.targetType, root.targetId);
    await this.resolvePublicTarget(targetKey, siteInfo);
    const setting = await this.settingProvider.getCommentSetting();
    const rawOffset = Number(query.offset);
    const offset =
      Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.min(Math.trunc(rawOffset), 100_000) : 0;
    const limit = Math.min(parsePositiveInteger(query.limit) ?? 50, 100);
    const [result, likeDeltas] = await this.runUnderLikeGate(() =>
      Promise.all([
        this.structuredDataService.queryPublicCommentReplies({
          rootId,
          targetType: root.targetType,
          targetId: root.targetId,
          offset,
          limit,
        }),
        this.getBufferedLikeDeltas(),
      ]),
    );
    const items = (result.replies as StoredComment[]).map((reply) =>
      toPublicComment(reply, setting, likeDeltas.get(Number(reply.id)) || 0),
    );
    return {
      rootId,
      items,
      total: result.total,
      offset,
      limit,
      hasMore: offset + items.length < result.total,
    };
  }

  async moderateInline(idParam: unknown, action: PublicCommentModerateAction) {
    if (action === 'pin') {
      return await this.updateAdmin(idParam, { pinned: true });
    }
    if (action === 'unpin') {
      return await this.updateAdmin(idParam, { pinned: false });
    }
    if (action === 'delete') {
      return await this.softDelete(idParam);
    }
    throw invalidCommentInput('Unsupported moderation action');
  }

  async countPublic(targetsParam: unknown): Promise<PublicCommentCounts> {
    const siteInfo = await this.getSiteInfo();
    this.assertEnabled(siteInfo);
    const keys = [...new Set(splitCommentListParam(targetsParam))];
    if (!keys.length) throw invalidCommentInput('targets is required');
    if (keys.length > COMMENT_LIMITS.countMaxTargets) {
      throw invalidCommentInput(`At most ${COMMENT_LIMITS.countMaxTargets} targets are allowed`);
    }
    const targets = keys.map((key) => {
      const parsed = parseCommentTargetKey(key);
      if (!parsed) throw invalidCommentInput(`Invalid comment target: ${key.slice(0, 40)}`);
      return parsed;
    });
    const infos = await this.describeTargets(targets, siteInfo);
    const open = targets.filter((target) => infos.get(target.key)?.available);
    const counts = await this.structuredDataService.countVisibleCommentsByTargets(open);
    const result: PublicCommentCounts = {};
    for (const target of targets) {
      result[target.key] = Number(counts[target.key] || 0);
    }
    return result;
  }

  async countForArticle(articleId: number | string): Promise<number> {
    const id = parsePositiveInteger(typeof articleId === 'number' ? articleId : String(articleId));
    if (id === null) return 0;
    try {
      const key = formatCommentTargetKey('post', id);
      const target = { type: 'post' as const, id: String(id) };
      const info = (await this.describeTargets([target])).get(key);
      if (!info?.available) return 0;
      const counts = await this.structuredDataService.countVisibleCommentsByTargets([target]);
      return Number(counts[key] || 0);
    } catch (error) {
      this.logger.warn(`Failed to count comments of article ${id}: ${error?.message || error}`);
      return 0;
    }
  }

  private async runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.catch(() => undefined);
    return await run;
  }

  private async inspectClient(ip: string, ua: string): Promise<CommentClientInfo> {
    const empty = { location: '', browser: '', os: '' };
    if (!this.clientInfo) return empty;
    try {
      const info = await this.clientInfo.inspect(ip, ua);
      return {
        location: String(info?.location || ''),
        browser: String(info?.browser || ''),
        os: String(info?.os || ''),
      };
    } catch (error) {
      this.logger.warn(`Client info lookup failed: ${error?.message || error}`);
      return empty;
    }
  }

  private fireHook(
    name: 'afterCreate' | 'afterApprove',
    comment: CommentRecord,
    context: CommentHookContext,
  ) {
    void Promise.resolve()
      .then(() => this.hooks[name](comment, context))
      .catch((error) => {
        this.logger.warn(`Comment hook ${name} failed: ${error?.message || error}`);
      });
  }

  private async getStored(id: number): Promise<StoredComment | null> {
    const comment = await this.structuredDataService.getCommentById(id);
    return comment ? toStoredCommentRecord(comment) : null;
  }

  private async insertComment(record: Omit<CommentRecord, 'id'>): Promise<StoredComment> {
    return await this.runSerialized(async () => {
      const id = await this.structuredDataService.nextCommentId();
      const payload = { ...record, id, _id: randomUUID() };
      await this.structuredDataService.upsertComment(payload);
      return payload;
    });
  }

  private parentUnavailable() {
    return commentError(
      400,
      'COMMENT_PARENT_UNAVAILABLE',
      'The comment being replied to is not available',
    );
  }

  private async loadReplyParent(parentId: number, target: CommentTarget) {
    const parent = await this.getStored(parentId);
    if (
      !parent ||
      parent.status !== 'approved' ||
      parent.targetType !== target.type ||
      String(parent.targetId) !== String(target.id)
    ) {
      throw this.parentUnavailable();
    }
    if (parent.rootId !== null) {
      const root = await this.getStored(parent.rootId);
      if (!root || (root.status !== 'approved' && root.status !== 'deleted')) {
        throw this.parentUnavailable();
      }
    }
    return parent;
  }

  async create(body: unknown, context: CommentWriteContext): Promise<CreateCommentResult> {
    const siteInfo = await this.getSiteInfo();
    this.assertEnabled(siteInfo);
    if (!isCommentRecord(body)) throw invalidCommentInput('Expected a JSON object');
    const setting = await this.settingProvider.getCommentSetting();
    const admin = context.admin;

    const content = normalizeCommentContent(
      body.content,
      admin ? COMMENT_LIMITS.contentHardMaxLength : setting.maxLength,
    );
    const parentId = normalizeCommentParentId(body.parentId);
    const nick = admin ? admin.nick : normalizeCommentNick(body.nick);
    const mail = admin
      ? setting.notify.ownerEmail
      : normalizeCommentMail(body.mail, setting.requireMail);
    const link = admin ? '' : normalizeCommentLink(body.link);
    const target = await this.resolvePublicTarget(body.target, siteInfo);

    if (!admin) {
      // Honeypot hits count against the visitor's own budget, never the shared budgets.
      await this.requestService.consume('createPerVisitorShort', context.visitorKey);
      await this.requestService.consume('createPerVisitorDay', context.visitorKey);
      const honeypot = body.website;
      if (honeypot !== undefined && honeypot !== null && String(honeypot) !== '') {
        const parent = parentId === null ? null : await this.loadReplyParent(parentId, target);
        return await this.pretendCreated(target, { parent, nick, link, content }, setting, context);
      }
    }

    const parent = parentId === null ? null : await this.loadReplyParent(parentId, target);

    const dedupeKey = `comment:dedupe:${createHash('sha256')
      .update(JSON.stringify([target.key, parentId, nick, content]))
      .digest('hex')}`;
    const fresh = await this.cacheProvider.setIfAbsent(
      dedupeKey,
      1,
      COMMENT_LIMITS.duplicateWindowSeconds,
    );
    if (!fresh) {
      throw commentError(409, 'COMMENT_DUPLICATE', 'The same comment was just posted');
    }

    let record: StoredComment;
    try {
      if (!admin) {
        await this.requestService.consume('createPerTargetHour', target.key);
        await this.requestService.consume('createGlobalHour', 'global');
      }
      const images = extractCommentImages(content);
      const status = decideCommentStatus({
        isAdmin: Boolean(admin),
        moderation: setting.moderation,
        forbiddenWords: setting.forbiddenWords,
        nick,
        mail,
        link,
        content,
        images,
      });
      const clientInfo = await this.inspectClient(context.ip, context.ua);
      const now = new Date();
      record = await this.insertComment({
        targetType: target.type,
        targetId: target.id,
        parentId: parent ? parent.id : null,
        rootId: parent ? parent.rootId ?? parent.id : null,
        replyToNick: parent ? parent.nick : null,
        nick,
        mail,
        link,
        content,
        status,
        isAdmin: Boolean(admin),
        pinned: false,
        likes: 0,
        ip: context.ip || '',
        ua: context.ua || '',
        ...clientInfo,
        images,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      await this.cacheProvider.del(dedupeKey).catch(() => undefined);
      throw error;
    }

    this.fireHook('afterCreate', withoutCommentStorageFields(record), {
      target,
      parent: parent ? withoutCommentStorageFields(parent) : null,
    });
    if (record.status === 'approved') {
      await this.invalidateTargets([target]);
    }
    return {
      comment: toPublicComment(record, setting),
      status: record.status === 'approved' ? 'approved' : 'pending',
    };
  }

  private async pretendCreated(
    target: ResolvedCommentTarget,
    input: { parent: StoredComment | null; nick: string; link: string; content: string },
    setting: Parameters<typeof toPublicComment>[1],
    context: CommentWriteContext,
  ): Promise<CreateCommentResult> {
    const id = await this.structuredDataService.nextCommentId();
    const now = new Date();
    const clientInfo = await this.inspectClient(context.ip, context.ua);
    const comment = toPublicComment(
      {
        id,
        targetType: target.type,
        targetId: target.id,
        parentId: input.parent ? input.parent.id : null,
        rootId: input.parent ? input.parent.rootId ?? input.parent.id : null,
        replyToNick: input.parent ? input.parent.nick : null,
        nick: input.nick,
        mail: '',
        link: input.link,
        content: input.content,
        status: 'pending',
        isAdmin: false,
        pinned: false,
        likes: 0,
        ip: '',
        ua: '',
        ...clientInfo,
        images: [],
        createdAt: now,
        updatedAt: now,
      },
      setting,
    );
    return { comment, status: 'pending' };
  }

  private notFound() {
    return commentError(404, 'COMMENT_NOT_FOUND', 'Comment not found');
  }

  private parseId(value: unknown): number {
    const id = parsePositiveInteger(typeof value === 'number' ? value : String(value ?? ''));
    if (id === null) throw this.notFound();
    return id;
  }

  private async toAdminComments(comments: StoredComment[]): Promise<AdminComment[]> {
    const [infos, likeDeltas] = await this.runUnderLikeGate(() =>
      Promise.all([
        this.describeTargets(comments.map((comment) => this.targetOf(comment))),
        this.getBufferedLikeDeltas(),
      ]),
    );
    return comments.map((comment) =>
      toAdminComment(comment, infos, likeDeltas.get(Number(comment.id)) || 0),
    );
  }

  private async toAdminView(comment: StoredComment): Promise<AdminComment> {
    const [view] = await this.toAdminComments([comment]);
    return view;
  }

  async listAdmin(query: Record<string, unknown> = {}): Promise<AdminCommentList> {
    const { status, search, target, page, pageSize } = parseAdminCommentListQuery(query);
    const result = await this.structuredDataService.queryAdminComments({
      status,
      search,
      targetType: target?.type,
      targetId: target?.id,
      page,
      pageSize,
    });
    return {
      items: await this.toAdminComments(result.comments.map((comment) => toStoredCommentRecord(comment))),
      total: result.total,
      page,
      pageSize,
    };
  }

  async getStats(): Promise<AdminCommentStats> {
    const { byStatus, recent } = await this.structuredDataService.getCommentStats(
      COMMENT_LIMITS.recentStatsSize,
    );
    const pending = Number(byStatus.pending || 0);
    const approved = Number(byStatus.approved || 0);
    const spam = Number(byStatus.spam || 0);
    const deleted = Number(byStatus.deleted || 0);
    return {
      pending,
      approved,
      spam,
      deleted,
      total: pending + approved + spam + deleted,
      recent: await this.toAdminComments(recent.map((comment) => toStoredCommentRecord(comment))),
    };
  }

  private async writeFields(
    id: number,
    fields: Partial<CommentRecord>,
    touch = true,
  ): Promise<StoredComment> {
    const current = await this.getStored(id);
    if (!current) throw this.notFound();
    const update = touch ? { ...fields, updatedAt: new Date() } : fields;
    const record = toStoredCommentRecord({ ...current, ...update });
    await this.structuredDataService.upsertComment(record);
    return record;
  }

  private async applyStatus(current: StoredComment, next: CommentStatus): Promise<StatusChange> {
    if (current.status === next) {
      return { before: current, after: current, parent: null, affectsPublic: false };
    }
    let parent: StoredComment | null = null;
    if (next === 'approved' && current.parentId !== null) {
      parent = await this.getStored(current.parentId);
      if (!parent || (parent.status !== 'approved' && parent.status !== 'deleted')) {
        throw commentError(
          400,
          'COMMENT_PARENT_UNAVAILABLE',
          'The parent comment must be approved first',
        );
      }
    }
    const after = await this.writeFields(current.id, { status: next });
    if (next === 'pending' || next === 'spam') {
      const descendantIds = await this.structuredDataService.getCommentDescendantIds(current.id);
      const descendants = await this.structuredDataService.getCommentsByIds(descendantIds);
      const ids = descendants
        .filter((item) => item.status !== 'deleted' && item.status !== next)
        .map((item) => Number(item.id));
      if (ids.length) {
        const updatedAt = new Date();
        if (typeof this.structuredDataService.updateCommentsStatus === 'function') {
          await this.structuredDataService.updateCommentsStatus(ids, next, updatedAt);
        } else {
          for (const item of descendants) {
            if (item.status !== 'deleted' && item.status !== next) {
              await this.structuredDataService.upsertComment({
                ...item,
                status: next,
                updatedAt,
              });
            }
          }
        }
      }
    }
    const visible = (status: CommentStatus) => status === 'approved' || status === 'deleted';
    return {
      before: current,
      after,
      parent,
      affectsPublic: visible(current.status) || visible(next),
    };
  }

  private async moderate(id: number, next: CommentStatus): Promise<StatusChange> {
    return await this.runSerialized(async () => {
      const current = await this.getStored(id);
      if (!current) throw this.notFound();
      return await this.applyStatus(current, next);
    });
  }

  private async afterModeration(changes: StatusChange[]) {
    try {
      const approvals = changes.filter(
        (change) =>
          (change.before.status === 'pending' || change.before.status === 'spam') &&
          change.after.status === 'approved',
      );
      if (approvals.length) {
        const infos = await this.describeTargets(
          approvals.map((change) => this.targetOf(change.after)),
        );
        for (const change of approvals) {
          const info = infos.get(
            formatCommentTargetKey(change.after.targetType, change.after.targetId),
          );
          if (!info) continue;
          this.fireHook('afterApprove', withoutCommentStorageFields(change.after), {
            target: info.target,
            parent: change.parent ? withoutCommentStorageFields(change.parent) : null,
          });
        }
      }
    } catch (error) {
      this.logger.warn(`Failed to dispatch approval hooks: ${error?.message || error}`);
    }
    const targets = changes
      .filter((change) => change.affectsPublic)
      .map((change) => this.targetOf(change.after));
    if (targets.length) await this.invalidateTargets(targets);
  }

  async updateAdmin(idParam: unknown, body: unknown): Promise<AdminComment> {
    const id = this.parseId(idParam);
    const { hasStatus, hasPinned, status, pinned, content } = validateUpdateAdminBody(body);

    const result = await this.runSerialized(async () => {
      const current = await this.getStored(id);
      if (!current) throw this.notFound();
      if (hasPinned && pinned && current.rootId !== null) {
        throw invalidCommentInput('Only root comments can be pinned');
      }
      const change = hasStatus
        ? await this.applyStatus(current, status!)
        : { before: current, after: current, parent: null, affectsPublic: false };
      const fields: Partial<CommentRecord> = {};
      if (content !== undefined && content !== current.content) {
        fields.content = content;
        fields.images = extractCommentImages(content);
      }
      if (hasPinned && pinned !== current.pinned) fields.pinned = pinned;
      if (!Object.keys(fields).length) return change;
      const after = await this.writeFields(id, fields);
      return {
        ...change,
        after,
        affectsPublic:
          change.affectsPublic || after.status === 'approved' || after.status === 'deleted',
      };
    });
    await this.afterModeration([result]);
    return await this.toAdminView(result.after);
  }

  async softDelete(idParam: unknown): Promise<AdminComment> {
    const change = await this.moderate(this.parseId(idParam), 'deleted');
    await this.afterModeration([change]);
    return await this.toAdminView(change.after);
  }

  private async purgeTree(id: number): Promise<{ ids: number[]; target: CommentTarget }> {
    const current = await this.getStored(id);
    if (!current) throw this.notFound();
    const ids = [id, ...(await this.structuredDataService.getCommentDescendantIds(id))];
    await this.structuredDataService.deleteCommentsByIds(ids);
    await this.structuredDataService.deleteCommentLikesByCommentIds(ids);
    await this.clearBufferedLikesForCommentIds(ids);
    return { ids, target: this.targetOf(current) };
  }

  private async clearBufferedLikesForCommentIds(ids: number[]) {
    if (!ids.length || !this.isLikeBufferingEnabled()) {
      return;
    }
    await this.runUnderLikeGate(async () => {
      if (typeof (this.cacheProvider as any)?.hdel === 'function') {
        await this.cacheProvider.hdel(
          COMMENT_LIKES_DELTA_KEY,
          ...ids.map((id) => String(id)),
        );
        if (typeof (this.cacheProvider as any)?.hgetall === 'function') {
          const actorEntries = await this.cacheProvider.hgetall(COMMENT_LIKES_ACTOR_KEY);
          const fieldsToDelete = collectBufferedActorFieldsForIds(actorEntries, ids);
          if (fieldsToDelete.length) {
            await this.cacheProvider.hdel(COMMENT_LIKES_ACTOR_KEY, ...fieldsToDelete);
          }
        }
      }
    });
  }

  async purge(idParam: unknown): Promise<{ purged: number }> {
    const id = this.parseId(idParam);
    const result = await this.runSerialized(() => this.purgeTree(id));
    await this.invalidateTargets([result.target]);
    return { purged: result.ids.length };
  }

  async batch(body: unknown): Promise<BatchCommentResult> {
    const { action, ids } = validateBatchCommentBody(body);
    const statusByAction: Partial<Record<CommentBatchAction, CommentStatus>> = {
      approve: 'approved',
      spam: 'spam',
      pending: 'pending',
      delete: 'deleted',
    };
    const failed: BatchCommentResult['failed'] = [];
    const changes: StatusChange[] = [];
    const purgedTargets: CommentTarget[] = [];
    const purged = new Set<number>();
    let updated = 0;
    // Ascending ids process parents before replies so batch approvals and purges stay consistent.
    for (const id of ids) {
      if (purged.has(id)) {
        updated += 1;
        continue;
      }
      try {
        if (action === 'purge') {
          const result = await this.runSerialized(() => this.purgeTree(id));
          result.ids.forEach((item) => purged.add(item));
          purgedTargets.push(result.target);
        } else {
          changes.push(await this.moderate(id, statusByAction[action]!));
        }
        updated += 1;
      } catch (error) {
        failed.push({ id, reason: this.failureReason(error) });
      }
    }
    await this.afterModeration(changes);
    if (purgedTargets.length) await this.invalidateTargets(purgedTargets);
    return { updated, failed };
  }

  private failureReason(error: unknown): string {
    if (error instanceof HttpException) {
      const response = error.getResponse() as any;
      return String(response?.code || response?.message || error.message);
    }
    this.logger.warn(`Batch comment action failed: ${(error as any)?.message || error}`);
    return 'COMMENT_ACTION_FAILED';
  }

  async replyAsAdmin(
    idParam: unknown,
    body: unknown,
    context: { nick: string; ip: string; ua: string },
  ): Promise<AdminComment> {
    const id = this.parseId(idParam);
    if (!isCommentRecord(body)) throw invalidCommentInput('Expected a JSON object');
    const content = normalizeCommentContent(body.content, COMMENT_LIMITS.contentHardMaxLength);
    let parent = await this.getStored(id);
    if (!parent) throw this.notFound();
    if (parent.status === 'spam' || parent.status === 'deleted') throw this.parentUnavailable();
    const changes: StatusChange[] = [];
    if (parent.status === 'pending') {
      const change = await this.moderate(id, 'approved');
      changes.push(change);
      parent = change.after;
    }
    const setting = await this.settingProvider.getCommentSetting();
    const parentTarget = this.targetOf(parent);
    const info = (await this.describeTargets([parentTarget])).get(
      formatCommentTargetKey(parentTarget.type, parentTarget.id),
    );
    const clientInfo = await this.inspectClient(context.ip, context.ua);
    const now = new Date();
    const record = await this.insertComment({
      targetType: parent.targetType,
      targetId: String(parent.targetId),
      parentId: parent.id,
      rootId: parent.rootId ?? parent.id,
      replyToNick: parent.nick,
      nick: context.nick,
      mail: setting.notify.ownerEmail,
      link: '',
      content,
      status: 'approved',
      isAdmin: true,
      pinned: false,
      likes: 0,
      ip: context.ip || '',
      ua: context.ua || '',
      ...clientInfo,
      images: extractCommentImages(content),
      createdAt: now,
      updatedAt: now,
    });
    await this.afterModeration(changes);
    if (info) {
      this.fireHook('afterCreate', withoutCommentStorageFields(record), {
        target: info.target,
        parent: withoutCommentStorageFields(parent),
      });
    }
    await this.invalidateTargets([parentTarget]);
    return await this.toAdminView(record);
  }

  afterSettingChanged() {
    if (!this.cloudflareCacheProvider) return;
    void this.cloudflareCacheProvider
      .purgeByTags(['comment-public'], 'comment setting change')
      .catch(() => undefined);
  }

  private async isPubliclyVisible(comment: StoredComment): Promise<boolean> {
    if (comment.status !== 'approved') return false;
    if (comment.rootId === null) return true;
    const root = await this.getStored(comment.rootId);
    return Boolean(root) && (root.status === 'approved' || root.status === 'deleted');
  }

  async toggleLike(
    idParam: unknown,
    context: { actorToken: string; visitorKey: string },
  ): Promise<CommentLikeResult> {
    const siteInfo = await this.getSiteInfo();
    this.assertEnabled(siteInfo);
    const id = this.parseId(idParam);
    await this.requestService.consume('likePerVisitorShort', context.visitorKey);
    const comment = await this.getStored(id);
    if (!comment || !(await this.isPubliclyVisible(comment))) throw this.notFound();
    await this.resolvePublicTarget(
      formatCommentTargetKey(comment.targetType, comment.targetId),
      siteInfo,
    );
    const actorHash = hashCommentActor(context.actorToken);

    if (this.isLikeBufferingEnabled()) {
      return await this.runUnderLikeGate(async () => {
        const latestComment = await this.getStored(id);
        if (!latestComment || !(await this.isPubliclyVisible(latestComment))) {
          throw this.notFound();
        }
        const [existing] = await this.structuredDataService.getLikedCommentIds(actorHash, [id]);
        const toggled = await this.cacheProvider.toggleCommentLikeState(
          COMMENT_LIKES_ACTOR_KEY,
          COMMENT_LIKES_DELTA_KEY,
          `${id}:${actorHash}`,
          String(id),
          Boolean(existing),
          new Date().toISOString(),
        );
        const likes = Math.max(0, Number(latestComment.likes || 0) + toggled.countDelta);
        return { liked: toggled.liked, likes };
      });
    }

    return await this.runSerialized(async () => {
      const recordId = commentLikeRecordId(id, actorHash);
      const [existing] = await this.structuredDataService.getLikedCommentIds(actorHash, [id]);
      let liked: boolean;
      if (existing) {
        await this.structuredDataService.deleteCommentLike(id, actorHash);
        liked = false;
      } else {
        await this.structuredDataService.upsertCommentLike({
          _id: recordId,
          commentId: id,
          actorHash,
          createdAt: new Date(),
        });
        liked = true;
      }
      const likes = await this.structuredDataService.countCommentLikes(id);
      await this.writeFields(id, { likes }, false);
      return { liked, likes };
    });
  }

  async flushBufferedLikes(): Promise<void> {
    if (!this.isLikeBufferingEnabled() || typeof (this.cacheProvider as any)?.hpopMany !== 'function') {
      return;
    }
    while (this.likeFlushGate) {
      await this.likeFlushGate;
    }

    let releaseGate!: () => void;
    this.likeFlushGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    try {
      if (this.activeLikeToggles > 0) {
        await new Promise<void>((resolve) => {
          this.idleLikeWaiters.push(resolve);
        });
      }

      const [actorStates, countDeltas] = await this.cacheProvider.hpopMany([
        COMMENT_LIKES_ACTOR_KEY,
        COMMENT_LIKES_DELTA_KEY,
      ]);
      const actorEntries = Object.entries(actorStates || {});
      const deltaEntries = Object.entries(countDeltas || {});
      if (!actorEntries.length && !deltaEntries.length) {
        return;
      }

      await this.runSerialized(async () => {
        const touchedCommentIds = new Set<number>();
        const failedCommentIds = new Set<number>();
        const failedActorOps: Array<{ type: 'hset'; key: string; field: string; value: string }> = [];
        const failedDeltaOps: Array<{
          type: 'hincrby';
          key: string;
          field: string;
          increment: number;
        }> = [];

        const candidateIds = collectCandidateBufferedLikeIds(actorEntries, deltaEntries);
        const existingComments = candidateIds.size
          ? await this.structuredDataService.getCommentsByIds([...candidateIds])
          : [];
        const existingIdSet = new Set(existingComments.map((item) => Number(item.id)));

        for (const [field, encoded] of actorEntries) {
          const sep = field.indexOf(':');
          if (sep <= 0) {
            continue;
          }
          const commentId = parsePositiveInteger(field.slice(0, sep));
          const actorHash = field.slice(sep + 1);
          if (commentId === null || !actorHash || !encoded || !existingIdSet.has(commentId)) {
            continue;
          }
          const liked = encoded.startsWith('1');
          const tsRaw = encoded.length > 2 ? encoded.slice(2) : '';
          const createdAt = toCommentDate(tsRaw || Date.now());
          try {
            const recordId = commentLikeRecordId(commentId, actorHash);
            if (liked) {
              await this.structuredDataService.upsertCommentLike({
                _id: recordId,
                commentId,
                actorHash,
                createdAt,
              });
            } else {
              await this.structuredDataService.deleteCommentLike(commentId, actorHash);
            }
            touchedCommentIds.add(commentId);
          } catch (error) {
            this.logger.error(
              `Failed to flush comment like actor state ${field}: ${error?.message || error}`,
            );
            failedCommentIds.add(commentId);
            failedActorOps.push({
              type: 'hset',
              key: COMMENT_LIKES_ACTOR_KEY,
              field,
              value: encoded,
            });
          }
        }

        const deltaMap = new Map<number, number>();
        for (const [idStr, deltaStr] of deltaEntries) {
          const commentId = parsePositiveInteger(idStr);
          const delta = Math.trunc(Number(deltaStr) || 0);
          if (commentId === null || !existingIdSet.has(commentId)) {
            continue;
          }
          touchedCommentIds.add(commentId);
          if (delta !== 0) {
            deltaMap.set(commentId, delta);
          }
        }

        for (const commentId of touchedCommentIds) {
          if (failedCommentIds.has(commentId)) {
            const fallbackDelta = deltaMap.get(commentId) || 0;
            if (fallbackDelta !== 0) {
              failedDeltaOps.push({
                type: 'hincrby',
                key: COMMENT_LIKES_DELTA_KEY,
                field: String(commentId),
                increment: fallbackDelta,
              });
            }
            continue;
          }
          try {
            const total = await this.structuredDataService.countCommentLikes(commentId);
            if (typeof this.structuredDataService.setCommentLikes === 'function') {
              await this.structuredDataService.setCommentLikes(commentId, total);
            } else {
              const existing = existingComments.find((item) => Number(item.id) === commentId);
              if (existing) {
                await this.structuredDataService.upsertComment({
                  ...toStoredCommentRecord(existing),
                  likes: total,
                });
              }
            }
          } catch (error) {
            this.logger.error(
              `Failed to reconcile comment likes count for #${commentId}: ${error?.message || error}`,
            );
            const fallbackDelta = deltaMap.get(commentId) || 0;
            if (fallbackDelta !== 0) {
              failedDeltaOps.push({
                type: 'hincrby',
                key: COMMENT_LIKES_DELTA_KEY,
                field: String(commentId),
                increment: fallbackDelta,
              });
            }
          }
        }

        const restoreOps = [...failedActorOps, ...failedDeltaOps];
        if (restoreOps.length && typeof (this.cacheProvider as any)?.applyHashBatch === 'function') {
          await this.cacheProvider.applyHashBatch(restoreOps).catch((error) => {
            this.logger.error(
              `Failed to requeue ${restoreOps.length} comment like buffer ops: ${
                error?.message || error
              }`,
            );
          });
        }
      });
    } finally {
      this.likeFlushGate = null;
      releaseGate();
    }
  }

  async likedIds(idsParam: unknown, actorToken: string): Promise<PublicCommentLiked> {
    await this.assertCommentsEnabled();
    const ids = parseCommentIdList(idsParam, COMMENT_LIMITS.likedMaxIds);
    if (!actorToken || !ids.length) return { ids: [] };
    const actorHash = hashCommentActor(actorToken);
    const [dbLikedIds, bufferedMap] = await this.runUnderLikeGate(() =>
      Promise.all([
        this.structuredDataService.getLikedCommentIds(actorHash, ids),
        this.getBufferedActorLikeMap(actorHash, ids),
      ]),
    );
    const likedSet = new Set<number>(dbLikedIds);
    for (const [commentId, liked] of bufferedMap.entries()) {
      if (liked) {
        likedSet.add(commentId);
      } else {
        likedSet.delete(commentId);
      }
    }
    return {
      ids: [...likedSet].sort((left, right) => left - right),
    };
  }

  async countAll(): Promise<number> {
    return await this.structuredDataService.countAllComments();
  }

  async deleteAllRecords(): Promise<number> {
    await this.waitForLikeIdle();
    const total = await this.countAll().catch(() => 0);
    if (typeof this.structuredDataService.deleteAllComments === 'function') {
      await this.structuredDataService.deleteAllComments();
    }
    if (this.isLikeBufferingEnabled()) {
      await this.cacheProvider.del(COMMENT_LIKES_ACTOR_KEY);
      await this.cacheProvider.del(COMMENT_LIKES_DELTA_KEY);
    }
    return total;
  }

  async importRecords(
    comments: unknown[],
    likes: unknown[],
  ): Promise<{ comments: number; likes: number; skipped: number }> {
    let skipped = 0;
    const seen = new Set<number>();
    const imported: number[] = [];
    for (const item of comments || []) {
      const record = sanitizeImportedComment(item);
      if (!record || seen.has(record.id)) {
        skipped += 1;
        continue;
      }
      seen.add(record.id);
      await this.structuredDataService.upsertComment(record);
      imported.push(record.id);
    }
    const likeIds = new Set<string>();
    let likeCount = 0;
    for (const item of likes || []) {
      const like = sanitizeImportedCommentLike(item, seen);
      if (!like) {
        skipped += 1;
        continue;
      }
      if (likeIds.has(like._id)) continue;
      likeIds.add(like._id);
      await this.structuredDataService.upsertCommentLike(like);
      likeCount += 1;
    }
    return { comments: imported.length, likes: likeCount, skipped };
  }

  private async invalidateTargets(targets: CommentTarget[]) {
    try {
      const uniqueTargets = [
        ...new Map(
          targets.map((target) => [formatCommentTargetKey(target.type, target.id), target]),
        ).values(),
      ];
      const infos = await this.describeTargets(uniqueTargets);
      const { keys, tags } = buildCommentInvalidationPlan(uniqueTargets, infos);
      await Promise.all(keys.map((key) => this.cacheProvider.del(key)));
      if (this.cloudflareCacheProvider && tags.length) {
        void this.cloudflareCacheProvider
          .purgeByTags(tags, 'comment change')
          .catch(() => undefined);
      }
    } catch (error) {
      this.logger.warn(`Failed to invalidate comment caches: ${error?.message || error}`);
    }
  }
}
