import type { BytemdPlugin } from 'bytemd';
import copy from 'copy-to-clipboard';
import { message } from 'antd';
import { createCodeBlockPlugin } from '@vanblog/markdown-plugins/code-block';

export function customCodeBlock(maxLines: number = 15): BytemdPlugin {
  return createCodeBlockPlugin({
    maxLines,
    disableCollapse: maxLines >= 100000,
    defaultWrapEnabled: false,
    markInlineCode: false,
    copyText: (code) => {
      copy(code);
    },
    onCopySuccess: () => {
      message.success('复制成功');
    },
  }) as BytemdPlugin;
}
