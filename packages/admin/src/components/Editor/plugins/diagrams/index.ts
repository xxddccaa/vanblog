import type { BytemdPlugin } from 'bytemd';
import {
  createDiagramPlugin,
  renderDiagramBlocks,
  renderWaveDromDiagram,
  type DiagramThemeMode,
} from '@vanblog/markdown-plugins/diagrams';

let wavedromModule: any = null;

async function loadWaveDrom() {
  if (!wavedromModule) {
    wavedromModule = await import('wavedrom');
  }
  return wavedromModule;
}

export function diagramPlugin(themeMode: DiagramThemeMode): BytemdPlugin {
  return createDiagramPlugin(themeMode, (markdownBody, mode) => {
    void renderDiagramBlocks(markdownBody, mode, {
      renderWaveDrom: (source, opts) =>
        renderWaveDromDiagram(source, opts, {
          loadWaveDrom,
          loadDarkSkin: () => import('wavedrom/skins/dark.js'),
        }),
      enableExportToolbar: false,
      errorPrefix: 'Diagram error',
    });
  }) as BytemdPlugin;
}

export { ALL_DIAGRAM_LANGUAGES } from './types';
export type { DiagramThemeMode } from './types';
