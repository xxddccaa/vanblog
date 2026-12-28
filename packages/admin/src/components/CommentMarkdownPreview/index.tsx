import { resolveAdminThemeMode } from '@/utils/adminTheme';
import { useModel } from '@umijs/max';
import { Button, Spin } from 'antd';
import { Component, lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { CommentMarkdownViewerProps } from './viewer';

type ViewerLoader = () => Promise<{ default: ComponentType<CommentMarkdownViewerProps> }>;

export interface CommentMarkdownPreviewProps {
  value: string;
  viewerLoader?: ViewerLoader;
}

const defaultViewerLoader: ViewerLoader = () => import('./viewer');

class CommentPreviewErrorBoundary extends Component<
  { children: ReactNode; onRetry: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" data-testid="comment-markdown-preview-error">
          <p>评论预览加载失败</p>
          <Button size="small" type="primary" onClick={this.props.onRetry}>
            重试
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default function CommentMarkdownPreview({
  value,
  viewerLoader = defaultViewerLoader,
}: CommentMarkdownPreviewProps) {
  const { initialState } = useModel('@@initialState');
  const themeClass = resolveAdminThemeMode(initialState?.settings?.navTheme);
  const [attempt, setAttempt] = useState(0);
  const content = value || '';
  const hasContent = content.trim().length > 0;
  const viewerLoaderRef = useRef(viewerLoader);
  viewerLoaderRef.current = viewerLoader;

  // Defer loading the ByteMD viewer bundle until non-empty Markdown actually needs rendering.
  const LazyViewer = useMemo(() => lazy(() => viewerLoaderRef.current()), [attempt]);

  return (
    <div className={themeClass} data-testid="comment-markdown-preview">
      {hasContent ? (
        <CommentPreviewErrorBoundary
          key={attempt}
          onRetry={() => setAttempt((current) => current + 1)}
        >
          <Suspense
            fallback={
              <div
                data-testid="comment-markdown-preview-loading"
                style={{ padding: '16px 0', textAlign: 'center' }}
              >
                <Spin size="small" />
              </div>
            }
          >
            <LazyViewer value={content} />
          </Suspense>
        </CommentPreviewErrorBoundary>
      ) : null}
    </div>
  );
}
