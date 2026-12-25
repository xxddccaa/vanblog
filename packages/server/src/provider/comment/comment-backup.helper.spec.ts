import { sanitizeImportedComment, sanitizeImportedCommentLike } from './comment-backup.helper';

describe('comment-backup.helper', () => {
  const validHash = 'a'.repeat(64);

  it('sanitizes valid imported comments and enforces thread invariants', () => {
    const root = sanitizeImportedComment({
      id: 1,
      targetType: 'post',
      targetId: 42,
      status: 'approved',
      nick: 'Bob',
      content: 'hi',
      pinned: true,
      likes: -3,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(root).toMatchObject({
      id: 1,
      targetType: 'post',
      targetId: '42',
      pinned: true,
      likes: 0,
    });

    const reply = sanitizeImportedComment({
      id: 2,
      targetType: 'post',
      targetId: 42,
      parentId: 1,
      rootId: 1,
      status: 'pending',
      pinned: true,
      content: 'reply',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    expect(reply?.pinned).toBe(false);
  });

  it('rejects malformed imported comments', () => {
    expect(sanitizeImportedComment(null)).toBeNull();
    expect(
      sanitizeImportedComment({
        id: 1,
        targetType: 'post',
        targetId: 1,
        parentId: 9,
        rootId: null,
        status: 'approved',
      }),
    ).toBeNull();
    expect(
      sanitizeImportedComment({
        id: 1,
        targetType: 'post',
        targetId: 1,
        status: 'unknown',
      }),
    ).toBeNull();
  });

  it('validates imported comment likes against seen comments and sha256 actor hashes', () => {
    const seen = new Set([1]);
    expect(
      sanitizeImportedCommentLike(
        { commentId: 1, actorHash: validHash, createdAt: '2026-01-01T00:00:00.000Z' },
        seen,
      ),
    ).toMatchObject({
      commentId: 1,
      actorHash: validHash,
    });
    expect(sanitizeImportedCommentLike({ commentId: 2, actorHash: validHash }, seen)).toBeNull();
    expect(sanitizeImportedCommentLike({ commentId: 1, actorHash: 'bad' }, seen)).toBeNull();
    expect(sanitizeImportedCommentLike('invalid', seen)).toBeNull();
  });
});
