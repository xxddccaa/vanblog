import type { BytemdPlugin } from 'bytemd';
import {
  createDiagramPlugin,
  type DiagramThemeMode,
} from '@vanblog/markdown-plugins/diagrams';

export function diagramPlugin(themeMode: DiagramThemeMode): BytemdPlugin {
  return createDiagramPlugin(themeMode, (markdownBody, mode) => {
    void import('./renderDiagramBlocks').then(({ renderDiagramBlocks }) => {
      void renderDiagramBlocks(markdownBody, mode);
    });
  }) as BytemdPlugin;
}

export { ALL_DIAGRAM_LANGUAGES, WAVEDROM_LANGUAGES } from './types';
export type { DiagramThemeMode } from './types';
export { renderDiagramBlocks } from './renderDiagramBlocks';
