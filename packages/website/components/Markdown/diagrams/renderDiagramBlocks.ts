import {
  renderDiagramBlocks as renderSharedDiagramBlocks,
  type DiagramThemeMode,
} from '@vanblog/markdown-plugins/diagrams';
import { renderWaveDrom } from './wavedromRenderer';

export function renderDiagramBlocks(
  container: HTMLElement,
  themeMode: DiagramThemeMode,
  isActive: () => boolean = () => true,
): Promise<void> {
  return renderSharedDiagramBlocks(container, themeMode, {
    renderWaveDrom,
    isActive,
    enableExportToolbar: true,
    errorPrefix: 'Diagram render error',
  });
}
