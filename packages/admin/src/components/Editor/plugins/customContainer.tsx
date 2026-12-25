import type { BytemdPlugin } from 'bytemd';
import remarkDirective from 'remark-directive';
import { customContainer as createSharedCustomContainer } from '@vanblog/markdown-plugins/custom-container';

export function customContainer(): BytemdPlugin {
  return createSharedCustomContainer({
    remarkDirective,
    withActions: true,
  }) as BytemdPlugin;
}
