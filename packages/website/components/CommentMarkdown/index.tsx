'use client';

import '../../styles/markdown-content.css';
import '../../styles/comments.css';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  renderCommentMarkdownEnhanced,
  renderCommentMarkdownSync,
} from './policy';
import { enhanceKatexTagSpace } from '../Markdown/katexTagSpace';

export default function CommentMarkdown({ content }: { content: string }) {
  const wrapperRef = useRef<HTMLDivElement>(null);

  const initial = useMemo(() => renderCommentMarkdownSync(content), [content]);
  const [enhancedState, setEnhancedState] = useState<{
    source: string;
    html: string;
  } | null>(null);

  useEffect(() => {
    if (!initial.needsAsyncEnhancement) {
      return;
    }
    let cancelled = false;
    void renderCommentMarkdownEnhanced(content)
      .then((nextHtml) => {
        if (!cancelled) {
          setEnhancedState({ source: content, html: nextHtml });
        }
      })
      .catch(() => {
        // Keep the safe base HTML when an optional enhancement chunk fails to load.
      });
    return () => {
      cancelled = true;
    };
  }, [content, initial.needsAsyncEnhancement]);

  const html =
    enhancedState && enhancedState.source === content ? enhancedState.html : initial.html;

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }
    return enhanceKatexTagSpace(wrapper);
  }, [html]);

  return (
    <div className="vb-comment-markdown" ref={wrapperRef}>
      <div className="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
