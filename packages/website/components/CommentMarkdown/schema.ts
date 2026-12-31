import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import {
  COMMENT_KATEX_OPTIONS,
  COMMENT_LINK_REL,
  COMMENT_REMARK_REHYPE,
  buildCommentProcessor,
  commentOutputPolicy,
  isSafeCommentUrl,
  sanitizeCommentSchema,
} from './policy';

export {
  COMMENT_KATEX_OPTIONS,
  COMMENT_LINK_REL,
  COMMENT_REMARK_REHYPE,
  commentOutputPolicy,
  isSafeCommentUrl,
  sanitizeCommentSchema,
};

/** Synchronous full renderer used by tests and server-side verification. */
export function renderCommentMarkdownToHtml(content: string): string {
  const processor = buildCommentProcessor({
    remarkMath,
    rehypeKatex,
    rehypeHighlight,
  });
  return String(processor.processSync(content || ''));
}
