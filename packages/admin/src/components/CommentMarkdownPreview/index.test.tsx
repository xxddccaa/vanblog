import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockThemeState = {
  navTheme: 'light',
};

let viewerLoads = 0;

vi.mock('@umijs/max', () => ({
  useModel: () => ({
    initialState: {
      settings: {
        navTheme: mockThemeState.navTheme,
      },
    },
  }),
}));

vi.mock('antd', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  Spin: () => <div data-testid="comment-preview-spin" />,
}));

vi.mock('./viewer', () => {
  viewerLoads += 1;
  return {
    default: ({ value }: { value: string }) => (
      <div data-testid="comment-markdown-viewer">{value}</div>
    ),
  };
});

describe('CommentMarkdownPreview lazy loading', () => {
  beforeEach(() => {
    vi.resetModules();
    viewerLoads = 0;
    mockThemeState.navTheme = 'light';
  });

  afterEach(() => {
    cleanup();
  });

  it('does not load the ByteMD viewer on module import or empty content', async () => {
    const { default: CommentMarkdownPreview } = await import('./index');
    expect(viewerLoads).toBe(0);

    render(<CommentMarkdownPreview value="   " />);

    const wrapper = screen.getByTestId('comment-markdown-preview');
    expect(wrapper.className).toBe('light');
    expect(screen.queryByTestId('comment-markdown-viewer')).toBeNull();
    expect(viewerLoads).toBe(0);
  });

  it('loads the viewer on demand when non-empty markdown is provided and applies dark theme', async () => {
    mockThemeState.navTheme = 'realDark';
    const { default: CommentMarkdownPreview } = await import('./index');

    render(<CommentMarkdownPreview value="**hello**" />);

    const wrapper = screen.getByTestId('comment-markdown-preview');
    expect(wrapper.className).toBe('dark');
    expect((await screen.findByTestId('comment-markdown-viewer')).textContent).toBe('**hello**');
    expect(viewerLoads).toBe(1);
  });

  it('shows a retryable error boundary when lazy viewer loading fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { default: CommentMarkdownPreview } = await import('./index');
    const RetryViewer = ({ value }: { value: string }) => (
      <div data-testid="retry-comment-viewer">{value}</div>
    );
    const viewerLoader = vi
      .fn()
      .mockRejectedValueOnce(new Error('viewer chunk failed'))
      .mockResolvedValueOnce({ default: RetryViewer });

    render(<CommentMarkdownPreview value="hello retry" viewerLoader={viewerLoader} />);

    expect(await screen.findByTestId('comment-markdown-preview-error')).not.toBeNull();
    expect(viewerLoader).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => expect(screen.queryByTestId('comment-markdown-preview-error')).toBeNull());
    expect((await screen.findByTestId('retry-comment-viewer')).textContent).toBe('hello retry');
    expect(viewerLoader).toHaveBeenCalledTimes(2);
  });

  it('does not re-invoke viewerLoader when its function identity changes across rerenders', async () => {
    const { default: CommentMarkdownPreview } = await import('./index');
    const StubViewer = ({ value }: { value: string }) => (
      <div data-testid="stable-comment-viewer">{value}</div>
    );
    const firstLoader = vi.fn().mockResolvedValue({ default: StubViewer });
    const secondLoader = vi.fn().mockResolvedValue({ default: StubViewer });

    const { rerender } = render(
      <CommentMarkdownPreview value="first" viewerLoader={firstLoader} />,
    );
    expect((await screen.findByTestId('stable-comment-viewer')).textContent).toBe('first');
    expect(firstLoader).toHaveBeenCalledTimes(1);

    rerender(<CommentMarkdownPreview value="second" viewerLoader={secondLoader} />);
    expect((await screen.findByTestId('stable-comment-viewer')).textContent).toBe('second');
    expect(firstLoader).toHaveBeenCalledTimes(1);
    expect(secondLoader).toHaveBeenCalledTimes(0);
  });
});
