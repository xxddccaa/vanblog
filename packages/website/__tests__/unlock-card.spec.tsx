// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const success = vi.fn();
const autoUnlock = vi.fn();

vi.mock('react-hot-toast', () => ({ default: { success } }));
vi.mock('../api/getArticles', () => ({
  getArticleByIdOrPathnameWithAdminToken: autoUnlock,
  getArticleByIdOrPathnameWithPassword: vi.fn(),
}));

const setContent = vi.fn();
const setLock = vi.fn();
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('React', React);
  localStorage.setItem('token', 'test-only');
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  localStorage.removeItem('token');
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const renderArticle = async (id: string) => {
  const { default: UnlockCard } = await import('../components/UnLockCard');
  await act(async () => {
    root.render(
      <React.StrictMode>
        <UnlockCard id={id} setContent={setContent} setLock={setLock} />
      </React.StrictMode>,
    );
  });
};

it('requests the article and announces automatic unlock once in strict mode', async () => {
  autoUnlock.mockResolvedValue({ content: 'sample' });
  await renderArticle('sample-private-article');
  expect(autoUnlock).toHaveBeenCalledTimes(1);
  expect(success).toHaveBeenCalledTimes(1);
  expect(setContent).toHaveBeenCalledTimes(1);
  expect(setContent).toHaveBeenCalledWith('sample');
  expect(setLock).toHaveBeenCalledTimes(1);
  expect(setLock).toHaveBeenCalledWith(false);
});

it('ignores a late response after switching to another locked article', async () => {
  let finishFirst!: (article: { content: string }) => void;
  const pending = new Promise((resolve) => {
    finishFirst = resolve;
  });
  autoUnlock.mockImplementation(async (id) => (id === 'first' ? pending : null));
  await renderArticle('first');
  await renderArticle('second');
  await act(async () => finishFirst({ content: 'previous' }));
  expect(autoUnlock).toHaveBeenLastCalledWith('second', 'test-only');
  expect(success).not.toHaveBeenCalled();
  expect(setContent).not.toHaveBeenCalled();
  expect(setLock).not.toHaveBeenCalled();
  expect(container.querySelector('input[type="password"]')).not.toBeNull();
});
