'use client';

import '../../styles/markdown-content.css';
import '../../styles/comments.css';
import React from 'react';
import { Viewer } from '@bytemd/react';
import { COMMENT_REMARK_REHYPE, commentMarkdownPlugins, sanitizeCommentSchema } from './schema';
import { enhanceKatexTagSpace } from '../Markdown/katexTagSpace';

// Stable references: the bytemd Viewer re-processes whenever one changes.
const remarkRehype = { ...COMMENT_REMARK_REHYPE };

export default function CommentMarkdown({ content }: { content: string }) {
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }
    return enhanceKatexTagSpace(wrapper);
  }, []);

  return (
    <div className="vb-comment-markdown" ref={wrapperRef}>
      <Viewer
        value={content}
        plugins={commentMarkdownPlugins}
        remarkRehype={remarkRehype}
        sanitize={sanitizeCommentSchema}
      />
    </div>
  );
}
