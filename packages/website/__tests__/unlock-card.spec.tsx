// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const success = vi.fn();
const error = vi.fn();
const autoUnlock = vi.fn();
const manualUnlock = vi.fn();

vi.mock('react-hot-toast', () => ({ default: { success, error } }));
vi.mock('../api/getArticles', () => ({
  getArticleByIdOrPathnameWithAdminToken: autoUnlock,
  getArticleByIdOrPathnameWithPassword: manualUnlock,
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

it.each(['switch', 'unmount'])('ignores late password results on %s', async (action) => {
  localStorage.removeItem('token');
  let finish!: (result: { content: string } | null) => void;
  manualUnlock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  await renderArticle('first');
  const input = container.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'sample');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => container.querySelector('button')!.click());
  expect(manualUnlock).toHaveBeenCalledWith('first', 'sample');
  if (action === 'switch') await renderArticle('second');
  else await act(async () => root.render(null));
  await act(async () => finish(action === 'switch' ? { content: 'old' } : null));
  expect(success).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  expect(setContent).not.toHaveBeenCalled();
  expect(setLock).not.toHaveBeenCalled();
  if (action === 'switch') expect(container.querySelector('input')?.value).toBe('');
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
