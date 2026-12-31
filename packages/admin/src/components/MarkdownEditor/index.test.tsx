import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EDITOR_ENGINE_STORAGE_KEY } from './utils';

type EngineLoads = {
  bytemd: number;
};

const getEngineLoads = () =>
  (globalThis as typeof globalThis & { __engineLoads: EngineLoads }).__engineLoads;

vi.mock('antd', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  Spin: () => <div data-testid="editor-spin" />,
}));

vi.mock('./engines/bytemd', () => {
  getEngineLoads().bytemd += 1;
  return {
    default: () => <div data-testid="bytemd-engine" />,
  };
});

const editorProps = {
  value: '',
  onChange: vi.fn(),
  loading: false,
  setLoading: vi.fn(),
};

describe('MarkdownEditor engine loading', () => {
  beforeEach(() => {
    vi.resetModules();
    (globalThis as typeof globalThis & { __engineLoads: EngineLoads }).__engineLoads = {
      bytemd: 0,
    };
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('loads the ByteMD engine by default and falls back from legacy storage values', async () => {
    window.localStorage.setItem(EDITOR_ENGINE_STORAGE_KEY, 'milkdown');
    const { default: MarkdownEditor } = await import('./index');

    render(<MarkdownEditor {...editorProps} />);

    expect(screen.getByTestId('markdown-editor-loading')).not.toBeNull();
    expect(await screen.findByTestId('bytemd-engine')).not.toBeNull();
    expect(getEngineLoads().bytemd).toBe(1);
  });

  it('shows a retryable error and recreates the lazy loader after a rejection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { default: MarkdownEditor } = await import('./index');
    const RetryEngine = () => <div data-testid="retry-engine" />;
    const bytemdLoader = vi
      .fn()
      .mockRejectedValueOnce(new Error('bytemd chunk failed'))
      .mockResolvedValueOnce({ default: RetryEngine });

    render(
      <MarkdownEditor
        {...editorProps}
        engineLoaders={{
          bytemd: bytemdLoader,
        }}
      />,
    );

    expect(await screen.findByTestId('markdown-editor-error')).not.toBeNull();
    expect(bytemdLoader).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => expect(screen.queryByTestId('markdown-editor-error')).toBeNull());
    expect(await screen.findByTestId('retry-engine')).not.toBeNull();
    expect(bytemdLoader).toHaveBeenCalledTimes(2);
  });
});
