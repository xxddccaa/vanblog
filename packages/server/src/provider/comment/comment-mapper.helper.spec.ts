import { defaultCommentSetting } from 'src/types/comment.dto';
import {
  buildCommentInvalidationPlan,
  buildPublicCommentConfig,
  collectBufferedActorFieldsForIds,
  collectCandidateBufferedLikeIds,
  type CommentTargetInfo,
  FRAGMENT_CACHE_SIZES,
  parseAdminCommentListQuery,
  parseBufferedActorLikes,
  parseBufferedLikeDeltas,
  toAdminComment,
  toCommentDate,
  toCommentIso,
  toPublicComment,
  toStoredCommentRecord,
  validateBatchCommentBody,
  validateUpdateAdminBody,
  withoutCommentStorageFields,
} from './comment-mapper.helper';

describe('comment-mapper.helper', () => {
  const baseComment = toStoredCommentRecord({
    _id: 'doc-1',
    parentExcerpt: 'old excerpt',
    id: '10',
    targetType: 'post',
    targetId: '7',
    parentId: null,
    rootId: null,
    nick: 'Alice',
    mail: 'alice@example.com',
    link: 'https://example.com',
    content: 'Hello',
    status: 'approved',
    isAdmin: false,
    pinned: true,
    likes: 2,
    ip: '127.0.0.1',
    ua: 'UA',
    location: 'Shanghai',
    browser: 'Chrome',
    os: 'Linux',
    images: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  });

  it('normalizes dates and strips internal storage fields', () => {
    expect(toCommentIso('not-a-date')).toBe(new Date(0).toISOString());
    expect(toCommentDate('not-a-date')).toBeInstanceOf(Date);
    const cleaned = withoutCommentStorageFields(baseComment);
    expect('_id' in cleaned).toBe(false);
    expect('parentExcerpt' in cleaned).toBe(false);
  });

  it('projects public comments without private fields and handles deleted placeholders', () => {
    const pub = toPublicComment(
      baseComment,
      { ...defaultCommentSetting, showLocation: true, showBrowser: false, showOs: true },
      -5,
    );
    expect(pub.likes).toBe(0);
    expect(pub.location).toBe('Shanghai');
    expect(pub.browser).toBeUndefined();
    expect(pub.os).toBe('Linux');
    expect('mail' in pub).toBe(false);
    expect('ip' in pub).toBe(false);
    expect('ua' in pub).toBe(false);

    const deleted = toPublicComment({ ...baseComment, status: 'deleted' }, defaultCommentSetting);
    expect(deleted.deleted).toBe(true);
    expect(deleted.content).toBe('');
    expect(deleted.nick).toBe('');

    const reply = toPublicComment({ ...baseComment, rootId: 1, pinned: true }, defaultCommentSetting);
    expect(reply.pinned).toBe(false);

    expect(buildPublicCommentConfig(defaultCommentSetting)).toEqual({
      pageSize: defaultCommentSetting.pageSize,
      maxLength: defaultCommentSetting.maxLength,
      allowVisitorImage: defaultCommentSetting.allowVisitorImage,
      requireMail: defaultCommentSetting.requireMail,
    });
  });

  it('maps admin comments and validates admin query/update/batch inputs', () => {
    const infos = new Map<string, CommentTargetInfo>([
      [
        'post:7',
        {
          target: { type: 'post', id: '7', key: 'post:7', articleId: 7, title: 'Title', url: '/post/7' },
          exists: true,
          available: true,
          pathname: 'hello world',
        },
      ],
    ]);
    const admin = toAdminComment(baseComment, infos, 3);
    expect(admin.likes).toBe(5);
    expect(admin.parentExcerpt).toBe('old excerpt');
    expect(admin.targetUrl).toBe('/post/7');

    expect(parseAdminCommentListQuery({ status: 'pending', page: '2', pageSize: '500' })).toMatchObject({
      status: 'pending',
      page: 2,
    });
    expect(() => parseAdminCommentListQuery({ status: 'bad' })).toThrow();
    expect(() => parseAdminCommentListQuery({ target: 'bad' })).toThrow();

    expect(validateUpdateAdminBody({ pinned: true })).toEqual({
      hasStatus: false,
      hasPinned: true,
      status: undefined,
      pinned: true,
      content: undefined,
    });
    expect(() => validateUpdateAdminBody({})).toThrow();
    expect(() => validateUpdateAdminBody({ status: 'deleted' })).toThrow();

    expect(validateBatchCommentBody({ action: 'approve', ids: [9, 2, 5] })).toEqual({
      action: 'approve',
      ids: [2, 5, 9],
    });
    expect(() => validateBatchCommentBody({ action: 'bad', ids: [1] })).toThrow();
  });

  it('parses buffered like structures and builds target invalidation plans', () => {
    expect([...parseBufferedLikeDeltas({ '3': '2', '4': '0', bad: '5' }).entries()]).toEqual([
      [3, 2],
    ]);
    expect([...parseBufferedActorLikes([1, 2, 3], ['1:ts', '0:ts', null]).entries()]).toEqual([
      [1, true],
      [2, false],
    ]);
    expect(
      collectBufferedActorFieldsForIds({ '1:aaa': '1', '2:bbb': '0', invalid: '1' }, [2]),
    ).toEqual(['2:bbb']);
    expect([...collectCandidateBufferedLikeIds([['10:abc', '1']], [['11', '2']])]).toEqual([10, 11]);

    const infos = new Map<string, CommentTargetInfo>([
      [
        'post:7',
        {
          target: { type: 'post', id: '7', key: 'post:7', articleId: 7, title: 'T', url: '/post/slug' },
          exists: true,
          available: true,
          pathname: 'hello world',
        },
      ],
    ]);
    const plan = buildCommentInvalidationPlan(
      [
        { type: 'post', id: '7' },
        { type: 'post', id: '7' },
        { type: 'page', id: 'about' },
      ],
      infos,
    );
    expect(plan.unique).toHaveLength(2);
    expect(plan.keys).toContain('public:article:engagement:7');
    expect(plan.keys).toContain('public:article:engagement:hello world');
    expect(plan.keys).toHaveLength(2 * (1 + FRAGMENT_CACHE_SIZES.length));
    expect(plan.tags.length).toBeGreaterThan(2);
  });
});
