import type { BytemdPlugin } from 'bytemd';
import copy from 'copy-to-clipboard';
import toast from 'react-hot-toast';
import {
  createCodeBlockPlugin,
  enhanceCodeBlocks as enhanceSharedCodeBlocks,
} from '@vanblog/markdown-plugins/code-block';

const websiteCodeBlockHandlers = {
  copyText: (code: string) => {
    copy(code);
  },
  onCopySuccess: () => {
    toast.success('复制成功', {
      className: 'toast',
    });
  },
};

export const enhanceCodeBlocks = (markdownBody: HTMLElement, maxLines: number = 15) =>
  enhanceSharedCodeBlocks(markdownBody, maxLines, websiteCodeBlockHandlers);

export function customCodeBlock(maxLines: number = 15): BytemdPlugin {
  return createCodeBlockPlugin({
    maxLines,
    defaultWrapEnabled: true,
    markInlineCode: true,
    ...websiteCodeBlockHandlers,
  }) as BytemdPlugin;
}
