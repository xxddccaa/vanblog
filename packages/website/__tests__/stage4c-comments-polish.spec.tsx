// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicComment, PublicCommentPage } from '../api/comments';
import { getCommentDraftKey } from '../components/Comments/utils';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (data: unknown) => json(200, { statusCode: 200, data });

const flush = async (rounds = 4) => {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const makeComment = (overrides: Partial<PublicComment>): PublicComment => ({
  id: 1,
  target: 'post:9',
  parentId: null,
  rootId: null,
  replyToNick: null,
  nick: 'Alice',
  link: '',
  isAdmin: false,
  pinned: false,
  content: 'Hello world',
  likes: 0,
  createdAt: new Date(Date.now() - 60_000).toISOString(),
  ...overrides,
});

describe('Stage 4C comment polish and lightweight CommentMarkdown', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps CommentMarkdown client renderer free of bytemd and @bytemd/react', () => {
    const indexSource = fs.readFileSync(
      path.resolve(__dirname, '../components/CommentMarkdown/index.tsx'),
      'utf8',
    );
    const policySource = fs.readFileSync(
      path.resolve(__dirname, '../components/CommentMarkdown/policy.ts'),
      'utf8',
    );
    const schemaSource = fs.readFileSync(
      path.resolve(__dirname, '../components/CommentMarkdown/schema.ts'),
      'utf8',
    );
    for (const source of [indexSource, policySource, schemaSource]) {
      expect(source).not.toContain('bytemd');
      expect(source).not.toContain('@bytemd/react');
    }
  });

  it('auto-saves drafts, supports Markdown toolbar and Ctrl+Enter submit, Cravatar fallback, reply pagination, and inline admin moderation', async () => {
    const draftKey = getCommentDraftKey('post:9', null);
    window.localStorage.setItem(draftKey, 'Saved draft text');

    const md5Hash = '0123456789abcdef0123456789abcdef';
    const initialPage: PublicCommentPage = {
      total: 1,
      count: 3,
      page: 1,
      pageSize: 10,
      sort: 'latest',
      config: { pageSize: 10, maxLength: 500, allowVisitorImage: false, requireMail: false },
      repliesTruncated: true,
      items: [
        makeComment({
          id: 10,
          nick: 'Alice',
          mailHash: md5Hash,
          replyCount: 2,
          replies: [
            makeComment({
              id: 11,
              parentId: 10,
              rootId: 10,
              nick: 'Bob',
              content: 'First reply',
            }),
          ],
        }),
      ],
    };

    const calls: Array<{ method: string; url: string; body?: any }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init: RequestInit = {}) => {
        const url = new URL(String(input), 'http://localhost');
        const method = (init.method || 'GET').toUpperCase();
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ method, url: `${url.pathname}${url.search}`, body });

        if (method === 'GET' && url.pathname === '/api/public/comment') {
          return ok(initialPage);
        }
        if (method === 'GET' && url.pathname === '/api/public/comment/identity') {
          return ok({ admin: true, nick: 'Owner' });
        }
        if (method === 'GET' && url.pathname === '/api/public/comment/liked') {
          return ok({ ids: [] });
        }
        if (method === 'GET' && url.pathname === '/api/public/comment/10/replies') {
          return ok({
            rootId: 10,
            total: 2,
            offset: 1,
            limit: 50,
            hasMore: false,
            items: [
              makeComment({
                id: 12,
                parentId: 10,
                rootId: 10,
                nick: 'Carol',
                content: 'Second reply loaded on demand',
              }),
            ],
          });
        }
        if (method === 'POST' && url.pathname === '/api/public/comment/10/moderate') {
          return ok({ id: 10, pinned: true });
        }
        if (method === 'POST' && url.pathname === '/api/public/comment') {
          return ok({
            status: 'approved',
            comment: makeComment({
              id: 99,
              nick: 'Owner',
              isAdmin: true,
              content: body.content,
            }),
          });
        }
        return json(404, { statusCode: 404 });
      }),
    );

    const { default: CommentSection } = await import('../components/Comments/core');
    await act(async () => {
      root.render(React.createElement(CommentSection, { target: 'post:9' }));
    });
    await flush();

    // Draft restored into textarea
    const textarea = container.querySelector('textarea[name="content"]') as HTMLTextAreaElement;
    expect(textarea.value).toBe('Saved draft text');

    // Cravatar image rendered and falls back to LetterAvatar on error
    const avatarImg = container.querySelector('#comment-10 img') as HTMLImageElement | null;
    expect(avatarImg).not.toBeNull();
    expect(avatarImg?.getAttribute('src')).toBe(
      `https://cravatar.cn/avatar/${md5Hash}?s=72&d=404`,
    );
    await act(async () => {
      avatarImg!.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('#comment-10 img')).toBeNull();

    // Load more replies button fetches remaining replies
    const loadMoreBtn = container.querySelector(
      '[data-testid="load-more-replies-btn"]',
    ) as HTMLButtonElement | null;
    expect(loadMoreBtn).not.toBeNull();
    await act(async () => {
      loadMoreBtn!.click();
    });
    await flush();
    expect(container.textContent).toContain('Second reply loaded on demand');
    expect(container.querySelector('[data-testid="load-more-replies-btn"]')).toBeNull();

    // Inline admin pin action
    const pinBtn = container.querySelector(
      '[data-testid="comment-pin-btn"]',
    ) as HTMLButtonElement | null;
    expect(pinBtn).not.toBeNull();
    await act(async () => {
      pinBtn!.click();
    });
    await flush();
    expect(
      calls.some(
        (call) =>
          call.method === 'POST' &&
          call.url === '/api/public/comment/10/moderate' &&
          call.body?.action === 'pin',
      ),
    ).toBe(true);

    // Markdown toolbar wraps selection & Ctrl+Enter submits and clears draft
    const boldBtn = container.querySelector('button[aria-label="加粗"]') as HTMLButtonElement;
    await act(async () => {
      textarea.setSelectionRange(0, 5);
      boldBtn.click();
    });
    expect(textarea.value).toBe('**Saved** draft text');

    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
      );
    });
    await flush();
    expect(
      calls.some(
        (call) =>
          call.method === 'POST' &&
          call.url === '/api/public/comment' &&
          call.body?.content === '**Saved** draft text',
      ),
    ).toBe(true);
    expect(window.localStorage.getItem(draftKey)).toBeNull();
  });
});
