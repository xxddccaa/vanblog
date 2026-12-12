import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@umijs/max', () => ({
  request: vi.fn(),
}));

import * as api from '@/services/van-blog/api';
import ArticleRevisionsDrawer from './index';

describe('ArticleRevisionsDrawer race and selection safety', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('clears stale detail while switching revisions, disables restore until matching detail loads, and ignores out-of-order responses', async () => {
    const rev1Summary = { id: 1, articleId: 12, title: 'Revision One Title', source: 'update' };
    const rev2Summary = { id: 2, articleId: 12, title: 'Revision Two Title', source: 'update' };

    let resolveRev2!: (value: any) => void;
    const rev2Promise = new Promise((resolve) => {
      resolveRev2 = resolve;
    });

    vi.spyOn(api, 'getArticleRevisions').mockResolvedValue({
      statusCode: 200,
      data: [rev1Summary, rev2Summary],
    } as any);
    const detailSpy = vi
      .spyOn(api, 'getArticleRevisionById')
      .mockImplementation(async (_articleId: number, revId: number) => {
        if (revId === 1) {
          return {
            statusCode: 200,
            data: { ...rev1Summary, content: 'Revision One Body' },
          } as any;
        }
        return (await rev2Promise) as any;
      });

    render(
      <ArticleRevisionsDrawer
        articleId={12}
        articleTitle="Test Article"
        currentContent="Current Body"
        open
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/红色 \(-\) 为版本 #1 内容/)).toBeTruthy();
    });
    const restoreBtn = () => screen.getByRole('button', { name: /恢复此版本/ }) as HTMLButtonElement;
    expect(restoreBtn().disabled).toBe(false);

    // Switch to revision #2 while its detail fetch is still pending.
    fireEvent.click(screen.getByText('版本 #2'));

    expect(restoreBtn().disabled).toBe(true);
    expect(screen.queryByText(/红色 \(-\) 为版本 #1 内容/)).toBeNull();

    // Switch back to revision #1 with a slow response, then resolve stale #2 out of order.
    let resolveLateRev1!: (value: any) => void;
    const lateRev1Promise = new Promise((resolve) => {
      resolveLateRev1 = resolve;
    });
    detailSpy.mockImplementationOnce((() => lateRev1Promise) as any);
    fireEvent.click(screen.getByText('版本 #1'));
    expect(restoreBtn().disabled).toBe(true);

    await act(async () => {
      resolveRev2({
        statusCode: 200,
        data: { ...rev2Summary, content: 'Stale Revision Two Body' },
      });
      await Promise.resolve();
    });

    // Stale #2 response must be ignored while #1 is selected.
    expect(restoreBtn().disabled).toBe(true);
    expect(screen.queryByText(/红色 \(-\) 为版本 #2 内容/)).toBeNull();

    await act(async () => {
      resolveLateRev1({
        statusCode: 200,
        data: { ...rev1Summary, content: 'Fresh Revision One Body' },
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(restoreBtn().disabled).toBe(false);
    });
    expect(screen.getByText(/红色 \(-\) 为版本 #1 内容/)).toBeTruthy();
  });
});
