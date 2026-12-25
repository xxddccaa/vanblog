import type { BytemdPlugin } from 'bytemd';
import remarkDirective from 'remark-directive';
import {
  customContainer as createSharedCustomContainer,
  enhanceCustomContainerTitles,
} from '@vanblog/markdown-plugins/custom-container';
import { icons } from './icons';

export function customContainer(): BytemdPlugin {
  return createSharedCustomContainer({
    remarkDirective,
    withActions: true,
    injectTitleNode: false,
    restoreInlineDirectives: false,
    viewerEffect: ({ markdownBody }) => {
      enhanceCustomContainerTitles(markdownBody, icons);
    },
  }) as BytemdPlugin;
}
