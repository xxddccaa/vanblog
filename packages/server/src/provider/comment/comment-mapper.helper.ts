import { createHash } from 'crypto';
import {
  COMMENT_BATCH_ACTIONS,
  COMMENT_LIMITS,
  COMMENT_STATUSES,
  type AdminComment,
  type CommentBatchAction,
  type CommentRecord,
  type CommentSetting,
  type CommentStatus,
  type CommentTarget,
  type ModerationStatus,
  type PublicComment,
  type ResolvedCommentTarget,
} from 'src/types/comment.dto';
import { toCacheTag } from 'src/utils/cacheTag';
import {
  formatCommentTargetKey,
  invalidCommentInput,
  normalizeCommentContent,
  parseCommentIdList,
  parseCommentTargetKey,
  parsePositiveInteger,
} from 'src/utils/commentInput';

export type StoredComment = CommentRecord & { _id?: string; parentExcerpt?: string };

export interface CommentTargetInfo {
  target: ResolvedCommentTarget;
  /** The article exists (or the target is a page). */
  exists: boolean;
  /** Open for public comments, ignoring the site-wide switch. */
  available: boolean;
  pathname?: string;
}

/** Titles are user-facing copy (notifications, admin list). */
export const COMMENT_PAGE_TARGET_INFO: Record<string, { title: string; url: string }> = {
  link: { title: '友情链接', url: '/link' },
  about: { title: '关于', url: '/about' },
};

export const MAX_PUBLIC_PAGE = 10_000;
/** Sizes accepted by /api/public/article/:id/fragments, which caches one key per size. */
export const FRAGMENT_CACHE_SIZES = [1, 2, 3, 4, 5, 6, 7, 8];
export const MODERATION_STATUSES: ModerationStatus[] = ['approved', 'pending', 'spam'];
export const COMMENT_LIKES_DELTA_KEY = 'stats:buffer:comment:likes:delta';
export const COMMENT_LIKES_ACTOR_KEY = 'stats:buffer:comment:likes:actor';

export const isCommentRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const toCommentIso = (value: unknown): string => {
  const date = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
};

export const toCommentDate = (value: unknown): Date => {
  const date = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? new Date() : date;
};

export function toStoredCommentRecord(stored: unknown): StoredComment {
  const candidate = stored as { toObject?: () => Record<string, unknown> };
  const source = (
    candidate && typeof candidate.toObject === 'function' ? candidate.toObject() : stored
  ) as Record<string, unknown>;
  return {
    ...(source as unknown as StoredComment),
    id: Number(source.id),
    parentId: (source.parentId as number | null | undefined) ?? null,
    rootId: (source.rootId as number | null | undefined) ?? null,
    replyToNick: (source.replyToNick as string | null | undefined) ?? null,
    images: Array.isArray(source.images) ? source.images : [],
    likes: Number(source.likes || 0),
    createdAt: toCommentDate(source.createdAt),
    updatedAt: toCommentDate(source.updatedAt),
  };
}

export function withoutCommentStorageFields(comment: StoredComment): CommentRecord {
  const { _id, parentExcerpt, ...record } = comment;
  return record;
}

export function buildPublicCommentConfig(setting: CommentSetting) {
  return {
    pageSize: setting.pageSize,
    maxLength: setting.maxLength,
    allowVisitorImage: setting.allowVisitorImage,
    requireMail: setting.requireMail,
  };
}

/** Whitelisted public view; mail, IP and user agent never leave through here. */
export function toPublicComment(
  comment: StoredComment,
  setting: CommentSetting,
  likeDelta = 0,
): PublicComment {
  const base = {
    id: Number(comment.id),
    target: formatCommentTargetKey(comment.targetType, comment.targetId),
    parentId: comment.parentId ?? null,
    rootId: comment.rootId ?? null,
    createdAt: toCommentIso(comment.createdAt),
  };
  if (comment.status === 'deleted') {
    return {
      ...base,
      replyToNick: null,
      nick: '',
      link: '',
      isAdmin: false,
      pinned: false,
      content: '',
      likes: 0,
      deleted: true,
    };
  }
  const trimmedMail = typeof comment.mail === 'string' ? comment.mail.trim().toLowerCase() : '';
  const result: PublicComment = {
    ...base,
    replyToNick: comment.replyToNick ?? null,
    nick: comment.nick || '',
    ...(trimmedMail
      ? { mailHash: createHash('md5').update(trimmedMail).digest('hex') }
      : {}),
    link: comment.link || '',
    isAdmin: Boolean(comment.isAdmin),
    pinned:
      comment.rootId === null || comment.rootId === undefined ? Boolean(comment.pinned) : false,
    content: comment.content || '',
    likes: Math.max(0, Number(comment.likes || 0) + likeDelta),
  };
  if (setting.showLocation && comment.location) result.location = comment.location;
  if (setting.showBrowser && comment.browser) result.browser = comment.browser;
  if (setting.showOs && comment.os) result.os = comment.os;
  return result;
}

export function toAdminComment(
  comment: StoredComment,
  infos: ReadonlyMap<string, CommentTargetInfo>,
  likeDelta = 0,
): AdminComment {
  const key = formatCommentTargetKey(comment.targetType, comment.targetId);
  const info = infos.get(key);
  return {
    id: Number(comment.id),
    target: key,
    targetTitle: info?.target.title || '',
    targetUrl: info?.target.url || '',
    targetAvailable: Boolean(info?.available),
    parentId: comment.parentId ?? null,
    rootId: comment.rootId ?? null,
    replyToNick: comment.replyToNick ?? null,
    ...(comment.parentExcerpt ? { parentExcerpt: comment.parentExcerpt } : {}),
    nick: comment.nick || '',
    mail: comment.mail || '',
    link: comment.link || '',
    content: comment.content || '',
    status: comment.status,
    isAdmin: Boolean(comment.isAdmin),
    pinned: Boolean(comment.pinned),
    likes: Math.max(0, Number(comment.likes || 0) + likeDelta),
    ip: comment.ip || '',
    ua: comment.ua || '',
    location: comment.location || '',
    browser: comment.browser || '',
    os: comment.os || '',
    createdAt: toCommentIso(comment.createdAt),
    updatedAt: toCommentIso(comment.updatedAt),
  };
}

export function parseAdminCommentListQuery(query: Record<string, unknown> = {}) {
  let status: CommentStatus | undefined;
  if (query.status !== undefined && query.status !== '' && query.status !== 'all') {
    if (!(COMMENT_STATUSES as readonly unknown[]).includes(query.status)) {
      throw invalidCommentInput(`status must be one of ${COMMENT_STATUSES.join(', ')}`);
    }
    status = query.status as CommentStatus;
  }
  const search =
    typeof query.search === 'string'
      ? query.search.trim().slice(0, COMMENT_LIMITS.adminSearchMaxLength)
      : '';
  let target: CommentTarget | null = null;
  if (query.target !== undefined && query.target !== '') {
    target = parseCommentTargetKey(query.target);
    if (!target) throw invalidCommentInput('Invalid comment target');
  }
  const page = Math.min(parsePositiveInteger(query.page) ?? 1, MAX_PUBLIC_PAGE);
  const pageSize = Math.min(
    parsePositiveInteger(query.pageSize) ?? COMMENT_LIMITS.adminPageSizeDefault,
    COMMENT_LIMITS.adminPageSizeMax,
  );
  return { status, search, target, page, pageSize };
}

export function validateUpdateAdminBody(body: unknown) {
  if (!isCommentRecord(body)) throw invalidCommentInput('Expected a JSON object');
  const hasStatus = body.status !== undefined;
  const hasPinned = body.pinned !== undefined;
  const hasContent = body.content !== undefined;
  if (!hasStatus && !hasPinned && !hasContent) throw invalidCommentInput('Nothing to update');
  if (hasStatus && !MODERATION_STATUSES.includes(body.status as ModerationStatus)) {
    throw invalidCommentInput(`status must be one of ${MODERATION_STATUSES.join(', ')}`);
  }
  if (hasPinned && typeof body.pinned !== 'boolean') {
    throw invalidCommentInput('pinned must be a boolean');
  }
  const content = hasContent
    ? normalizeCommentContent(body.content, COMMENT_LIMITS.contentHardMaxLength)
    : undefined;
  return {
    hasStatus,
    hasPinned,
    status: hasStatus ? (body.status as CommentStatus) : undefined,
    pinned: hasPinned ? (body.pinned as boolean) : undefined,
    content,
  };
}

export function validateBatchCommentBody(body: unknown): {
  action: CommentBatchAction;
  ids: number[];
} {
  if (!isCommentRecord(body)) throw invalidCommentInput('Expected a JSON object');
  if (!(COMMENT_BATCH_ACTIONS as readonly unknown[]).includes(body.action)) {
    throw invalidCommentInput(`action must be one of ${COMMENT_BATCH_ACTIONS.join(', ')}`);
  }
  if (!Array.isArray(body.ids) || !body.ids.length) {
    throw invalidCommentInput('ids must be a non-empty array');
  }
  if (body.ids.length > COMMENT_LIMITS.batchMaxIds) {
    throw invalidCommentInput(`At most ${COMMENT_LIMITS.batchMaxIds} ids are allowed`);
  }
  const ids = parseCommentIdList(body.ids, COMMENT_LIMITS.batchMaxIds).sort((a, b) => a - b);
  return { action: body.action as CommentBatchAction, ids };
}

export function parseBufferedLikeDeltas(raw: Record<string, string> | null | undefined) {
  const map = new Map<number, number>();
  for (const [idStr, deltaStr] of Object.entries(raw || {})) {
    const commentId = parsePositiveInteger(idStr);
    const delta = Math.trunc(Number(deltaStr) || 0);
    if (commentId !== null && delta !== 0) {
      map.set(commentId, delta);
    }
  }
  return map;
}

export function parseBufferedActorLikes(ids: number[], values: ReadonlyArray<string | null>) {
  const result = new Map<number, boolean>();
  for (let index = 0; index < ids.length; index += 1) {
    const raw = values[index];
    if (typeof raw === 'string' && raw.length > 0) {
      result.set(ids[index], raw.startsWith('1'));
    }
  }
  return result;
}

export function collectBufferedActorFieldsForIds(
  actorEntries: Record<string, string> | null | undefined,
  ids: number[],
): string[] {
  const idSet = new Set(ids.map((id) => Number(id)));
  return Object.keys(actorEntries || {}).filter((field) => {
    const sep = field.indexOf(':');
    if (sep <= 0) return false;
    const commentId = parsePositiveInteger(field.slice(0, sep));
    return commentId !== null && idSet.has(commentId);
  });
}

export function collectCandidateBufferedLikeIds(
  actorEntries: ReadonlyArray<[string, string]>,
  deltaEntries: ReadonlyArray<[string, string]>,
): Set<number> {
  const candidateIds = new Set<number>();
  for (const [field] of actorEntries) {
    const sep = field.indexOf(':');
    if (sep > 0) {
      const parsedId = parsePositiveInteger(field.slice(0, sep));
      if (parsedId !== null) candidateIds.add(parsedId);
    }
  }
  for (const [idStr] of deltaEntries) {
    const parsedId = parsePositiveInteger(idStr);
    if (parsedId !== null) candidateIds.add(parsedId);
  }
  return candidateIds;
}

export function buildCommentInvalidationPlan(
  targets: CommentTarget[],
  infos: ReadonlyMap<string, CommentTargetInfo>,
): { unique: CommentTarget[]; keys: string[]; tags: string[] } {
  const unique = [
    ...new Map(
      targets.map((target) => [formatCommentTargetKey(target.type, target.id), target]),
    ).values(),
  ];
  const keys: string[] = [];
  const tags: string[] = [];
  for (const target of unique) {
    const key = formatCommentTargetKey(target.type, target.id);
    tags.push(toCacheTag('comment', key));
    if (target.type !== 'post') continue;
    const aliases = [target.id, infos.get(key)?.pathname].filter(Boolean) as string[];
    for (const alias of aliases) {
      keys.push(`public:article:engagement:${alias}`);
      for (const size of FRAGMENT_CACHE_SIZES) {
        keys.push(`public:article:fragments:${alias}:${size}`);
      }
      tags.push(toCacheTag('post-comments', alias));
      tags.push(toCacheTag('post-comments', encodeURIComponent(alias)));
    }
  }
  return { unique, keys, tags };
}
