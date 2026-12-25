import { Viewer } from '@bytemd/react';
import { useMemo } from 'react';
import '../../style/github-markdown.css';
import {
  COMMENT_REMARK_REHYPE_OPTIONS,
  getCommentPreviewPlugins,
  sanitizeCommentSchema,
} from './sanitize';

export interface CommentMarkdownViewerProps {
  value: string;
}

export default function CommentMarkdownViewer({ value }: CommentMarkdownViewerProps) {
  const plugins = useMemo(() => getCommentPreviewPlugins(), []);

  return (
    <Viewer
      value={value}
      plugins={plugins}
      sanitize={sanitizeCommentSchema}
      remarkRehype={COMMENT_REMARK_REHYPE_OPTIONS}
    />
  );
}
