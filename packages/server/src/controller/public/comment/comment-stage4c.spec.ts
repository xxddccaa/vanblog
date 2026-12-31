import { createHash } from 'crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import { toPublicComment } from 'src/provider/comment/comment-mapper.helper';
import { defaultCommentSetting } from 'src/types/comment.dto';
import { PublicCommentController } from './comment.controller';

describe('Stage 4C public comments extensions', () => {
  it('computes MD5 mailHash on public comments without exposing raw mail or hashing deleted comments', () => {
    const email = '  Reader@Example.COM ';
    const expectedHash = createHash('md5').update('reader@example.com').digest('hex');

    const visible = toPublicComment(
      {
        id: 10,
        targetType: 'post',
        targetId: '5',
        parentId: null,
        rootId: null,
        replyToNick: null,
        nick: 'Reader',
        mail: email,
        link: '',
        content: 'Nice post',
        status: 'approved',
        isAdmin: false,
        pinned: false,
        likes: 1,
        ip: '1.2.3.4',
        ua: 'Mozilla',
        location: '',
        browser: '',
        os: '',
        images: [],
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        updatedAt: new Date('2026-03-01T00:00:00.000Z'),
      },
      defaultCommentSetting,
    );
    expect(visible.mailHash).toBe(expectedHash);
    expect((visible as any).mail).toBeUndefined();

    const deleted = toPublicComment(
      {
        id: 11,
        targetType: 'post',
        targetId: '5',
        parentId: null,
        rootId: null,
        replyToNick: null,
        nick: 'Reader',
        mail: email,
        link: '',
        content: 'Removed',
        status: 'deleted',
        isAdmin: false,
        pinned: false,
        likes: 0,
        ip: '1.2.3.4',
        ua: 'Mozilla',
        location: '',
        browser: '',
        os: '',
        images: [],
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        updatedAt: new Date('2026-03-01T00:00:00.000Z'),
      },
      defaultCommentSetting,
    );
    expect(deleted.mailHash).toBeUndefined();
    expect(deleted.deleted).toBe(true);
  });

  it('guards inline moderation with JSON, same-origin, super-admin check, and action allowlist', async () => {
    const commentProvider = {
      listPublicReplies: jest.fn().mockResolvedValue({
        rootId: 1,
        items: [],
        total: 0,
        offset: 0,
        limit: 50,
        hasMore: false,
      }),
      moderateInline: jest.fn().mockResolvedValue({ id: 1, pinned: true }),
    };
    const requestService = {
      assertJson: jest.fn(),
      assertSameOrigin: jest.fn(),
      getSuperAdmin: jest.fn(),
      consume: jest.fn().mockResolvedValue(undefined),
      visitorKey: jest.fn().mockReturnValue('visitor-1'),
    };
    const controller = new PublicCommentController(
      commentProvider as any,
      requestService as any,
    );
    const req = { headers: {} } as any;

    requestService.getSuperAdmin.mockResolvedValueOnce(null);
    await expect(controller.moderate('1', { action: 'pin' }, req)).rejects.toMatchObject({
      status: HttpStatus.FORBIDDEN,
    });

    requestService.getSuperAdmin.mockResolvedValueOnce({ nick: 'Owner' });
    await expect(controller.moderate('1', { action: 'purge' }, req)).rejects.toBeInstanceOf(
      HttpException,
    );

    requestService.getSuperAdmin.mockResolvedValueOnce({ nick: 'Owner' });
    const res = await controller.moderate('1', { action: 'pin' }, req);
    expect(requestService.assertJson).toHaveBeenCalled();
    expect(requestService.assertSameOrigin).toHaveBeenCalled();
    expect(commentProvider.moderateInline).toHaveBeenCalledWith('1', 'pin');
    expect(res).toEqual({ statusCode: 200, data: { id: 1, pinned: true } });

    const repliesRes = await controller.replies('1', '10', '20', req);
    expect(commentProvider.listPublicReplies).toHaveBeenCalledWith('1', {
      offset: '10',
      limit: '20',
    });
    expect(repliesRes.statusCode).toBe(200);

    const { config } = require('src/config');
    const prevDemo = config.demo;
    try {
      config.demo = 'true';
      requestService.getSuperAdmin.mockResolvedValueOnce({ nick: 'Owner' });
      await expect(controller.moderate('1', { action: 'delete' }, req)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
      });
    } finally {
      config.demo = prevDemo;
    }
  });
});
